/** A test run's stored numbers, said in words and held against the targets. PURE: no page, no clock. */
import { TARGETS, summarizePages, summarizeServer, type PageRow, type ServerSummary, type SpotSummary } from '../../../src/shared/townNet/report';
import type { RunInfo, RunRow } from '../src/book';

export interface ResultLine {
  label: string;
  value: string;
  /** What counts as good, or '' for a number that is only information. */
  target: string;
  /** Within the target; null when there is no target or nothing was measured. */
  ok: boolean | null;
}
export interface ResultCard {
  title: string;
  lines: ResultLine[];
}

const whole = (n: number): string => Math.round(n).toLocaleString('en-US');
const one = (n: number): string => n.toFixed(1);
const info = (label: string, value: string): ResultLine => ({ label, value, target: '', ok: null });
const LEVELS = ['unknown', 'low', 'medium', 'high', 'ultra'];

export const pageRowsOf = (rows: readonly RunRow[]): PageRow[] => rows.flatMap((r) => r.pages.map(([spot, ...d]) => ({ at: r.at, spot, d })));

export function screenLines(s: SpotSummary): ResultLine[] {
  const lines: ResultLine[] = [
    { label: 'Pictures a second', value: one(s.fps), target: `${TARGETS.fps} or more`, ok: s.hidden >= 1 ? null : s.fps >= TARGETS.fps },
    { label: '95 of 100 pictures ready within', value: `${whole(s.frameP95)} ms`, target: `${TARGETS.frameP95} ms`, ok: s.hidden >= 1 ? null : s.frameP95 <= TARGETS.frameP95 },
    { label: 'Delay to the street and back', value: s.delay > 0 ? `${whole(s.delay)} ms, at worst ${whole(s.delayMax)}` : 'not measured', target: `${TARGETS.delay} ms`, ok: s.delay > 0 ? s.delay <= TARGETS.delay : null },
    { label: 'Longest wait for news of the others', value: `${whole(s.gapMax)} ms`, target: `${whole(TARGETS.gapMax)} ms`, ok: s.gapMax <= TARGETS.gapMax },
    { label: 'Pulled back by the street', value: `${one(s.pullsPerMinute)} a minute`, target: `${TARGETS.pullsPerMinute} a minute`, ok: s.pullsPerMinute <= TARGETS.pullsPerMinute },
    { label: 'Lost connections', value: whole(s.reconnects), target: 'none', ok: s.reconnects <= TARGETS.reconnects },
    { label: 'Graphics chip', value: { used: 'used', none: 'not used: the processor draws the pictures', unknown: 'the browser does not say' }[s.chip], target: 'used', ok: s.chip === 'unknown' ? null : s.chip === 'used' },
    info('Picture quality the game chose', s.levelMin === s.levelMax ? LEVELS[s.levelMax] : `${LEVELS[s.levelMin]} to ${LEVELS[s.levelMax]}`),
    info('Picture size', `${one(s.kpx / 1000)} million pixels`),
    info('Data received', `${whole(s.kbPerMinute)} kB a minute`),
    info('Page memory, start and end', s.memEndMb > 0 ? `${whole(s.memStartMb)} and ${whole(s.memEndMb)} MB` : 'the browser does not say'),
    info('Measured for', `${one(s.minutes)} minutes`),
  ];
  // a window behind another one is not drawn, so its picture numbers say little: that is worth knowing first
  if (s.hidden > 0.01) lines.unshift({ label: 'In the background', value: `${whole(s.hidden * 100)}% of the time`, target: 'visible all the time', ok: s.hidden <= 0.05 });
  return lines;
}

export function streetLines(s: ServerSummary, run: Pick<RunInfo, 'restarts'>): ResultLine[] {
  return [
    { label: 'Steps a second', value: one(s.tickRate), target: `30, at least ${TARGETS.tickRate}`, ok: s.minutes > 0 ? s.tickRate >= TARGETS.tickRate : null },
    { label: 'Longest pause', value: `${whole(s.gapMax)} ms`, target: `${TARGETS.serverGapMax} ms`, ok: s.gapMax <= TARGETS.serverGapMax },
    { label: 'Restarts while people were there', value: whole(run.restarts), target: 'none', ok: run.restarts === 0 },
    { label: 'Errors caught', value: whole(s.faults), target: 'none', ok: s.faults === 0 },
    info('Most zombies at once', whole(s.playersMax)),
    info('Messages received', `${one(s.msgsInPerSecond)} a second`),
    info('Data sent', `${whole(s.kbOutPerMinute)} kB a minute`),
    info('Connections that ended', s.ended === 0 ? 'none' : `${whole(s.ended)}, ${s.dropped === 0 ? 'none' : whole(s.dropped)} of them ended by the street`),
    info('Position reports held back from slow connections', whole(s.held)),
  ];
}

/** A screen reports every ten seconds and may miss two reports. One that was silent for longer before the end had gone. */
const GONE_AFTER_S = 25;
const NEVER = 'Never reported';
/** The street first, then every screen that took part, in the order of their numbers: also one that never reported. */
export function resultCards(run: Pick<RunInfo, 'restarts' | 'screens'>, rows: readonly RunRow[]): ResultCard[] {
  const end = rows.at(-1)?.at ?? 0;
  const heard = new Map(summarizePages(pageRowsOf(rows)).map((s) => [s.spot, s]));
  const cards = Array.from({ length: Math.max(run.screens, ...heard.keys()) }, (_, i): ResultCard => {
    const s = heard.get(i + 1);
    const lines = s ? screenLines(s) : [{ label: NEVER, value: 'no numbers came from this screen', target: 'a report every 10 seconds', ok: false }];
    if (s && end - s.lastAt > GONE_AFTER_S) lines.unshift({ label: 'Gone before the end', value: `last heard of after ${one(s.lastAt / 60)} of ${one(end / 60)} minutes`, target: 'there until the end', ok: false });
    return { title: `Screen ${i + 1}`, lines };
  });
  return [{ title: 'The street', lines: streetLines(summarizeServer(rows.map((r) => ({ at: r.at, d: r.street }))), run) }, ...cards];
}

/** One sentence for the top of a run's results. */
export function verdict(cards: readonly ResultCard[]): { ok: boolean | null; text: string } {
  if (cards.slice(1).every((c) => c.lines[0].label === NEVER)) return { ok: null, text: 'No screen reported during this run, so there is nothing to judge.' };
  const misses = cards.flatMap((c) => c.lines.filter((l) => l.ok === false).map((l) => `${c.title}: ${l.label.toLowerCase()}`));
  return misses.length === 0
    ? { ok: true, text: `It held up: the street and ${cards.length - 1 === 1 ? 'the one screen' : `all ${cards.length - 1} screens`} stayed within every target.` }
    : { ok: false, text: `Outside the targets: ${misses.join('; ')}.` };
}
