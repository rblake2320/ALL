/**
 * The street page before anybody is on the street: no invite, a made-up one, and what a visitor is told first. Data
 * collected: none.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sleep, TestStreet } from '../street';
import { axeProblems, fitsEverywhere, launch, type Browser } from './browser';
import { agree, is, players, status, visit } from './visitor';

let s: TestStreet;
let browser: Browser;
beforeAll(async () => {
  s = await (await TestStreet.start()).own();
  browser = await launch();
});
afterAll(async () => {
  await browser?.close();
  await s?.close();
});

it('without an invite: told so, and nothing is loaded or connected', async () => {
  const v = await visit(browser, s, '/');
  await is(v, 'noInvite');
  expect(await status(v)).toBe('This street is open to invited people only. Open the invite link you were given.');
  await sleep(500);
  expect(v.sockets).toEqual([]);
  expect(v.asked.filter((u) => u.includes('/assets/'))).toEqual([]);
  await fitsEverywhere(v.page, 'street-no-invite', '#town-panel');
  expect(await axeProblems(v.page)).toEqual([]);
  expect(v.errors).toEqual([]);
  await v.ctx.close();
});

it('a made-up invite: told so after agreeing, with a way to forget it; it is not tried again and again', async () => {
  const v = await visit(browser, s, `/#i=${'A'.repeat(34)}`);
  await is(v, 'gate');
  await agree(v);
  await is(v, 'stopped');
  expect(await status(v)).toMatch(/invite/i);
  await sleep(3000);
  expect(v.sockets).toHaveLength(1);
  await fitsEverywhere(v.page, 'street-bad-invite', '#town-panel');
  await v.page.locator('#town-action').click();
  await is(v, 'noInvite');
  expect(v.errors).toEqual([]);
  await v.ctx.close();
});

it('with an invite: says what it is and what it sends first, and sends nothing before that is agreed to', async () => {
  const a = await visit(browser, s, `/#i=${(await s.invite('First')).code}`);
  await is(a, 'gate');
  expect(a.page.url(), 'the invite is gone from the address bar').toBe(`${s.url.origin}/`);
  const gate = await a.page.locator('#town-gate').innerText();
  for (const says of ['18 or over', 'There is no chat', 'where your zombie walks', 'Nothing about you is kept', 'Cloudflare']) expect(gate).toContain(says);
  await sleep(500);
  expect(a.sockets).toEqual([]);
  expect(a.asked.filter((u) => u.includes('/assets/'))).toEqual([]);
  expect((await s.state()).players).toBe(0);
  await fitsEverywhere(a.page, 'street-gate', '#town-panel');
  expect(await axeProblems(a.page)).toEqual([]);
  await a.page.setViewportSize({ width: 640, height: 400 });
  await agree(a);
  await players(a, 1);
  expect(await status(a)).toMatch(/only one/);
  expect(a.errors).toEqual([]);
  await a.ctx.close();
});
