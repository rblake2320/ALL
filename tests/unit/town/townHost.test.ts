/**
 * The town host both servers run (src/shared/townNet/host.ts), driven without a network and on a clock the test owns:
 * connections that fall behind, broken sockets, faults, and the tick clock. The limits a page can break over a real
 * connection are in townServer.test.ts; the same host on Cloudflare's own runtime is tested in cloud/street/test.
 */
import { describe, expect, it } from 'vitest';
import { defaultAppearance } from '../../../src/shared/appearance';
import { lookOf, parseServerMessage, TOWN_PROTOCOL_VERSION, type ServerMsg, type SnapMsg } from '../../../src/shared/townNet/protocol';
import { BURST_SECONDS, DEFAULT_MESSAGES_PER_SECOND, GIVE_UP_TICKS, HOLD_TICKS, TickClock, TownHost, type Conn, type HostOptions } from '../../../src/shared/townNet/host';
import { ROOM_CAPACITY, SNAP_EVERY_TICKS, TOWN_TICK_HZ } from '../../../src/shared/townNet/room';
import { PAGE_FIELDS } from '../../../src/shared/townNet/report';

const LOOK = lookOf(defaultAppearance());
const HELLO = JSON.stringify({ t: 'hello', v: TOWN_PROTOCOL_VERSION, name: 0, look: LOOK });
const TICK_MS = 1000 / TOWN_TICK_HZ;

function setup(opts: HostOptions<string> = {}) {
  const time = { now: Date.UTC(2026, 11, 24) };
  const town = new TownHost<string>(() => time.now, opts);
  const join = (tag = 'x') => {
    const got: ServerMsg[] = [];
    const sock = { code: 0, broken: false, send: (t: string) => { if (sock.broken) throw new Error('gone'); got.push(parseServerMessage(t)!); }, close: (code: number) => { sock.code = code; } };
    const c = town.connect(sock, tag);
    town.message(c, HELLO);
    return { c, got, sock, snaps: () => got.filter((m): m is SnapMsg => m.t === 'snap'), bye: () => got.find((m) => m.t === 'bye') };
  };
  const run = (ticks: number, each?: (i: number) => void) => {
    for (let i = 1; i <= ticks; i++) {
      time.now += TICK_MS;
      each?.(i);
      town.tick();
    }
  };
  const ping = (c: Conn<string>, k: number) => town.message(c, JSON.stringify({ t: 'ping', c: 1, k }));
  return { town, time, join, run, ping };
}

describe('a connection that falls behind is held back, then let go, and never slows anybody else', () => {
  it('a page that keeps up is never held back, however long it stays', () => {
    const { town, join, run, ping } = setup();
    const a = join();
    run(TOWN_TICK_HZ * 60, (i) => i % (TOWN_TICK_HZ * 4) === 0 && ping(a.c, a.snaps().at(-1)!.k));
    expect(town.counters.held).toBe(0);
    expect(a.snaps().length).toBe((TOWN_TICK_HZ * 60) / SNAP_EVERY_TICKS);
  });

  it('a page that says it has received nothing for ten seconds is sent no more reports, and is ended after fifteen more', () => {
    const { town, join, run, ping } = setup();
    const slow = join('slow');
    const other = join('other');
    // both talk (so neither is idle); `slow` never confirms a report
    const talk = (i: number) => {
      if (i % (TOWN_TICK_HZ * 4) !== 0) return;
      if (!slow.c.closed) ping(slow.c, 0);
      ping(other.c, other.snaps().at(-1)!.k);
    };
    run(HOLD_TICKS + 40, talk);
    const heldAt = slow.snaps().length;
    expect(heldAt).toBe(HOLD_TICKS / SNAP_EVERY_TICKS + 1);
    run(GIVE_UP_TICKS - 60, talk);
    expect(slow.snaps().length).toBe(heldAt);
    expect(slow.c.closed).toBe(false);
    run(60, talk);
    expect(slow.bye()).toEqual({ t: 'bye', reason: 'slow' });
    expect(slow.sock.code).toBe(1008);
    // the other page got every single report
    expect(other.snaps().length).toBe((HOLD_TICKS + 40 + GIVE_UP_TICKS) / SNAP_EVERY_TICKS);
    expect(other.got.at(-1)?.t === 'leave' || other.got.some((m) => m.t === 'leave' && m.id === 1)).toBe(true);
    expect(town.playerCount).toBe(1);
  });

  it('a page that catches up while held back gets reports again', () => {
    const { join, run, ping } = setup();
    const a = join();
    run(HOLD_TICKS + 200, (i) => i % 120 === 0 && ping(a.c, 0));
    const newest = a.snaps().at(-1)!.k;
    const before = a.snaps().length;
    ping(a.c, newest);
    run(20);
    expect(a.snaps().length).toBe(before + 20 / SNAP_EVERY_TICKS);
    expect(a.c.closed).toBe(false);
  });

  it('a page that claims a report it was never sent is ended: it cannot pretend to keep up', () => {
    const { join, run, ping } = setup();
    const a = join();
    run(10);
    ping(a.c, a.snaps().at(-1)!.k + 1);
    expect(a.bye()).toEqual({ t: 'bye', reason: 'badMessage' });
  });
});

describe('one broken connection never takes the town down', () => {
  it('a socket that throws on every send leaves the others untouched, and leaves no ghost when it closes', () => {
    const { town, join, run } = setup();
    const broken = join();
    const fine = join();
    broken.sock.broken = true;
    run(20);
    expect(fine.snaps().length).toBe(10);
    town.gone(broken.c);
    town.gone(broken.c); // twice: close and error events can both arrive
    expect(town.playerCount).toBe(1);
    expect(town.counters.ended).toBe(1);
    expect(fine.got.filter((m) => m.t === 'leave')).toHaveLength(1);
  });

  it('a fault while reading a message ends that connection only and is counted', () => {
    const { town, join } = setup({ onReport: () => { throw new Error('boom'); } });
    const a = join();
    const b = join();
    town.message(a.c, JSON.stringify({ t: 'rep', run: 1, d: PAGE_FIELDS.map(() => 1) }));
    expect(a.c.closed).toBe(true);
    expect(town.counters.faults).toBe(1);
    expect(b.c.closed).toBe(false);
    expect(town.playerCount).toBe(1);
  });

  it('a line that stalls for ten seconds while its player walks delivers everything at once: they stay', () => {
    // what a walking page sends in that time with a test run on: ten step messages and one keep-alive a second, a report
    const { town, join, run } = setup();
    const a = join();
    run(TOWN_TICK_HZ * 10);
    let seq = 1;
    for (let s = 0; s < 10; s++) {
      for (let n = 0; n < 10; n++, seq += 3) town.message(a.c, JSON.stringify({ t: 'in', seq, k: 0, m: [[1000, 0], [1000, 0], [1000, 0]] }));
      town.message(a.c, '{"t":"ping","c":1,"k":0}');
    }
    town.message(a.c, JSON.stringify({ t: 'rep', run: 1, d: PAGE_FIELDS.map(() => 0) }));
    expect([a.bye(), a.c.closed, town.counters.faults]).toEqual([undefined, false, 0]);
    // and the next one is no shock either, once the line has flowed for a while
    run(TOWN_TICK_HZ * 10);
    for (let n = 0; n < 100; n++, seq += 3) town.message(a.c, JSON.stringify({ t: 'in', seq, k: 0, m: [[0, 1000], [0, 1000], [0, 1000]] }));
    expect(a.c.closed).toBe(false);
  });
  it('control: more than any stall can hold back is a flood, and over time only the steady pace is let through', () => {
    const { town, join, run, ping } = setup();
    const flood = join();
    const most = DEFAULT_MESSAGES_PER_SECOND * BURST_SECONDS;
    for (let n = 1; n < most; n++) ping(flood.c, 0); // the hello was the first one
    expect(flood.c.closed).toBe(false);
    ping(flood.c, 0);
    expect(flood.bye()).toEqual({ t: 'bye', reason: 'tooFast' });
    const fast = join();
    run(TOWN_TICK_HZ * 30, () => {
      if (!fast.c.closed) for (let n = 0; n < 2; n++) ping(fast.c, 0); // 60 a second
    });
    expect(fast.bye()).toEqual({ t: 'bye', reason: 'tooFast' });
  });

  it('messages delivered after a connection was ended are ignored', () => {
    const { town, join } = setup();
    const a = join();
    town.drop(a.c, 'closed');
    town.message(a.c, HELLO);
    town.message(a.c, 'garbage');
    expect(town.playerCount).toBe(0);
    expect(a.got.filter((m) => m.t === 'bye')).toHaveLength(1);
  });

  it('a clock that jumps back never empties a page\'s message allowance', () => {
    const { town, time, join, ping } = setup({ maxMessagesPerSecond: 10 });
    const a = join();
    time.now -= 3_600_000;
    for (let i = 0; i < 8; i++) ping(a.c, 0);
    expect(a.c.closed).toBe(false);
    expect(town.counters.dropped).toBe(0);
  });
});

describe('reports and hooks', () => {
  it('only a player on the street can report, and only a well-formed report gets through', () => {
    const seen: number[][] = [];
    const { town, join } = setup({ onReport: (_c, run, d) => seen.push([run, ...d]) });
    const a = join();
    const good = PAGE_FIELDS.map((f, i) => Math.min(i, f.max));
    town.message(a.c, JSON.stringify({ t: 'rep', run: 4, d: good }));
    expect(seen).toEqual([[4, ...good]]);
    for (const d of [good.slice(1), [...good, 1], good.map(String), good.map((n) => n + 0.5), good.map(() => -1), 'text', null]) {
      const x = join();
      town.message(x.c, JSON.stringify({ t: 'rep', run: 4, d }));
      expect(x.bye(), JSON.stringify(d)).toEqual({ t: 'bye', reason: 'badMessage' });
    }
    expect(seen).toHaveLength(1);
  });

  it('a new player is announced to the hook once, after being told they are in', () => {
    const order: string[] = [];
    const { join } = setup({ onWelcome: (c) => order.push(`${c.tag}:${c.playerId}`) });
    join('a');
    join('b');
    expect(order).toEqual(['a:1', 'b:2']);
  });

  it('one room only: the next player is told the street is full, and gets in when somebody leaves', () => {
    const { town, join } = setup({ maxRooms: 1 });
    const all = Array.from({ length: ROOM_CAPACITY }, () => join());
    const extra = join();
    expect(extra.bye()).toEqual({ t: 'bye', reason: 'full' });
    expect(extra.sock.code).toBe(1013);
    town.gone(all[5].c);
    expect(join().c.playerId).toBeGreaterThan(0);
    expect(town.playerCount).toBe(ROOM_CAPACITY);
  });

  it('says how many places are free where the next one goes: the street filling up, a new one, or none', () => {
    const { town, join } = setup({ maxRooms: 2 });
    expect(town.nextFree).toBe(ROOM_CAPACITY);
    const first = Array.from({ length: ROOM_CAPACITY - 1 }, () => join());
    expect(town.nextFree).toBe(1);
    join();
    expect(town.nextFree).toBe(ROOM_CAPACITY);
    for (let i = 0; i < ROOM_CAPACITY; i++) join();
    expect(town.nextFree).toBe(0);
    town.gone(first[0].c);
    expect(town.nextFree).toBe(1);
  });
});

describe('the tick clock keeps the pace', () => {
  it('a timer that is late or early by a random amount still gives 30 ticks a second', () => {
    let now = 1000;
    const clock = new TickClock(now);
    let seed = 3;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
    let ticks = 0;
    while (now < 61_000) {
      now += clock.wait(now) + rnd() * 25;
      ticks += clock.due(now);
    }
    expect(Math.abs(ticks - 60 * TOWN_TICK_HZ)).toBeLessThanOrEqual(1);
  });
  it('control: a plain timer with the same lateness falls behind', () => {
    let now = 0;
    let seed = 3;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
    let ticks = 0;
    while (now < 60_000) {
      now += TICK_MS + rnd() * 25;
      ticks += 1;
    }
    expect(ticks).toBeLessThan(60 * TOWN_TICK_HZ * 0.8);
  });
  it('after a long sleep it does not race: at most five ticks at once, then the normal pace', () => {
    const clock = new TickClock(0);
    expect(clock.due(60_000)).toBe(5);
    expect(clock.due(60_001)).toBe(0);
    expect(clock.wait(60_001)).toBeGreaterThan(30);
    expect(clock.due(60_034)).toBe(1);
    expect(clock.takeLongestGap()).toBe(60_000);
    expect(clock.takeLongestGap()).toBe(0);
  });
  it('a machine whose clock is set back an hour goes on at the same pace instead of standing still for an hour', () => {
    const clock = new TickClock(3_600_000);
    let ticks = 0;
    for (let now = 0; now < 1000; now += Math.max(1, Math.ceil(clock.wait(now)))) ticks += clock.due(now);
    expect(ticks).toBeGreaterThanOrEqual(TOWN_TICK_HZ - 2);
    expect(ticks).toBeLessThanOrEqual(TOWN_TICK_HZ + 1);
  });
  it('asked again at the very moment it was made, it is too early for a tick', () => {
    for (const at of [0, 1000.1, 86_400_000.7, 1.7e12 + 0.3]) expect(new TickClock(at).due(at), String(at)).toBe(0);
  });
});
