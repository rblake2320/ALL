/**
 * The Brain Tank in a real browser (docs/systems/brain-tank.md):
 *
 *   node tests/e2e/brain.mjs [--no-build] [--url=http://127.0.0.1:4173/] [--out=dev/out/brain] [--dist=dist]
 *                            [--desktop-only|--phone-only] [--ahead-only]
 *
 * On a new two-zombie game, desktop 1280x720 and phone 390x844:
 *  1. a new world has its tanks at once, and the agent panel's Brain tab shows this zombie's;
 *  2. a deed the player orders fills it, and the tab says what did;
 *     so does a finished task of the day, for everybody in the house and once;
 *  3. a full tank offers something to learn; the real "Learn" button spends it, and the tank starts again, a bit bigger;
 *  4. the habit is switched off and on with its own checkbox; on the phone every control is at least 44 px high;
 *  5. saved, reloaded and loaded again, the habit and the points are still there;
 *  6. nothing in the panel is wider than the panel.
 * And in the run-down starter house: a zombie that thinks ahead asks for a fridge and a stove, and the real "Buy" button gets them.
 * Exit 1 on any failed check.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureBuild, startPreview } from './lib/server.mjs';
import { initScript } from './lib/inpage.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const opt = (n, d) => {
  const a = argv.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
};
const OUT = path.resolve(ROOT, opt('out', path.join('dev', 'out', 'brain')));
const DIST = path.resolve(ROOT, opt('dist', 'dist'));
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail).slice(0, 600)}`}`);
  return !!ok;
};

async function until(page, what, fn, arg, timeout = 180_000) {
  try {
    await page.waitForFunction(fn, arg, { polling: 250, timeout });
  } catch (e) {
    throw new Error(`timed out (${timeout} ms) waiting for ${what}: ${String(e.message).split('\n')[0]}`);
  }
}

const tap = async (loc, timeout = 60_000) => {
  const el = loc.first();
  await el.waitFor({ state: 'visible', timeout });
  await el.click({ force: true, timeout });
};

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  try {
    await page.screenshot({ path: file, timeout: 180_000 });
    console.log(`      screenshot ${file}`);
  } catch (e) {
    console.log(`      (screenshot ${name} failed: ${String(e.message).split('\n')[0]})`);
  }
}

const settle = (page, ms = 1500) => page.waitForTimeout(ms);

async function skipAgeGate(page) {
  const gate = page.locator('.st-age-dialog .st-age__input');
  if (await gate.isVisible().catch(() => false)) {
    await gate.fill(String(new Date().getFullYear() - 30));
    await tap(page.locator('[data-testid="age-continue"]'));
    await until(page, 'age gate closed', () => !document.querySelector('.st-age-dialog'));
  }
}

async function newStarterGame(page, url, lot = 'starter') {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await until(page, 'menu', () => window.__afterlife?.game?.screen === 'menu', undefined, 600_000);
  await skipAgeGate(page);
  await tap(page.locator('.sh-menu__item', { hasText: 'New Game' }));
  await until(page, 'new game', () => window.__afterlife.game.screen === 'newGame' && document.querySelectorAll('.sh-lots [role="radio"]').length === 3);
  await tap(page.getByRole('button', { name: 'Create your household' }));
  await until(page, 'caz', () => window.__afterlife.game.screen === 'caz' && !!window.__afterlife.game.caz);
  await page.evaluate((lotTemplate) => {
    const g = window.__afterlife.game;
    g.updateCaz({ lotTemplate });
    while (g.caz.members.length < 2) g.addCazMember();
  }, lot);
  await until(page, 'caz valid', () => window.__afterlife.game.validateCaz().length === 0, undefined, 60_000);
  await tap(page.locator('.sh-editor__start'));
  await until(page, 'game', () => window.__afterlife.game.screen === 'game', undefined, 600_000);
  await until(page, 'renderer + HUD', () => window.__afterlife.game.renderer.loadProgress() >= 1 && !!document.querySelector('.hud-funds'), undefined, 600_000);
  await dismissTips(page);
}

async function dismissTips(page) {
  await page.evaluate(() => {
    const g = window.__afterlife.game;
    for (let i = 0; i < 4 && g.hint; i++) g.dismissHint(g.hint.id);
    for (const t of (g.toasts || []).slice()) g.dismissToast(t.id);
  });
}

const tank = (id) => window.__afterlife.game.sim.brain(id);

async function openBrain(page, id) {
  await page.evaluate((x) => window.__afterlife.game.selectAgent(x, false), id);
  await until(page, 'agent panel', () => !!document.querySelector('.hud-agent'), undefined, 30_000);
  if (await page.locator('.hud-agent.is-collapsed').count()) await tap(page.getByRole('button', { name: 'Expand panel' }));
  await tap(page.getByRole('tab', { name: 'Brain' }));
  await until(page, 'brain tab', () => !!document.querySelector('.hud-brain'), undefined, 30_000);
  await settle(page, 700);
}

const fits = () => {
  const b = document.querySelector('.hud-agent__body');
  const r = b.getBoundingClientRect();
  return [...b.querySelectorAll('.hud-brain *')].filter((e) => e.getBoundingClientRect().right > r.right + 1).map((e) => e.className || e.tagName);
};

async function runViewport(browser, url, vp) {
  const tag = vp.name;
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, ...(vp.phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(initScript);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  try {
    await newStarterGame(page, url);
    await page.evaluate(() => window.__afterlife.game.setSpeed(0));
    const id = await page.evaluate(() => window.__afterlife.game.sim.state.household.memberIds[0]);
    const v0 = await page.evaluate(tank, id);
    check(`${tag}: a new world has its tanks at once`, v0 && v0.size === 100 && v0.points === 0, v0);
    await openBrain(page, id);
    await dismissTips(page);
    await shot(page, `brain-empty-${tag}`);
    const soon = await page.evaluate(() => ({ offers: document.querySelectorAll('.hud-brain [data-offer]').length, buttons: document.querySelectorAll('.hud-brain [data-offer] button').length }));
    check(`${tag}: what a tank buys is shown from the start, and cannot be bought yet`, soon.offers === 4 && soon.buttons === 0, soon);
    check(`${tag}: the empty tab fits its panel`, (await page.evaluate(fits)).length === 0, await page.evaluate(fits));

    await page.evaluate((x) => {
      const g = window.__afterlife.game, s = g.sim;
      s.state.agents[x].needs.hygiene = 60;
      const o = Object.values(s.state.objects).find((q) => s.content.objects[q.defId]?.interactions.includes('home_shower'));
      s.dispatch({ type: 'queue', actorId: x, interactionId: 'home_shower', target: { kind: 'object', id: o.id }, params: {} });
      g.setSpeed(3);
    }, id);
    await until(page, 'the shower to count', (x) => window.__afterlife.game.sim.brain(x).points > 0, id, 240_000);
    await page.evaluate(() => window.__afterlife.game.setSpeed(0));
    await openBrain(page, id);
    check(`${tag}: a deed the player ordered fills the tank, and the tab says which`, /shower/i.test(await page.locator('.hud-brain__log').innerText()), await page.locator('.hud-brain').innerText());

    // a finished task of the day travels from the profile's economy into the world, for everybody and once
    const before = await page.evaluate(() => window.__afterlife.game.sim.state.household.memberIds.map((m) => window.__afterlife.game.sim.brain(m).points));
    await page.evaluate(() => { const e = window.__afterlife.game.economy; for (let i = 0; i < 2; i++) e.enqueueDaily({ key: 'daily:2026-01-02:e2e', title: 'Cook twice', bones: 1, reason: 'Daily task: Cook twice', source: 'daily' }); });
    await until(page, 'the task to count', () => window.__afterlife.game.sim.state.brain.tasks.length > 0, undefined, 30_000);
    await settle(page, 1000);
    const after = await page.evaluate(() => window.__afterlife.game.sim.state.household.memberIds.map((m) => window.__afterlife.game.sim.brain(m).points));
    check(`${tag}: a task of the day fills every tank, once`, after.every((v, i) => v - before[i] === 25), { before, after });

    await page.evaluate((x) => (window.__afterlife.game.sim.state.brain.agents[x].points = 100), id); // a full tank takes a day of play
    await page.evaluate((x) => { const g = window.__afterlife.game; g.selectAgent(null, false); g.selectAgent(x, false); }, id); // written past a paused game: have the panel look again
    await openBrain(page, id);
    await until(page, 'offers', () => document.querySelectorAll('.hud-brain [data-offer] button').length === 4, undefined, 30_000);
    check(`${tag}: the tab itself says that the tank is full`, (await page.locator('.hud-agent__tabs .hud-brain__dot').count()) === 1 && (await page.getByRole('tab', { name: 'Brain: the tank is full' }).count()) === 1);
    await dismissTips(page);
    await shot(page, `brain-full-${tag}`);
    check(`${tag}: the full tab fits its panel`, (await page.evaluate(fits)).length === 0, await page.evaluate(fits));
    await tap(page.getByRole('button', { name: 'Learn: Freshens up in the morning' }));
    await until(page, 'habit', () => !!document.querySelector('.hud-brain [data-habit="freshen"]'), undefined, 30_000);
    const v1 = await page.evaluate(tank, id);
    check(`${tag}: "Learn" spends the tank and the next one is bigger`, v1.points === 0 && v1.size === 200 && v1.spent === 1 && v1.habits[0]?.on === true && v1.offers.length === 3, v1);

    const box = page.locator('.hud-brain [data-habit="freshen"] input');
    await box.click({ force: true });
    await until(page, 'off', (x) => window.__afterlife.game.sim.brain(x).habits[0].on === false, id, 30_000);
    await box.click({ force: true });
    await until(page, 'on', (x) => window.__afterlife.game.sim.brain(x).habits[0].on === true, id, 30_000);
    check(`${tag}: the habit is switched off and on with its checkbox`, true);
    if (vp.phone) {
      const small = await page.evaluate(() => [...document.querySelectorAll('.hud-brain__switch, .hud-brain .ui-btn')].map((e) => Math.round(e.getBoundingClientRect().height)).filter((h) => h < 44));
      check(`${tag}: every control is at least 44 px high`, small.length === 0, small);
    }
    await dismissTips(page);
    await settle(page, 800);
    await shot(page, `brain-learned-${tag}`);

    await page.evaluate((x) => (window.__afterlife.game.sim.state.brain.agents[x].points = 37), id);
    const saved = await page.evaluate(() => window.__afterlife.game.saveGame('brain-e2e', 'Brain E2E').then((r) => ({ ok: r.ok, code: r.code })));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await until(page, 'menu', () => window.__afterlife?.game?.screen === 'menu', undefined, 600_000);
    await skipAgeGate(page);
    const loaded = await page.evaluate(() => window.__afterlife.game.loadGame('brain-e2e').then((r) => ({ ok: r.ok })));
    await until(page, 'game again', () => window.__afterlife.game.screen === 'game', undefined, 600_000);
    const v2 = await page.evaluate(tank, id);
    check(`${tag}: saved and loaded, points and habit are still there`, v2.points === 37 && v2.spent === 1 && v2.habits[0]?.id === 'freshen', { saved, loaded, v2 });
  } catch (e) {
    check(`${tag}: run`, false, String(e && e.stack ? e.stack : e).slice(0, 800));
    await shot(page, `failure-${tag}`);
  } finally {
    for (const e of errors) check(`${tag}: no page errors`, false, e);
    await ctx.close();
  }
}

async function runAhead(browser, url, vp) {
  const tag = `ahead-${vp.name}`;
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, ...(vp.phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript(initScript);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  try {
    await newStarterGame(page, url, 'derelict');
    const id = await page.evaluate(() => {
      const g = window.__afterlife.game, x = g.sim.state.household.memberIds[0];
      g.sim.state.brain.agents[x].points = 100; // a full tank takes a day of play
      g.brain({ action: 'learn', agentId: x, habitId: 'ahead' });
      g.setSpeed(3);
      return x;
    });
    await until(page, 'the question', () => window.__afterlife.game.sim.state.choices.some((c) => c.title === 'Nothing to cook on') && !!document.querySelector('.hud-choice'), undefined, 240_000);
    await page.evaluate(() => window.__afterlife.game.setSpeed(0));
    await dismissTips(page);
    await settle(page, 800);
    await shot(page, `${tag}-question`);
    const box = await page.evaluate(() => { const r = document.querySelector('.hud-choice').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight }; });
    check(`${tag}: the question fits the screen`, box.l >= 0 && box.r <= box.w + 1 && box.t >= 0 && box.b <= box.h + 1, box);
    const before = await page.evaluate(() => window.__afterlife.game.sim.state.household.funds);
    await tap(page.getByRole('button', { name: /Buy for \$850/ }));
    await until(page, 'the fridge', () => Object.values(window.__afterlife.game.sim.state.objects).some((o) => o.defId === 'fridge_humming' && o.value === 450 && !o.regionId), undefined, 30_000).catch(() => {});
    const got = await page.evaluate(() => { const g = window.__afterlife.game; const last = Object.values(g.sim.state.objects).slice(-2); return { ids: last.map((o) => o.defId).sort(), places: last.map((o) => o.placement), funds: g.sim.state.household.funds }; });
    check(`${tag}: the real "Buy" button gets a fridge and a stove for the price it said`, got.ids.join() === 'fridge_humming,stove_greasefire' && before - got.funds === 850, { before, got });
    await page.evaluate(() => { const g = window.__afterlife.game; g.selectAgent(null, false); g.focusObject(Object.values(g.sim.state.objects).at(-1).id); });
    await dismissTips(page);
    await settle(page, 4000);
    await shot(page, `${tag}-bought`);
  } catch (e) {
    check(`${tag}: run`, false, String(e && e.stack ? e.stack : e).slice(0, 800));
    await shot(page, `failure-${tag}`);
  } finally {
    for (const e of errors) check(`${tag}: no page errors`, false, e);
    await ctx.close();
  }
}

async function main() {
  let url = opt('url', '');
  let server = null;
  const log = (s) => console.log(s);
  if (!url) {
    await ensureBuild({ root: ROOT, distDir: DIST, mode: argv.includes('--no-build') ? 'never' : 'auto', log });
    server = await startPreview({ root: ROOT, distDir: DIST, log });
    url = server.url;
  }
  const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    for (const vp of [
      { name: 'desktop-1280x720', width: 1280, height: 720, phone: false },
      { name: 'phone-390x844', width: 390, height: 844, phone: true },
    ]) {
      if (argv.includes('--phone-only') && !vp.phone) continue;
      if (argv.includes('--desktop-only') && vp.phone) continue;
      if (!argv.includes('--ahead-only')) await runViewport(browser, url, vp);
      await runAhead(browser, url, vp);
    }
  } finally {
    await browser.close().catch(() => {});
    await server?.stop().catch(() => {});
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${failed ? 'BRAIN TANK E2E FAILED' : 'BRAIN TANK E2E PASSED'}: ${results.length - failed}/${results.length} checks — screenshots in ${OUT}`);
  return failed ? 1 : 0;
}

main().then((code) => process.exit(code));
