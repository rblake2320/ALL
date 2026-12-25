/**
 * Connections that go wrong slowly: silent ones, ones that stop reading, one that sends something enormous. They all
 * run at the same time, because each has to wait for a limit of up to half a minute.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sleep, TestStreet, type Player } from './street';

let s: TestStreet;
let bystander: Player;
let stop: () => void;
let from = 0;
beforeAll(async () => {
  s = await (await TestStreet.start()).own();
  bystander = await s.join((await s.invite('Bystander')).code);
  stop = bystander.keepAlive();
  from = performance.now();
});
afterAll(async () => {
  stop();
  await s.close();
});
/** How a visit ends by itself, and after how many seconds. */
const ending = async (p: Player, since: number, ms: number): Promise<{ why: string; after: number }> => {
  const why = await p.bye(ms);
  return { why, after: (performance.now() - since) / 1000 };
};

describe.concurrent('a connection that', () => {
  it('never says hello is ended after five seconds', async () => {
    const p = await s.open((await s.invite('No hello')).code);
    const e = await ending(p, performance.now(), 9000);
    expect(e.why).toBe('idle');
    expect(e.after).toBeGreaterThan(4.5);
    expect(e.after).toBeLessThan(7);
  });
  it('only pings and never says hello is ended after five seconds too', async () => {
    const p = await s.open((await s.invite('Only pings')).code);
    const t = performance.now();
    const end = p.keepAlive(500);
    expect(await ending(p, t, 9000)).toMatchObject({ why: 'idle' });
    end();
  });
  it('reads but never says it has received anything is let go after 25 seconds; control: one that pings stays', async () => {
    const code = (await s.invite('Silent')).code;
    const [p, control] = [await s.join(code), await s.join(code)];
    const t = performance.now();
    const end = control.keepAlive(4000);
    const e = await ending(p, t, 34_000);
    expect(e.why).toBe('slow');
    expect(e.after).toBeGreaterThan(22);
    expect(e.after).toBeLessThan(28);
    await sleep(3000);
    expect(control.closed).toBeNull();
    end();
    control.leave();
  });
  it('stops reading is sent no more after ten seconds and let go after 25, with the reason waiting for it', async () => {
    const p = await s.join((await s.invite('Lost signal')).code);
    await p.next('snap');
    const t = performance.now();
    p.line.pause();
    await bystander.until('the street to let it go', () => bystander.got.some((m) => m.t === 'leave' && m.id === p.id), 34_000);
    const after = (performance.now() - t) / 1000;
    expect(after).toBeGreaterThan(22);
    expect(after).toBeLessThan(28);
    const had = p.snapsAt.length;
    p.line.resume();
    expect(await p.bye()).toBe('slow');
    // ten seconds of reports were waiting for it, not twenty-five
    expect(p.snapsAt.length - had).toBeLessThan(170);
    expect(p.snapsAt.length - had).toBeGreaterThan(100);
  });
  it('sends 33 MB at once is ended, and a new one with the same invite gets in', async () => {
    const code = (await s.invite('Enormous')).code;
    const p = await s.join(code);
    p.ws.send(Buffer.alloc(33 * 1024 * 1024, 120), { binary: false }, () => {});
    await p.until('the connection to end', () => p.closed, 38_000);
    expect(p.closed!.code).toBe(1009);
    const next = await s.join(code);
    expect(next.id).toBeGreaterThan(0);
    next.leave();
  });
});

it('after all of that the bystander has missed nothing, and the street has caught no error', async () => {
  await sleep(300);
  expect(bystander.closed).toBeNull();
  expect(bystander.unreadable).toEqual([]);
  expect(bystander.longestWait(from), 'longest wait for a position report (ms)').toBeLessThan(1000);
  expect((await s.state()).players).toBe(1);
  expect(s.logged().filter((l) => l.event === 'fault')).toEqual([]);
});
