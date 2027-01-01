/** Somebody at the street page, in a browser window of their own. */
import { watchErrors, type Browser, type Context, type Page } from './browser';

export interface Visitor {
  ctx: Context;
  page: Page;
  errors: string[];
  /** every address the page asked for, and every connection it opened */
  asked: string[];
  sockets: string[];
  /** what came over the line for the page's files, headers included */
  bytes: number;
}
/** What a phone's browser says about itself; the screen is drawn small, because this machine draws without a graphics chip. */
export const PHONE = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
export const visit = async (browser: Browser, street: string | { url: URL }, path: string, device: Partial<typeof PHONE> = {}): Promise<Visitor> => {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1, ...device });
  const page = await ctx.newPage();
  const v: Visitor = { ctx, page, errors: watchErrors(page), asked: [], sockets: [], bytes: 0 };
  page.on('request', (r: { url(): string }) => v.asked.push(r.url()));
  page.on('requestfinished', async (r: { sizes(): Promise<{ responseBodySize: number; responseHeadersSize: number }> }) => {
    const n = await r.sizes().catch(() => null); // null: the window was closed meanwhile
    if (n) v.bytes += n.responseBodySize + n.responseHeadersSize;
  });
  page.on('websocket', (w: { url(): string }) => v.sockets.push(w.url()));
  await page.goto((typeof street === 'string' ? street : street.url.origin) + path);
  return v;
};
/**
 * How long a page may take to get on the street. Without a graphics chip the processor draws every open page and prepares each
 * new one: 7 s for one page alone, and with three pages the same version needed under 60 s on one of the machines that run these
 * tests and more on the next (the version that passed on 28 December failed so on the 30th). A page that hangs still fails.
 */
const JOINED_MS = 150_000;
export const agree = (v: Visitor): Promise<void> => v.page.getByRole('button', { name: 'I am 18 or over. Go in' }).click();
export const is = (v: Visitor, state: string): Promise<void> => v.page.waitForFunction((w: string) => document.body.dataset.town === w, state, { timeout: JOINED_MS, polling: 100 });
export const players = (v: Visitor, n: number): Promise<void> => v.page.waitForFunction((w: string) => document.body.dataset.town === 'inTown' && document.body.dataset.players === w, String(n), { timeout: JOINED_MS, polling: 100 });
export const status = (v: Visitor): Promise<string> => v.page.locator('#town-status').innerText();

export interface At {
  x: number;
  z: number;
  moving: boolean;
}
interface Facts {
  __town: { self(): At; others(): At[]; corrections(): number };
}
export const self = (v: Visitor): Promise<At> => v.page.evaluate(() => (window as unknown as Facts).__town.self());
export const others = (v: Visitor): Promise<At[]> => v.page.evaluate(() => (window as unknown as Facts).__town.others());
export const pulls = (v: Visitor): Promise<number> => v.page.evaluate(() => (window as unknown as Facts).__town.corrections());
