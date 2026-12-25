/** What every runtime test needs: the BUILT street on Cloudflare's own server software, and players to send at it. */
import { fileURLToPath } from 'node:url';
import { createTestServer, type TestServer } from '@cloudflare/test-server';
import WebSocket from 'ws';
import { defaultAppearance } from '../../../src/shared/appearance';
import { TownClientCore } from '../../../src/shared/townNet/client';
import { lookOf, parseServerMessage, TOWN_PROTOCOL_VERSION, TOWN_SUBPROTOCOL, type ServerMsg, type StepDir } from '../../../src/shared/townNet/protocol';
import { TOWN_TICK_HZ } from '../../../src/shared/townNet/room';
import { createSealer, INVITE, INVITE_SUBPROTOCOL_PREFIX, newCodeId, randomCode, WINDOW_BYTES, WINDOW_SUBPROTOCOL_PREFIX } from '../../../src/shared/townNet/seal';
import { townStreetArea } from '../../../src/shared/townNet/street';
import type { InviteView, OwnerCalls, OwnerState } from '../src/api';
import { newSetupCode } from '../src/setup';

export const LOOK = lookOf(defaultAppearance());
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const ROOM = { name: 'mildew-lane' };

/** Every test player comes from an address of its own unless a test says otherwise. Only this local runtime believes the header. */
let addresses = 0;
export const newAddress = (): string => `198.51.${(addresses += 1) >> 8}.${addresses & 255}`;
/** The word a page makes up when it opens: src/town/main.ts. */
export const newWindow = (): string => randomCode(WINDOW_BYTES);

export class Player {
  readonly got: ServerMsg[] = [];
  /** Messages the page's own reader would refuse. Must stay empty. */
  readonly unreadable: string[] = [];
  closed: { code: number; reason: string } | null = null;
  id = 0;
  /** When each position report arrived. */
  readonly snapsAt: number[] = [];
  /** Sees every message the moment it arrives. */
  onEach: ((m: ServerMsg) => void) | null = null;
  private waiting: (() => void)[] = [];
  private seq = 1;
  constructor(readonly ws: WebSocket) {
    ws.on('message', (data, binary) => {
      const m = binary ? null : parseServerMessage(data.toString());
      if (m) {
        this.got.push(m);
        if (m.t === 'snap') this.snapsAt.push(performance.now());
        this.onEach?.(m);
      } else this.unreadable.push(data.toString().slice(0, 100));
      if (m?.t === 'welcome') this.id = m.id;
      this.wake();
    });
    ws.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString() };
      this.wake();
    });
    ws.on('error', () => {});
  }
  private wake(): void {
    for (const w of this.waiting.splice(0)) w();
  }
  /** Wait until something is true, looking after every message. */
  async until<T>(what: string, look: () => T | null | undefined | false, ms = 8000): Promise<T> {
    const end = performance.now() + ms;
    for (;;) {
      const v = look();
      if (v) return v;
      const left = end - performance.now();
      if (left <= 0) throw new Error(`waited ${ms} ms for ${what}; closed: ${JSON.stringify(this.closed)}; last: ${JSON.stringify(this.got.at(-1))?.slice(0, 200)}`);
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.min(left, 250));
        this.waiting.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }
  /** The next message of a kind that has not been taken yet. */
  next<K extends ServerMsg['t']>(t: K, ms?: number): Promise<Extract<ServerMsg, { t: K }>> {
    return this.until(`a "${t}"`, () => {
      const i = this.got.findIndex((m) => m.t === t);
      return i < 0 ? null : (this.got.splice(i, 1)[0] as Extract<ServerMsg, { t: K }>);
    }, ms);
  }
  last<K extends ServerMsg['t']>(t: K): Extract<ServerMsg, { t: K }> | undefined {
    return this.got.findLast((m) => m.t === t) as Extract<ServerMsg, { t: K }> | undefined;
  }
  /**
   * How the visit ended: the reason in the goodbye, once the street has closed its side too. (The local server software
   * leaves the bare line open after the closing handshake when the page had never sent a word; pages do not wait for it.)
   */
  async bye(ms?: number): Promise<string> {
    const b = await this.next('bye', ms);
    await this.until('the connection to close', () => this.over, ms);
    return b.reason;
  }
  /** The street has hung up, whether or not the bare line has ended too (see `bye`). */
  get over(): boolean {
    return this.closed !== null || this.ws.readyState >= WebSocket.CLOSING;
  }
  send(m: unknown): void {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }
  async hello(name = 0): Promise<this> {
    this.send({ t: 'hello', v: TOWN_PROTOCOL_VERSION, name, look: LOOK });
    // the goodbye can be here a moment before the line closes
    await this.until('the welcome', () => this.id > 0 || this.over || this.last('bye'));
    return this;
  }
  /** Newest position report received: what a page tells the street it has. */
  get k(): number {
    return this.last('snap')?.k ?? 0;
  }
  walk(dirs: StepDir[]): void {
    this.send({ t: 'in', seq: this.seq, k: this.k, m: dirs });
    this.seq += dirs.length;
  }
  /** Walk like the page does: three steps ten times a second, for `ms`. */
  async stroll(ms: number, dir: (step: number) => StepDir): Promise<void> {
    const from = performance.now();
    for (let sent = 0; performance.now() - from < ms; ) {
      const due = Math.floor((performance.now() - from) / 100) * 3;
      while (sent < due && this.ws.readyState === WebSocket.OPEN) {
        this.walk([dir(sent), dir(sent + 1), dir(sent + 2)]);
        sent += 3;
      }
      await sleep(10);
    }
  }
  /** The longest wait for a position report since `from` (performance.now() time), counting the wait that is going on. */
  longestWait(from: number): number {
    const at = [from, ...this.snapsAt.filter((t) => t > from), performance.now()];
    return at.slice(1).reduce((most, t, i) => Math.max(most, t - at[i]), 0);
  }
  /** Stop reading: what the street sends piles up, as on a phone that has lost its signal. `resume` reads on. */
  get line(): { pause(): void; resume(): void } {
    return (this.ws as unknown as { _socket: { pause(): void; resume(): void } })._socket;
  }
  /** From now on this is a program that takes no notice when the street says goodbye: it never closes its own side. */
  ignoreGoodbyes(): this {
    (this.ws as unknown as { _receiver: { removeAllListeners(event: 'conclude'): void } })._receiver.removeAllListeners('conclude');
    return this;
  }
  /** Keep the connection alive as the page does, until the returned function is called. */
  keepAlive(ms = 1000): () => void {
    const t = setInterval(() => this.ws.readyState === WebSocket.OPEN && this.send({ t: 'ping', c: 1, k: this.k }), ms);
    return () => clearInterval(t);
  }
  where(id: number): [number, number] | null {
    const row = this.last('snap')?.p.find((r) => r[0] === id);
    return row ? [row[1], row[2]] : null;
  }
  leave(): void {
    this.ws.close();
  }
}

/** A player with the page's own walking code behind it: `core` holds what a person at that screen would see. */
export class PagePlayer {
  readonly core = new TownClientCore(townStreetArea());
  private constructor(readonly link: Player) {}
  static async join(s: TestStreet, code: string, o?: JoinOptions): Promise<PagePlayer> {
    const me = new PagePlayer(await s.open(code, o));
    me.link.onEach = (m) => {
      const now = performance.now();
      if (m.t === 'welcome') me.core.welcome(m, now);
      else if (m.t === 'snap') me.core.onSnap(m, now);
      else if (m.t === 'join') me.core.join(m.p, now);
      else if (m.t === 'leave') me.core.leave(m.id);
    };
    await me.link.hello();
    return me;
  }
  /** Everybody takes 30 steps a second for `ms`, each in the direction `dir` gives, sent as the page sends them. */
  static async walkAll(players: readonly PagePlayer[], ms: number, dir: (player: number, step: number) => [number, number]): Promise<void> {
    const from = performance.now();
    for (let step = 0; ; ) {
      const due = Math.floor(((performance.now() - from) * TOWN_TICK_HZ) / 1000);
      for (; step < due; step++) {
        players.forEach((p, n) => {
          const msg = p.core.localInput(...dir(n, step), performance.now());
          if (msg) p.link.send(msg);
        });
      }
      if (performance.now() - from >= ms) break;
      await sleep(5);
    }
    for (const p of players) {
      const msg = p.core.flush();
      if (msg) p.link.send(msg);
    }
  }
}

export interface JoinOptions {
  origin?: string | null;
  protocols?: string[];
  address?: string;
  /** Which window this is, as the page says it (`newWindow`). */
  window?: string;
}

export class TestStreet {
  readonly key = randomCode(48);
  readonly setup: string;
  url!: URL;
  cookie = '';
  ownerKey = '';
  private constructor(readonly server: TestServer, key: string, setup: string) {
    this.key = key;
    this.setup = setup;
  }
  static async start(over: { setup?: string; joins?: number } = {}): Promise<TestStreet> {
    const key = randomCode(48);
    const setup = over.setup ?? newSetupCode(Date.now());
    const server = createTestServer({
      root: fileURLToPath(new URL('..', import.meta.url)),
      remoteBindings: false,
      workers: [{
        projectDir: '.',
        envOverrides: {
          INVITE_KEY: { type: 'text', value: key }, SETUP_CODE: { type: 'text', value: setup },
          ...(over.joins ? { JOIN_LIMIT: { type: 'rate-limit' as const, namespace: '7301', simple: { limit: over.joins, period: 60 as const } } } : {}),
        },
      }],
    });
    const s = new TestStreet(server, key, setup);
    s.url = (await server.listen()).url;
    return s;
  }
  /** What an update does: the server stops, everybody is cut off, and it starts again with what it had stored. */
  async restart(): Promise<void> {
    await this.server.update((o) => o);
    this.url = (await this.server.listen()).url;
  }
  get worker() {
    return this.server.getWorker();
  }
  /** Read or change what the room has stored, past the room itself. */
  async sql<T = Record<string, unknown>>(query: string, ...values: unknown[]): Promise<T[]> {
    const db = await this.worker.getDurableObjectStorage('Street', ROOM);
    return (await db.exec(query, ...values)) as T[];
  }
  close(): Promise<void> {
    return this.server.close();
  }

  // ── the owner page's side ──
  async post(name: string, body: unknown, more: { cookie?: string; headers?: Record<string, string>; raw?: string } = {}): Promise<{ status: number; body: any; headers: Headers }> {
    const res = await fetch(new URL(`/api/owner/${name}`, this.url), {
      method: 'POST',
      headers: { origin: this.url.origin, 'content-type': 'application/json', cookie: more.cookie ?? this.cookie, 'cf-connecting-ip': '203.0.113.7', ...more.headers },
      body: more.raw ?? JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* not JSON: the test sees the text */
    }
    return { status: res.status, body: parsed, headers: res.headers };
  }
  async own(): Promise<this> {
    const r = await this.post('claim', { code: this.setup });
    if (r.status !== 200) throw new Error(`claim: ${r.status} ${JSON.stringify(r.body)}`);
    this.ownerKey = r.body.key;
    this.cookie = r.headers.get('set-cookie')!.split(';')[0];
    return this;
  }
  async ask<N extends keyof OwnerCalls>(name: N, body: OwnerCalls[N]): Promise<any> {
    const r = await this.post(name, body);
    if (r.status !== 200) throw new Error(`${name}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
  state(): Promise<OwnerState> {
    return this.ask('state', {});
  }
  async invite(label = 'Sam'): Promise<InviteView> {
    const s = (await this.ask('invite', { label })) as OwnerState & { made: string };
    return s.invites.find((i) => i.id === s.made)!;
  }
  /** The code of the first invite on the list, asked for with an owner key (the browser tests' own sign-in). */
  async sealedForSam(ownerKey: string): Promise<string> {
    const r = await this.post('state', {}, { cookie: `__Host-street-owner=${ownerKey}` });
    return (r.body as OwnerState).invites.find((i) => i.label === 'Sam')!.code;
  }
  /** A properly sealed invite that the owner never made. */
  async sealedButUnknown(): Promise<string> {
    return (await createSealer(this.key, INVITE)).code(newCodeId(INVITE));
  }

  // ── a player's side ──
  /** Open a connection. Resolves with the HTTP status when the door does not let it through. */
  knock(code: string | null, o: JoinOptions = {}): Promise<Player | number> {
    return new Promise((resolve, reject) => {
      const protocols = o.protocols ?? [TOWN_SUBPROTOCOL, ...(code === null ? [] : [INVITE_SUBPROTOCOL_PREFIX + code]), ...(o.window ? [WINDOW_SUBPROTOCOL_PREFIX + o.window] : [])];
      const ws = new WebSocket(new URL('/ws', this.url).href.replace(/^http/, 'ws'), protocols, {
        headers: { 'cf-connecting-ip': o.address ?? newAddress(), ...(o.origin === null ? {} : { origin: o.origin ?? this.url.origin }) },
      });
      const p = new Player(ws);
      ws.on('open', () => resolve(p));
      ws.on('unexpected-response', (req, res) => {
        req.destroy(); // hang up: a line left open would be cut at the next restart with nobody listening
        resolve(res.statusCode ?? 0);
      });
      ws.on('error', reject);
    });
  }
  async open(code: string | null, o?: JoinOptions): Promise<Player> {
    const p = await this.knock(code, o);
    if (typeof p === 'number') throw new Error(`the door answered ${p}`);
    return p;
  }
  async join(code: string, o?: JoinOptions): Promise<Player> {
    return (await this.open(code, o)).hello();
  }
  /** The lines the street logged itself, newest last. */
  logged(): { event: string; [k: string]: unknown }[] {
    return this.server.getLogs().map((l) => {
      try {
        return JSON.parse(l.message) as { event: string };
      } catch {
        return { event: `not JSON: ${l.message}` };
      }
    });
  }
}
