/** The owner page in a real browser, from the one-time setup link to a test run's results. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PAGE_FIELDS } from '../../../../src/shared/townNet/report';
import { TestStreet, sleep } from '../street';
import { axeProblems, fitsEverywhere, launch, layoutProblems, shot, watchErrors, type Browser, type Context, type Page } from './browser';

let s: TestStreet;
let browser: Browser;
let ctx: Context;
let page: Page;
let errors: string[];
let key = '';
beforeAll(async () => {
  s = await TestStreet.start();
  browser = await launch();
  ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, colorScheme: 'light', permissions: ['clipboard-read', 'clipboard-write'] });
  page = await ctx.newPage();
  errors = watchErrors(page);
});
afterAll(async () => {
  await browser?.close();
  await s?.close();
});

const text = (sel: string): Promise<string> => page.locator(sel).innerText();
const press = (name: string | RegExp): Promise<void> => page.getByRole('button', { name, exact: typeof name === 'string' }).click();
const message = async (want: string | RegExp): Promise<void> => {
  await page.waitForFunction(([w, re]: [string, boolean]) => {
    const t = document.getElementById('message')!.textContent ?? '';
    return re ? new RegExp(w).test(t) : t === w;
  }, [typeof want === 'string' ? want : want.source, typeof want !== 'string'], { timeout: 15_000 }).catch(async () => expect(await text('#message')).toMatch(want));
};
/** A person on the street with this invite link, without the 3D page. */
const walkIn = (link: string): Promise<import('../street').Player> => s.join(link.split('#i=')[1]);

it('a stranger who finds the page can only sign in, and a wrong key does not', async () => {
  await page.goto(`${s.url.origin}/owner`);
  await page.locator('#view-signin').waitFor();
  expect(await page.locator('main section:visible').count()).toBe(1);
  await page.fill('#signin-key', 'x'.repeat(46));
  await press('Sign in');
  await message(/key/i);
  expect(await page.locator('#view-main').isVisible()).toBe(false);
  await fitsEverywhere(page, 'owner-signin');
  expect(await axeProblems(page)).toEqual([]);
});

it('the setup link makes this browser the owner, shows the key once, and is gone from the address', async () => {
  await page.goto('about:blank');
  await page.goto(`${s.url.origin}/owner#setup=${s.setup}`);
  await page.locator('#view-setup').waitFor();
  expect(page.url()).toBe(`${s.url.origin}/owner`);
  await fitsEverywhere(page, 'owner-setup');
  await press('Make it mine');
  await page.locator('#view-key').waitFor();
  key = await page.inputValue('#key-text');
  expect(key).toMatch(/^[\w-]{40,60}$/);
  await press('Copy the key');
  await message('Key copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(key);
  await fitsEverywhere(page, 'owner-key');
  expect(await axeProblems(page)).toEqual([]);
  await press('I have saved it');
  await page.locator('#view-main').waitFor();
  expect(await text('#street-state')).toBe('Open. Nobody is there now, 24 fit.');
  expect(await page.inputValue('#key-text'), 'the key is not left in the page').toBe('');
  expect(await page.evaluate(() => document.cookie), 'page code cannot read the sign-in').toBe('');
});

it('still signed in after a reload; the used setup link says so and signs the owner in anyway', async () => {
  await page.reload();
  await page.locator('#view-main').waitFor();
  await page.goto('about:blank');
  await page.goto(`${s.url.origin}/owner#setup=${s.setup}`);
  await press('Make it mine');
  await page.locator('#view-main').waitFor();
  await message(/used already.*signed in already/);
  // somebody else's browser with the same used link gets nothing
  const other = await browser.newContext();
  const p = await other.newPage();
  await p.goto(`${s.url.origin}/owner#setup=${s.setup}`);
  await p.getByRole('button', { name: 'Make it mine' }).click();
  await p.locator('#view-signin').waitFor();
  expect(await p.locator('#message').innerText()).toMatch(/used already/);
  await other.close();
});

const LONG = 'Wolfeschlegelsteinhausenbergerdorffville'; // 40 letters without a space
const CODE = '<img src=x onerror=alert(1)>';
it('makes invites, whatever the nickname; shows and copies the link; switches off, on, and deletes', async () => {
  let dialogs = 0;
  page.on('dialog', () => (dialogs += 1));
  for (const label of ['Sam', LONG, CODE]) {
    await page.fill('#invite-label', label);
    await page.press('#invite-label', 'Enter');
    await message(`The invite for ${label} is ready.`);
    expect(await text('#invite-new-text')).toBe(`Link for ${label}. Send it only to that person.`);
  }
  expect(await page.locator('#invites h3').allInnerTexts()).toEqual(expect.arrayContaining(['Sam', LONG, CODE]));
  expect(await page.locator('#invites img').count()).toBe(0);
  expect(dialogs).toBe(0);
  await press('Show the link: Sam');
  await message('Link for Sam copied.');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(new RegExp(`^${s.url.origin}/#i=[\\w-]{34}$`));

  const sam = await walkIn(link);
  const row = page.locator('#invites li', { hasText: 'Sam' });
  await page.reload();
  await page.locator('#view-main').waitFor();
  await row.getByText('On. Here now.').waitFor();
  expect(await text('#street-state')).toBe('Open. 1 zombie there now, 24 fit.');
  await press('Switch off: Sam');
  await message('The invite for Sam is switched off. Nobody can come in with it.');
  expect(await sam.bye()).toBe('invite');
  await row.getByText('Switched off. Not here now.').waitFor();
  await press('Switch on: Sam');
  await message('The invite for Sam works again.');
  (await walkIn(link)).leave();

  // deleting asks first, and "no" means no
  page.once('dialog', (d: { dismiss(): void }) => d.dismiss());
  await press(`Delete: ${CODE}`);
  await sleep(300);
  expect(await page.locator('#invites li').count()).toBe(3);
  page.once('dialog', (d: { accept(): void }) => d.accept());
  await press(`Delete: ${CODE}`);
  await message(`The invite for ${CODE} is deleted.`);
  expect(await page.locator('#invites li').count()).toBe(2);
});

it('without permission to copy, the link is selected and the page says how to copy it', async () => {
  const other = await browser.newContext();
  const p = await other.newPage();
  await p.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } }));
  await p.goto(`${s.url.origin}/owner`);
  await p.fill('#signin-key', key);
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.locator('#view-main').waitFor();
  await p.getByRole('button', { name: 'Show the link: Sam' }).click();
  await p.getByText('does not allow copying by button').waitFor();
  expect(await p.evaluate(() => { const i = document.activeElement as HTMLInputElement; return i.value.slice(i.selectionStart!, i.selectionEnd!); })).toMatch(/#i=[\w-]{34}$/);
  await other.close();
});

it('the check passes, and includes this browser reaching the street', async () => {
  await press('Check now');
  await message(/^All 8 checks passed\.$/);
  const lines = await page.locator('#check-lines li').allInnerTexts();
  expect(lines).toHaveLength(8);
  expect(lines.every((l: string) => l.startsWith('OK'))).toBe(true);
  expect(lines[0]).toMatch(/This browser reaches the street, and is refused with a made-up invite \(answered in \d+ ms\)/);
});

it('closing and opening the street', async () => {
  const p = await walkIn(`#i=${(await s.sealedForSam(key))}`);
  await press('Close the street');
  await message('The street is closed. Everybody who was there has left.');
  expect(await p.bye()).toBe('closed');
  expect(await text('#street-state')).toBe('Closed. Nobody can come in, whatever invite they have.');
  await press('Open the street');
  await message('The street is open.');
});

it('a test run: started, joined by two screens, stopped, read, downloaded', async () => {
  await press('Start a test run');
  await message('Run 1 is on.');
  const code = await s.sealedForSam(key);
  const [a, b] = [await s.join(code), await s.join(code)];
  const good = PAGE_FIELDS.map((f) => ({ ms: 10_000, frames: 600, frameP95: 18, frameMax: 40, delay: 42, delayMax: 80, updates: 150, gapMax: 120, connects: 1, kb: 90, memMb: 300, kpx: 921, zombies: 2, level: 3 })[f.id as string] ?? 0);
  const bad = PAGE_FIELDS.map((f, i) => ({ frames: 90, delay: 400 })[f.id as string] ?? good[i]);
  a.send({ t: 'rep', run: 1, d: good });
  b.send({ t: 'rep', run: 1, d: bad });
  await sleep(200);
  await page.getByText('Run 1 is on: 2 screens so far.').waitFor({ timeout: 15_000 }); // the page looks again by itself
  await page.locator('#invites li', { hasText: 'Sam' }).getByText('On. Here now in 2 windows (screen 1 and 2).').waitFor();
  await press('Stop the run');
  await message('The run is off. Its results are below.');
  await press('Show the results: run 1');
  const results = page.locator('#runs li').first();
  await results.getByText('Outside the targets: Screen 2: pictures a second; Screen 2: delay to the street and back.').waitFor();
  expect(await results.locator('.cards > li h3').allInnerTexts()).toEqual(['The street', 'Screen 1', 'Screen 2']);
  await press('Hide the results: run 1');
  expect(await results.locator('.cards').isVisible()).toBe(false);
  await press('Show the results: run 1');
  await results.locator('.cards').waitFor();
  await shot(page, 'owner-results');
  const [download] = await Promise.all([page.waitForEvent('download'), press('Download the numbers: run 1')]);
  expect(download.suggestedFilename()).toBe('street-run-1.csv');
  const csv = readFileSync(await download.path(), 'utf8').trim().split('\r\n');
  expect(csv[0].split(',').slice(0, 5)).toEqual(['kind', 'seconds', 'screen', 'page_ms', 'page_hiddenMs']);
  expect(csv.filter((l) => l.startsWith('page,'))).toHaveLength(2);
  expect(csv.find((l) => /^page,\d+,1,/.test(l))!.split(',').slice(3, 3 + good.length).map(Number)).toEqual(good);
  a.leave();
  b.leave();
});

it('the full page fits every size, in light and dark, and passes the accessibility rules', async () => {
  await fitsEverywhere(page, 'owner-main-light');
  expect(await axeProblems(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: 'dark' });
  await fitsEverywhere(page, 'owner-main-dark');
  expect(await axeProblems(page)).toEqual([]);
});

it('control: the layout and accessibility checks see planted faults', async () => {
  const p = await ctx.newPage();
  await p.goto(`${s.url.origin}/owner`);
  await p.locator('#view-main').waitFor();
  await p.setViewportSize({ width: 360, height: 740 });
  expect(await layoutProblems(p)).toEqual([]);
  await p.evaluate(() => {
    const b = document.getElementById('street-toggle')!;
    b.style.cssText = 'width: 500px; min-height: 20px; padding: 0';
    document.getElementById('invite-label')!.removeAttribute('id');
  });
  const seen = (await layoutProblems(p)).join('\n');
  for (const what of ['scrolls sideways', 'past the edge: button#street-toggle', 'too low to press: button#street-toggle']) expect(seen).toContain(what);
  expect((await axeProblems(p)).join('\n')).toMatch(/^label: /m);
  await p.close();
});

it('on a phone the answer to a button far down the page is in sight', async () => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.getByRole('button', { name: 'Start a test run' }).scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(740);
  await press('Start a test run');
  await message('Run 2 is on.');
  const at = await page.locator('#message').boundingBox();
  expect(at.y).toBeGreaterThanOrEqual(0);
  expect(at.y + at.height).toBeLessThan(740);
  await press('Stop the run');
  await message('The run is off. Its results are below.');
  await page.setViewportSize({ width: 1280, height: 720 });
});

it('works with the keyboard alone, and a refresh does not take the place on the page away', async () => {
  const button = page.getByRole('button', { name: 'Switch off: Sam' });
  await button.focus();
  await page.waitForResponse((r: { url(): string }) => r.url().endsWith('/api/owner/state'), { timeout: 15_000 });
  await sleep(100);
  expect(await button.evaluate((e: Element) => e === document.activeElement)).toBe(true);
  await page.keyboard.press('Enter');
  await message('The invite for Sam is switched off. Nobody can come in with it.');
});

it('with the keyboard alone, what has the focus is never hidden behind the message', async () => {
  for (let i = 0; i < 8; i++) await s.post('invite', { label: `Guest ${i}` }, { cookie: `__Host-street-owner=${key}` });
  await page.reload();
  await page.locator('#invites li').nth(8).waitFor();
  /** Go through everything on the page forwards and back. What had the focus and could not be seen at all? */
  const hidden = async (): Promise<string[]> => {
    const out = new Set<string>();
    for (const press of ['Tab', 'Shift+Tab']) {
      for (let n = 0; n < 45; n++) {
        await page.keyboard.press(press);
        const name: string | null = await page.evaluate(() => {
          const e = document.activeElement as HTMLElement;
          if (!e || e === document.body) return null;
          const b = e.getBoundingClientRect();
          const seen = ([[b.left + 3, b.top + 3], [b.right - 3, b.bottom - 3], [b.left + b.width / 2, b.top + b.height / 2]] as const).some(([x, y]) => {
            const at = document.elementFromPoint(x, y);
            return at !== null && (at === e || e.contains(at) || at.contains(e));
          });
          return seen ? null : `${e.tagName.toLowerCase()} ${e.getAttribute('aria-label') ?? e.textContent ?? ''}`.trim().slice(0, 40);
        });
        if (name) out.add(name);
      }
    }
    return [...out];
  };
  for (const [width, height] of [[360, 740], [640, 400]] as const) {
    await page.setViewportSize({ width, height });
    await press('Show the link: Sam'); // its answer is the message
    await message(/Sam/);
    expect(await hidden(), `${width}x${height}`).toEqual([]);
  }
  // control: without the room it is given, the message does cover something
  await page.evaluate(() => (document.documentElement.style.scrollPaddingTop = '0'));
  expect((await hidden()).length).toBeGreaterThan(0);
  await page.reload();
  await page.locator('#view-main').waitFor();
  await page.setViewportSize({ width: 1280, height: 720 });
});

it('a new key, after thinking about the question for a while: the owner stays the owner, with the new key', async () => {
  // the page looks for news every ten seconds. The question holds that back, so it comes right after the answer, while
  // the street has the new key already and this browser does not
  let late: (() => Promise<void>) | null = null;
  await page.evaluate(() => {
    // the sign-in form must not even flash up in between
    const form = document.getElementById('view-signin')!;
    const w = window as unknown as { askedToSignIn: number };
    w.askedToSignIn = 0;
    new MutationObserver(() => (w.askedToSignIn += form.hidden ? 0 : 1)).observe(form, { attributes: true });
  });
  await page.route('**/api/owner/rekey', async (route: any) => {
    const answer = await route.fetch();
    await sleep(1500);
    await route.fulfill({ response: answer });
  });
  const renew = async (thinking: number): Promise<string> => {
    page.once('dialog', async (d: { accept(): Promise<void> }) => {
      await sleep(thinking);
      await d.accept();
    });
    await press('Make a new owner key');
    await page.locator('#view-key').waitFor({ timeout: 15_000 });
    const next: string = await page.inputValue('#key-text');
    expect((await ctx.cookies()).find((c: { name: string }) => c.name === '__Host-street-owner').value).toBe(next);
    return next;
  };
  const first = await renew(10_500);
  expect(first).not.toBe(key);
  await sleep(500);
  expect(await page.locator('#view-key').isVisible(), 'still there to be copied').toBe(true);
  await press('I have saved it');
  await page.locator('#view-main').waitFor();

  // and the other way round: the page has asked for news before the question, and the answer, about the old key, comes last
  await page.route('**/api/owner/state', (route: any) => {
    late = () => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"signin"}' });
  }, { times: 1 });
  await page.waitForRequest((r: { url(): string }) => r.url().endsWith('/api/owner/state'), { timeout: 15_000 });
  key = await renew(0);
  await late!();
  await sleep(500);
  expect(await page.locator('#view-key').isVisible()).toBe(true);
  await press('I have saved it');
  await page.locator('#view-main').waitFor();
  await page.unrouteAll();
  expect(await page.evaluate(() => (window as unknown as { askedToSignIn: number }).askedToSignIn), 'asked to sign in').toBe(0);
  expect((await s.post('state', {}, { cookie: `__Host-street-owner=${first}` })).status, 'the key before it is over').toBe(401);
});

it('a new key signs every other browser out; signing out and in again; the end leaves no errors', async () => {
  const other = await browser.newContext();
  const p = await other.newPage();
  await p.goto(`${s.url.origin}/owner`);
  await p.fill('#signin-key', key);
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.locator('#view-main').waitFor();
  page.once('dialog', (d: { accept(): void }) => d.accept());
  await press('Make a new owner key');
  await page.locator('#view-key').waitFor();
  const next = await page.inputValue('#key-text');
  expect(next).not.toBe(key);
  await press('I have saved it');
  await p.getByRole('button', { name: 'Check now' }).click();
  await p.getByText('You are signed out. Sign in with your owner key.').waitFor();
  await other.close();
  await press('Sign out of this browser');
  await page.locator('#view-signin').waitFor();
  await page.fill('#signin-key', key);
  await press('Sign in');
  await message(/key/i);
  await page.fill('#signin-key', ` ${next} `); // copied with spaces
  await press('Sign in');
  await page.locator('#view-main').waitFor();
  // the browser itself notes every answer that is a refusal; nothing else may be there
  expect(errors.filter((e) => !/Failed to load resource: the server responded with a status of (401|403)/.test(e))).toEqual([]);
});
