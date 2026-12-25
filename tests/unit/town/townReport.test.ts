/**
 * Test runs: the numbers a page may report, and the summary the owner reads. What must hold: a report can only ever
 * be the listed whole numbers, what a page packs is always accepted, and the summary says what the rows say.
 */
import { describe, expect, it } from 'vitest';
import { median, p95, packReport, packServerRow, PAGE_FIELDS, parseReport, parseServerRow, REPORT_LAYOUT, runToCsv, SERVER_FIELDS, summarizePages, summarizeServer, type PageField, type PageRow, type ServerField } from '../../../src/shared/townNet/report';

const page = (over: Partial<Record<PageField, number>> = {}): number[] =>
  packReport({ ms: 10_000, hiddenMs: 0, frames: 600, frameP95: 17, frameMax: 30, slowFrames: 0, delay: 40, delayMax: 60, updates: 150, gapMax: 90, pulls: 0, pullCm: 0, steps: 200, connects: 1, kb: 30, memMb: 200, kpx: 900, noGpu: 0, zombies: 4, level: 3, ...over });
const street = (over: Partial<Record<ServerField, number>> = {}): number[] =>
  packServerRow({ ms: 10_000, ticks: 300, gapMax: 36, players: 4, msgsIn: 400, msgsOut: 640, kbOut: 120, held: 0, ended: 0, dropped: 0, faults: 0, ...over });

describe('a report is the listed whole numbers and nothing else', () => {
  it('the lists are fixed: a change must raise REPORT_LAYOUT, or old results are read under the wrong headings', () => {
    expect(REPORT_LAYOUT).toBe(1);
    expect(PAGE_FIELDS.map((f) => f.id)).toEqual(['ms', 'hiddenMs', 'frames', 'frameP95', 'frameMax', 'slowFrames', 'delay', 'delayMax', 'updates', 'gapMax', 'pulls', 'pullCm', 'steps', 'connects', 'kb', 'memMb', 'kpx', 'noGpu', 'zombies', 'level']);
    expect(SERVER_FIELDS.map((f) => f.id)).toEqual(['ms', 'ticks', 'gapMax', 'players', 'msgsIn', 'msgsOut', 'kbOut', 'held', 'ended', 'dropped', 'faults']);
  });
  it('whatever a page measures, the packed report is accepted: rounded, held inside the limits, never not-a-number', () => {
    for (const v of [0, 1.5, -4, 1e12, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const all = Object.fromEntries(PAGE_FIELDS.map((f) => [f.id, v])) as Record<PageField, number>;
      expect(parseReport(packReport(all)), String(v)).not.toBeNull();
      const s = Object.fromEntries(SERVER_FIELDS.map((f) => [f.id, v])) as Record<ServerField, number>;
      expect(parseServerRow(packServerRow(s)), String(v)).not.toBeNull();
    }
  });
  it('refuses anything else, one place at a time', () => {
    const good = page();
    expect(parseReport(good)).toEqual(good);
    for (let i = 0; i < PAGE_FIELDS.length; i++) {
      for (const v of ['name', null, -1, 0.5, PAGE_FIELDS[i].max + 1, [1], { a: 1 }, true]) {
        const bad: unknown[] = [...good];
        bad[i] = v;
        expect(parseReport(bad), `${PAGE_FIELDS[i].id} = ${JSON.stringify(v)}`).toBeNull();
      }
    }
    expect(parseReport(good.slice(0, -1))).toBeNull();
    expect(parseReport([...good, 0])).toBeNull();
    expect(parseReport({ ...good })).toBeNull();
  });
});

describe('the summary says what the rows say', () => {
  it('median and 95th percentile', () => {
    expect(median([])).toBe(0);
    expect(median([5, 1, 9])).toBe(5);
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(p95([])).toBe(0);
    expect(p95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
    expect(p95([7])).toBe(7);
  });
  it('one line per screen, whatever order the rows arrive in', () => {
    const rows: PageRow[] = [
      { at: 30, spot: 2, d: page({ connects: 3, memMb: 260, frames: 300, pulls: 2, pullCm: 40, gapMax: 1500 }) },
      { at: 10, spot: 2, d: page({ connects: 1, memMb: 200, delay: 100 }) },
      { at: 20, spot: 1, d: page() },
      { at: 20, spot: 2, d: page({ connects: 1, memMb: 230, delay: 0 }) },
    ];
    const [one, two] = summarizePages(rows);
    expect(one).toMatchObject({ spot: 1, fps: 60, reconnects: 0, pullsPerMinute: 0, chip: 'used', lastAt: 20 });
    expect(two).toMatchObject({ spot: 2, reconnects: 2, memStartMb: 200, memEndMb: 260, gapMax: 1500, pullCm: 40, delay: 70, lastAt: 30 });
    expect(two.fps).toBeCloseTo(50, 9);
    expect(two.pullsPerMinute).toBeCloseTo(4, 9);
  });
  it('a screen that was jerky for the last two fifths of a run is not summed up as smooth', () => {
    const half = summarizePages(Array.from({ length: 180 }, (_, n) => ({ at: (n + 1) * 10, spot: 1, d: page(n < 108 ? {} : { frames: 150, frameP95: 66 }) })))[0];
    expect(half.frameP95).toBe(66);
    // control: one bad moment in half an hour is not the whole run, and does show in the longest wait for a picture
    const once = summarizePages(Array.from({ length: 180 }, (_, n) => ({ at: (n + 1) * 10, spot: 1, d: page(n === 50 ? { frameP95: 66 } : {}) })))[0];
    expect(once.frameP95).toBe(17);
  });
  it('the graphics chip: one report without it is enough to say so, and "the browser does not say" is not "used"', () => {
    const chip = (...v: number[]): string => summarizePages(v.map((noGpu, n) => ({ at: n * 10, spot: 1, d: page({ noGpu }) })))[0].chip;
    expect([chip(0, 0), chip(0, 1), chip(2, 1), chip(2, 2), chip(0, 2)]).toEqual(['used', 'none', 'none', 'unknown', 'unknown']);
  });
  it('time a page was hidden does not count against its picture rate, and is shown', () => {
    const [s] = summarizePages([{ at: 10, spot: 1, d: page({ hiddenMs: 5000, frames: 300 }) }]);
    expect(s.fps).toBe(60);
    expect(s.hidden).toBe(0.5);
    const [never] = summarizePages([{ at: 10, spot: 1, d: page({ hiddenMs: 10_000, frames: 0 }) }]);
    expect(never.fps).toBe(0);
  });
  it('shows when the game turned the picture quality down during a run: a high picture rate at low quality is not the same result', () => {
    const [s] = summarizePages([{ at: 10, spot: 1, d: page({ level: 3 }) }, { at: 20, spot: 1, d: page({ level: 1 }) }]);
    expect([s.levelMin, s.levelMax]).toEqual([1, 3]);
  });
  it('the street\'s own numbers', () => {
    const s = summarizeServer([{ at: 10, d: street() }, { at: 20, d: street({ ticks: 240, gapMax: 700, players: 6, faults: 1, dropped: 2 }) }]);
    expect(s).toMatchObject({ tickRate: 27, gapMax: 700, playersMax: 6, faults: 1, dropped: 2 });
    expect(summarizeServer([])).toMatchObject({ tickRate: 0, minutes: 0 });
  });
  it('the download has one line per row, in time order, each as wide as the heading, and only numbers after the first word', () => {
    const csv = runToCsv([{ at: 20, spot: 1, d: page() }, { at: 10, spot: 3, d: page() }], [{ at: 10, d: street() }]);
    const lines = csv.trimEnd().split('\r\n').map((l) => l.split(','));
    expect(lines).toHaveLength(4);
    expect(lines.slice(1).map((l) => l.slice(0, 3))).toEqual([['street', '10', '0'], ['page', '10', '3'], ['page', '20', '1']]);
    for (const l of lines) expect(l).toHaveLength(3 + PAGE_FIELDS.length + SERVER_FIELDS.length);
    for (const l of lines.slice(1)) for (const cell of l.slice(1)) expect(cell).toMatch(/^\d*$/);
  });
});
