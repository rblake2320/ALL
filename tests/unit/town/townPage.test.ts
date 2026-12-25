/**
 * The page side of the shared street without a browser: when it connects again and when it stops, what it tells the
 * player, what it measures, where it keeps the invite, and the walker for unattended screens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultAppearance } from '../../../src/shared/appearance';
import { BYE_REASONS, lookOf, parseClientMessage, TOWN_PROTOCOL_VERSION, type ByeReason, type ClientMsg, type ServerMsg } from '../../../src/shared/townNet/protocol';
import { PAGE_FIELDS, pageValue, parseReport, REPORT_EVERY_MS, type PageField } from '../../../src/shared/townNet/report';
import { stepWalkDir, TOWN_TICK_HZ, WALK_SPEED, type Walker } from '../../../src/shared/townNet/room';
import { canStand, spawnPoint, townStreetArea } from '../../../src/shared/townNet/street';
import { toStepDir } from '../../../src/shared/townNet/client';
import { newCodeId, INVITE, randomCode } from '../../../src/shared/townNet/seal';
import { ANSWER_MS, AWAY_AFTER_MS, connectToTown, retryWait, SILENT_MS, type TownHooks, type TownStatus } from '../../../src/town/connection';
import { MANY_TRIES, statusView } from '../../../src/town/status';
import { RunMeter, SLOW_FRAME_MS, type PageFacts } from '../../../src/town/meter';
import { AutoWalk } from '../../../src/town/autowalk';
import { forgetInvite, takeInvite, type InvitePlace } from '../../../src/town/invite';

const area = townStreetArea();
const LOOK = lookOf(defaultAppearance());

class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: ClientMsg[] = [];
  /** A street that has gone silent: it neither answers nor closes. */
  silent = false;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly url: string, readonly protocols?: string[]) {
    FakeSocket.all.push(this);
  }
  send(t: string): void {
    if (this.readyState !== 1) throw new Error('not open');
    const m = parseClientMessage(t);
    if (!m) throw new Error(`the page sent something the server refuses: ${t}`);
    this.sent.push(m);
    if (m.t === 'ping' && !this.silent) setTimeout(() => this.readyState === 1 && !this.silent && this.say({ t: 'pong', c: m.c }), 20);
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    setTimeout(() => this.onclose?.(), 0); // browsers report a close later, never at once
  }
  // what the server does
  accept(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  say(m: ServerMsg): void {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  welcome(id = 1): void {
    this.say({ t: 'welcome', v: TOWN_PROTOCOL_VERSION, id, tickHz: 30, minute: 0, day: 0, players: [{ id, name: 0, look: LOOK, x: 100, z: 35, f: 0 }] });
  }
  drop(): void {
    this.readyState = 3;
    this.onclose?.();
  }
  bye(reason: ByeReason): void {
    this.say({ t: 'bye', reason });
    this.drop();
  }
  /** A goodbye whose close never arrives. */
  byeOnly(reason: ByeReason): void {
    this.silent = true;
    this.say({ t: 'bye', reason });
  }
}
const last = (): FakeSocket => FakeSocket.all.at(-1)!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.spyOn(Math, 'random').mockReturnValue(0.5); // the spread of the waits, in the middle
  FakeSocket.all = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const connect = (hooks: Partial<TownHooks> = {}) => connectToTown('wss://street.example/ws', area, { name: 0, look: LOOK }, { onChange: () => {}, ...hooks }, ['street.v2', 'invite.x']);
const join = (): void => {
  last().accept();
  last().welcome();
};

describe('connecting again, and knowing when not to', () => {
  it('offers its protocols, says hello, and is in town after the welcome', () => {
    const c = connect();
    expect(last().protocols).toEqual(['street.v2', 'invite.x']);
    expect(c.status()).toEqual({ kind: 'connecting' });
    join();
    expect(last().sent[0]).toMatchObject({ t: 'hello', v: TOWN_PROTOCOL_VERSION });
    expect(c.status()).toEqual({ kind: 'inTown' });
  });

  for (const reason of ['version', 'badMessage', 'invite', 'replaced'] as const) {
    it(`"${reason}" ends it: no second connection, however long the page stays open`, () => {
      const c = connect();
      last().accept();
      last().bye(reason);
      vi.advanceTimersByTime(3_600_000);
      expect(c.status()).toEqual({ kind: 'stopped', reason });
      expect(FakeSocket.all).toHaveLength(1);
    });
  }

  it('"tooFast" is not the end: a line that stalled sends everything at once, and the player did nothing wrong', () => {
    const c = connect();
    join();
    vi.advanceTimersByTime(20_000);
    last().bye('tooFast');
    expect(c.status()).toMatchObject({ kind: 'retrying', tries: 1, reason: 'tooFast' });
    vi.advanceTimersByTime(1500);
    expect(FakeSocket.all).toHaveLength(2);
    join();
    expect(c.status()).toEqual({ kind: 'inTown' });
  });

  it('an invite that was switched off can be tried again by the person, and works once it is on again', () => {
    const c = connect();
    join();
    last().bye('invite');
    expect(c.status()).toEqual({ kind: 'stopped', reason: 'invite' });
    c.comeBack();
    last().accept();
    last().bye('invite'); // still off
    vi.advanceTimersByTime(3_600_000);
    expect([c.status(), FakeSocket.all.length]).toEqual([{ kind: 'stopped', reason: 'invite' }, 2]);
    c.comeBack();
    join();
    expect(c.status()).toEqual({ kind: 'inTown' });
  });
  it('control: where trying again cannot help, asking to come back does nothing', () => {
    for (const reason of ['version', 'badMessage'] as const) {
      FakeSocket.all = [];
      const c = connect();
      last().accept();
      last().bye(reason);
      c.comeBack();
      expect([c.status(), FakeSocket.all.length]).toEqual([{ kind: 'stopped', reason }, 1]);
    }
  });

  it('a street that does not answer is asked again after 1, 2, 4, 8, 16, then every 30 seconds', () => {
    connect();
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      const from = performance.now();
      const n = FakeSocket.all.length;
      last().drop();
      while (FakeSocket.all.length === n) vi.advanceTimersByTime(100);
      waits.push(Math.round((performance.now() - from) / 1000));
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30, 30]);
  });

  it('the waits are spread by 15 in 100 either way, so a crowd does not come back in the same moment', () => {
    for (const [r, want] of [[0, 850], [0.9999, 1150]] as const) {
      vi.mocked(Math.random).mockReturnValue(r);
      FakeSocket.all = [];
      const c = connect();
      last().drop();
      const s = c.status() as Extract<TownStatus, { kind: 'retrying' }>;
      expect(Math.abs(s.at - performance.now() - want)).toBeLessThan(2);
      c.close();
    }
  });

  it('a street that lets people in and drops them at once is not hammered every second', () => {
    connect();
    const from = performance.now();
    while (performance.now() - from < 60_000) {
      const n = FakeSocket.all.length;
      join();
      last().bye('shutdown');
      while (FakeSocket.all.length === n) vi.advanceTimersByTime(100);
    }
    expect(FakeSocket.all.length).toBeLessThanOrEqual(8);
  });

  it('control: after a good long visit the first new try comes after one second again', () => {
    connect();
    for (let i = 0; i < 4; i++) {
      const tried = FakeSocket.all.length;
      last().drop();
      while (FakeSocket.all.length === tried) vi.advanceTimersByTime(100);
    }
    join();
    vi.advanceTimersByTime(20_000);
    const n = FakeSocket.all.length;
    last().drop();
    vi.advanceTimersByTime(1100);
    expect(FakeSocket.all.length).toBe(n + 1);
  });

  it('a full street is asked no sooner than every 15 seconds, a closed one every minute', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map((t) => retryWait(t, 'full'))).toEqual([15, 15, 15, 15, 16, 30, 30]);
    expect([1, 2, 20].map((t) => retryWait(t, 'closed'))).toEqual([60, 60, 60]);
    expect([0, 1, 1000].map((t) => retryWait(t, null))).toEqual([1, 1, 30]);
  });

  it('a page in the background leaves after a minute, stays away, and is back the moment it is looked at', () => {
    const c = connect();
    join();
    const first = last();
    c.setHidden(true);
    vi.advanceTimersByTime(AWAY_AFTER_MS - 1);
    expect(c.status().kind).toBe('inTown');
    vi.advanceTimersByTime(1);
    expect(c.status()).toEqual({ kind: 'away', why: 'hidden' });
    expect(first.readyState).toBe(3);
    vi.advanceTimersByTime(3_600_000);
    expect(FakeSocket.all).toHaveLength(1);
    c.setHidden(false);
    expect(FakeSocket.all).toHaveLength(2);
    join();
    expect(c.status().kind).toBe('inTown');
  });

  it('a short look at another tab changes nothing', () => {
    const c = connect();
    join();
    c.setHidden(true);
    vi.advanceTimersByTime(30_000);
    c.setHidden(false);
    vi.advanceTimersByTime(300_000);
    expect(c.status().kind).toBe('inTown');
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('a page that was waiting to try again also goes away in the background', () => {
    const c = connect();
    last().bye('closed');
    c.setHidden(true);
    vi.advanceTimersByTime(3_600_000);
    expect(c.status().kind).toBe('away');
    expect(FakeSocket.all.length).toBeLessThanOrEqual(2);
  });

  it('leaving because nobody plays waits for somebody, not for the tab', () => {
    const c = connect();
    join();
    c.leave();
    expect(c.status()).toEqual({ kind: 'away', why: 'still' });
    c.setHidden(true);
    c.setHidden(false);
    expect(FakeSocket.all).toHaveLength(1);
    c.comeBack();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('taken over by another window, it comes back only when asked', () => {
    const c = connect();
    join();
    last().bye('replaced');
    c.setHidden(true);
    vi.advanceTimersByTime(AWAY_AFTER_MS * 2);
    c.setHidden(false);
    expect(c.status()).toEqual({ kind: 'stopped', reason: 'replaced' });
    c.comeBack();
    join();
    expect(c.status().kind).toBe('inTown');
  });

  it('asking to come back does nothing while in town', () => {
    const c = connect();
    join();
    c.comeBack();
    expect([c.status().kind, FakeSocket.all.length]).toEqual(['inTown', 1]);
  });

  it('late events of an old connection never disturb the new one', () => {
    const c = connect();
    join();
    const old = last();
    c.leave();
    c.comeBack();
    join();
    old.onclose?.();
    old.say({ t: 'bye', reason: 'invite' });
    old.say({ t: 'leave', id: 1 });
    vi.advanceTimersByTime(10_000);
    expect(c.status().kind).toBe('inTown');
    expect(c.core.joined).toBe(true);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it('the goodbye alone is enough: it does not wait for a close that may never come', () => {
    const c = connect();
    last().accept();
    last().byeOnly('invite');
    expect(c.status()).toEqual({ kind: 'stopped', reason: 'invite' });
    expect(last().readyState).toBe(3); // and it closes its own side
    const d = connect();
    last().accept();
    last().byeOnly('full');
    expect(d.status()).toMatchObject({ kind: 'retrying', reason: 'full' });
  });

  it('a street that does not answer, or takes the call and never lets the page in, is given up within 15 seconds and tried again', () => {
    for (const how of ['no answer', 'silent', 'pongs only'] as const) {
      FakeSocket.all = [];
      const c = connect();
      if (how !== 'no answer') last().accept();
      last().silent = how === 'silent';
      const from = performance.now();
      while (c.status().kind === 'connecting') vi.advanceTimersByTime(100);
      expect(performance.now() - from, how).toBeLessThanOrEqual(ANSWER_MS + 100);
      expect(c.status(), how).toMatchObject({ kind: 'retrying', tries: 1, reason: null });
      vi.advanceTimersByTime(1100);
      expect(FakeSocket.all, how).toHaveLength(2);
      c.close();
    }
  });

  it('a line that went dead without a word is noticed within 16 seconds; control: one ping answer a while keeps it', () => {
    const c = connect();
    join();
    vi.advanceTimersByTime(600_000);
    expect(FakeSocket.all).toHaveLength(1);
    last().silent = true;
    const from = performance.now();
    while (c.status().kind === 'inTown') vi.advanceTimersByTime(100);
    expect(performance.now() - from).toBeGreaterThan(SILENT_MS - 4000);
    expect(performance.now() - from).toBeLessThan(16_000);
    vi.advanceTimersByTime(1100);
    expect(FakeSocket.all).toHaveLength(2);
    join();
    expect(c.status().kind).toBe('inTown');
  });

  it('after a laptop slept for an hour the answers on their way in are waited for; a dead line is not', () => {
    for (const dead of [false, true]) {
      FakeSocket.all = [];
      const c = connect();
      join();
      vi.advanceTimersByTime(20_000);
      const clock = performance.now.bind(performance);
      const ahead = vi.spyOn(performance, 'now').mockImplementation(() => clock() + 3_600_000); // the timers stood still meanwhile
      last().silent = dead;
      vi.advanceTimersByTime(20_000);
      expect(FakeSocket.all.length, dead ? 'dead' : 'alive').toBe(dead ? 2 : 1);
      ahead.mockRestore();
      c.close();
    }
  });

  it('closed for good, it opens nothing any more', () => {
    const c = connect();
    last().drop();
    c.close();
    vi.advanceTimersByTime(3_600_000);
    expect(FakeSocket.all).toHaveLength(1);
  });
});

describe('keep-alive, delay and test runs', () => {
  it('a page that stands still says so every 4 seconds, well inside the 30 the server allows', () => {
    connect();
    join();
    vi.advanceTimersByTime(60_000);
    expect(last().sent.filter((m) => m.t === 'ping')).toHaveLength(16);
  });
  it('during a test run it measures the delay every second, and stops when the run stops or the connection is lost', () => {
    const runs: [number, number][] = [];
    const delays: number[] = [];
    connect({ onRun: (r, s) => runs.push([r, s]), onDelay: (ms) => delays.push(ms) });
    join();
    last().say({ t: 'run', run: 7, spot: 2 });
    last().say({ t: 'run', run: 7, spot: 2 });
    expect(runs).toEqual([[7, 2]]);
    const before = last().sent.length;
    vi.advanceTimersByTime(9990);
    expect(last().sent.length - before).toBe(9);
    expect(delays).toHaveLength(11); // the first one on joining, one as the run began
    for (const d of delays) expect(d).toBeCloseTo(20, 0);
    delays.length = 0;
    last().silent = true;
    vi.advanceTimersByTime(10);
    const ping = last().sent.at(-1) as Extract<ClientMsg, { t: 'ping' }>;
    vi.advanceTimersByTime(42);
    last().say({ t: 'pong', c: ping.c });
    last().say({ t: 'pong', c: ping.c }); // twice, or never asked for: not a measurement
    last().say({ t: 'pong', c: 123456 });
    expect(delays).toHaveLength(1);
    expect(delays[0]).toBeCloseTo(42, 0);
    last().drop();
    expect(runs).toEqual([[7, 2], [0, 0]]);
  });
  it('tells the server which position report it has, so the server knows who has fallen behind', () => {
    const c = connect();
    join();
    last().say({ t: 'snap', k: 90, a: 0, minute: 0, you: [100, 35], p: [] });
    vi.advanceTimersByTime(4000);
    expect(last().sent.at(-1)).toMatchObject({ t: 'ping', k: 90 });
    for (let i = 0; i < 4; i++) c.step(1, 0);
    expect(last().sent.at(-1)).toMatchObject({ t: 'in', seq: 1, k: 90 });
    c.stop();
    expect(last().sent.at(-1)).toMatchObject({ t: 'in', seq: 4, k: 90 });
    const n = last().sent.length;
    c.stop();
    expect(last().sent.length).toBe(n);
  });
  it('nothing is sent on a connection that is not open', () => {
    const c = connect();
    expect(() => {
      c.step(1, 0);
      c.stop();
      c.report(1, PAGE_FIELDS.map(() => 0));
    }).not.toThrow();
  });
});

describe('the player is always told what happened', () => {
  const at = 10_000;
  it('every ending has its own words, and a button when there is something to do', () => {
    const texts = BYE_REASONS.map((reason) => statusView({ kind: 'stopped', reason }, 0, 0));
    for (const v of texts) expect(v.actions.length).toBeGreaterThan(0);
    const buttons = (reason: ByeReason | 'badServer'): string[] => statusView({ kind: 'stopped', reason }, 0, 0).actions.map((a) => a.id);
    expect(buttons('invite')).toEqual(['back', 'forget']);
    expect(buttons('replaced')).toEqual(['back']);
    expect(buttons('version')).toEqual(['reload']);
    expect(buttons('badServer')).toEqual(['reload']);
  });
  it('counts down to the next try, and never below nothing', () => {
    const s: TownStatus = { kind: 'retrying', at, tries: 1, reason: null };
    expect(statusView(s, 0, 0).again).toBe('Trying again in 10 s.');
    expect(statusView(s, 0, 9_100).again).toBe('Trying again in 1 s.');
    expect(statusView(s, 0, 99_999).again).toBe('Trying again now.');
  });
  it('the part that screen readers read out does not change while it counts down', () => {
    const s: TownStatus = { kind: 'retrying', at, tries: 1, reason: 'full' };
    expect(statusView(s, 0, 0).text).toBe(statusView(s, 0, 5000).text);
  });
  it('tells full, closed and slow apart, and says so when the street seems to be down', () => {
    const say = (reason: ByeReason | null, tries = 1): string => statusView({ kind: 'retrying', at, tries, reason }, 0, 0).text;
    expect(new Set([say('full'), say('closed'), say('slow'), say(null), say(null, MANY_TRIES)]).size).toBe(5);
    expect(say(null, MANY_TRIES)).toMatch(/down/);
  });
  it('one zombie is told they are alone, more are counted', () => {
    expect(statusView({ kind: 'inTown' }, 1, 0).text).toMatch(/only one/);
    expect(statusView({ kind: 'inTown' }, 5, 0).text).toBe('5 zombies on the street.');
  });
});

describe('the meter', () => {
  const facts = (over: Partial<PageFacts> = {}): PageFacts => ({ pullsTotal: 0, stepsTotal: 0, biggestPullTiles: 0, memMb: 100, kpx: 900, chip: 'used', level: 3, zombies: 4, ...over });
  const get = (d: number[], id: PageField): number => pageValue(d, id);

  it('ten seconds at 60 pictures a second with one stall', () => {
    const m = new RunMeter();
    m.restart(0, facts());
    let t = 0;
    for (; t < 5000; t += 1000 / 60) m.frame(t);
    t += 400;
    for (; t < 10_000; t += 1000 / 60) m.frame(t);
    const d = m.take(10_000, facts());
    expect(parseReport(d)).toEqual(d);
    expect(get(d, 'ms')).toBe(10_000);
    expect(get(d, 'frames')).toBeGreaterThan(570);
    expect(get(d, 'frameP95')).toBe(17);
    expect(get(d, 'slowFrames')).toBe(1);
    expect(get(d, 'frameMax')).toBeGreaterThanOrEqual(400);
    expect(SLOW_FRAME_MS).toBe(50);
  });
  it('says whether a graphics chip draws the pictures, and when the browser does not say, that', () => {
    const m = new RunMeter();
    expect((['used', 'none', 'unknown'] as const).map((chip) => get(m.take(10_000, facts({ chip })), 'noGpu'))).toEqual([0, 1, 2]);
  });
  it('delay, updates, data and pulls, each for its own window only', () => {
    const m = new RunMeter();
    m.connected();
    m.restart(0, facts({ pullsTotal: 5, stepsTotal: 1000 }));
    for (const ms of [30, 50, 40, 900]) m.delay(ms);
    for (let t = 67; t <= 1005; t += 67) m.update(t);
    m.received(20_480);
    const d = m.take(1005, facts({ pullsTotal: 7, stepsTotal: 1060, biggestPullTiles: 0.42 }));
    expect([get(d, 'delay'), get(d, 'delayMax'), get(d, 'updates'), get(d, 'gapMax'), get(d, 'kb'), get(d, 'pulls'), get(d, 'pullCm'), get(d, 'steps'), get(d, 'connects')]).toEqual([45, 900, 15, 67, 20, 2, 42, 60, 1]);
    m.update(1072);
    const e = m.take(1072, facts({ pullsTotal: 7, stepsTotal: 1060 }));
    expect([get(e, 'delay'), get(e, 'delayMax'), get(e, 'updates'), get(e, 'kb'), get(e, 'pulls'), get(e, 'steps'), get(e, 'connects')]).toEqual([0, 0, 1, 0, 0, 0, 1]);
  });
  it('a lost connection shows as a long wait, also while it is still lost', () => {
    const m = new RunMeter();
    m.restart(0, facts());
    m.update(100);
    expect(get(m.take(5100, facts()), 'gapMax')).toBe(5000);
    m.update(8100);
    expect(get(m.take(8200, facts()), 'gapMax')).toBe(8000);
  });
  it('time in the background is neither a slow picture nor a wait, and is reported as what it is', () => {
    const m = new RunMeter();
    m.restart(0, facts());
    for (let t = 0; t <= 1000; t += 20) {
      m.frame(t);
      m.update(t);
    }
    m.setHidden(true, 1000);
    m.setHidden(true, 1200); // told twice
    m.setHidden(false, 7000);
    for (let t = 7000; t <= 8000; t += 20) {
      m.frame(t);
      m.update(t);
    }
    const d = m.take(8000, facts());
    expect([get(d, 'hiddenMs'), get(d, 'frameMax'), get(d, 'slowFrames'), get(d, 'gapMax'), get(d, 'frames')]).toEqual([6000, 20, 0, 20, 100]);
  });
  it('a report taken while the page is still hidden counts the time up to now, and the next one the rest', () => {
    const m = new RunMeter();
    m.restart(0, facts());
    m.setHidden(true, 4000);
    expect(get(m.take(10_000, facts()), 'hiddenMs')).toBe(6000);
    m.setHidden(false, 13_000);
    expect(get(m.take(20_000, facts()), 'hiddenMs')).toBe(3000);
  });
  it('a page that draws for hours without reporting keeps a bounded memory and still reports a valid row', () => {
    const m = new RunMeter();
    m.restart(0, facts());
    for (let i = 0; i < 100_000; i++) m.frame(i * 4);
    const d = m.take(400_000, facts());
    expect(parseReport(d)).toEqual(d);
    expect(get(d, 'frames')).toBe(99_999);
  });
  it('reports go out far slower than the server allows messages', () => {
    expect(REPORT_EVERY_MS).toBeGreaterThanOrEqual(10_000);
  });
});

describe('the walker for unattended screens', () => {
  it('walks for two minutes like a player: always on the street, mostly moving, with stops, near the middle', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const a = new AutoWalk(area, seed);
      const at = spawnPoint(area, seed);
      const w: Walker = { ...at, facing: 0 };
      let moved = 0;
      let blocked = 0;
      let stops = 0;
      let was = false;
      const TICKS = TOWN_TICK_HZ * 120;
      for (let t = 0; t < TICKS; t++) {
        const d = a.next(w.x, w.z, (t * 1000) / TOWN_TICK_HZ);
        const go = d.mx !== 0 || d.mz !== 0;
        if (go && !stepWalkDir(w, toStepDir(d.mx, d.mz), area)) blocked += 1;
        if (go) moved += 1;
        if (was && !go) stops += 1;
        was = go;
        expect(canStand(area, w.x, w.z)).toBe(true);
        expect(Math.hypot(w.x - at.x, w.z - at.z)).toBeLessThan(30);
      }
      expect(moved / TICKS, `seed ${seed}`).toBeGreaterThan(0.5);
      expect(blocked, `seed ${seed}`).toBeLessThan(TICKS * 0.02);
      expect(stops, `seed ${seed}`).toBeGreaterThan(10);
    }
  });
  it('the same screen number walks the same way, another one differently', () => {
    const path = (seed: number): string => {
      const a = new AutoWalk(area, seed);
      const w: Walker = { x: 100, z: 35, facing: 0 };
      Object.assign(w, spawnPoint(area, 0));
      for (let t = 0; t < 600; t++) {
        const d = a.next(w.x, w.z, t * 33);
        if (d.mx || d.mz) stepWalkDir(w, toStepDir(d.mx, d.mz), area);
      }
      return `${w.x},${w.z}`;
    };
    expect(path(1)).toBe(path(1));
    expect(path(1)).not.toBe(path(2));
  });
  it('gives up on a place it cannot reach instead of pushing for ever', () => {
    const a = new AutoWalk(area, 3);
    const p = spawnPoint(area, 0);
    const seen = new Set<string>();
    for (let t = 0; t < 60_000; t += 33) {
      const d = a.next(p.x, p.z, t); // never moves
      if (d.mx || d.mz) seen.add(`${d.mx.toFixed(3)},${d.mz.toFixed(3)}`);
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);
    expect(WALK_SPEED).toBeGreaterThan(0);
  });
});

describe('the invite the page was opened with', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };
  const code = (): string => newCodeId(INVITE) + randomCode(16);
  const place = (hash: string, session = store(), device = store()) => {
    const cleared = { n: 0 };
    return { p: { hash, clearHash: () => (cleared.n += 1), session, device } as InvitePlace, session, device, cleared };
  };

  it('is taken out of the address bar and remembered', () => {
    const c = code();
    const a = place(`#i=${c}`);
    expect(takeInvite(a.p)).toBe(c);
    expect(a.cleared.n).toBe(1);
    expect(takeInvite(place('', store(), a.device).p)).toBe(c);
  });
  it('two windows opened with two invites keep their own when they are reloaded', () => {
    const [one, two] = [code(), code()];
    const device = store();
    const w1 = place(`#i=${one}`, store(), device);
    const w2 = place(`#i=${two}`, store(), device);
    takeInvite(w1.p);
    takeInvite(w2.p);
    expect(takeInvite(place('', w1.session, device).p)).toBe(one);
    expect(takeInvite(place('', w2.session, device).p)).toBe(two);
  });
  it('a broken invite in the address is cleared and said to be broken: no older one is used in its place, or lost', () => {
    const good = code();
    const a = place(`#i=${good}`);
    takeInvite(a.p);
    for (const hash of ['#i=', '#i=short', `#i=${good}x`, `#i=${good.slice(0, -1)}`, '#i=<script>']) {
      const b = place(hash, a.session, a.device);
      expect([takeInvite(b.p), b.cleared.n], hash).toEqual(['', 1]);
      expect(takeInvite(place('', a.session, a.device).p), `${hash}, then the plain address`).toBe(good);
    }
    expect(takeInvite(place('#i=nonsense').p)).toBe('');
  });
  it('control: an address without an invite in it still uses the one that is remembered', () => {
    const good = code();
    const a = place(`#i=${good}`);
    takeInvite(a.p);
    for (const hash of ['#setup=1', '#', `#x=${good}`]) expect(takeInvite(place(hash, a.session, a.device).p), hash).toBe(good);
    expect(takeInvite(place('#setup=1').p)).toBeNull();
  });
  it('something else in the store is not taken for an invite', () => {
    const device = store();
    device.setItem('street.invite', 'garbage');
    expect(takeInvite(place('', store(), device).p)).toBeNull();
  });
  it('is forgotten when asked', () => {
    const a = place(`#i=${code()}`);
    takeInvite(a.p);
    forgetInvite(a.p);
    expect(takeInvite(place('', a.session, a.device).p)).toBeNull();
    expect(a.device.m.size + a.session.m.size).toBe(0);
  });
  it('works for this visit in a browser that keeps nothing or refuses storage', () => {
    const c = code();
    const angry = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
    expect(takeInvite({ hash: `#i=${c}`, clearHash: () => {}, session: null, device: null })).toBe(c);
    expect(takeInvite({ hash: `#i=${c}`, clearHash: () => {}, session: angry, device: angry })).toBe(c);
    expect(takeInvite({ hash: '', clearHash: () => {}, session: angry, device: angry })).toBeNull();
    expect(() => forgetInvite({ session: angry, device: null })).not.toThrow();
  });
});
