/**
 * The street in real browsers: two people with invites of their own meet on the built street, a test run measures
 * them, one is sent away, and the street is restarted under the other. Data collected: the run's own numbers. They say
 * how this machine draws without a graphics chip, not how the game looks on a real computer.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { WALK_SPEED } from '../../../../src/shared/townNet/room';
import type { InviteView, OwnerState, RunDetail } from '../../src/api';
import { resultCards } from '../../pages/results';
import { sleep, TestStreet } from '../street';
import { axeProblems, fitsEverywhere, launch, shot, type Browser } from './browser';
import { agree, is, others, PHONE, players, pulls, self, status, visit, type Visitor } from './visitor';

/** A better look must not come at the price of a street that a phone cannot open: raise this knowingly, with a measurement. */
const FIRST_VISIT_MB = 15;

let s: TestStreet;
let browser: Browser;
let first: InviteView;
let a: Visitor;
let b: Visitor;
beforeAll(async () => {
  s = await (await TestStreet.start()).own();
  first = await s.invite('First');
  const second = await s.invite('Second');
  browser = await launch();
  [a, b] = await Promise.all([visit(browser, s, `/#i=${first.code}`), visit(browser, s, `/#i=${second.code}`)]);
  await agree(a); // first in is screen 1 of a test run
  await players(a, 1);
  await agree(b);
});
afterAll(async () => {
  await browser?.close();
  await s?.close();
});

it('two people see each other, and one watches the other walk', async () => {
  expect(await a.page.getByText('W A S D or the arrow keys').isVisible(), 'told how to walk').toBe(true);
  await Promise.all([players(a, 2), players(b, 2)]);
  await sleep(1000);
  const from = await self(a);
  expect(Math.hypot((await others(b))[0].x - from.x, (await others(b))[0].z - from.z)).toBeLessThan(0.02);
  let sawWalking = false;
  await a.page.keyboard.down('ArrowRight');
  const t = performance.now();
  // a browser drawing without a graphics chip walks slower than the clock, so walk until the distance is there
  while (performance.now() - t < 15_000 && Math.hypot((await self(a)).x - from.x, (await self(a)).z - from.z) < 5.2) {
    sawWalking ||= (await others(b))[0].moving;
    await sleep(100);
  }
  await a.page.keyboard.up('ArrowRight');
  const took = (performance.now() - t) / 1000;
  await sleep(1200);
  const [mine, seen] = [await self(a), (await others(b))[0]];
  const walked = Math.hypot(mine.x - from.x, mine.z - from.z);
  expect(walked).toBeGreaterThan(2);
  expect(walked).toBeLessThan(WALK_SPEED * (took + 0.5));
  expect(Math.hypot(seen.x - mine.x, seen.z - mine.z)).toBeLessThan(0.02);
  expect([sawWalking, seen.moving]).toEqual([true, false]);
  expect(await pulls(a)).toBe(0);
  expect(await a.page.locator('.town-label').allInnerTexts()).toEqual(expect.arrayContaining([expect.stringMatching(/\(you\)$/)]));
  expect(await a.page.getByText('W A S D or the arrow keys').isVisible(), 'the help makes way once somebody walks').toBe(false);
  await a.page.getByText('How to walk').click();
  expect(await a.page.getByText('W A S D or the arrow keys').isVisible(), 'and can be opened again').toBe(true);
  await a.page.getByText('How to walk').click();
  await shot(a.page, 'street-two');
});

it('somebody on a phone walks with a finger: the zombie follows it and stops with it, the page does not move', async () => {
  // Without a graphics chip every open page is drawn by the processor: three full-size ones starved the page that was joining (60 s
  // were not enough on a slow machine). The two that only stand by are small meanwhile.
  const sizes = [a, b].map((v) => v.page.viewportSize());
  for (const v of [a, b]) await v.page.setViewportSize({ width: 320, height: 240 });
  const p = await visit(browser, s, `/#i=${(await s.invite('Phone')).code}`, PHONE);
  await p.page.getByRole('button', { name: 'I am 18 or over. Go in' }).tap();
  await players(p, 3);
  const from = await self(p);
  const finger = await p.ctx.newCDPSession(p.page); // real touches, which the browser may also take for scrolling
  const touch = (type: string, x?: number, y?: number): Promise<void> => finger.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  await touch('touchStart', 180, 560);
  for (let i = 1; i <= 8; i++) await touch('touchMove', 180 + i * 10, 560 + i * 4);
  /** How far they get from `p0` while the finger does nothing; by distance, as this screen shows few pictures a second. */
  const walksOn = async (p0: { x: number; z: number }, tiles: number): Promise<{ x: number; z: number }> => {
    for (let i = 0; ; i++) {
      const at = await self(p);
      if (Math.hypot(at.x - p0.x, at.z - p0.z) >= tiles) return at;
      expect(i, 'the zombie stands although the finger is down').toBeLessThan(150);
      await sleep(100);
    }
  };
  await walksOn(await walksOn(from, 2), 1);
  await touch('touchEnd');
  await sleep(1200);
  const there = await self(p);
  await sleep(1000);
  expect(await self(p), 'stands once the finger is up').toEqual({ ...there, moving: false });
  expect(await p.page.evaluate(() => [scrollX, scrollY, visualViewport!.scale])).toEqual([0, 0, 1]);
  expect((await others(a)).some((o) => Math.hypot(o.x - there.x, o.z - there.z) < 0.02), 'the others see them there').toBe(true);
  expect(p.errors).toEqual([]);
  await shot(p.page, 'street-phone');
  await p.ctx.close();
  await players(a, 2);
  for (const [k, v] of [a, b].entries()) await v.page.setViewportSize(sizes[k]!);
});

it('a first visit is small enough for a phone on mobile data', async () => {
  const mb = (v: Visitor): number => v.bytes / 1_000_000;
  console.log(`[data] a first visit downloads ${mb(a).toFixed(1)} MB in ${a.asked.length} files, the other window ${mb(b).toFixed(1)} MB in ${b.asked.length}`);
  expect(mb(a)).toBeGreaterThan(1); // the measuring works
  expect(mb(a)).toBeLessThan(FIRST_VISIT_MB);
});

it('the page connects to its own street and to nothing else', async () => {
  const hosts = new Set([...a.asked, ...a.sockets, ...b.asked, ...b.sockets].filter((u) => /^(https?|wss?):/.test(u)).map((u) => new URL(u).host));
  expect([...hosts]).toEqual([s.url.host]);
  const tried = await a.page.evaluate(() => fetch('https://example.com/').then(() => 'reached', () => 'refused'));
  expect(tried).toBe('refused');
  expect(await a.page.evaluate(() => Object.keys(localStorage).sort())).toEqual(['street.agreed.v1', 'street.invite']);
});

it('a test run: both are told, walk by themselves, and are measured', async () => {
  a.errors.length = 0; // the refused try above is noted by the browser
  const { run } = (await s.ask('run', { on: true })) as OwnerState;
  await a.page.getByText('Test run on, screen 1.').waitFor();
  await b.page.getByText('Test run on, screen 2.').waitFor();
  await fitsEverywhere(a.page, 'street-run', '#town-panel');
  await a.page.setViewportSize({ width: 360, height: 740 });
  await sleep(1000);
  const boxes = await a.page.evaluate(() => ['#town-panel', '.town-label--me'].map((q) => document.querySelector(q)!.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes[1].top, 'on a phone the panel leaves your own zombie in sight').toBeGreaterThanOrEqual(boxes[0].bottom);
  await a.page.setViewportSize({ width: 640, height: 400 });
  expect(await axeProblems(a.page)).toEqual([]);
  const from = [await self(a), await self(b)];
  await a.page.getByLabel('Walk by itself').check();
  await b.page.getByLabel('Walk by itself').check();
  await sleep(21_000);
  const now = [await self(a), await self(b)];
  now.forEach((p, i) => expect(Math.hypot(p.x - from[i].x, p.z - from[i].z), `screen ${i + 1} walks`).toBeGreaterThan(1));
  await s.ask('run', { on: false });
  await a.page.locator('#town-run').waitFor({ state: 'hidden' });
  const d = (await s.ask('run/read', { id: run!.id })) as RunDetail;
  const cards = resultCards(d.run, d.rows);
  expect(cards.map((c) => c.title)).toEqual(['The street', 'Screen 1', 'Screen 2']);
  const value = (card: number, label: string): string => cards[card].lines.find((l) => l.label === label)!.value;
  for (const i of [1, 2]) {
    expect(value(i, 'Graphics chip'), 'this machine has none, and the page notices').toBe('not used: the processor draws the pictures');
    expect(value(i, 'Pulled back by the street')).toBe('0.0 a minute');
    expect(value(i, 'Lost connections')).toBe('0');
    expect(value(i, 'Delay to the street and back')).toMatch(/^\d+ ms/);
    expect(parseFloat(value(i, 'Pictures a second'))).toBeGreaterThan(0);
  }
  expect(cards[0].lines.filter((l) => l.ok === false)).toEqual([]);
  console.info(`[data] two browsers on this machine, no graphics chip: ${JSON.stringify(cards.map((c) => [c.title, c.lines.map((l) => `${l.label}: ${l.value}`)]))}`);
});

it('a screen that walks by itself is kept from going dark, and only as long as it does', async () => {
  // this browser refuses the real thing without a screen, so a stand-in notes what the page asks for
  await a.page.evaluate(() => {
    const w = window as unknown as { __awake: string[] };
    w.__awake = [];
    const request = (kind: string): Promise<{ release(): Promise<void> }> => {
      w.__awake.push(kind);
      return Promise.resolve({ release: () => (w.__awake.push('released'), Promise.resolve()) });
    };
    Object.defineProperty(navigator, 'wakeLock', { value: { request } });
  });
  const asked = (): Promise<string[]> => a.page.evaluate(() => (window as unknown as { __awake: string[] }).__awake);
  await s.ask('run', { on: true });
  await a.page.getByLabel('Walk by itself').uncheck();
  expect(await asked()).toEqual([]);
  await a.page.getByLabel('Walk by itself').check();
  await a.page.waitForFunction(() => (window as unknown as { __awake: string[] }).__awake.length > 0);
  expect(await asked()).toEqual(['screen']);
  await a.page.getByLabel('Walk by itself').uncheck();
  expect(await asked()).toEqual(['screen', 'released']);
  await s.ask('run', { on: false });
});

it('a reload comes straight back in: the invite and the agreement are remembered', async () => {
  await b.page.reload();
  await players(b, 2);
  await b.page.waitForLoadState('networkidle'); // the next step stops the server for a moment, files included
  expect(await b.page.locator('#town-gate').isVisible()).toBe(false);
});

it('an update of the street under them: both are back within seconds, by themselves', async () => {
  const t = performance.now();
  await s.restart();
  await Promise.all([players(a, 2), players(b, 2)]);
  console.info(`[data] both pages were back ${Math.round(performance.now() - t)} ms after the street was restarted`);
  expect(performance.now() - t).toBeLessThan(15_000);
});

it('an invite that is switched off: its page says so and stops trying, the other goes on', async () => {
  await s.ask('invite/set', { id: first.id, on: false });
  await is(a, 'stopped');
  expect(await status(a)).toMatch(/invite/i);
  expect(await a.page.locator('#town-help').isVisible(), 'nothing to walk on').toBe(false);
  await players(b, 1);
  const n = a.sockets.length;
  await sleep(3000);
  expect(a.sockets).toHaveLength(n);
  await shot(a.page, 'street-switched-off');
});

it('switched on again, "Try again" brings that page back', async () => {
  await s.ask('invite/set', { id: first.id, on: true });
  await a.page.getByRole('button', { name: 'Try again' }).click();
  await Promise.all([players(a, 2), players(b, 2)]);
  expect(await a.page.locator('#town-actions button').count()).toBe(0);
});

it('a closed street says so and says when it tries again; no page threw an error', async () => {
  await s.ask('street', { open: false });
  await is(b, 'retrying');
  expect(await status(b)).toMatch(/closed/i);
  await fitsEverywhere(b.page, 'street-closed', '#town-panel');
  // the browser itself notes a connection that a restart cut off or could not make; pages cannot prevent that
  const own = (v: Visitor): string[] => v.errors.filter((e) => !/WebSocket connection to .* failed/.test(e));
  expect([own(a), own(b)]).toEqual([[], []]);
});
