#!/usr/bin/env node
/**
 * The click the browser tests use (lib/tap.mjs) presses what a player could press, and nothing else.
 *
 *   node tests/e2e/tapCheck.mjs        (needs no build; a few seconds)
 *
 * The last check is the reason it exists: Playwright's own click gives up on a button that never stands still for two
 * frames, which is how a slow software renderer looks to it.
 */
import { createRequire } from 'node:module';
import { tap } from './lib/tap.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
let failures = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${detail})`);
  if (!ok) failures += 1;
};
async function press(html, click) {
  const page = await browser.newPage();
  try {
    await page.setContent(html);
    await click(page.locator('#a'));
    return (await page.evaluate(() => window.hit === 1)) ? 'clicked' : 'missed';
  } catch (e) {
    return `refused: ${String(e.message).split('\n')[0]}`;
  } finally {
    await page.close();
  }
}
const button = '<button id="a" onclick="window.hit=1" style="position:absolute;left:50px;top:50px">Start <i>now</i></button>';
const cover = '<div id="c" style="position:fixed;inset:0;z-index:9"></div>';
const restless = `${button}<script>let i=0;(function f(){document.getElementById('a').style.left=50+(i++%2)*3+'px';requestAnimationFrame(f)})()</script>`;
const cases = [
  ['a plain button', button, 'clicked', 5000],
  ['a covered button', button + cover, 'refused', 1500],
  ['a button uncovered after a moment', `${button}${cover}<script>setTimeout(()=>document.getElementById('c').remove(),800)</script>`, 'clicked', 10_000],
  ['a disabled button', button.replace('id="a"', 'id="a" disabled'), 'refused', 1500],
  ['a hidden button', button.replace('style="', 'style="display:none;'), 'refused', 1500],
  ['a button that never stands still', restless, 'clicked', 10_000],
];
for (const [name, html, want, limit] of cases) {
  const got = await press(html, (l) => tap(l, limit));
  check(`${name}: ${want}`, got.startsWith(want), got);
}
const own = await press(restless, (l) => l.click({ timeout: 3000 }));
check("control: Playwright's own click gives up on the last one", own.startsWith('refused'), own);
await browser.close();
process.exit(failures === 0 ? 0 : 1);
