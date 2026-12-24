/** Chromium for the browser tests, and what every page is checked for. */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { expect } from 'vitest';

const require = createRequire(import.meta.url);
// Playwright is not one of this folder's packages, so it has no types here
const { chromium } = require('playwright') as { chromium: any };
export type Page = any;
export type Context = any;
export type Browser = any;

export const launch = (): Promise<Browser> => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

/** Everything a page said to its console as an error (with the file it was about), and every exception it threw. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e: unknown) => errors.push(String(e)));
  page.on('console', (m: any) => m.type() === 'error' && errors.push(`${m.text()} ${m.location()?.url ?? ''}`.trim()));
  return errors;
}

/** Pictures for a person to look at, only when STREET_SHOTS names a folder. */
export async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.STREET_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/**
 * What is wrong with the layout as it is now: the page scrolls sideways, something visible reaches past the edge, or a
 * text is cut off. An empty list is good.
 */
export const layoutProblems = (page: Page, root = 'body'): Promise<string[]> =>
  page.evaluate((sel: string) => {
    const out: string[] = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth) out.push(`scrolls sideways: ${doc.scrollWidth} in ${doc.clientWidth}`);
    for (const e of document.querySelectorAll<HTMLElement>(`${sel} *`)) {
      if (!e.checkVisibility({ visibilityProperty: true })) continue; // hidden, or folded away
      const r = e.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue; // nothing there, or text for screen readers only
      const name = `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''} "${(e.textContent ?? '').trim().slice(0, 30)}"`;
      if (r.right > doc.clientWidth + 0.5 || r.left < -0.5) out.push(`past the edge: ${name} ${Math.round(r.left)}..${Math.round(r.right)} of ${doc.clientWidth}`);
      if (e.tagName !== 'INPUT' && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && e.clientWidth > 0) out.push(`cut off: ${name} ${e.scrollWidth} in ${e.clientWidth}`);
      // something to press must be big enough for a finger, and lie free
      if (e.matches('button, a[href], input')) {
        if (e.matches('button') && r.height < 44 - 0.5) out.push(`too low to press: ${name} ${Math.round(r.height)} px`);
        const line = e.getClientRects()[0]; // a link can go on to a second line
        const at = document.elementFromPoint(line.left + line.width / 2, line.top + line.height / 2);
        if (at && at !== e && !e.contains(at) && !at.contains(e)) out.push(`covered: ${name} by ${at.tagName.toLowerCase()}#${at.id}`);
      }
    }
    return out;
  }, root);

export const SIZES = [
  { name: '360', width: 360, height: 740 }, { name: '768', width: 768, height: 1024 }, { name: '1280', width: 1280, height: 720 }, { name: '1920', width: 1920, height: 1080 },
] as const;
/** Look at the page as it is now at every size, and with the browser's text twice as big (which is what 200% zoom does to a layout). */
export async function fitsEverywhere(page: Page, name: string, root?: string): Promise<void> {
  for (const s of SIZES) {
    await page.setViewportSize({ width: s.width, height: s.height });
    await page.waitForTimeout(60);
    expect(await layoutProblems(page, root), `${name} at ${s.name} px`).toEqual([]);
    await shot(page, `${name}-${s.name}`);
  }
  // 200% zoom of a 1280 px window leaves 640 px of layout; twice the text size on a phone is harder still
  await page.setViewportSize({ width: 640, height: 360 });
  await page.waitForTimeout(60);
  expect(await layoutProblems(page, root), `${name} at 200% zoom`).toEqual([]);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  await page.waitForTimeout(60);
  expect(await layoutProblems(page, root), `${name} at 360 px with text twice as big`).toEqual([]);
  await shot(page, `${name}-360-big-text`);
  await page.evaluate(() => (document.documentElement.style.fontSize = ''));
  await page.setViewportSize({ width: 1280, height: 720 });
}

/** Accessibility problems axe finds in the page as it is now. The page's own rules forbid added scripts, so it is run from outside. */
export async function axeProblems(page: Page): Promise<string[]> {
  const { readFileSync } = await import('node:fs');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Runtime.evaluate', { expression: readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') });
  const res = await cdp.send('Runtime.evaluate', {
    expression: `axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }).then((r) => JSON.stringify(r.violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target.join(' ')).join(', '))))`,
    awaitPromise: true, returnByValue: true,
  });
  await cdp.detach();
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails).slice(0, 400));
  return JSON.parse(res.result.value as string) as string[];
}
