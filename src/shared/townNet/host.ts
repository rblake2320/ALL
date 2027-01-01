/**
 * One town as a server runs it: who is connected, which room they walk in, what they may send and how often.
 *
 * PURE of any platform: no Node, no Cloudflare, no clock of its own. Both servers use this one class, so they cannot
 * drift apart: the Node server (server/townServer.ts) hands it `ws` sockets, the Cloudflare room
 * (cloud/street/src/street.ts) hands it Cloudflare's. What stays with each platform is only how a connection arrives
 * (which web site, which address, which invite).
 *
 * Every limit is enforced here and never trusted to the page. Nothing about a player is kept after they leave.
 */
import { parseClientMessage, TOWN_PROTOCOL_VERSION, type ByeReason, type ServerMsg } from './protocol';
import { addPlayer, createRoom, playerInfo, queueInput, removePlayer, ROOM_CAPACITY, roomIsFull, snapshotFor, stepRoom, SNAP_EVERY_TICKS, TOWN_TICK_HZ, type Room } from './room';
import type { RunReport } from './report';
import { townStreetArea, type WalkArea } from './street';
import { townClockAt } from './clock';

/** The part of a WebSocket the town needs. Both calls may throw when the other side is already gone. */
export interface HostSocket {
  send(text: string): void;
  close(code: number): void;
}

/** One connection. `tag` is the platform's own note about it (an address key, an invite id); it is never sent. */
export interface Conn<T> {
  readonly sock: HostSocket;
  readonly tag: T;
  readonly openedAt: number;
  room: Room | null;
  /** 0 until the hello is accepted. */
  playerId: number;
  /** Message allowance (token bucket). */
  tokens: number;
  tokensAt: number;
  lastMessageAt: number;
  /** Tick of the newest position report sent to this page, and of the newest one it says it has received. */
  sentTick: number;
  ackTick: number;
  /** The tick at which reports were first held back, 0 while they are not. */
  heldFrom: number;
  closed: boolean;
}

export interface HostOptions<T> {
  /** Rooms the town will open. Players beyond `maxRooms * ROOM_CAPACITY` are told it is full. */
  maxRooms?: number;
  /** Messages a connection may send per second before it is dropped. A walking page sends about ten. */
  maxMessagesPerSecond?: number;
  /** A connection that has sent nothing for this long is dropped. */
  idleMs?: number;
  /** A connection must say hello within this long. */
  helloMs?: number;
  /** Called after a player was let in and told so. */
  onWelcome?: (c: Conn<T>) => void;
  /** Called with each well-formed test-run report. */
  onReport?: (c: Conn<T>, run: number, d: RunReport) => void;
}

/** Running totals since the town started. A test run notes how much each one grew. */
export interface HostCounters {
  ticks: number;
  msgsIn: number;
  msgsOut: number;
  charsOut: number;
  /** Position reports not sent because the page had fallen behind. */
  held: number;
  /** Connections that ended, for any reason, and those the town itself ended. */
  ended: number;
  dropped: number;
  /** Messages or ticks that threw and were contained. */
  faults: number;
}

/** A page this many ticks of reports behind (ten seconds) is sent no more until it catches up... */
export const HOLD_TICKS = TOWN_TICK_HZ * 10;
/** ...and is dropped when it has not caught up this many ticks later (fifteen seconds). */
export const GIVE_UP_TICKS = TOWN_TICK_HZ * 15;
export const DEFAULT_MESSAGES_PER_SECOND = 45;
/** What a line held back while it stalled arrives at once: this many seconds' worth is let through. */
export const BURST_SECONDS = 4;

/** WebSocket close codes. The page reads the `bye` message, not these. */
const CODE: Partial<Record<ByeReason, number>> = { full: 1013, shutdown: 1001 };

export class TownHost<T> {
  readonly counters: HostCounters = { ticks: 0, msgsIn: 0, msgsOut: 0, charsOut: 0, held: 0, ended: 0, dropped: 0, faults: 0 };
  /** Why connections were ended or refused, by reason. */
  readonly rejected: Record<string, number> = {};
  private readonly area: WalkArea = townStreetArea();
  private readonly rooms: Room[] = [];
  private readonly conns = new Set<Conn<T>>();
  private readonly maxRooms: number;
  private readonly rate: number;
  private readonly idleMs: number;
  private readonly helloMs: number;

  /** `now` is real time in milliseconds (tests pass their own clock). */
  constructor(private readonly now: () => number, private readonly opts: HostOptions<T> = {}) {
    this.maxRooms = opts.maxRooms ?? 4;
    this.rate = opts.maxMessagesPerSecond ?? DEFAULT_MESSAGES_PER_SECOND;
    this.idleMs = opts.idleMs ?? 30_000;
    this.helloMs = opts.helloMs ?? 5_000;
  }

  get playerCount(): number {
    return this.rooms.reduce((n, r) => n + r.players.size, 0);
  }
  get roomCount(): number {
    return this.rooms.length;
  }
  /** Free places on the street the next arrival is put on; 0 when the town is full. */
  get nextFree(): number {
    const room = this.rooms.find((r) => !roomIsFull(r));
    if (room) return ROOM_CAPACITY - room.players.size;
    return this.rooms.length < this.maxRooms ? ROOM_CAPACITY : 0;
  }
  get connectionCount(): number {
    return this.conns.size;
  }
  /** Every open connection, oldest first. */
  connections(): Conn<T>[] {
    return [...this.conns];
  }
  /** Note a refusal that happened before there was a connection (wrong web site, too many from one address). */
  noteRefusal(why: string): void {
    this.rejected[why] = (this.rejected[why] ?? 0) + 1;
  }

  connect(sock: HostSocket, tag: T): Conn<T> {
    const t = this.now();
    const c: Conn<T> = { sock, tag, openedAt: t, room: null, playerId: 0, tokens: this.rate * BURST_SECONDS, tokensAt: t, lastMessageAt: t, sentTick: 0, ackTick: 0, heldFrom: 0, closed: false };
    this.conns.add(c);
    return c;
  }

  send(c: Conn<T>, msg: ServerMsg): void {
    if (c.closed) return;
    const text = JSON.stringify(msg);
    try {
      c.sock.send(text);
    } catch {
      return; // the other side is gone; its close event is on the way
    }
    this.counters.msgsOut += 1;
    this.counters.charsOut += text.length;
  }

  /** End a connection, telling the page why. */
  drop(c: Conn<T>, reason: ByeReason): void {
    if (c.closed) return;
    this.noteRefusal(reason);
    this.counters.dropped += 1;
    this.send(c, { t: 'bye', reason });
    try {
      c.sock.close(CODE[reason] ?? 1008);
    } catch {
      /* already gone */
    }
    this.gone(c);
  }

  /** The connection ended (the platform's close or error event, or `drop`). Safe to call twice. */
  gone(c: Conn<T>): void {
    c.closed = true;
    if (!this.conns.delete(c)) return;
    this.counters.ended += 1;
    const room = c.room;
    const id = c.playerId;
    c.room = null;
    c.playerId = 0;
    if (!room || !id) return;
    removePlayer(room, id);
    for (const o of this.conns) if (o.room === room) this.send(o, { t: 'leave', id });
    if (room.players.size === 0) {
      const i = this.rooms.indexOf(room);
      if (i >= 0) this.rooms.splice(i, 1);
    }
  }

  /** One message from a page. `text` is null for anything that was not a text frame. */
  message(c: Conn<T>, text: string | null): void {
    // a platform can deliver messages it had already buffered after the connection was dropped
    if (c.closed) return;
    try {
      this.read(c, text);
    } catch {
      // fault barrier: one connection's bad moment never takes the town down
      this.counters.faults += 1;
      this.drop(c, 'badMessage');
    }
  }

  private read(c: Conn<T>, text: string | null): void {
    this.counters.msgsIn += 1;
    const t = this.now();
    c.tokens = Math.min(this.rate * BURST_SECONDS, c.tokens + (Math.max(0, t - c.tokensAt) / 1000) * this.rate);
    c.tokensAt = t;
    if (c.tokens < 1) return this.drop(c, 'tooFast');
    c.tokens -= 1;
    c.lastMessageAt = t;
    const msg = text === null ? null : parseClientMessage(text);
    if (!msg) return this.drop(c, 'badMessage');
    if (msg.t === 'hello') return this.hello(c, msg.v, msg.name, msg.look);
    if (msg.t === 'rep') {
      if (!c.playerId) return this.drop(c, 'badMessage');
      return this.opts.onReport?.(c, msg.run, msg.d);
    }
    // a page cannot have received a report that was never sent to it
    if (msg.k > c.sentTick) return this.drop(c, 'badMessage');
    if (msg.k > c.ackTick) c.ackTick = msg.k;
    if (msg.t === 'ping') return this.send(c, { t: 'pong', c: msg.c });
    // walking before hello is a protocol error
    if (!c.room || !c.playerId) return this.drop(c, 'badMessage');
    queueInput(c.room, c.playerId, msg);
  }

  private hello(c: Conn<T>, v: number, name: number, look: Parameters<typeof addPlayer>[2]): void {
    if (c.playerId) return this.drop(c, 'badMessage'); // nobody changes who they are mid-visit
    if (v !== TOWN_PROTOCOL_VERSION) return this.drop(c, 'version');
    let room = this.rooms.find((r) => !roomIsFull(r));
    if (!room) {
      if (this.rooms.length >= this.maxRooms) return this.drop(c, 'full');
      room = createRoom(this.area);
      this.rooms.push(room);
    }
    const p = addPlayer(room, name, look);
    if (!p) return this.drop(c, 'full');
    c.room = room;
    c.playerId = p.id;
    c.sentTick = room.tick;
    c.ackTick = room.tick;
    const clock = townClockAt(this.now());
    this.send(c, { t: 'welcome', v: TOWN_PROTOCOL_VERSION, id: p.id, tickHz: TOWN_TICK_HZ, minute: clock.minute, day: clock.day, players: [...room.players.values()].map(playerInfo) });
    for (const o of this.conns) if (o !== c && o.room === room) this.send(o, { t: 'join', p: playerInfo(p) });
    this.opts.onWelcome?.(c);
  }

  /** Advance every room one tick, drop the silent, and send position reports when they are due. */
  tick(): void {
    this.counters.ticks += 1;
    const t = this.now();
    const minute = townClockAt(t).minute;
    for (const room of this.rooms) {
      try {
        stepRoom(room);
      } catch {
        this.counters.faults += 1;
      }
    }
    for (const c of [...this.conns]) {
      if (c.closed) continue;
      if ((!c.playerId && t - c.openedAt > this.helloMs) || t - c.lastMessageAt > this.idleMs) {
        this.drop(c, 'idle');
        continue;
      }
      if (!c.room || c.room.tick % SNAP_EVERY_TICKS !== 0) continue;
      if (c.sentTick - c.ackTick > HOLD_TICKS) {
        if (c.heldFrom === 0) c.heldFrom = c.room.tick;
        if (c.room.tick - c.heldFrom > GIVE_UP_TICKS) this.drop(c, 'slow');
        else this.counters.held += 1;
        continue;
      }
      c.heldFrom = 0;
      const snap = snapshotFor(c.room, c.playerId, minute);
      if (!snap) continue;
      c.sentTick = snap.k;
      this.send(c, snap);
    }
  }

  /** Tell everybody why, and end every connection. */
  dropAll(reason: ByeReason): void {
    for (const c of [...this.conns]) this.drop(c, reason);
  }
}

/**
 * When the next tick is due. A timer that fires late is caught up by running up to `maxCatchUp` ticks at once; time
 * lost beyond that is given up, so a server that was asleep does not race.
 */
export class TickClock {
  private next: number;
  private lastAt: number;
  private gap = 0;
  readonly stepMs: number;

  constructor(nowMs: number, hz = TOWN_TICK_HZ, private readonly maxCatchUp = 5) {
    this.stepMs = 1000 / hz;
    this.next = nowMs + this.stepMs;
    this.lastAt = nowMs;
  }

  /** How many ticks to run now (0 when it is too early). */
  due(nowMs: number): number {
    // a clock that was set back would otherwise stop the town until it had caught up again
    if (this.next - nowMs > this.stepMs + 1) {
      this.next = nowMs + this.stepMs;
      this.lastAt = nowMs;
      return 1;
    }
    let n = 0;
    while (nowMs >= this.next && n < this.maxCatchUp) {
      this.next += this.stepMs;
      n += 1;
    }
    if (n === 0) return 0;
    if (nowMs >= this.next) this.next = nowMs + this.stepMs;
    this.gap = Math.max(this.gap, nowMs - this.lastAt);
    this.lastAt = nowMs;
    return n;
  }

  /** Milliseconds until the next tick is due, never more than one tick. */
  wait(nowMs: number): number {
    return Math.min(this.stepMs, Math.max(0, this.next - nowMs));
  }

  /** The longest time between two runs of ticks since this was last asked. */
  takeLongestGap(): number {
    const g = this.gap;
    this.gap = 0;
    return g;
  }
}
