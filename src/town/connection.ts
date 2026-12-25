/**
 * The browser's connection to the town server: one WebSocket, the hello, a keep-alive, and reconnecting with a growing
 * wait. All game logic lives in src/shared/townNet/client.ts; this file only moves messages.
 */
import { TownClientCore } from '../shared/townNet/client';
import { parseServerMessage, TOWN_PROTOCOL_VERSION, type ByeReason, type ClientMsg, type TownLook } from '../shared/townNet/protocol';
import type { RunReport } from '../shared/townNet/report';
import type { WalkArea } from '../shared/townNet/street';

export type TownStatus =
  | { kind: 'connecting' }
  | { kind: 'inTown' }
  /** Not connected. The next try is at `at` (performance.now() time); `tries` tries in a row have failed. */
  | { kind: 'retrying'; at: number; tries: number; reason: ByeReason | null }
  /** Left on purpose: the tab was in the background, or nobody touched the page for a long time. */
  | { kind: 'away'; why: 'hidden' | 'still' }
  | { kind: 'stopped'; reason: ByeReason | 'badServer' };

export interface TownConnection {
  core: TownClientCore;
  status(): TownStatus;
  /** Take one step in this direction (world axes, length 0..1) and tell the server. */
  step(mx: number, mz: number): void;
  /** The player stopped: send the steps that are still waiting to be sent. */
  stop(): void;
  /** Send one test-run report. */
  report(run: number, d: RunReport): void;
  /** The tab went to the background (true) or came back (false). */
  setHidden(hidden: boolean): void;
  /** Leave the street because nobody is playing. */
  leave(): void;
  /** Join again after `away`, after another window took this visit over, or with an invite that may work again. */
  comeBack(): void;
  close(): void;
}

/** What the page is told about, besides the state of the street. Times are performance.now(). */
export interface TownHooks {
  onChange(): void;
  onConnected?(): void;
  /** A position report arrived. */
  onSnap?(now: number): void;
  /** The delay to the street and back was measured. */
  onDelay?(ms: number): void;
  /** A message of this many characters arrived. */
  onData?(chars: number): void;
  /** A test run was switched on (its number and this page's screen number) or off (0, 0). */
  onRun?(run: number, spot: number): void;
}

/** VITE_TOWN_SERVER value of a page that is served by its own street: it connects to the address it came from. */
export const SAME_ORIGIN = 'same-origin';

/** ws:// or wss:// followed by a host, optional port and path; anything else is refused. */
export function isTownServerUrl(v: unknown): v is string {
  return typeof v === 'string' && /^wss?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~/-]*)?$/.test(v);
}

/** Reasons after which trying again by itself cannot help. */
const FINAL: readonly ByeReason[] = ['version', 'badMessage', 'invite', 'replaced'];
/** Seconds between a page's keep-alives, and while a test run measures the delay. */
const PING_S = 4;
const PING_RUN_S = 1;
/** A visit this long counts as a success, so the next wait starts from one second again. */
const SETTLED_MS = 10_000;
/** A street that has not let the page in after this long counts as not answering. */
export const ANSWER_MS = 15_000;
/**
 * A line on which nothing has arrived for this long is dead: the street sends positions 15 times a second and answers
 * every keep-alive. A phone that changes networks or a laptop that wakes up may never be told by its browser.
 */
export const SILENT_MS = 10_000;
/** A page in the background this long leaves the street: browsers slow its timers down until the server drops it. */
export const AWAY_AFTER_MS = 60_000;

/** Seconds to wait before try number `tries` + 1, before the random spread. */
export function retryWait(tries: number, reason: ByeReason | null): number {
  if (reason === 'closed') return 60;
  return Math.max(reason === 'full' ? 15 : 1, Math.min(30, 2 ** (Math.max(1, tries) - 1)));
}

export function connectToTown(url: string, area: WalkArea, me: { name: number; look: TownLook }, hooks: TownHooks, protocols?: string[]): TownConnection {
  const core = new TownClientCore(area);
  let ws: WebSocket | null = null;
  let status: TownStatus = { kind: 'connecting' };
  let tries = 0;
  let joinedAt = -1;
  let heardAt = 0;
  /** Keep-alives sent since anything was heard. */
  let unanswered = 0;
  let run = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let awayTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setTimeout> | null = null;
  let answerTimer: ReturnType<typeof setTimeout> | null = null;
  let pingCount = 0;
  const pingsOut = new Map<number, number>();

  const set = (s: TownStatus): void => {
    status = s;
    hooks.onChange();
  };
  const send = (msg: ClientMsg): void => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  const setRun = (n: number, spot: number): void => {
    if (n === run) return;
    run = n;
    hooks.onRun?.(n, spot);
    if (n) ping();
  };
  const ping = (): void => {
    if (pingTimer) clearTimeout(pingTimer);
    // two keep-alives as well as the time: after a sleep or a long stall the answers may still be on their way in
    if (unanswered >= 2 && performance.now() - heardAt > SILENT_MS) return ended(null);
    unanswered += 1;
    pingCount = (pingCount + 1) >>> 0;
    pingsOut.set(pingCount, performance.now());
    if (pingsOut.size > 60) pingsOut.delete(pingsOut.keys().next().value!);
    send({ t: 'ping', c: pingCount, k: core.newestSnap });
    pingTimer = setTimeout(ping, (run ? PING_RUN_S : PING_S) * 1000);
  };

  /** End the current connection without treating it as a failure. */
  const hangUp = (): void => {
    if (retryTimer) clearTimeout(retryTimer);
    if (pingTimer) clearTimeout(pingTimer);
    if (answerTimer) clearTimeout(answerTimer);
    retryTimer = null;
    pingTimer = null;
    answerTimer = null;
    pingsOut.clear();
    const old = ws;
    ws = null; // its close event is now somebody else's business
    old?.close();
    core.reset();
    setRun(0, 0);
  };

  /** The connection is over: the street said why, or (null) it was lost or never made. */
  const ended = (bye: ByeReason | null): void => {
    const visit = joinedAt < 0 ? 0 : performance.now() - joinedAt;
    hangUp();
    if (bye && FINAL.includes(bye)) return set({ kind: 'stopped', reason: bye });
    tries = visit > SETTLED_MS ? 1 : tries + 1;
    // spread the tries, so that everybody dropped at once does not come back at once
    const wait = retryWait(tries, bye) * 1000 * (0.85 + Math.random() * 0.3);
    set({ kind: 'retrying', at: performance.now() + wait, tries, reason: bye });
    retryTimer = setTimeout(open, wait);
  };

  const open = (): void => {
    hangUp();
    set({ kind: 'connecting' });
    let sock: WebSocket;
    try {
      sock = protocols ? new WebSocket(url, protocols) : new WebSocket(url);
    } catch {
      return set({ kind: 'stopped', reason: 'badServer' });
    }
    ws = sock;
    joinedAt = -1;
    heardAt = performance.now();
    unanswered = 0;
    answerTimer = setTimeout(() => ended(null), ANSWER_MS);
    sock.onopen = () => {
      if (ws !== sock) return;
      send({ t: 'hello', v: TOWN_PROTOCOL_VERSION, name: me.name, look: me.look });
      ping();
    };
    sock.onmessage = (ev) => {
      if (ws !== sock) return;
      if (typeof ev.data === 'string') hooks.onData?.(ev.data.length);
      const msg = parseServerMessage(ev.data);
      if (!msg) return; // a malformed message is ignored, never acted on
      const now = performance.now();
      heardAt = now;
      unanswered = 0;
      if (msg.t === 'welcome') {
        if (msg.v !== TOWN_PROTOCOL_VERSION || !core.welcome(msg, now)) return ended(null);
        if (answerTimer) clearTimeout(answerTimer);
        answerTimer = null;
        joinedAt = now;
        hooks.onConnected?.();
        set({ kind: 'inTown' });
      } else if (msg.t === 'snap') {
        core.onSnap(msg, now);
        hooks.onSnap?.(now);
      } else if (msg.t === 'join') {
        core.join(msg.p, now);
        hooks.onChange();
      } else if (msg.t === 'leave') {
        core.leave(msg.id);
        hooks.onChange();
      } else if (msg.t === 'pong') {
        const at = pingsOut.get(msg.c);
        pingsOut.delete(msg.c);
        if (at !== undefined) hooks.onDelay?.(now - at);
      } else if (msg.t === 'run') setRun(msg.run, msg.spot);
      // the goodbye is the end, whether or not the close that should follow it ever arrives
      else ended(msg.reason);
    };
    sock.onclose = () => {
      if (ws === sock) ended(null);
    };
  };

  const goAway = (why: 'hidden' | 'still'): void => {
    if (status.kind === 'stopped' || status.kind === 'away') return;
    hangUp();
    set({ kind: 'away', why });
  };
  const comeBack = (): void => {
    if (status.kind !== 'away' && !(status.kind === 'stopped' && (status.reason === 'replaced' || status.reason === 'invite'))) return;
    tries = 0;
    open();
  };
  open();

  return {
    core,
    status: () => status,
    step(mx, mz) {
      const msg = core.localInput(mx, mz, performance.now());
      if (msg) send(msg);
    },
    stop() {
      const msg = core.flush();
      if (msg) send(msg);
    },
    report(n, d) {
      send({ t: 'rep', run: n, d });
    },
    setHidden(hidden) {
      if (awayTimer) clearTimeout(awayTimer);
      awayTimer = hidden ? setTimeout(() => goAway('hidden'), AWAY_AFTER_MS) : null;
      if (!hidden && status.kind === 'away' && status.why === 'hidden') comeBack();
    },
    leave: () => goAway('still'),
    comeBack,
    close() {
      if (awayTimer) clearTimeout(awayTimer);
      hangUp();
    },
  };
}
