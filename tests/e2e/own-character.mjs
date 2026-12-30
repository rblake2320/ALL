#!/usr/bin/env node
/**
 * A player brings their own character, in a real browser, on the BUILT game.
 *
 *   node tests/e2e/own-character.mjs [--shots=<dir>] [--no-build] [--file=<model.glb>] [--url=<running game>]
 *
 * Proves (1) a model file becomes a character the turntable shows, (2) nothing of it leaves the page: no request carries
 * data, (3) a file that cannot be used says why and changes nothing, (4) name, size and removal work, (5) the character
 * is still there after a reload, and in a started game, also offline, and (6) hidden data in its picture is gone.
 * Exit 0 = every check passed.
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureBuild, startPreview } from './lib/server.mjs';
import { tap } from './lib/tap.mjs';
import { makeCharacter } from '../lib/makeCharacter.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? null;
const SHOTS = arg('shots') ? path.resolve(ROOT, arg('shots')) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const log = (m) => console.log(`[own-character] ${m}`);
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
};

const SECRET = 'taken at 12 Hidden Street';
const file = (buffer, name = 'my_cool-zombie.glb') => ({ name, mimeType: 'model/gltf-binary', buffer: Buffer.from(buffer) });
const model = arg('file') ? readFileSync(arg('file')) : makeCharacter({ text: SECRET });

let server = { url: arg('url'), stop: async () => undefined };
if (!server.url) {
  const DIST = path.join(ROOT, 'dist');
  await ensureBuild({ root: ROOT, distDir: DIST, mode: process.argv.includes('--no-build') ? 'never' : 'auto', log });
  server = await startPreview({ root: ROOT, distDir: DIST, log });
}
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let crashed = null;

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [];
  const sent = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    if (r.method() !== 'GET' || r.postData()) sent.push(`${r.method()} ${r.url()}`);
  });
  const until = (fn, a, timeout = 60_000) => page.waitForFunction(fn, a, { timeout, polling: 200 });
  const shot = (name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
  const body = () => page.evaluate(() => { const c = window.__afterlife.game.caz; return c.members[c.activeIndex].appearance.body ?? 'classic'; });
  const own = () => page.evaluate(() => window.__afterlife.game.ownCharacters.list().map(({ thumb, ...c }) => ({ ...c, thumb: thumb.slice(0, 22) })));
  const stagePixels = async () => (await page.locator('.sh-stage__gl').screenshot()).toString('base64');
  const age = async () => {
    await until(() => !!document.querySelector('.st-age-dialog .st-age__input'), undefined, 120_000);
    await page.locator('.st-age-dialog .st-age__input').fill(String(new Date().getFullYear() - 30));
    await page.locator('[data-testid="age-continue"]').click();
    await until(() => !document.querySelector('.st-age-dialog'));
  };
  const creator = async () => {
    await page.locator('.sh-menu__item', { hasText: 'New Game' }).click();
    await until(() => !!document.querySelector('.sh-lots [role="radio"][data-lot="starter"]'));
    await page.locator('.sh-lots [role="radio"][data-lot="starter"]').click();
    await page.getByRole('button', { name: 'Create your household' }).click();
    await until(() => !!window.__afterlife.game.caz && !!document.querySelector('.sh-caz__editor'));
    await page.locator('.sh-editor__tabs [role="tab"]', { hasText: 'Body' }).click();
    await until(() => !!document.querySelector('[data-testid="own-characters"]'));
  };
  const give = (f) => page.locator('[data-testid="own-file"]').setInputFiles(f);

  await page.goto(server.url);
  await age();
  await creator();
  const before = await body();

  // ───────── files that cannot be used ─────────
  for (const [what, f, says] of [
    ['a text file', file(Buffer.from('hello, not a model'), 'notes.glb'), /not a \.glb/],
    ['a character with no skeleton', file(makeCharacter({ noSkin: true })), /no skeleton/],
    ['a skeleton with no legs', file(makeCharacter({ drop: ['thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'] })), /legs/],
    ['a file cut short', file(Buffer.from(makeCharacter()).subarray(0, 9000)), /damaged/],
  ]) {
    await give(f);
    const err = page.locator('[data-testid="own-error"]');
    await err.filter({ hasText: says }).waitFor({ timeout: 30_000 }).catch(() => undefined);
    check(`${what} says why it cannot be used`, says.test(await err.innerText().catch(() => '')), (await err.innerText().catch(() => 'no message')).trim());
  }
  await shot('error');
  check('and nothing changed', (await body()) === before && (await own()).length === 0);

  // ───────── a real one ─────────
  const plain = await stagePixels();
  await give(file(model));
  await until(() => /^own-/.test(window.__afterlife.game.caz.members[window.__afterlife.game.caz.activeIndex].appearance.body ?? ''), undefined, 90_000);
  const [c] = await own();
  check('the character is added, named from its file and chosen', c?.name === 'my cool zombie' && (await body()) === c.id, JSON.stringify(c));
  check('it has a picture', c.thumb.startsWith('data:image/webp;base64'), c.thumb);
  await page.waitForTimeout(1500);
  check('the turntable shows it (no "showing the classic body" note)', (await stagePixels()) !== plain && !/classic body/.test(await page.locator('.sh-stage').innerText().catch(() => '')));
  check('its tile is selected in the list', (await page.locator(`.sh-bodies [data-body="${c.id}"]`).getAttribute('aria-checked')) === 'true');
  await shot('added');

  const stored = await page.evaluate(async (id) => Array.from(await window.__afterlife.game.ownCharacters.load(id)), c.id);
  if (!arg('file')) check('data hidden in its picture did not survive', Buffer.from(model).includes(SECRET) && !Buffer.from(stored).includes(SECRET) && stored.length > 1000, `${stored.length} bytes kept`);

  await give(file(model, 'same again.glb'));
  await page.locator('[data-testid="own-done"]').waitFor();
  await page.waitForTimeout(500);
  check('the same file again is the same character', (await own()).length === 1);

  // ───────── name and size ─────────
  await page.locator('[data-testid="own-edit"] input[type="text"], [data-testid="own-edit"] input:not([type])').first().fill('Bartholomew Longfellow III');
  await page.keyboard.press('Tab');
  await until(() => window.__afterlife.game.ownCharacters.list()[0].name.startsWith('Bartholomew'));
  await page.locator('[data-testid="own-edit"] [role="radio"]', { hasText: 'Short' }).click();
  await until(() => Math.abs(window.__afterlife.game.ownCharacters.list()[0].height - 1.45) < 0.001);
  await page.waitForTimeout(1200);
  await shot('short');
  // a model whose own size could not be used has no "As made"
  const back = c.madeHeight === null ? { label: 'Average', height: 1.75 } : { label: 'As made', height: c.madeHeight };
  await page.locator('[data-testid="own-edit"] [role="radio"]', { hasText: back.label }).click();
  await until((h) => Math.abs(window.__afterlife.game.ownCharacters.list()[0].height - h) < 0.001, back.height).catch(() => undefined);
  const again = (await own())[0];
  check(`size goes down and back to "${back.label}"`, Math.abs(again.height - back.height) < 0.001, `${again.height}`);

  // ───────── layout ─────────
  // measured in the same instant the bar gets narrower, before the page can react
  const narrow = await page.evaluate(() => {
    const thumb = document.querySelector('[data-testid="own-edit"] .ui-seg__thumb');
    const bar = thumb.parentElement;
    const share = () => thumb.getBoundingClientRect().width / bar.getBoundingClientRect().width;
    const before = share();
    bar.style.width = `${bar.getBoundingClientRect().width / 2}px`;
    const after = share();
    bar.style.width = '';
    return { before, after };
  });
  check('the highlight of a tab bar keeps to its bar when that gets narrower', Math.abs(narrow.after - narrow.before) < 0.02, JSON.stringify(narrow));
  for (const [w, h] of [[360, 740], [768, 1024], [1920, 1080], [640, 360]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(900);
    const wide = await page.evaluate(() => {
      const p = document.querySelector('[data-testid="own-characters"]');
      const r = p.getBoundingClientRect();
      const out = [...p.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return !e.closest('.u-sr-only') && b.width > 0 && (b.right > r.right + 1 || b.left < r.left - 1); });
      return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, out: out.map((e) => e.className) };
    });
    check(`${w}×${h}: nothing sticks out`, wide.page <= 0 && wide.out.length === 0, JSON.stringify(wide));
    await page.locator('[data-testid="own-characters"]').scrollIntoViewIfNeeded();
    await shot(`panel-${w}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // ───────── reload, then play with it ─────────
  await page.reload();
  await until(() => !!document.querySelector('.sh-menu__item'), undefined, 120_000);
  if (await page.locator('.st-age-dialog').count()) await age();
  await creator();
  await page.locator(`.sh-bodies [data-body="${c.id}"]`).click();
  check('after a reload it is still in the list and can be chosen', (await body()) === c.id);
  await page.waitForTimeout(1500);
  await page.locator('.sh-editor__tabs [role="tab"]', { hasText: 'Identity' }).click();
  await shot('identity');
  await ctx.setOffline(true);
  await tap(page.locator('.sh-editor__start'));
  await until(() => !!window.__afterlife.game.sim?.state && !window.__afterlife.game.caz, undefined, 90_000);
  const worn = await page.evaluate(() => Object.values(window.__afterlife.game.sim.state.agents).map((a) => a.appearance.body ?? 'classic'));
  check('the household moves in wearing it, offline', worn.includes(c.id), worn.join(' '));
  if (SHOTS) {
    await page.getByRole('button', { name: 'Don’t show tips' }).click({ timeout: 15_000 }).catch(() => undefined);
    await page.keyboard.press('f');
    await page.mouse.move(640, 360);
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -240);
    await page.waitForTimeout(6000);
    await shot('game');
  }
  // the household panel is drawn a moment after the game starts; still offline here
  const portraitOf = (id) => document.querySelector(`[data-cast="${id}"] image`)?.getAttribute('href')?.slice(0, 15) ?? null;
  await until(portraitOf, c.id).catch(() => undefined);
  const portrait = await page.evaluate(portraitOf, c.id);
  check('its portrait is the picture made on this device', portrait === 'data:image/webp', String(portrait));
  await ctx.setOffline(false);

  // ───────── remove ─────────
  await page.evaluate((id) => window.__afterlife.game.ownCharacters.remove(id), c.id);
  const left = await page.evaluate((id) => ({ n: window.__afterlife.game.ownCharacters.list().length, keeps: Object.values(window.__afterlife.game.sim.state.agents).some((a) => a.appearance.body === id) }), c.id);
  check('removed from the device; the world keeps the choice and goes on', left.n === 0 && left.keeps, JSON.stringify(left));

  check('nothing was sent anywhere', sent.length === 0, sent.join(', '));
  check('no page errors', errors.length === 0, errors.join(' | ').slice(0, 400));
} catch (e) {
  crashed = e;
} finally {
  await browser.close();
  await server.stop();
}
if (crashed) {
  console.error('[own-character] crashed:', crashed);
  process.exit(1);
}
console.log(failures ? `[own-character] ${failures} FAILED` : '[own-character] all checks passed');
process.exit(failures ? 1 : 0);
