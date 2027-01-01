/**
 * The shared-town server for one ordinary computer (ROADMAP.md section 4): browsers connect over a WebSocket, the
 * server moves everybody and tells each browser where the others are. The town itself (rooms, messages, limits) is
 * src/shared/townNet/host.ts, which the Cloudflare street (cloud/street) runs too; this file is only how a connection
 * reaches it on Node.
 *
 * What it does NOT do, on purpose: no accounts, no chat, no free text, no database, no files. It keeps nothing after a
 * player leaves and writes no address to its log. Counting connections per address (to stop one machine filling the
 * town) happens in memory only.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { MAX_CLIENT_MESSAGE_BYTES, TOWN_PROTOCOL_VERSION } from '../src/shared/townNet/protocol';
import { TickClock, TownHost } from '../src/shared/townNet/host';
import { addressKey } from '../src/shared/townNet/address';

export interface TownServerOptions {
  port?: number;
  host?: string;
  /** Web origins allowed to connect (exact match, e.g. "https://example.org"). Empty = any origin (local testing only). */
  allowedOrigins?: readonly string[];
  /** Rooms the server will open. Players beyond `maxRooms * ROOM_CAPACITY` are told the town is full. */
  maxRooms?: number;
  /** Connections accepted from one address at a time. */
  maxPerAddress?: number;
  /**
   * true = the server sits behind ONE reverse proxy of the host (most hosting services), which appends the real
   * address to the X-Forwarded-For header: count connections by that last entry instead of the proxy's own address.
   * Leave false when browsers connect directly, or anyone could claim any address.
   */
  trustProxy?: boolean;
  /** Messages a connection may send per second before it is dropped. */
  maxMessagesPerSecond?: number;
  /** A connection that has sent nothing for this long is dropped. */
  idleMs?: number;
  /** A connection must say hello within this long. */
  helloMs?: number;
  /** false = the caller drives `tick()` itself (tests). */
  autoTick?: boolean;
  /** Real time in milliseconds (tests pass their own clock). */
  now?: () => number;
  log?: (line: string) => void;
}

export interface TownServerStats {
  rooms: number;
  players: number;
  connections: number;
  ticks: number;
  /** Ticks or messages that threw and were contained. */
  faults: number;
  rejected: Record<string, number>;
}

export interface TownServer {
  readonly port: number;
  stats(): TownServerStats;
  /** Advance every room one tick and send snapshots when due. */
  tick(): void;
  close(): Promise<void>;
}

/**
 * The address a connection is counted under. Behind a trusted proxy that is the LAST X-Forwarded-For entry (the one
 * the proxy itself added; earlier entries are whatever the browser claimed). Never logged, never sent to anyone.
 */
export function clientAddress(req: Pick<IncomingMessage, 'headers' | 'socket'>, trustProxy: boolean): string {
  const direct = req.socket.remoteAddress ?? 'unknown';
  if (!trustProxy) return direct;
  const header = req.headers['x-forwarded-for'];
  const value = Array.isArray(header) ? header[header.length - 1] : header;
  const last = typeof value === 'string' ? value.split(',').pop()?.trim() : undefined;
  return last && /^[0-9a-fA-F:.]{2,45}$/.test(last) ? last : direct;
}

export async function startTownServer(opts: TownServerOptions = {}): Promise<TownServer> {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? (() => {});
  const allowed = new Set(opts.allowedOrigins ?? []);
  const maxPerAddress = opts.maxPerAddress ?? 4;
  /** Every connection's tag is the address key it is counted under. */
  const town = new TownHost<string>(now, { maxRooms: opts.maxRooms, maxMessagesPerSecond: opts.maxMessagesPerSecond, idleMs: opts.idleMs, helloMs: opts.helloMs });

  const http: Server = createServer((req, res) => {
    // one read-only page for the host's health check; it reports counts and nothing about anybody
    if (req.method === 'GET' && req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, v: TOWN_PROTOCOL_VERSION, players: town.playerCount, rooms: town.roomCount }));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_BYTES, perMessageDeflate: false });

  // a client that resets its connection while the http server still owns the socket must never reach the process
  http.on('clientError', (_err, socket) => socket.destroy());
  http.on('upgrade', (req: IncomingMessage, socket, head) => {
    // Node takes the http server's own error listener off a socket before 'upgrade'. Without this one, a client
    // that resets the connection after a refusal raises an unhandled 'error' and the whole server process exits.
    socket.on('error', () => socket.destroy());
    const refuse = (status: string, why: string): void => {
      town.noteRefusal(why);
      // the http server allows half-open sockets: end() alone would let a client that never closes hold this one
      // (and a file descriptor) for ever, outside the per-address count. Close it fully once the answer is out.
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`, () => socket.destroy());
      setTimeout(() => socket.destroy(), 2000).unref();
    };
    const origin = req.headers.origin;
    if (allowed.size > 0 && (typeof origin !== 'string' || !allowed.has(origin))) return refuse('403 Forbidden', 'origin');
    const address = addressKey(clientAddress(req, opts.trustProxy === true));
    if (town.connections().filter((c) => c.tag === address).length >= maxPerAddress) return refuse('429 Too Many Requests', 'perAddress');
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c = town.connect(ws, address);
      ws.on('message', (data, isBinary) => town.message(c, !isBinary && Buffer.isBuffer(data) ? data.toString('utf8') : null));
      ws.on('close', () => town.gone(c));
      // an oversized frame arrives here: ws closes the socket with 1009
      ws.on('error', () => town.gone(c));
    });
  });

  const tick = (): void => town.tick();
  let timer: ReturnType<typeof setInterval> | null = null;
  if (opts.autoTick !== false) {
    const clock = new TickClock(performance.now());
    timer = setInterval(() => {
      for (let n = clock.due(performance.now()); n > 0; n--) tick();
    }, Math.floor(clock.stepMs / 2));
  }

  await new Promise<void>((resolve, rejectListen) => {
    http.once('error', rejectListen);
    http.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', () => resolve());
  });
  const port = (http.address() as AddressInfo).port;
  log(`town server listening on port ${port} (origins: ${allowed.size ? [...allowed].join(', ') : 'any'})`);

  return {
    port,
    stats: () => ({ rooms: town.roomCount, players: town.playerCount, connections: town.connectionCount, ticks: town.counters.ticks, faults: town.counters.faults, rejected: { ...town.rejected } }),
    tick,
    async close(): Promise<void> {
      if (timer) clearInterval(timer);
      town.dropAll('shutdown');
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
