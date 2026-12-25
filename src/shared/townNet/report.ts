/**
 * What a page reports while a test run is on, and what the server notes beside it.
 *
 * PURE. Whole numbers only, in a fixed order, each with a limit. There is no text field, so a report cannot carry a
 * name, an address or anything else about the person playing. A page reports only while the owner has a test run
 * switched on, and says so on screen while it does.
 *
 * To add a measurement: append it to the END of the list and raise REPORT_LAYOUT. Never reorder or reuse a place, or
 * old results change meaning.
 */

/** Goes up whenever a list below changes. Stored with every run, so old results are read with the right headings. */
export const REPORT_LAYOUT = 1;
/** How often a page reports, and how often the server notes its own numbers. */
export const REPORT_EVERY_MS = 10_000;

export interface FieldDef {
  id: string;
  max: number;
  /** What the number means, in the words the results page and the download use. */
  what: string;
}

const T = 600_000;
export const PAGE_FIELDS = [
  { id: 'ms', max: T, what: 'Time covered (ms)' },
  { id: 'hiddenMs', max: T, what: 'Of that, time the page was hidden (ms)' },
  { id: 'frames', max: 1_000_000, what: 'Pictures drawn' },
  { id: 'frameP95', max: T, what: '95 of 100 pictures were drawn within (ms)' },
  { id: 'frameMax', max: T, what: 'Longest wait for a picture (ms)' },
  { id: 'slowFrames', max: 1_000_000, what: 'Pictures that took over 50 ms' },
  { id: 'delay', max: T, what: 'Delay to the street and back, middle value (ms)' },
  { id: 'delayMax', max: T, what: 'Longest delay (ms)' },
  { id: 'updates', max: 1_000_000, what: 'Position reports received' },
  { id: 'gapMax', max: T, what: 'Longest wait for a position report (ms)' },
  { id: 'pulls', max: 1_000_000, what: 'Times the player was pulled back' },
  { id: 'pullCm', max: 1_000_000, what: 'Biggest pull back (cm)' },
  { id: 'steps', max: 1_000_000, what: 'Steps walked' },
  { id: 'connects', max: 1_000_000, what: 'Connections made since the page opened' },
  { id: 'kb', max: 10_000_000, what: 'Data received (kB)' },
  { id: 'memMb', max: 10_000_000, what: 'Page memory (MB, 0 = the browser does not say)' },
  { id: 'kpx', max: 10_000_000, what: 'Picture size (thousand pixels)' },
  { id: 'noGpu', max: 2, what: 'Drawn without a graphics chip (1 = yes, 2 = the browser does not say)' },
  { id: 'zombies', max: 1000, what: 'Zombies on the street' },
  { id: 'level', max: 4, what: 'Picture quality the game chose (1 low, 2 medium, 3 high, 4 ultra, 0 unknown)' },
] as const satisfies readonly FieldDef[];

export const SERVER_FIELDS = [
  { id: 'ms', max: T, what: 'Time covered (ms)' },
  { id: 'ticks', max: 1_000_000, what: 'Steps of the street (30 a second is right)' },
  { id: 'gapMax', max: T, what: 'Longest wait between steps (ms)' },
  { id: 'players', max: 1000, what: 'Players on the street' },
  { id: 'msgsIn', max: 100_000_000, what: 'Messages received' },
  { id: 'msgsOut', max: 100_000_000, what: 'Messages sent' },
  { id: 'kbOut', max: 100_000_000, what: 'Data sent (kB)' },
  { id: 'held', max: 100_000_000, what: 'Position reports held back from slow connections' },
  { id: 'ended', max: 1_000_000, what: 'Connections that ended' },
  { id: 'dropped', max: 1_000_000, what: 'Of those, ended by the server' },
  { id: 'faults', max: 1_000_000, what: 'Errors caught' },
] as const satisfies readonly FieldDef[];

export type PageField = (typeof PAGE_FIELDS)[number]['id'];
export type ServerField = (typeof SERVER_FIELDS)[number]['id'];
/** One number per PAGE_FIELDS entry, in that order. */
export type RunReport = number[];

const parseRow = (fields: readonly FieldDef[], raw: unknown): number[] | null => {
  if (!Array.isArray(raw) || raw.length !== fields.length) return null;
  const out: number[] = [];
  for (let i = 0; i < fields.length; i++) {
    const v: unknown = raw[i];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > fields[i].max) return null;
    out.push(v);
  }
  return out;
};
/** A page's report, or null when it is not exactly the listed whole numbers, each within its limit. */
export const parseReport = (raw: unknown): RunReport | null => parseRow(PAGE_FIELDS, raw);
export const parseServerRow = (raw: unknown): number[] | null => parseRow(SERVER_FIELDS, raw);

const packRow = (fields: readonly FieldDef[], v: Record<string, number>): number[] =>
  fields.map((f) => {
    const n = v[f.id];
    return Number.isFinite(n) ? Math.min(f.max, Math.max(0, Math.round(n))) : n === Infinity ? f.max : 0;
  });
/** Numbers by name to a report: rounded and held inside each limit, so what a page sends is always accepted. */
export const packReport = (v: Record<PageField, number>): RunReport => packRow(PAGE_FIELDS, v);
export const packServerRow = (v: Record<ServerField, number>): number[] => packRow(SERVER_FIELDS, v);

export const pageValue = (d: readonly number[], id: PageField): number => d[PAGE_FIELDS.findIndex((f) => f.id === id)] ?? 0;
export const serverValue = (d: readonly number[], id: ServerField): number => d[SERVER_FIELDS.findIndex((f) => f.id === id)] ?? 0;

/** Middle value of a list (0 for an empty one). */
export function median(list: readonly number[]): number {
  if (list.length === 0) return 0;
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** The value that 95 of 100 entries do not exceed (0 for an empty list). */
export function p95(list: readonly number[]): number {
  if (list.length === 0) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(s.length * 0.95) - 1)];
}

/** One screen's whole run in the numbers that decide whether the street held up. */
export interface SpotSummary {
  spot: number;
  minutes: number;
  /** Seconds into the run of this screen's last report. */
  lastAt: number;
  /** Pictures a second while the page was visible. */
  fps: number;
  frameP95: number;
  delay: number;
  delayMax: number;
  gapMax: number;
  pullsPerMinute: number;
  pullCm: number;
  /** Times the connection was lost and made again. */
  reconnects: number;
  kbPerMinute: number;
  memStartMb: number;
  memEndMb: number;
  kpx: number;
  /** 'none' when any report said that the processor draws the pictures. */
  chip: 'used' | 'none' | 'unknown';
  zombies: number;
  /** Lowest and highest picture quality the game chose (1 low to 4 ultra, 0 unknown). */
  levelMin: number;
  levelMax: number;
  /** Share of the time the page was in the background, 0 to 1. Its picture rate leaves that time out. */
  hidden: number;
}

/** What counts as holding up. The results page marks anything outside these; docs/ONLINE_STREET.md lists the same numbers. */
export const TARGETS = { fps: 30, frameP95: 50, delay: 150, gapMax: 1000, pullsPerMinute: 1, reconnects: 0, tickRate: 29, serverGapMax: 500 } as const;

export interface PageRow {
  /** Seconds since the run began. */
  at: number;
  spot: number;
  d: readonly number[];
}

/** One summary per screen, lowest number first. Rows may arrive in any order. */
export function summarizePages(rows: readonly PageRow[]): SpotSummary[] {
  const bySpot = new Map<number, PageRow[]>();
  for (const r of rows) (bySpot.get(r.spot) ?? bySpot.set(r.spot, []).get(r.spot)!).push(r);
  const out: SpotSummary[] = [];
  for (const [spot, unsorted] of bySpot) {
    const list = [...unsorted].sort((a, b) => a.at - b.at);
    const col = (id: PageField): number[] => list.map((r) => pageValue(r.d, id));
    const sum = (id: PageField): number => col(id).reduce((a, b) => a + b, 0);
    const top = (id: PageField): number => col(id).reduce((a, b) => Math.max(a, b), 0);
    const ms = sum('ms');
    const seen = Math.max(0, ms - sum('hiddenMs'));
    const minutes = ms / 60_000;
    const mem = col('memMb').filter((n) => n > 0);
    const connects = col('connects');
    out.push({
      spot, minutes, lastAt: list[list.length - 1].at,
      fps: seen > 0 ? sum('frames') / (seen / 1000) : 0,
      frameP95: p95(col('frameP95')), // the middle one would hide a screen that was jerky for the last third of a run
      delay: median(col('delay').filter((n) => n > 0)), delayMax: top('delayMax'),
      gapMax: top('gapMax'),
      pullsPerMinute: minutes > 0 ? sum('pulls') / minutes : 0, pullCm: top('pullCm'),
      reconnects: connects.reduce((n, c, i) => n + (i > 0 ? Math.max(0, c - connects[i - 1]) : 0), 0),
      kbPerMinute: minutes > 0 ? sum('kb') / minutes : 0,
      memStartMb: mem[0] ?? 0, memEndMb: mem[mem.length - 1] ?? 0,
      kpx: top('kpx'), chip: col('noGpu').includes(1) ? 'none' : col('noGpu').includes(2) ? 'unknown' : 'used', zombies: top('zombies'),
      levelMin: Math.min(...col('level')), levelMax: top('level'),
      hidden: ms > 0 ? (ms - seen) / ms : 0,
    });
  }
  return out.sort((a, b) => a.spot - b.spot);
}

export interface ServerSummary {
  minutes: number;
  /** Steps of the street a second; 30 is right. */
  tickRate: number;
  gapMax: number;
  playersMax: number;
  msgsInPerSecond: number;
  kbOutPerMinute: number;
  held: number;
  ended: number;
  dropped: number;
  faults: number;
}

export function summarizeServer(rows: readonly { at: number; d: readonly number[] }[]): ServerSummary {
  const sum = (id: ServerField): number => rows.reduce((a, r) => a + serverValue(r.d, id), 0);
  const top = (id: ServerField): number => rows.reduce((a, r) => Math.max(a, serverValue(r.d, id)), 0);
  const s = sum('ms') / 1000;
  return {
    minutes: s / 60, tickRate: s > 0 ? sum('ticks') / s : 0, gapMax: top('gapMax'), playersMax: top('players'),
    msgsInPerSecond: s > 0 ? sum('msgsIn') / s : 0, kbOutPerMinute: s > 0 ? sum('kbOut') / (s / 60) : 0,
    held: sum('held'), ended: sum('ended'), dropped: sum('dropped'), faults: sum('faults'),
  };
}

/** Every stored number as a table for a spreadsheet: one line per report, server lines marked as screen 0. */
export function runToCsv(pages: readonly PageRow[], server: readonly { at: number; d: readonly number[] }[]): string {
  const head = ['kind', 'seconds', 'screen', ...PAGE_FIELDS.map((f) => `page_${f.id}`), ...SERVER_FIELDS.map((f) => `street_${f.id}`)];
  const lines: { at: number; spot: number; cells: (string | number)[] }[] = [
    ...pages.map((r) => ({ at: r.at, spot: r.spot, cells: ['page', r.at, r.spot, ...r.d, ...SERVER_FIELDS.map(() => '')] })),
    ...server.map((r) => ({ at: r.at, spot: 0, cells: ['street', r.at, 0, ...PAGE_FIELDS.map(() => ''), ...r.d] })),
  ];
  lines.sort((a, b) => a.at - b.at || a.spot - b.spot);
  return [head.join(','), ...lines.map((l) => l.cells.join(','))].join('\r\n') + '\r\n';
}
