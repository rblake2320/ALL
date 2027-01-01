/** The results page's words and verdicts, worked out from stored numbers. PURE: no street, no browser. */
import { describe, expect, it } from 'vitest';
import { packReport, packServerRow, PAGE_FIELDS, runToCsv, TARGETS, type PageField, type ServerField } from '../../../src/shared/townNet/report';
import { pageRowsOf, resultCards, verdict, type ResultCard } from '../pages/results';
import type { RunRow } from '../src/book';

const GOOD: Record<PageField, number> = {
  ms: 10_000, hiddenMs: 0, frames: 600, frameP95: 17, frameMax: 30, slowFrames: 0, delay: 40, delayMax: 70, updates: 150, gapMax: 90,
  pulls: 0, pullCm: 0, steps: 250, connects: 1, kb: 90, memMb: 300, kpx: 2074, noGpu: 0, zombies: 4, level: 4,
};
const STREET: Record<ServerField, number> = { ms: 10_000, ticks: 300, gapMax: 40, players: 4, msgsIn: 400, msgsOut: 600, kbOut: 360, held: 0, ended: 0, dropped: 0, faults: 0 };
/** Ten minutes of one row every ten seconds; `page` changes a screen's numbers. */
const run = (page: (spot: number, n: number) => Partial<Record<PageField, number>> = () => ({}), street: (n: number) => Partial<Record<ServerField, number>> = () => ({}), spots = [1, 2, 3, 4]): RunRow[] =>
  Array.from({ length: 60 }, (_, n) => ({
    at: (n + 1) * 10, street: packServerRow({ ...STREET, ...street(n) }),
    pages: spots.map((s) => [s, ...packReport({ ...GOOD, ...page(s, n) })]),
  }));
const judge = (rows: RunRow[], restarts = 0, screens = 0): { ok: boolean | null; text: string; cards: ResultCard[] } => {
  const cards = resultCards({ restarts, screens }, rows);
  return { ...verdict(cards), cards };
};

describe('the verdict', () => {
  it('two Sparks with two windows each, all good: it held up', () => {
    const v = judge(run());
    expect(v.text).toBe('It held up: the street and all 4 screens stayed within every target.');
    expect([v.ok, v.cards.map((c) => c.title)]).toEqual([true, ['The street', 'Screen 1', 'Screen 2', 'Screen 3', 'Screen 4']]);
  });
  it('nobody took part: nothing is claimed', () => {
    expect(judge(run(undefined, undefined, []))).toMatchObject({ ok: null, text: 'No screen reported during this run, so there is nothing to judge.' });
    expect(judge([])).toMatchObject({ ok: null });
  });
  // each target on its own: just inside passes, just outside is named with its screen
  const edges: [string, Partial<Record<PageField, number>>, Partial<Record<PageField, number>>][] = [
    ['pictures a second', { frames: TARGETS.fps * 10 }, { frames: TARGETS.fps * 10 - 1 }],
    ['95 of 100 pictures ready within', { frameP95: TARGETS.frameP95 }, { frameP95: TARGETS.frameP95 + 1 }],
    ['delay to the street and back', { delay: TARGETS.delay }, { delay: TARGETS.delay + 1 }],
    ['graphics chip', { noGpu: 0 }, { noGpu: 1 }],
    ['in the background', { hiddenMs: 500 }, { hiddenMs: 600 }],
  ];
  it.each(edges)('%s', (what, inside, outside) => {
    expect(judge(run((s) => (s === 2 ? inside : {}))).ok).toBe(true);
    const v = judge(run((s) => (s === 2 ? outside : {})));
    expect([v.ok, v.text]).toEqual([false, `Outside the targets: Screen 2: ${what}.`]);
  });
  it('one long wait for news, one lost connection, and pulls: named once each', () => {
    expect(judge(run((s, n) => (s === 3 && n === 30 ? { gapMax: TARGETS.gapMax + 1 } : {}))).text).toBe('Outside the targets: Screen 3: longest wait for news of the others.');
    expect(judge(run((s, n) => (s === 1 && n >= 30 ? { connects: 2 } : {}))).text).toBe('Outside the targets: Screen 1: lost connections.');
    expect(judge(run((s, n) => (s === 1 && n < 10 ? { pulls: 1 } : {}))).ok).toBe(true); // ten in ten minutes: one a minute
    expect(judge(run((s, n) => (s === 1 && n < 11 ? { pulls: 1 } : {}))).text).toBe('Outside the targets: Screen 1: pulled back by the street.');
  });
  it('the street itself: slow steps, a pause, a restart, an error', () => {
    expect(judge(run(undefined, () => ({ ticks: 290 }))).ok).toBe(true);
    expect(judge(run(undefined, () => ({ ticks: 289 }))).text).toBe('Outside the targets: The street: steps a second.');
    expect(judge(run(undefined, (n) => (n === 5 ? { gapMax: 501 } : {}))).text).toBe('Outside the targets: The street: longest pause.');
    expect(judge(run(), 1).text).toBe('Outside the targets: The street: restarts while people were there.');
    expect(judge(run(undefined, (n) => (n === 5 ? { faults: 1 } : {}))).text).toBe('Outside the targets: The street: errors caught.');
  });
  it('a screen that was gone before the end is not called good, however good it was while it was there', () => {
    const leaves = (at: number): RunRow[] => run().map((r) => ({ ...r, pages: r.pages.filter(([spot]) => spot !== 2 || r.at <= at) }));
    const v = judge(leaves(300), 0, 4);
    expect(v.text).toBe('Outside the targets: Screen 2: gone before the end.');
    expect(v.cards[2].lines[0].value).toBe('last heard of after 5.0 of 10.0 minutes');
    // control: two reports missed at the very end is a page that was closed with the run
    expect(judge(leaves(580), 0, 4).ok).toBe(true);
  });
  it('a screen that died before its first report is in the results: nobody has to count the windows', () => {
    const v = judge(run(undefined, undefined, [1, 3]), 0, 4);
    expect(v.cards.map((c) => c.title)).toEqual(['The street', 'Screen 1', 'Screen 2', 'Screen 3', 'Screen 4']);
    expect(v.text).toBe('Outside the targets: Screen 2: never reported; Screen 4: never reported.');
    expect(v.cards[2].lines).toHaveLength(1);
    // a run stopped before anybody's first report says nothing about anybody
    expect(judge([], 0, 4)).toMatchObject({ ok: null, text: 'No screen reported during this run, so there is nothing to judge.' });
  });
  it('a browser that does not say which graphics chip it has: not judged, and not called used', () => {
    const v = judge(run((s) => (s === 2 ? { noGpu: 2 } : {})));
    expect(v.ok).toBe(true);
    expect(v.cards[2].lines.find((l) => l.label === 'Graphics chip')).toMatchObject({ value: 'the browser does not say', ok: null });
  });
  it('a screen that was never visible is not judged on its pictures, but on being hidden', () => {
    const v = judge(run((s) => (s === 4 ? { hiddenMs: 10_000, frames: 0, frameP95: 0 } : {})));
    expect(v.text).toBe('Outside the targets: Screen 4: in the background.');
  });
  it('a delay that was never measured is not called good', () => {
    const v = judge(run((s) => (s === 1 ? { delay: 0, delayMax: 0 } : {})));
    const line = v.cards[1].lines.find((l) => l.label === 'Delay to the street and back')!;
    expect([line.value, line.ok]).toEqual(['not measured', null]);
  });
});

describe('the words', () => {
  const value = (rows: RunRow[], card: number, label: string): string => resultCards({ restarts: 0, screens: 0 }, rows)[card].lines.find((l) => l.label === label)!.value;
  it('connections that ended', () => {
    expect(value(run(), 0, 'Connections that ended')).toBe('none');
    expect(value(run(undefined, (n) => (n < 3 ? { ended: 1 } : {})), 0, 'Connections that ended')).toBe('3, none of them ended by the street');
    expect(value(run(undefined, (n) => (n < 3 ? { ended: 1, dropped: n === 0 ? 1 : 0 } : {})), 0, 'Connections that ended')).toBe('3, 1 of them ended by the street');
  });
  it('picture quality that changed, memory the browser keeps to itself, a large number', () => {
    expect(value(run((_s, n) => ({ level: n < 30 ? 4 : 2 })), 1, 'Picture quality the game chose')).toBe('medium to ultra');
    expect(value(run(() => ({ memMb: 0 })), 1, 'Page memory, start and end')).toBe('the browser does not say');
    expect(value(run((_s, n) => ({ memMb: 300 + n })), 1, 'Page memory, start and end')).toBe('300 and 359 MB');
    expect(value(run(undefined, () => ({ kbOut: 20_000 })), 0, 'Data sent')).toBe('120,000 kB a minute');
  });
  it('the download has every stored number under its own heading, and nothing that a spreadsheet would run', () => {
    const rows = run();
    const csv = runToCsv(pageRowsOf(rows), rows.map((r) => ({ at: r.at, d: r.street })));
    const [head, ...lines] = csv.trimEnd().split('\r\n').map((l) => l.split(','));
    expect(lines).toHaveLength(60 * 5);
    expect(new Set(lines.map((l) => l.length))).toEqual(new Set([head.length]));
    const first = lines.find((l) => l[0] === 'page')!;
    for (const f of PAGE_FIELDS) expect(first[head.indexOf(`page_${f.id}`)], f.id).toBe(String(GOOD[f.id]));
    expect(csv).toMatch(/^[\w,\r\n]+$/);
  });
});
