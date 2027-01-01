/**
 * The street itself: the one live room that everybody with an invite meets in (a Cloudflare Durable Object).
 *
 * The town's rules are src/shared/townNet/host.ts, the same ones the game's Node server runs. This file is how they
 * live on Cloudflare: who is let in, a clock that runs only while somebody is here, the owner's commands, and the
 * notes of a test run.
 *
 * Everything about the people on the street is in memory only. When the last one leaves, the clock stops and
 * Cloudflare puts the room to sleep, which costs nothing. It wakes with what book.ts keeps: the lists and the results.
 */
import { DurableObject } from 'cloudflare:workers';
import { parseServerMessage, TOWN_PROTOCOL_VERSION, TOWN_SUBPROTOCOL, type ByeReason, type ServerMsg } from '../../../src/shared/townNet/protocol';
import { TickClock, TownHost, type Conn, type HostCounters } from '../../../src/shared/townNet/host';
import { packServerRow, REPORT_EVERY_MS } from '../../../src/shared/townNet/report';
import { ROOM_CAPACITY, TOWN_TICK_HZ, WALK_SPEED } from '../../../src/shared/townNet/room';
import { createSealer, INVITE, INVITE_SUBPROTOCOL_PREFIX, isCodeId, newCodeId, randomCode, sameText } from '../../../src/shared/townNet/seal';
import { lookOf } from '../../../src/shared/townNet/protocol';
import { defaultAppearance } from '../../../src/shared/appearance';
import { RUN_LIMIT_MS, StreetBook, type RunInfo, type Sql, type SqlValue } from './book';
import type { CheckLine, InviteMade, InviteView, OwnerState } from './api';

/**
 * Streets side by side in this one live room. When one is full the next arrival starts another. A full street sends 222
 * messages a second, and Cloudflare advises at most 1,000 a second for one Durable Object
 * (https://developers.cloudflare.com/durable-objects/platform/limits/). More than this needs more objects, not a higher number.
 */
export const STREETS = 4;
/** Windows one invite may have open. The newest one always gets in; the oldest makes way. */
export const WINDOWS_PER_INVITE = 2;
/**
 * What a page had already sent when it was shown out arrives after its goodbye, and a stalled line can hold it back for
 * some seconds. Whoever goes on sending after this long, this many more, is not a page.
 */
const LATE_MS = 10_000;
const MAX_LATE = 200;
/**
 * The Worker (index.ts) hands the room an invite it has checked, by its id, in this header. Cloudflare may keep the
 * headers of a request beside a line of the log, and blanks out those with "key" in their name: the log is not to say
 * who came in when (https://developers.cloudflare.com/workers/observability/logs/workers-logs/#fetch-request-data).
 */
export const INVITE_HEADER = 'x-street-invite-key';
/** ...and which of the invite's windows it is, so that one that lost its line takes its own old place again. */
export const WINDOW_HEADER = 'x-street-window-key';
/** ...and the room says in this one why it does not let the visitor in. */
export const BYE_HEADER = 'x-street-bye';

/** What the room knows about a connection besides the town's own notes. */
interface Seat {
  invite: string;
  /** Screen number in the test run that is on, 0 when there is none. */
  spot: number;
  /** Reports it may make now, and when that was worked out: one every ten seconds, two at once after a line that stalled. */
  reportsLeft: number;
  reportedAt: number;
  /** Which window this is: a word the page makes up when it opens, '' when it did not say. In memory only. */
  window: string;
  /** When the first message after its goodbye came in, and how many have since the time for that was over. */
  lateFrom: number;
  late: number;
  /** One of the two test zombies of the owner's "Check the street". */
  test: boolean;
}

export interface Answer {
  status: number;
  /** The answer as JSON text. */
  json: string;
}
const yes = (value: unknown): Answer => ({ status: 200, json: JSON.stringify(value) });
const no = (status: number, error: string): Answer => ({ status, json: JSON.stringify({ error }) });

const log = (event: string, more: Record<string, number | string> = {}): void => console.log(JSON.stringify({ event, ...more }));
const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);

export class Street extends DurableObject<Env> {
  private readonly book: StreetBook;
  private readonly town: TownHost<Seat>;
  /** Weak: Cloudflare owns the sockets, and tells the room when one is gone. */
  private readonly conns = new WeakMap<WebSocket, Conn<Seat>>();
  private clock: TickClock | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  private run: RunInfo | null = null;
  /** The run knows that people are on the street. */
  private busy = false;
  private notedAt = 0;
  private notedCounters: HostCounters;
  private reports: number[][] = [];

  /** The invite of the two test zombies while a check is going on. It is never stored. */
  private testInvite: string | null = null;
  private faultLoggedAt = -Infinity;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql: Sql = {
      all: <T extends Record<string, SqlValue>>(query: string, ...values: SqlValue[]) => ctx.storage.sql.exec<T>(query, ...values).toArray(),
      whole: (work) => ctx.storage.transactionSync(work),
    };
    this.book = new StreetBook(sql, () => Date.now());
    this.town = new TownHost<Seat>(() => Date.now(), {
      maxRooms: STREETS,
      onWelcome: (c) => this.giveSpot(c),
      onReport: (c, run, d) => this.takeReport(c, run, d),
    });
    this.notedCounters = { ...this.town.counters };
    // Connections from before a restart: nobody remembers who they were. The page joins again by itself.
    const left = ctx.getWebSockets();
    for (const ws of left) ws.close(1012, 'restart');
    this.run = this.book.currentRun();
    if (this.run) this.book.noteRestart(this.run.id);
    log('awake', { connectionsLeft: left.length, run: this.run?.id ?? 0 });
  }

  // ── coming and going ──────────────────────────────────────────────────────────────────────────────────────────────

  /** A page that wants in. The Worker has checked that the invite is real; whether it still works is decided here. */
  override fetch(req: Request): Response {
    const invite = req.headers.get(INVITE_HEADER) ?? '';
    const test = this.testInvite !== null && sameText(invite, this.testInvite);
    const why: ByeReason | null = test ? null : !this.book.inviteWorks(invite) ? 'invite' : !this.book.open ? 'closed' : null;
    if (why) {
      this.town.noteRefusal(why);
      return new Response(null, { status: 403, headers: { [BYE_HEADER]: why } }); // index.ts tells the page
    }
    const window = req.headers.get(WINDOW_HEADER) ?? '';
    const windows = (): Conn<Seat>[] => this.town.connections().filter((c) => c.tag.invite === invite);
    // a window that lost its line is back before the street has noticed: its old place would count as somebody else
    if (window) for (const old of windows()) if (old.tag.window === window) this.town.drop(old, 'replaced');
    const mine = windows();
    for (const old of mine.slice(0, Math.max(0, mine.length - WINDOWS_PER_INVITE + 1))) this.town.drop(old, 'replaced');
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    this.conns.set(pair[1], this.town.connect(pair[1], { invite, window, spot: 0, reportsLeft: 0, reportedAt: 0, lateFrom: 0, late: 0, test }));
    this.wake();
    return new Response(null, { status: 101, webSocket: pair[0], headers: { 'sec-websocket-protocol': TOWN_SUBPROTOCOL } });
  }

  override webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): void {
    const c = this.conns.get(ws);
    if (c?.closed) this.unwanted(c);
    else if (c) this.town.message(c, typeof data === 'string' ? data : null);
  }
  override webSocketClose(ws: WebSocket): void {
    this.left(ws);
    ws.close(); // answers the page's goodbye
  }
  override webSocketError(ws: WebSocket): void {
    this.left(ws);
  }
  /**
   * A program that ignores its goodbye keeps its line, past every limit, and each message uses up allowance. Only a new
   * start of the room ends that line. Its invite is switched off first, or it would be back at once; everybody else is
   * back within seconds, as after an update. A flood that was already on its way must not get that far: it would send
   * everybody out.
   */
  private unwanted(c: Conn<Seat>): void {
    c.tag.lateFrom ||= Date.now();
    if (Date.now() - c.tag.lateFrom < LATE_MS) return;
    c.tag.late += 1;
    if (c.tag.late !== MAX_LATE) return;
    this.book.switchInvite(c.tag.invite, false);
    log('unwanted', { messages: c.tag.late });
    void this.ctx.storage.sync().then(() => this.ctx.abort('a visitor who was shown out goes on sending'));
  }
  private left(ws: WebSocket): void {
    const c = this.conns.get(ws);
    this.conns.delete(ws);
    if (c) this.town.gone(c);
  }

  // ── the clock ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private wake(): void {
    if (this.timer !== null) return;
    this.clock = new TickClock(Date.now());
    this.notedAt = Date.now();
    this.next();
  }
  private next(): void {
    this.timer = setTimeout(() => this.beat(), Math.ceil(this.clock!.wait(Date.now())));
  }
  private beat(): void {
    this.timer = null;
    try {
      const now = Date.now();
      for (let n = this.clock!.due(now); n > 0; n--) this.town.tick();
      if (this.run && now - this.run.started >= RUN_LIMIT_MS) this.stopRun();
      else if (this.run && now - this.notedAt >= REPORT_EVERY_MS) this.note();
    } catch (e) {
      this.town.counters.faults += 1;
      this.fault('beat', e);
    }
    if (this.town.connectionCount > 0) return this.next();
    // nobody is left: one last note, and the room may sleep
    if (this.run) this.note();
    this.setBusy(false);
    this.clock = null;
  }

  // ── test runs ─────────────────────────────────────────────────────────────────────────────────────────────────────

  private players(): Conn<Seat>[] {
    return this.town.connections().filter((c) => c.playerId > 0 && !c.tag.test);
  }
  private runSeconds(): number {
    return Math.round((Date.now() - this.run!.started) / 1000);
  }
  private setBusy(busy: boolean): void {
    if (!this.run || busy === this.busy) return;
    this.busy = busy;
    this.book.setBusy(this.run.id, busy);
  }
  private giveSpot(c: Conn<Seat>): void {
    if (!this.run || c.tag.test) return;
    this.setBusy(true);
    const windows = this.players().filter((o) => o.tag.invite === c.tag.invite);
    const taken = windows.map((o) => (o === c ? 0 : o.tag.spot));
    c.tag.spot = this.book.spotsOf(this.run.id, c.tag.invite, windows.length).find((s) => !taken.includes(s)) ?? 0;
    c.tag.reportsLeft = 1;
    c.tag.reportedAt = Date.now();
    if (c.tag.spot) this.town.send(c, { t: 'run', run: this.run.id, spot: c.tag.spot });
  }
  private takeReport(c: Conn<Seat>, run: number, d: number[]): void {
    const now = Date.now();
    // a page may still be reporting a run that has just ended; and nobody fills the results by reporting all the time
    if (!this.run || run !== this.run.id || !c.tag.spot) return;
    const left = Math.min(2, c.tag.reportsLeft + (now - c.tag.reportedAt) / (REPORT_EVERY_MS * 0.9));
    if (left < 1) return;
    c.tag.reportsLeft = left - 1;
    c.tag.reportedAt = now;
    this.reports.push([c.tag.spot, ...d]);
  }
  /** Write down what happened since the last note. Failing to is never a reason to stop the street. */
  private note(): void {
    const now = Date.now();
    const c = this.town.counters;
    const b = this.notedCounters;
    const street = packServerRow({
      ms: now - this.notedAt, ticks: c.ticks - b.ticks, gapMax: this.clock?.takeLongestGap() ?? 0, players: this.players().length,
      msgsIn: c.msgsIn - b.msgsIn, msgsOut: c.msgsOut - b.msgsOut, kbOut: (c.charsOut - b.charsOut) / 1024,
      held: c.held - b.held, ended: c.ended - b.ended, dropped: c.dropped - b.dropped, faults: c.faults - b.faults,
    });
    this.notedAt = now;
    this.notedCounters = { ...c };
    const pages = this.reports;
    this.reports = [];
    try {
      this.book.addRow(this.run!.id, { at: this.runSeconds(), street, pages });
    } catch (e) {
      this.fault('note', e);
    }
  }
  /** Say so in the log, once a minute at most: a fault in the clock would otherwise fill it 30 times a second. */
  private fault(where: string, e: unknown): void {
    if (Date.now() - this.faultLoggedAt < 60_000) return;
    this.faultLoggedAt = Date.now();
    log('fault', { where, reason: reason(e) });
  }
  private beginRun(): void {
    this.run = this.book.startRun();
    this.reports = [];
    this.notedAt = Date.now();
    this.notedCounters = { ...this.town.counters };
    this.clock?.takeLongestGap();
    for (const c of this.players()) this.giveSpot(c);
    log('run on', { run: this.run.id, screens: this.players().length });
  }
  private stopRun(): void {
    if (!this.run) return;
    if (this.timer !== null || this.clock) this.note();
    this.book.endRun();
    log('run off', { run: this.run.id });
    this.run = null;
    this.busy = false;
    for (const c of this.players()) {
      c.tag.spot = 0;
      this.town.send(c, { t: 'run', run: 0, spot: 0 });
    }
  }
  /** The run that is on, after switching off one that nobody was there to end. */
  private runNow(): RunInfo | null {
    if (this.run && Date.now() - this.run.started >= RUN_LIMIT_MS) this.stopRun();
    return this.run;
  }

  // ── the owner ─────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A checked setup code makes this key the owner's. False when the code has been used. */
  claim(setupHash: string, keyHash: string): boolean {
    const done = this.book.claim(setupHash, keyHash);
    log('claim', { done: String(done) });
    return done;
  }
  isOwner(keyHash: string): boolean {
    const owner = this.book.owner;
    return owner !== null && sameText(keyHash, owner);
  }

  /** One command of the owner page. `origin` is the street's own address, for the check that walks through its door. */
  async owner(keyHash: string, name: string, body: Record<string, unknown>, origin: string): Promise<Answer> {
    if (!this.isOwner(keyHash)) return no(401, 'signin');
    const id = isCodeId(INVITE, body.id) ? body.id : '';
    const flag = (v: unknown): v is boolean => typeof v === 'boolean';
    switch (name) {
      case 'state':
        return yes(await this.state());
      case 'rekey':
        if (typeof body.hash !== 'string' || body.hash.length !== 43) return no(400, 'bad request');
        this.book.setOwner(body.hash);
        return yes({});
      case 'invite': {
        const made = this.book.addInvite(newCodeId(INVITE), body.label);
        return made ? yes({ ...(await this.state()), made: made.id } satisfies InviteMade) : no(400, 'The invite needs a nickname, and there can be 200 invites at most.');
      }
      case 'invite/set':
        if (!flag(body.on)) return no(400, 'bad request');
        if (!this.book.switchInvite(id, body.on)) return no(404, 'That invite is not on the list any more.');
        if (!body.on) this.sendAway(id);
        return yes(await this.state());
      case 'invite/delete':
        if (!this.book.deleteInvite(id)) return no(404, 'That invite is not on the list any more.');
        this.sendAway(id);
        return yes(await this.state());
      case 'street':
        if (!flag(body.open)) return no(400, 'bad request');
        this.book.setOpen(body.open);
        if (!body.open) this.town.dropAll('closed');
        return yes(await this.state());
      case 'run':
        if (!flag(body.on)) return no(400, 'bad request');
        if (body.on && !this.runNow()) this.beginRun();
        else if (!body.on) this.stopRun();
        return yes(await this.state());
      case 'run/read': {
        this.runNow();
        const run = this.book.runs().find((r) => r.id === body.id);
        return run ? yes({ run, rows: this.book.rows(run.id) }) : no(404, 'That test run is not on the list any more.');
      }
      case 'run/delete':
        return typeof body.id === 'number' && this.book.deleteRun(body.id) ? yes(await this.state()) : no(404, 'Only a finished test run can be deleted.');
      case 'check':
        if (this.testInvite) return no(409, 'A check is already going on.');
        return yes(await this.check(origin));
      default:
        return no(404, 'unknown');
    }
  }

  /** Everybody with this invite leaves at once. */
  private sendAway(invite: string): void {
    for (const c of this.town.connections()) if (c.tag.invite === invite) this.town.drop(c, 'invite');
  }

  private async state(): Promise<OwnerState> {
    const run = this.runNow();
    const sealer = await createSealer(this.env.INVITE_KEY, INVITE);
    const here = this.players();
    const invites: InviteView[] = await Promise.all(
      this.book.invites().map(async (i) => {
        const windows = here.filter((c) => c.tag.invite === i.id);
        return { ...i, code: await sealer.code(i.id), here: windows.length, spots: windows.map((c) => c.tag.spot).filter((s) => s > 0) };
      }),
    );
    const runs = this.book.runs();
    return {
      open: this.book.open, players: here.length, capacity: STREETS * ROOM_CAPACITY, invites,
      run: run ? (runs.find((r) => r.id === run.id) ?? null) : null, runLeft: run ? Math.max(0, run.started + RUN_LIMIT_MS - Date.now()) : 0, runs,
    };
  }

  // ── the owner's check ─────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * Two test zombies come in through the street's own front door, as a browser would, and one watches the other walk.
   * What this cannot show is the way from a home to Cloudflare; the owner page tries that part from the browser.
   */
  private async check(origin: string): Promise<CheckLine[]> {
    const lines: CheckLine[] = [];
    const line = (name: string, ok: boolean, detail = ''): void => void lines.push({ name, ok, detail });
    if (this.town.nextFree < 2) {
      const why = this.town.nextFree ? 'The street that is filling up has one place left, and the two must meet. Try again when somebody has come or gone.' : 'Every street is full. Try again when two places are free.';
      line('There is room for two test zombies', false, why);
      return lines;
    }
    const door = (this.ctx.exports as unknown as { default: Fetcher }).default;
    const invite = newCodeId(INVITE);
    this.testInvite = invite;
    const probes: Probe[] = [];
    const enter = async (code: string): Promise<Probe> => {
      const p = await Probe.open(door, origin, code);
      probes.push(p);
      return p;
    };
    try {
      const mark = randomCode(9);
      this.book.setMark(mark);
      line('The street can save', this.book.mark === mark);

      const forged = await enter(randomCode(9) + randomCode(16));
      const refused = await forged.next('bye');
      line('A made-up invite is refused', refused?.reason === 'invite');

      const code = await (await createSealer(this.env.INVITE_KEY, INVITE)).code(invite);
      const [a, b] = [await enter(code), await enter(code)];
      const hello = JSON.stringify({ t: 'hello', v: TOWN_PROTOCOL_VERSION, name: 0, look: lookOf(defaultAppearance()) });
      a.send(hello);
      const inA = await a.next('welcome');
      b.send(hello);
      const inB = await b.next('welcome');
      line('Two test zombies get in with a real one', !!inA && !!inB && inB.players.length >= 2);
      if (!inA || !inB) return lines;

      // A walks ten steps; B must see all of it. Away from the spawn block's edge there is room on every side.
      const where = async (): Promise<[number, number] | null> => {
        const snap = await b.next('snap');
        const row = snap?.p.find((r) => r[0] === inA.id);
        return row ? [row[1], row[2]] : null;
      };
      const ticks0 = this.town.counters.ticks;
      const t0 = Date.now();
      const before = await where();
      a.send(JSON.stringify({ t: 'in', seq: 1, k: 0, m: Array.from({ length: 5 }, () => [1000, 0]) }));
      a.send(JSON.stringify({ t: 'in', seq: 6, k: 0, m: Array.from({ length: 5 }, () => [1000, 0]) }));
      await new Promise((r) => setTimeout(r, 1000));
      b.skipTo('snap');
      const after = await where();
      const walked = before && after ? Math.hypot(after[0] - before[0], after[1] - before[1]) : 0;
      const wanted = (10 * WALK_SPEED) / TOWN_TICK_HZ;
      line('One sees the other walk', Math.abs(walked - wanted) < 0.02, `${walked.toFixed(2)} of ${wanted.toFixed(2)} m`);
      const rate = ((this.town.counters.ticks - ticks0) * 1000) / Math.max(1, Date.now() - t0);
      line('The street keeps its pace', Math.abs(rate - TOWN_TICK_HZ) < 2, `${rate.toFixed(1)} steps a second, 30 is right`);

      const asked = Date.now();
      a.send('{"t":"ping","c":1,"k":0}');
      const pong = await a.next('pong');
      line('It answers', pong?.c === 1, `in ${Date.now() - asked} ms, measured inside Cloudflare`);

      this.sendAway(invite);
      const [byeA, byeB] = [await a.next('bye'), await b.next('bye')];
      line('Switching an invite off sends its visitors away', byeA?.reason === 'invite' && byeB?.reason === 'invite');
    } catch (e) {
      line('The check could be finished', false, reason(e));
    } finally {
      this.testInvite = null;
      this.sendAway(invite);
      for (const p of probes) p.close();
    }
    log('check', { passed: lines.filter((l) => l.ok).length, of: lines.length });
    return lines;
  }
}

/** A test zombie's end of a connection. */
class Probe {
  private readonly got: ServerMsg[] = [];
  private wakeUp: (() => void) | null = null;
  private constructor(private readonly ws: WebSocket) {
    ws.accept();
    ws.addEventListener('message', (e) => {
      const m = parseServerMessage(e.data);
      if (m) this.got.push(m);
      this.wakeUp?.();
    });
  }
  static async open(door: Fetcher, origin: string, code: string): Promise<Probe> {
    const res = await door.fetch(`${origin}/ws`, { headers: { upgrade: 'websocket', origin, 'sec-websocket-protocol': `${TOWN_SUBPROTOCOL}, ${INVITE_SUBPROTOCOL_PREFIX}${code}` } });
    if (!res.webSocket) throw new Error(`the street's door answered ${res.status}`);
    return new Probe(res.webSocket);
  }
  send(text: string): void {
    this.ws.send(text);
  }
  /** Forget what came in so far of this kind. */
  skipTo(t: ServerMsg['t']): void {
    for (let i = this.got.length - 1; i >= 0; i--) if (this.got[i].t === t) this.got.splice(i, 1);
  }
  /** The next message of a kind, or null when none comes within three seconds. */
  async next<T extends ServerMsg['t']>(t: T): Promise<Extract<ServerMsg, { t: T }> | null> {
    const until = Date.now() + 3000;
    for (;;) {
      const i = this.got.findIndex((m) => m.t === t);
      if (i >= 0) return this.got.splice(i, 1)[0] as Extract<ServerMsg, { t: T }>;
      const left = until - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.wakeUp = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wakeUp = null;
    }
  }
  close(): void {
    try {
      this.ws.close(1000);
    } catch {
      /* already closed */
    }
  }
}
