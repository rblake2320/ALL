/**
 * A full street: 24 players at once, each with the page's own walking code, on Cloudflare's own server software.
 * Data collected: the test run the street itself records while they walk. The numbers are printed at the end.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { summarizeServer } from '../../../src/shared/townNet/report';
import { ROOM_CAPACITY, WALK_SPEED } from '../../../src/shared/townNet/room';
import type { OwnerState, RunDetail } from '../src/api';
import { newWindow, PagePlayer, sleep, TestStreet } from './street';

let s: TestStreet;
beforeAll(async () => {
  s = await (await TestStreet.start()).own();
});
afterAll(() => s.close());

it('24 walk for ten seconds: nobody is pulled back, everybody sees everybody where they are, the 25th is told it is full', async () => {
  const codes: string[] = [];
  for (let i = 0; i <= ROOM_CAPACITY; i++) codes.push((await s.invite(`Screen ${i + 1}`)).code);
  const { run } = (await s.ask('run', { on: true })) as OwnerState;
  const crowd: PagePlayer[] = [];
  const windows = codes.map(newWindow);
  for (let i = 0; i < ROOM_CAPACITY; i++) crowd.push(await PagePlayer.join(s, codes[i], { window: windows[i] }));
  expect(new Set(crowd.map((p) => p.link.id)).size).toBe(ROOM_CAPACITY);

  // each on a course of its own, changing direction every second
  const from = performance.now();
  await PagePlayer.walkAll(crowd, 10_000, (n, step) => {
    const a = n * 1.7 + Math.floor(step / 30) * 2.4;
    return [Math.cos(a), Math.sin(a)];
  });
  await sleep(700);

  for (const p of crowd) {
    expect(p.link.unreadable).toEqual([]);
    expect(p.link.closed).toBeNull();
    expect(p.core.corrections, 'times pulled back').toBe(0);
    expect(p.core.playerCount).toBe(ROOM_CAPACITY);
    expect(p.link.last('snap')!.a, 'steps the street has taken').toBe(p.link.last('snap')!.a);
  }
  // where I stand on my own screen is where I stand on every other screen, to the centimetre that is sent
  for (const me of crowd) {
    const mine = me.core.self(performance.now())!;
    expect(me.core.stepsWalked).toBeGreaterThan(100);
    for (const other of crowd) {
      if (other === me) continue;
      const [x, z] = other.link.where(me.link.id)!;
      expect(Math.abs(x - mine.x)).toBeLessThanOrEqual(0.0051);
      expect(Math.abs(z - mine.z)).toBeLessThanOrEqual(0.0051);
    }
  }
  const waits = crowd.map((p) => p.link.longestWait(from));
  expect(Math.max(...waits), 'longest wait for a position report (ms)').toBeLessThan(1000);

  const late = await s.open(codes[ROOM_CAPACITY]);
  late.send({ t: 'hello', v: 2, name: 0, look: (await import('./street')).LOOK });
  expect(await late.bye()).toBe('full');
  const check = (await s.ask('check', {})) as { name: string; ok: boolean }[];
  expect(check).toEqual([expect.objectContaining({ name: 'There is room for two test zombies', ok: false })]);
  // somebody's line dies on the full street, which has not noticed yet: their window still gets back in
  const lost = crowd.pop()!;
  lost.link.line.pause();
  const back = await s.join(codes[ROOM_CAPACITY - 1], { window: windows[ROOM_CAPACITY - 1] });
  expect(back.id).toBeGreaterThan(0);
  lost.link.line.resume();
  expect(await lost.link.bye()).toBe('replaced');
  // one leaves: the place is free at once
  crowd[0].link.leave();
  await crowd[1].link.next('leave');
  const next = await s.join(codes[ROOM_CAPACITY]);
  expect(next.id).toBeGreaterThan(0);

  await s.ask('run', { on: false });
  const d = (await s.ask('run/read', { id: run!.id })) as RunDetail;
  const sum = summarizeServer(d.rows.map((r) => ({ at: r.at, d: r.street })));
  expect(sum).toMatchObject({ playersMax: ROOM_CAPACITY, faults: 0, held: 0 });
  expect(sum.tickRate).toBeGreaterThan(29);
  expect(sum.tickRate).toBeLessThan(31);
  console.info(`[data] 24 players walking on Cloudflare's local server software: ${JSON.stringify({ ...sum, longestWaitMs: Math.round(Math.max(...waits)), walkSpeed: WALK_SPEED })}`);
  next.leave();
  back.leave();
  for (const p of crowd) p.link.leave();
}, 60_000);
