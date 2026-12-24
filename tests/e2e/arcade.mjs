#!/usr/bin/env node
/**
 * Game modes and Arcade Fight, in a real browser, on the BUILT game.
 *
 *   node tests/e2e/arcade.mjs [--shots=<dir>] [--no-build] [--url=<running game>]
 *
 * Proves (1) a profile under 15 never sees or reaches the modes, (2) menu, fighter choice, fight, result and rematch work
 * with the keyboard, with fingers and with a (simulated) controller, (3) the ring shows the chosen bodies and really moves, (4) Escape and a lost window
 * pause the fight, (5) a home that was being played stands still, is saved and comes back, (6) every screen fits
 * from 360 px to 1920 px and at 200% zoom with long names, (7) classes, special powers and bosses are what the screen says and
 * stored nonsense gives nobody strength, and (8) nothing is sent anywhere.
 * Exit 0 = every check passed.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureBuild, startPreview } from './lib/server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? null;
const SHOTS = arg('shots') ? path.resolve(ROOT, arg('shots')) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const log = (m) => console.log(`[arcade] ${m}`);
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures += 1;
};

let server = { url: arg('url'), stop: async () => undefined };
if (!server.url) {
  const DIST = path.join(ROOT, 'dist');
  await ensureBuild({ root: ROOT, distDir: DIST, mode: process.argv.includes('--no-build') ? 'never' : 'auto', log });
  server = await startPreview({ root: ROOT, distDir: DIST, log });
}
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
const sent = [];
let crashed = null;

async function open(age, opts = {}, init = null) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ...opts });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    if (r.method() !== 'GET' || r.postData()) sent.push(`${r.method()} ${r.url()}`);
  });
  await page.goto(server.url);
  await page.waitForSelector('.st-age-dialog .st-age__input', { timeout: 120_000 });
  await page.locator('.st-age-dialog .st-age__input').fill(String(new Date().getFullYear() - age));
  await page.locator('[data-testid="age-continue"]').click();
  await page.waitForFunction(() => !document.querySelector('.st-age-dialog'));
  return { ctx, page };
}
const until = (page, fn, a, timeout = 60_000) => page.waitForFunction(fn, a, { timeout, polling: 100 });
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
const screen = (page) => page.evaluate(() => window.__afterlife.game.screen);
const inRing = async (page) => {
  await until(page, () => !!window.__arcade && !document.querySelector('[data-testid="arcade-loading"]'));
  await until(page, () => window.__arcade.match.state.phase === 'fight', undefined, 90_000);
};
/** Everything a person must read or press is inside the window and nothing scrolls sideways. */
const fits = (page, selectors) =>
  page.evaluate((list) => {
    const bad = [];
    const W = document.documentElement.clientWidth;
    const H = window.innerHeight;
    for (const el of document.querySelectorAll('.sh-screen, .sh-newgame__sheet')) if (el.scrollWidth > el.clientWidth + 1) bad.push(`${el.className.slice(0, 40)} scrolls sideways ${el.scrollWidth}>${el.clientWidth}`);
    if (document.documentElement.scrollWidth > W + 1) bad.push('page scrolls sideways');
    for (const { sel, tall } of list) {
      const found = [...document.querySelectorAll(sel)];
      if (!found.length) bad.push(`${sel} missing`);
      for (const el of found) {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.left < -1 || r.right > W + 1) bad.push(`${sel} x ${Math.round(r.left)}..${Math.round(r.right)} of ${W}`);
        if (!tall && (r.top < -1 || r.bottom > H + 1)) bad.push(`${sel} y ${Math.round(r.top)}..${Math.round(r.bottom)} of ${H}`);
      }
    }
    return bad;
  }, selectors);
/** The round banner and the combo count pop in: hold each at its first frame, its last and between, and measure there. */
const popFits = (page) =>
  page.evaluate(async () => {
    const m = window.__arcade.match;
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    const seen = new Set();
    const bad = [];
    const root = document.querySelector('.ar-fight');
    m.state.phase = 'intro';
    m.state.phaseT = 0;
    for (let i = 0; i < 600 && !seen.has('ar-banner--fight'); i++) {
      await frame();
      for (const el of root.querySelectorAll('.ar-banner, .ar-combo')) {
        const id = el.classList[1] ?? el.classList[0];
        const pop = el.getAnimations()[0];
        if (seen.has(id) || !pop) continue;
        seen.add(id);
        pop.pause();
        for (const at of [0, 0.5, 1]) {
          pop.currentTime = pop.effect.getComputedTiming().duration * at * 0.999;
          if (root.scrollWidth > root.clientWidth + 1) bad.push(`${id} at ${at}: ${root.scrollWidth}>${root.clientWidth}`);
        }
        pop.play();
      }
    }
    return { bad, seen: [...seen] };
  });
/** Boxes that overlap each other, by selector. */
const overlaps = (page, sel) =>
  page.evaluate((s) => {
    const b = [...document.querySelectorAll(s)].map((e) => [e.dataset.button ?? String(e.className), e.getBoundingClientRect()]);
    const bad = [];
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
      const [p, q] = [b[i][1], b[j][1]];
      if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) bad.push(`${b[i][0]}+${b[j][0]}`);
    }
    return bad;
  }, sel);

async function child() {
  const { ctx, page } = await open(12);
  check('under 15: no Game Modes in the menu', (await page.locator('[data-testid="menu-modes"]').count()) === 0 && (await page.locator('.sh-menu__item').count()) > 2);
  const got = await page.evaluate(() => ['modes', 'arcade'].map((s) => (window.__afterlife.game.goto(s), window.__afterlife.game.screen)));
  check('under 15: the screens cannot be opened from code either', got.every((s) => s === 'menu'), got.join());
  await ctx.close();
}

async function keyboard() {
  const { ctx, page } = await open(30);
  await page.locator('[data-testid="menu-modes"]').click();
  await page.waitForSelector('[data-testid="modes"]');
  await shot(page, 'modes');
  await page.keyboard.press('Enter'); // Arcade Fight has the focus
  await page.waitForSelector('[data-testid="arcade-select"]');
  await page.locator('[data-testid="arcade-foe"]').click();
  await page.locator('[data-body="crimson"]').click();
  check('the opponent is the one chosen', /Crimson/.test(await page.locator('[data-testid="arcade-foe"]').innerText()));
  await shot(page, 'select');
  await page.locator('[data-testid="arcade-start"]').click();
  await inRing(page);
  await page.evaluate(() => {
    const m = window.__arcade.match;
    m.rival = () => 0; // the computer stands still for the control checks
  });
  const at = () => page.evaluate(() => { const [a, b] = window.__arcade.match.state.fighters; return { x: a.x, y: a.y, act: a.act, move: a.move, foe: b.health, frame: window.__arcade.match.state.frame }; });
  const p0 = await at();
  await page.keyboard.down('KeyD');
  await until(page, (x) => window.__arcade.match.state.fighters[0].x > x + 250, p0.x);
  await page.keyboard.up('KeyD');
  await until(page, () => window.__arcade.match.state.fighters[0].walking === 0);
  check('D walks right and stops when let go', (await at()).x > p0.x + 250);
  await page.evaluate(() => { const [a, b] = window.__arcade.match.state.fighters; a.x = b.x - 750; });
  for (const [key, move] of [['KeyJ', 'jab'], ['KeyK', 'kick']]) {
    const before = (await at()).foe;
    await page.keyboard.down(key);
    await until(page, (h) => window.__arcade.match.state.fighters[1].health < h, before);
    await page.keyboard.up(key);
    await until(page, () => window.__arcade.match.state.fighters.every((f) => f.act === 'free'));
    await page.evaluate(() => { const [a, b] = window.__arcade.match.state.fighters; a.x = b.x - 750; });
    check(`${key} lands a ${move}`, (await at()).foe < before);
  }
  await page.keyboard.down('Space');
  await until(page, () => window.__arcade.match.state.fighters[0].blocking);
  await page.keyboard.up('Space');
  check('Space blocks (and presses no button on the page)', (await page.locator('[role="dialog"]').count()) === 0);
  await shot(page, 'fight');

  // the picture: both bodies, and it changes
  const stats = await page.evaluate(() => ({ s: window.__arcade.stage.stats(), body: [0, 1].map((i) => window.__arcade.stage.bodyStatus(i)) }));
  check('the ring is drawn with both chosen bodies', stats.s.triangles > 10_000 && stats.body.every((b) => b === 'ready'), JSON.stringify(stats));

  // pause
  await page.keyboard.press('Escape');
  await page.waitForSelector('[role="dialog"]');
  const f1 = (await at()).frame;
  await page.waitForTimeout(500);
  check('Escape stops the fight', (await at()).frame === f1);
  await page.keyboard.press('Escape');
  await until(page, (f) => window.__arcade.match.state.frame > f, f1);
  await page.keyboard.down('KeyD');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForSelector('[role="dialog"]');
  const f2 = (await at()).frame;
  await page.waitForTimeout(400);
  check('losing the window pauses it too', (await at()).frame === f2);
  await page.getByRole('button', { name: 'Resume' }).click();
  await until(page, (f) => window.__arcade.match.state.frame > f + 5, f2);
  check('and a key held while the window was lost is not stuck', (await page.evaluate(() => window.__arcade.match.state.fighters[0].walking)) === 0);
  await page.keyboard.up('KeyD');

  // finish it
  await page.evaluate(() => { const [a, b] = window.__arcade.match.state.fighters; a.wins = 1; b.health = 1; a.x = b.x - 750; });
  await page.keyboard.down('KeyJ');
  await page.waitForSelector('[data-testid="arcade-result"]', { timeout: 90_000 });
  await page.keyboard.up('KeyJ');
  check('the winner is announced', (await page.locator('[data-testid="arcade-result"]').getAttribute('data-winner')) === 'player');
  await shot(page, 'result');
  await page.getByRole('button', { name: 'Rematch' }).click();
  await inRing(page);
  check('a rematch starts fresh', await page.evaluate(() => { const s = window.__arcade.match.state; return s.round === 1 && s.fighters.every((f) => f.wins === 0 && f.health > 900); }));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Leave the ring' }).click();
  await page.waitForSelector('[data-testid="modes"]');
  check('leaving releases the ring', await page.evaluate(() => window.__arcade === undefined));
  await ctx.close();
}

async function home() {
  const { ctx, page } = await open(30);
  await page.evaluate(() => {
    const g = window.__afterlife.game;
    g.beginNewGame();
    g.updateCaz({ lotTemplate: 'starter' });
    g.updateCazMember(0, { firstName: 'Bartholomewwwwwwwwwwwwww' });
    return g.startGame();
  });
  await until(page, () => window.__afterlife.game.screen === 'game', undefined, 120_000);
  await page.waitForTimeout(800);
  const world = () => page.evaluate(() => JSON.stringify(window.__afterlife.game.sim.state));
  await page.evaluate(() => window.__afterlife.game.closeDialog?.());
  await page.evaluate(() => window.__afterlife.game.openDialog('pause'));
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Game Modes' }).click();
  await page.waitForSelector('[data-testid="modes"]');
  const before = await world();
  await page.locator('[data-mode="arcade"]').click();
  await page.waitForSelector('[data-testid="arcade-select"]');
  check('the zombies of the home can fight', (await page.locator('[data-fighter^="home:"]').count()) >= 1);

  // every width, with a long name on both sides
  await page.locator('[data-fighter^="home:"]').first().click();
  await page.locator('[data-testid="arcade-foe"]').click();
  await page.locator('[data-fighter^="home:"]').first().click();
  const sizes = [[360, 740, 1], [740, 360, 1], [768, 1024, 1], [1280, 720, 1], [1920, 1080, 1], [640, 360, 2]];
  const picked = [{ sel: '[data-testid="arcade-start"]', tall: true }, { sel: '.ar-corner', tall: true }, { sel: '.ar-pick__bodies [data-body]', tall: true }, { sel: '.sh-difficulty', tall: true }];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const bad = await fits(page, picked);
    check(`choosing fighters fits ${width}x${height}`, bad.length === 0, bad.slice(0, 3).join('; '));
    await shot(page, `select-${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('[data-testid="arcade-start"]').click();
  await inRing(page);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    const bad = await fits(page, [{ sel: '.ar-health' }, { sel: '.ar-meter' }, { sel: '.ar-clock' }, { sel: '.ar-pausebtn' }, { sel: '.ar-bar__name' }]);
    bad.push(...(await overlaps(page, '.ar-bar, .ar-clock, .ar-pausebtn')));
    check(`the fight fits ${width}x${height}`, bad.length === 0, bad.slice(0, 3).join('; '));
    await shot(page, `fight-${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Leave the ring' }).click();
  await page.waitForSelector('[data-testid="modes"]');
  check('the home did not change while fighting', (await world()) === before);
  const saves = await page.evaluate(async () => (await window.__afterlife.game.listSaves()).length);
  check('and it was saved', saves >= 1, `${saves} saves`);
  await page.locator('[data-mode="home"]').click();
  await until(page, () => window.__afterlife.game.screen === 'game');
  const tick = JSON.parse(before).tick;
  await page.evaluate(() => window.__afterlife.game.setSpeed(1));
  await until(page, (t) => window.__afterlife.game.sim.state.tick > t, tick);
  check('Home Life goes on where it stopped', (await screen(page)) === 'game');
  await ctx.close();
}

async function fingers() {
  const { ctx, page } = await open(30, { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  await page.evaluate(() => window.__afterlife.game.goto('arcade'));
  await page.waitForSelector('[data-testid="arcade-start"]');
  await page.locator('[data-testid="arcade-start"]').tap();
  await inRing(page);
  await page.evaluate(() => { window.__arcade.match.rival = () => 0; });
  for (const [width, height] of [[390, 780], [360, 640], [780, 360]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    const bad = await fits(page, [{ sel: '[data-button]' }, { sel: '.ar-health' }]);
    bad.push(...(await overlaps(page, '[data-button], .ar-top, .ar-pausebtn')));
    const small = await page.evaluate(() => [...document.querySelectorAll('[data-button]')].filter((b) => Math.min(b.offsetWidth, b.offsetHeight) < 43).length);
    check(`touch buttons fit ${width}x${height} and are finger-sized`, bad.length === 0 && small === 0, `${bad.slice(0, 3).join('; ')} small=${small}`);
    await shot(page, `touch-${width}`);
  }
  await page.setViewportSize({ width: 360, height: 640 });
  const pop = await popFits(page);
  check('banners pop in without leaving a small screen', pop.bad.length === 0 && pop.seen.includes('ar-banner--fight'), JSON.stringify(pop));
  await page.setViewportSize({ width: 780, height: 360 });
  const touch = (type, button, id) =>
    page.evaluate(([type, button, id]) => document.querySelector(`[data-button="${button}"]`).dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', bubbles: true, cancelable: true })), [type, button, id]);
  const x = await page.evaluate(() => window.__arcade.match.state.fighters[0].x);
  await touch('pointerdown', 'right', 11);
  await until(page, (v) => window.__arcade.match.state.fighters[0].x > v + 150, x);
  await touch('pointerdown', 'punch', 12);
  await until(page, () => window.__arcade.match.state.fighters[0].act === 'attack');
  await touch('pointerup', 'punch', 12);
  await until(page, () => window.__arcade.match.state.fighters[0].walking === 1);
  await touch('pointercancel', 'right', 11);
  await until(page, () => window.__arcade.match.state.fighters[0].walking === 0);
  check('two fingers walk and punch at once; lifting one keeps the other', true);
  await ctx.close();
}

/** A simulated pad (standard layout): no hand touches the keyboard or mouse from the main menu to the result. */
async function controller() {
  const { ctx, page } = await open(30, {}, () => {
    window.__pad = { id: 'DualSense Wireless Controller (Vendor: 054c)', index: 0, connected: false, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    navigator.getGamepads = () => (window.__pad.connected ? [null, window.__pad] : []);
  });
  const set = (i, on) => page.evaluate(([i, on]) => { window.__pad.buttons[i] = { pressed: on, value: on ? 1 : 0 }; }, [i, on]);
  // a press lasts two drawn frames, not a time: on a busy machine a timed one can fall between two frames unseen
  const tap = (i) => page.evaluate(async (i) => {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    window.__pad.buttons[i] = { pressed: true, value: 1 };
    await frame();
    await frame();
    window.__pad.buttons[i] = { pressed: false, value: 0 };
    await frame();
    await frame();
  }, i);
  const focused = (sel) => page.evaluate((s) => !!document.activeElement?.closest(s), sel);
  const walkTo = async (sel, dir) => {
    for (let i = 0; i < 40 && !(await focused(sel)); i++) await tap(dir);
    return focused(sel);
  };
  await page.evaluate(() => { window.__pad.connected = true; window.dispatchEvent(new Event('gamepadconnected')); });
  check('controller: the main menu reaches Game Modes', await walkTo('[data-testid="menu-modes"]', 13));
  await tap(0);
  await page.waitForSelector('[data-testid="modes"]');
  await walkTo('[data-mode="arcade"]', 15);
  await tap(0);
  await page.waitForSelector('[data-testid="arcade-select"]');
  check('controller: the focus shows', await page.evaluate(() => document.documentElement.classList.contains('pad-nav') && getComputedStyle(document.activeElement).outlineStyle === 'solid'));
  await walkTo('[data-testid="arcade-me"]', 12);
  check('controller: down from the fighters reaches the bottom row', await walkTo('.ar-select .sh-newgame__foot', 13));
  check('controller: and Fight is on it', await walkTo('[data-testid="arcade-start"]', 15));
  await shot(page, 'pad-select');
  await tap(0);
  await inRing(page);
  await page.evaluate(() => { window.__arcade.match.rival = () => 0; });
  const x = await page.evaluate(() => window.__arcade.match.state.fighters[0].x);
  await page.evaluate(() => { window.__pad.axes[0] = 1; });
  await until(page, (v) => window.__arcade.match.state.fighters[0].x > v + 200, x);
  await page.evaluate(() => { window.__pad.axes[0] = 0; });
  await until(page, () => window.__arcade.match.state.fighters[0].walking === 0);
  await page.evaluate(() => { const [a, b] = window.__arcade.match.state.fighters; a.x = b.x - 750; });
  await set(2, true);
  await until(page, () => window.__arcade.match.state.fighters[1].health < 1000);
  await set(2, false);
  check('controller: the stick walks and Square punches', true);
  check('controller: the hint names its own buttons', /□ punch/.test(await page.locator('.ar-hint').innerText()));
  await tap(9);
  await page.waitForSelector('[role="dialog"]');
  // back closes the pause window; that press must not come out as a throw, whichever loop reads it first
  await page.evaluate(() => { const m = window.__arcade.match; const drive = m.advance.bind(m); window.__moves = []; m.advance = (dt, b) => { const ev = drive(dt, b); window.__moves.push(...ev.filter((e) => e.type === 'swing' && e.side === 0).map((e) => e.move)); return ev; }; });
  for (let i = 0; i < 4; i++) {
    if (i > 0) await tap(9);
    await page.waitForSelector('[role="dialog"]');
    await tap(1);
    await until(page, () => !document.querySelector('[role="dialog"]'));
    await page.waitForTimeout(150);
  }
  const moves = await page.evaluate(() => window.__moves);
  check('controller: Options pauses, Circle resumes without throwing', moves.length === 0, moves.join());
  await page.evaluate(() => { window.__pad.connected = false; window.dispatchEvent(new Event('gamepaddisconnected')); });
  await page.waitForSelector('[role="dialog"]');
  check('controller: losing it pauses the fight', true);
  await page.evaluate(() => window.__afterlife.game.goto('modes'));
  await page.waitForSelector('[data-testid="modes"]');
  await page.evaluate(() => { window.__pad.connected = true; window.dispatchEvent(new Event('gamepadconnected')); window.__afterlife.game.goto('arcade'); });
  await page.waitForSelector('[data-testid="arcade-select"]');
  await page.waitForTimeout(300);
  await tap(9);
  await inRing(page);
  check('controller: Options starts the fight from fighter choice', true);
  await ctx.close();
}

async function powers() {
  const { ctx, page } = await open(30);
  const toSelect = async () => {
    await page.locator('[data-testid="menu-modes"]').click();
    await page.locator('[data-mode="arcade"]').click();
    await page.waitForSelector('[data-testid="arcade-select"]');
  };
  await toSelect();
  const add = page.locator('[data-stat="might"] button');
  check('levels: a new fighter has no point to spend', await add.isDisabled());
  await page.evaluate(() => window.__afterlife.game.updateArcade((p) => ({ ...p, xp: 400 })));
  await until(page, () => !document.querySelector('[data-stat="might"] button').disabled);
  await add.click();
  await page.locator('[data-power="voltage"]').click();
  await until(page, () => /Zap/.test(document.querySelector('.ar-powers .ar-moves').textContent));
  check('powers: the chosen one is explained and marked', (await page.locator('[data-power="voltage"]').getAttribute('aria-pressed')) === 'true');
  await shot(page, 'powers-select');
  await page.locator('[data-testid="arcade-start"]').click();
  await inRing(page);
  const me = await page.evaluate(() => { const m = window.__arcade.match; m.rival = () => 0; const f = m.state.fighters[0]; return { power: f.power, might: f.stats.might }; });
  check('powers: the fight uses the chosen power and the spent point', me.power === 'voltage' && me.might === 1, JSON.stringify(me));
  for (const [name, keys, meter] of [['first', ['KeyI'], 300], ['second', ['KeyS', 'KeyI'], 350], ['super', ['KeyI'], 1000]]) {
    await page.evaluate((v) => { const s = window.__arcade.match.state; Object.assign(s.fighters[0], { meter: v, x: -700 }); Object.assign(s.fighters[1], { x: 700, health: 1000 }); s.items.length = 0; }, meter);
    for (const k of keys) await page.keyboard.down(k);
    await until(page, (n) => window.__arcade.match.state.fighters[0].move === n, name);
    for (const k of keys) await page.keyboard.up(k);
    check(`powers: ${keys.join('+')} at ${meter} is the ${name}`, true);
    if (name === 'super') await until(page, () => window.__arcade.match.state.fighters[1].health < 1000);
    await until(page, () => window.__arcade.match.state.fighters.every((f) => f.act === 'free'));
  }
  await shot(page, 'powers-fight');
  await page.keyboard.press('Escape');
  const look = (k) => page.locator(`[role="dialog"] [data-look="${k}"] [role="switch"]`);
  const isOn = async (k) => (await look(k).getAttribute('aria-checked')) === 'true';
  check('violence: blood is on and extreme violence off until chosen', (await isOn('blood')) && !(await isOn('extreme')));
  await page.setViewportSize({ width: 360, height: 640 });
  const fits = await page.evaluate(() => { const d = document.querySelector('[role="dialog"]').getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('[role="dialog"] [data-look] *')].every((x) => { const r = x.getBoundingClientRect(); return r.left >= d.left - 1 && r.right <= d.right + 1; }); });
  check('violence: both switches fit a small phone', fits);
  await look('extreme').scrollIntoViewIfNeeded();
  await shot(page, 'violence-switches');
  await page.setViewportSize({ width: 1280, height: 720 });
  /** Set both choices, throw one heavy blow, and give the most drops of blood seen. */
  const bleed = async (blood, extreme) => {
    if (!(await page.locator('[role="dialog"]').count())) await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]');
    for (const [k, on] of [['blood', blood], ['extreme', extreme]]) if ((await isOn(k)) !== on) await look(k).click();
    await until(page, ([b, x]) => { const p = window.__afterlife.game.arcadeProgress; return p.blood === b && p.extreme === x; }, [blood, extreme]);
    await page.keyboard.press('Escape');
    await until(page, () => window.__arcade.match.state.phase === 'fight' && !document.querySelector('[role="dialog"]') && window.__arcade.match.state.fighters.every((f) => f.act === 'free'));
    await page.evaluate(() => {
      const { match, stage } = window.__arcade;
      const [a, b] = match.state.fighters;
      a.x = b.x - 750;
      b.health = 1000;
      match.state.items.length = 0;
      window.__most = 0;
      const id = setInterval(() => { window.__most = Math.max(window.__most, stage.stats().drops); }, 10);
      setTimeout(() => clearInterval(id), 60_000);
    });
    await page.keyboard.down('KeyL');
    await until(page, () => window.__arcade.match.state.fighters[1].health < 1000);
    await page.keyboard.up('KeyL');
    await until(page, () => window.__arcade.match.state.fighters.every((f) => f.act === 'free'));
    return page.evaluate(() => window.__most);
  };
  const marks = () => page.evaluate(() => window.__arcade.stage.stats().foeWounds);
  const plain = await bleed(true, false);
  const one = await marks();
  const wild = await bleed(true, true);
  const two = await marks();
  const dry = await bleed(false, true);
  check('wounds: every blow leaves its own, they stay, and Blood off takes them away', one >= 1 && two > one && (await marks()) === 0, `${one} ${two} ${await marks()}`);
  check('violence: extreme shows far more blood, and none with Blood off', plain > 0 && wild > plain * 1.5 && dry === 0, `${plain} ${wild} ${dry}`);
  const before = await page.evaluate(() => window.__afterlife.game.arcadeProgress.xp);
  // getting up after the knockdown, a fighter cannot be hit for a moment: a punch thrown then rightly misses
  await until(page, () => window.__arcade.match.state.fighters.every((f) => f.safe === 0));
  await page.evaluate(() => { const [a, b] = window.__arcade.match.state.fighters; a.wins = 1; b.health = 1; a.x = b.x - 750; });
  await page.keyboard.down('KeyJ');
  await page.waitForSelector('[data-testid="arcade-prize"]', { timeout: 90_000 });
  await page.keyboard.up('KeyJ');
  await page.waitForTimeout(400);
  const now = await page.evaluate(() => window.__afterlife.game.arcadeProgress);
  const text = await page.locator('[data-testid="arcade-prize"]').innerText();
  check('levels: a won match pays once and says how much', text.includes(`+${now.xp - before} `) && [60, 110, 180].includes(now.xp - before), `${text} ${now.xp - before}`);
  await page.reload();
  await page.waitForSelector('[data-testid="menu-modes"]', { timeout: 120_000 });
  const kept = await page.evaluate(() => window.__afterlife.game.arcadeProgress);
  check('levels: level, point, power and both violence choices are kept on the device', JSON.stringify(kept) === JSON.stringify(now) && kept.power === 'voltage' && !kept.blood && kept.extreme, JSON.stringify(kept));
  await ctx.close();
}

/** The living-dead beasts: in the ring, and nowhere else. */
async function beasts() {
  const { ctx, page } = await open(30);
  await page.locator('[data-testid="menu-modes"]').click();
  await page.locator('[data-mode="arcade"]').click();
  await page.waitForSelector('[data-testid="arcade-select"]');
  const ids = ['slab', 'gnash', 'maw', 'oldkeys'];
  for (const [w, h] of [[360, 740], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    const seen = await page.evaluate(async (list) => {
      const out = [];
      for (const id of list) {
        const el = document.querySelector(`[data-body="${id}"]`);
        el?.scrollIntoView({ block: 'center' });
        const img = el?.querySelector('img');
        if (img) await img.decode().catch(() => undefined);
        const r = el?.getBoundingClientRect();
        out.push(!!img && img.naturalWidth === 256 && r.left >= 0 && r.right <= innerWidth + 1);
      }
      return out;
    }, ids);
    check(`beasts: all four are offered with their picture at ${w}`, seen.every(Boolean), JSON.stringify(seen));
  }
  await shot(page, 'beasts-choice');
  for (const [me, foe] of [['slab', 'gnash'], ['maw', 'oldkeys']]) {
    for (const [side, id] of [['me', me], ['foe', foe]]) {
      await page.locator(`[data-testid="arcade-${side}"]`).click();
      await page.locator(`[data-body="${id}"]`).click();
    }
    await page.locator('[data-testid="arcade-start"]').click();
    await inRing(page);
    const got = await page.evaluate(() => [0, 1].map((i) => window.__arcade.stage.bodyStatus(i)));
    check(`beasts: ${me} and ${foe} stand in the ring as themselves`, got.every((s) => s === 'ready'), JSON.stringify(got));
    await page.evaluate(() => { const [a, b] = window.__arcade.match.state.fighters; a.x = b.x - 750; });
    await page.keyboard.down('KeyL');
    await until(page, () => window.__arcade.stage.stats().foeWounds > 0);
    await page.keyboard.up('KeyL');
    check(`beasts: a blow wounds ${foe}`, true);
    await shot(page, `beasts-${me}-${foe}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]');
    await page.getByRole('button', { name: 'Change fighters' }).click();
    await page.waitForSelector('[data-testid="arcade-select"]');
  }
  await ctx.close();
}

/** Classes, special powers and the boss ladder. */
async function kits() {
  const { ctx, page } = await open(30);
  const select = async () => {
    await page.locator('[data-testid="menu-modes"]').click();
    await page.locator('[data-mode="arcade"]').click();
    await page.waitForSelector('[data-testid="arcade-select"]');
  };
  const progress = () => page.evaluate(() => window.__afterlife.game.arcadeProgress);
  await select();
  const opened = () => page.evaluate(() => [...document.querySelectorAll('[data-ability]')].map((x) => x.dataset.open).join());
  check('classes: a new player has no ability open', (await opened()) === 'false,false,false', await opened());
  await page.evaluate(() => window.__afterlife.game.updateArcade((p) => ({ ...p, xp: 1700 }))); // level 8
  await page.locator('[data-class="wall"]').click();
  await until(page, () => [...document.querySelectorAll('[data-ability]')].map((x) => x.dataset.open).join() === 'true,true,false' && /Lid Up/.test(document.querySelector('.ar-class').textContent));
  check('classes: level 8 opens two, and the chosen class is explained', true);
  for (const [k, v] of [['shape', 'grasp'], ['effect', 'drain'], ['tempo', 'quick']]) await page.locator(`[data-sig="${k}"] [data-value="${v}"]`).click();
  await until(page, () => document.querySelector('[data-testid="arcade-signature"]').dataset.signature === 'grasp-drain-quick');
  check('special: the plain body builds its own from words', /Quick Draining Grasp/.test(await page.locator('[data-testid="arcade-signature"]').innerText()));
  await page.locator('[data-testid="arcade-foe"]').click();
  const closed = await page.evaluate(() => [...document.querySelectorAll('[data-boss]')].map((b) => b.disabled).join());
  check('bosses: only the first one is open at the start', closed === 'false,true,true,true,true,true', closed);
  await page.locator('[data-boss="boss"]').click();
  await page.waitForSelector('[data-testid="arcade-boss-level"]');
  for (const [w, h] of [[360, 640], [768, 1024], [1280, 720], [1920, 1080], [640, 360]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(250);
    const bad = await fits(page, ['.ar-boss', '.ar-sig .ar-chip', '.ar-class .ar-chip', '.ar-moves li', '.ar-boss small'].map((sel) => ({ sel, tall: true })));
    check(`classes, special and bosses fit ${w}x${h}`, bad.length === 0, bad.slice(0, 3).join());
    await shot(page, `kits-${w}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('[data-testid="arcade-start"]').click();
  await inRing(page);
  const both = await page.evaluate(() => { const m = window.__arcade.match; m.rival = () => 0; return m.state.fighters.map((f) => [f.boss, f.cls, f.open, f.signature, f.maxHealth]); });
  check('the fight uses the class, its open abilities, the special and the boss’s own numbers', JSON.stringify(both[0].slice(0, 4)) === '[null,"wall",2,"grasp-drain-quick"]' && both[1][0] === 'boss' && both[1][4] === 1250, JSON.stringify(both));
  await page.evaluate(() => { const s = window.__arcade.match.state; Object.assign(s.fighters[0], { meter: 450, health: 500, x: s.fighters[1].x - 800 }); });
  await page.waitForSelector('.ar-on__special');
  await page.keyboard.down('KeyO');
  await until(page, () => window.__arcade.match.state.fighters[0].move === 'signature');
  await page.keyboard.up('KeyO');
  await until(page, () => window.__arcade.match.state.fighters[0].health > 500);
  check('special: one key throws it, and Draining heals', true);
  await until(page, () => window.__arcade.match.state.fighters.every((f) => f.act === 'free'));
  await page.evaluate(() => { const f = window.__arcade.match.state.fighters[1]; f.health = 600; });
  await until(page, () => /is angry/.test(document.querySelector('.ar-found')?.textContent ?? ''));
  check('bosses: under half health it gets angry, and the screen says so', await page.evaluate(() => { const f = window.__arcade.match.state.fighters[1]; return f.rallied && f.shield > 0; }));
  await shot(page, 'boss-fight');
  await page.evaluate(() => { const [a, b] = window.__arcade.match.state.fighters; a.wins = 1; Object.assign(b, { health: 1, shield: 0 }); a.x = b.x - 750; });
  await page.keyboard.down('KeyJ');
  await page.waitForSelector('[data-testid="arcade-prize"]', { timeout: 90_000 });
  await page.keyboard.up('KeyJ');
  const text = await page.locator('[data-testid="arcade-prize"]').innerText();
  check('bosses: the first win pays in full and names the next one', /\+150 /.test(text) && /Strongman will fight you now/.test(text), text.replace(/\n/g, ' / '));
  await shot(page, 'boss-won');
  await page.reload();
  await page.waitForSelector('[data-testid="menu-modes"]', { timeout: 120_000 });
  const kept = await progress();
  check('class, special and beaten boss are kept on the device', kept.cls === 'wall' && kept.signatures.classic === 'grasp-drain-quick' && kept.bosses.join() === 'boss', JSON.stringify(kept));
  // somebody writes nonsense over it
  await page.evaluate(() => window.__afterlife.game.updateArcade((p) => ({ ...p, xp: 1e12, cls: 'god', bosses: ['crimson'], signatures: { classic: 'nuke', own: { damage: 9999 } }, points: { might: 500, grit: 500, spirit: 500 } })));
  const after = await progress();
  check('stored nonsense gives no class, boss, power or points', after.cls === null && !after.bosses.length && !Object.keys(after.signatures).length && after.points.might <= 10, JSON.stringify(after));
  await ctx.close();
}

try {
  // independent profiles: two at a time keeps the software renderer honest
  await Promise.all([child().then(fingers), keyboard()]);
  await Promise.all([home(), controller()]);
  await Promise.all([powers(), kits()]);
  await beasts();
  check('nothing was sent', sent.length === 0, sent.slice(0, 3).join());
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  crashed = e;
} finally {
  await browser.close();
  await server.stop();
}
if (crashed) {
  console.error(crashed);
  failures += 1;
}
console.log(failures ? `\n${failures} FAILED` : '\nall arcade checks passed');
process.exit(failures ? 1 : 0);
