/** The street page behind a line that goes wrong, as a phone's does. Data collected: none. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { OwnerState, RunDetail } from '../../src/api';
import { sleep, TestStreet, type Player } from '../street';
import { launch, type Browser } from './browser';
import { Relay } from './relay';
import { agree, is, players, self, status, visit, type Visitor } from './visitor';

let s: TestStreet;
let browser: Browser;
let line: Relay;
let v: Visitor;
let inviteId = '';
let other: Player;
beforeAll(async () => {
  s = await (await TestStreet.start()).own();
  browser = await launch();
  line = await Relay.before(s);
  other = await s.join((await s.invite('Other')).code);
  other.keepAlive();
  const mine = await s.invite('Phone');
  inviteId = mine.id;
  v = await visit(browser, line.url, `/#i=${mine.code}`);
  await agree(v);
  await players(v, 2);
});
afterAll(async () => {
  await browser?.close();
  line?.close();
  await s?.close();
});
const spot = (): Promise<number> => v.page.evaluate(() => (window as unknown as { __town: { spot(): number } }).__town.spot());
const here = async (): Promise<number> => (await s.state()).invites.find((i) => i.id === inviteId)!.here;

it('the way to the street stalls for eight seconds while somebody walks: they are not thrown out, and stand where they think they stand', async () => {
  await v.page.keyboard.down('ArrowRight');
  await sleep(1000);
  line.hold();
  await sleep(4000);
  await v.page.keyboard.up('ArrowRight');
  await v.page.keyboard.down('ArrowLeft');
  await sleep(4000);
  line.release();
  await sleep(1500);
  await v.page.keyboard.up('ArrowLeft');
  await sleep(1500);
  expect([await status(v), v.sockets.length]).toEqual(['2 zombies on the street.', 1]);
  const me = await self(v);
  const [, x, z] = other.last('snap')!.p[0];
  expect(Math.hypot(x - me.x, z - me.z), 'tiles between my own view and the others\'').toBeLessThan(0.02);
});

it('a phone changes networks twice in a test run: one zombie, one window, one screen number', async () => {
  const run = ((await s.ask('run', { on: true })) as OwnerState).run!.id;
  await v.page.getByText('Test run on, screen 2.').waitFor();
  for (let n = 1; n <= 2; n++) {
    line.changeNetwork();
    await is(v, 'retrying');
    await players(v, 2);
    await v.page.getByText('Test run on, screen 2.').waitFor();
    await sleep(300); // the others hear of it with the next position report
    expect([await spot(), await here(), other.last('snap')!.p.length], `screen number, windows, zombies the other one sees, after change ${n}`).toEqual([2, 1, 1]);
  }
  await s.ask('run', { on: false });
  expect(((await s.ask('run/read', { id: run })) as RunDetail).run.screens).toBe(2);
  expect(v.errors.filter((e) => !/WebSocket connection to .* failed|ERR_CONNECTION_RESET/.test(e))).toEqual([]);
});
