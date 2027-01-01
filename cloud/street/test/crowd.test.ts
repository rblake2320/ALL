/**
 * A full street of 24 and four full streets of 96, each player with the page's own walking code, on Cloudflare's own
 * server software. Nobody sees or hears of anybody on another street.
 * Data collected: the test run the street itself records while they walk. The numbers are printed at the end.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { summarizeServer } from '../../../src/shared/townNet/report';
import { ROOM_CAPACITY, WALK_SPEED } from '../../../src/shared/townNet/room';
import type { OwnerState, RunDetail } from '../src/api';
import { LOOK, newWindow, PagePlayer, sleep, TestStreet } from './street';

let s: TestStreet;
beforeAll(async () => {
  s = await (await TestStreet.start()).own();
});
afterAll(() => s.close());

const STREETS = 4;

it.each([[1, 10_000], [STREETS, 10_000]])('%i full street(s) walk: nobody is pulled back, everybody sees exactly those on their street, where they are', async (streets, ms) => {
  const all = streets * ROOM_CAPACITY;
  const codes: string[] = [];
  for (let i = 0; i <= all; i++) codes.push((await s.invite(`Screen ${streets}-${i + 1}`)).code);
  const { run } = (await s.ask('run', { on: true })) as OwnerState;
  const crowd: PagePlayer[] = [];
  const windows = codes.map(newWindow);
  for (let i = 0; i < all; i++) crowd.push(await PagePlayer.join(s, codes[i], { window: windows[i] }));
  const streetOf = (i: number): number => Math.floor(i / ROOM_CAPACITY);

  // each on a course of its own, changing direction every second
  const from = performance.now();
  await PagePlayer.walkAll(crowd, ms, (n, step) => {
    const a = n * 1.7 + Math.floor(step / 30) * 2.4;
    return [Math.cos(a), Math.sin(a)];
  });
  await sleep(700);

  crowd.forEach((p, i) => {
    expect(p.link.unreadable).toEqual([]);
    expect(p.link.closed).toBeNull();
    expect(p.core.corrections, 'times pulled back').toBe(0);
    expect(p.core.playerCount).toBe(ROOM_CAPACITY);
    // a position report holds the others, not the one it goes to; ids start at 1 on every street, so places are compared below as well
    const mates = crowd.filter((o, k) => o !== p && streetOf(k) === streetOf(i)).map((o) => o.link.id).sort((a, b) => a - b);
    expect(p.link.last('snap')!.p.map((r) => r[0]).sort((a, b) => a - b)).toEqual(mates);
  });
  // where I stand on my own screen is where I stand on every other screen of my street, to the centimetre that is sent
  crowd.forEach((me, i) => {
    const mine = me.core.self(performance.now())!;
    expect(me.core.stepsWalked).toBeGreaterThan(100);
    crowd.forEach((other, k) => {
      if (other === me || streetOf(k) !== streetOf(i)) return;
      const [x, z] = other.link.where(me.link.id)!;
      expect(Math.abs(x - mine.x)).toBeLessThanOrEqual(0.0051);
      expect(Math.abs(z - mine.z)).toBeLessThanOrEqual(0.0051);
    });
  });
  const waits = crowd.map((p) => p.link.longestWait(from));
  expect(Math.max(...waits), 'longest wait for a position report (ms)').toBeLessThan(1000);

  if (streets === STREETS) {
    expect((await s.ask('state', {})) as OwnerState).toMatchObject({ players: all, capacity: all });
    const late = await s.open(codes[all]);
    late.send({ t: 'hello', v: 2, name: 0, look: LOOK });
    expect(await late.bye()).toBe('full');
    const check = (await s.ask('check', {})) as { name: string; ok: boolean }[];
    expect(check).toEqual([expect.objectContaining({ name: 'There is room for two test zombies', ok: false })]);
    // somebody's line dies on a full street, which has not noticed yet: their window still gets back in
    const lost = crowd.pop()!;
    lost.link.line.pause();
    const back = await s.join(codes[all - 1], { window: windows[all - 1] });
    expect(back.id).toBeGreaterThan(0);
    lost.link.line.resume();
    expect(await lost.link.bye()).toBe('replaced');
    // one leaves: the place is free at once
    crowd[0].link.leave();
    await crowd[1].link.next('leave');
    const next = await s.join(codes[all]);
    expect(next.id).toBeGreaterThan(0);
    next.leave();
    back.leave();
  } else {
    // the 25th is not turned away any more: they start the next street, alone
    const next = await PagePlayer.join(s, codes[all]);
    await sleep(300);
    expect(next.core.playerCount).toBe(1);
    next.link.leave();
  }

  await s.ask('run', { on: false });
  const d = (await s.ask('run/read', { id: run!.id })) as RunDetail;
  const sum = summarizeServer(d.rows.map((r) => ({ at: r.at, d: r.street })));
  expect(sum).toMatchObject({ faults: 0, held: 0 });
  expect(sum.playersMax).toBeGreaterThanOrEqual(all);
  expect(sum.tickRate).toBeGreaterThan(29);
  expect(sum.tickRate).toBeLessThan(31);
  console.info(`[data] ${all} players walking on Cloudflare's local server software: ${JSON.stringify({ ...sum, longestWaitMs: Math.round(Math.max(...waits)), walkSpeed: WALK_SPEED })}`);
  for (const p of crowd) p.link.leave();
  await sleep(500);
}, 90_000);
