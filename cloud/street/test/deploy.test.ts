/**
 * scripts/deploy.mjs (its steps are steps.mjs): what it does and does not do to an account, with a stand-in for Cloudflare's tool that answers
 * as told and keeps what it was given; and one real rehearsal with the real tool. No account is touched.
 * Data collected: none.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, inject, it } from 'vitest';
import { deploy, readOptions, setupCode, Stop, versionTag } from '../scripts/steps.mjs';
import { setupCodeWorks, SETUP_LASTS_MS } from '../src/setup';
import { ELSEWHERE } from './build';

const NOW = Date.UTC(2026, 11, 24, 12);
const URL_ = 'https://afterlife-street.someone.workers.dev';
const NOT_THERE = { code: 1, out: '', all: 'This Worker does not exist on your account. [code: 10007]\n' };
const json = (v: unknown): { code: number; out: string; all: string } => ({ code: 0, out: JSON.stringify(v), all: JSON.stringify(v) });
type Ran = ReturnType<typeof json>;

interface World {
  whoami?: Ran;
  search?: Ran;
  secrets?: Ran;
  build?: Ran;
  deploy?: Ran;
  health?: ({ ok?: boolean; code?: string } | null)[];
}
const FIRST: World = { search: json([]), secrets: NOT_THERE };
const THERE: World = { search: json([{ script_name: 'afterlife-street' }]), secrets: json([{ name: 'INVITE_KEY', type: 'secret_text' }, { name: 'SETUP_CODE', type: 'secret_text' }]) };

/** Runs the script against a pretend account. `uploaded` is what Cloudflare would have received as secrets. */
async function run(argv: string[], w: World) {
  const seen = { calls: [] as string[], said: [] as string[], uploaded: undefined as Record<string, string> | undefined, file: '', mode: 0, waits: 0, error: '' };
  const health = [...(w.health ?? [{ ok: true, code: 'abc' }])];
  const cf = (args: string[]): Promise<Ran> => {
    seen.calls.push(args.filter((a) => !a.includes('street-')).join(' '));
    const at = args.indexOf('--secrets-file');
    if (at > 0) {
      seen.file = args[at + 1];
      seen.uploaded = JSON.parse(readFileSync(seen.file, 'utf8')) as Record<string, string>;
      seen.mode = statSync(seen.file).mode & 0o777;
    }
    switch (args[0]) {
      case 'auth': return Promise.resolve(w.whoami ?? json({ authenticated: true }));
      case 'build': return Promise.resolve(w.build ?? { code: 0, out: '', all: '' });
      case 'deploy': return Promise.resolve(w.deploy ?? { code: 0, out: '', all: `Deployed afterlife-street triggers\n  ${URL_}\n` });
      default: return Promise.resolve(args[1] === 'secrets' ? w.secrets! : w.search!);
    }
  };
  const ask = (): Promise<{ ok?: boolean; code?: string } | null> => Promise.resolve(health.length > 1 ? health.shift()! : health[0]);
  try {
    await deploy(readOptions(argv), { cf, say: (l: string) => seen.said.push(l), ask, pause: () => ((seen.waits += 1), Promise.resolve()), tag: 'abc', now: () => NOW });
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    seen.error = e.message;
  }
  return { ...seen, text: `${seen.said.join('\n')}\n${seen.error}`, uploads: seen.calls.filter((c) => c.startsWith('deploy')) };
}
const linkIn = (text: string): string => /https:\S+\/owner#setup=(\S+)/.exec(text)?.[1] ?? '';

describe('the first time', () => {
  it('makes both secrets, uploads them with the code, and shows the owner link but never the signing key', async () => {
    const r = await run([], FIRST);
    expect(r.error).toBe('');
    expect(Object.keys(r.uploaded!)).toEqual(['INVITE_KEY', 'SETUP_CODE']);
    expect(r.uploaded!.INVITE_KEY).toMatch(/^[\w-]{64}$/);
    expect(linkIn(r.text)).toBe(r.uploaded!.SETUP_CODE);
    expect(r.text).not.toContain(r.uploaded!.INVITE_KEY);
    expect(r.text).toContain(`The street is online: ${URL_}`);
  });
  it('the secrets lie in a file only this user can read, which is gone afterwards', async () => {
    const r = await run([], FIRST);
    if (process.platform !== 'win32') expect(r.mode).toBe(0o600);
    expect(r.file).toContain(tmpdir());
    expect(existsSync(path.dirname(r.file))).toBe(false);
  });
  it('two streets never share a key', async () => {
    const [a, b] = [await run([], FIRST), await run([], FIRST)];
    expect(a.uploaded!.INVITE_KEY).not.toBe(b.uploaded!.INVITE_KEY);
    expect(a.uploaded!.SETUP_CODE).not.toBe(b.uploaded!.SETUP_CODE);
  });
  it('the owner link it makes is one the street accepts, for a day', () => {
    const code = setupCode(NOW);
    expect([setupCodeWorks(code, code, NOW), setupCodeWorks(code, code, NOW + SETUP_LASTS_MS - 1000), setupCodeWorks(code, code, NOW + SETUP_LASTS_MS)]).toEqual(['ok', 'ok', 'expired']);
  });
});

describe('an update', () => {
  it('uploads code only: no secret is made or sent, no link is shown', async () => {
    const r = await run([], THERE);
    expect([r.error, r.uploaded, linkIn(r.text)]).toEqual(['', undefined, '']);
    expect(r.uploads).toEqual(['deploy --prebuilt --durable-objects-code-update-mode immediate --tag abc --message node scripts/deploy.mjs']);
  });
  it('--new-owner sends a new owner code, and never a new signing key', async () => {
    const r = await run(['--new-owner'], THERE);
    expect(Object.keys(r.uploaded!)).toEqual(['SETUP_CODE']);
    expect(linkIn(r.text)).toBe(r.uploaded!.SETUP_CODE);
  });
  it('the street found by its secrets counts even when the search has not caught up', async () => {
    const r = await run([], { ...THERE, search: json([]) });
    expect([r.error, r.uploaded, r.uploads.length]).toEqual(['', undefined, 1]);
  });
});

describe('stops without changing anything', () => {
  const stops: [string, World, RegExp][] = [
    ['not signed in', { ...FIRST, whoami: json({ authenticated: false, error: 'Not logged in' }) }, /npx cf auth login --scopes account:read user:read workers_scripts:write$/],
    ['the sign-in cannot be read', { ...FIRST, whoami: { code: 1, out: 'oops', all: 'oops' } }, /not signed in/],
    ['the search fails and the secrets do too', { search: { code: 1, out: '', all: 'fetch failed' }, secrets: { code: 1, out: '', all: 'fetch failed' } }, /did not say clearly.*fetch failed/s],
    ['the search fails, though the secrets say it is not there', { search: { code: 1, out: '', all: 'timeout' }, secrets: NOT_THERE }, /did not say clearly/],
    ['the search finds nothing, but the secrets fail for another reason', { search: json([]), secrets: { code: 1, out: '', all: 'Authentication error [code: 10000]' } }, /did not say clearly.*Authentication error/s],
    ['the search finds it, but the secrets say it is not there', { search: THERE.search, secrets: NOT_THERE }, /did not say clearly/],
    ['the search answers in a form nobody expected', { search: json([{ title: 'afterlife-street' }]), secrets: NOT_THERE }, /did not say clearly/],
    ['the secrets answer is not a list', { search: json([]), secrets: { code: 0, out: 'null', all: 'null' } }, /did not say clearly/],
    ['somebody else\'s Worker has the name', { search: THERE.search, secrets: json([{ name: 'API_TOKEN' }]) }, /something else named afterlife-street/],
    ['only one of the two secrets is there', { search: THERE.search, secrets: json([{ name: 'INVITE_KEY' }]) }, /something else named/],
    ['the build fails', { ...FIRST, build: { code: 1, out: '', all: '' } }, /build failed/],
  ];
  it.each(stops)('%s', async (_name, world, why) => {
    const r = await run([], world);
    expect(r.error).toMatch(why);
    expect([r.uploads, r.uploaded, linkIn(r.text)]).toEqual([[], undefined, '']);
  });
  it('a Worker whose name only begins the same is not taken for the street', async () => {
    const r = await run([], { search: json([{ script_name: 'afterlife-street-old' }]), secrets: NOT_THERE });
    expect([r.error, Object.keys(r.uploaded!)]).toEqual(['', ['INVITE_KEY', 'SETUP_CODE']]);
  });
  it('a link file in a folder that does not exist', async () => {
    const r = await run(['--link-file', path.join(tmpdir(), 'no-such-folder', 'owner.txt')], FIRST);
    expect(r.error).toMatch(/There is no folder .*no-such-folder/);
    expect(r.calls).toEqual([]);
  });
  it('an option it does not know, or a link file without a name', () => {
    for (const bad of [['--new_owner'], ['--link-file'], ['--link-file', '--dry-run'], ['now']]) expect(() => readOptions(bad), bad.join(' ')).toThrow(Stop);
  });
});

describe('when something goes wrong half way', () => {
  it('the upload is refused: the secrets file is gone, no link is shown, and it says how to go on', async () => {
    const r = await run([], { ...FIRST, deploy: { code: 1, out: '', all: 'nope' } });
    expect(existsSync(path.dirname(r.file))).toBe(false);
    expect(linkIn(r.text)).toBe('');
    expect(r.error).toMatch(/did not take the deployment.*--new-owner/s);
  });
  it('no address in the answer: it says where to look', async () => {
    expect((await run([], { ...FIRST, deploy: { code: 0, out: '', all: 'done' } })).error).toMatch(/dashboard.*--new-owner/s);
  });
  it('the old version still answers: it waits, and claims nothing when the new one never comes', async () => {
    const soon = await run([], { ...THERE, health: [null, { ok: true, code: 'old' }, { ok: true, code: 'old' }, { ok: true, code: 'abc' }] });
    expect([soon.error, soon.waits]).toEqual(['', 3]);
    const never = await run([], { ...THERE, health: [{ ok: true, code: 'old' }] });
    expect(never.error).toMatch(/has not answered with this version/);
    expect(never.text).not.toContain('The street is online');
  });
  it('the owner link is handed over even when the street does not answer yet', async () => {
    const r = await run([], { ...FIRST, health: [null] });
    expect(linkIn(r.text)).toBe(r.uploaded!.SETUP_CODE);
    expect(r.error).toMatch(/A new address can take a few minutes/);
  });
});

describe('the terminal is closed while the secrets lie in their file', () => {
  /** A program of its own that gets as far as the upload and is then ended from outside. What is left in its folder for temporary files? */
  const ended = async (signal: 'SIGHUP' | 'SIGTERM', before = ''): Promise<{ during: string[]; after: string[] }> => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ended-'));
    const files = (): string[] => readdirSync(dir, { recursive: true }).map((f) => path.basename(String(f)));
    try {
      const program = `
        import { deploy, readOptions } from ${JSON.stringify(new URL('../scripts/steps.mjs', import.meta.url).href)};
        const cf = (args) => {
          if (args[0] === 'build') return Promise.resolve({ code: 0, out: '', all: '' });
          ${before}
          console.log('uploading');
          return new Promise(() => setInterval(() => {}, 1000));
        };
        await deploy(readOptions(['--dry-run']), { cf, say() {}, ask: async () => null, pause: async () => {}, tag: 'abc', now: Date.now });`;
      const child = spawn(process.execPath, ['--input-type=module', '-e', program], { env: { ...process.env, TMPDIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
      const over = new Promise((done) => child.once('exit', done));
      await new Promise((ready) => child.stdout.once('data', ready));
      const during = files();
      child.kill(signal);
      await over;
      return { during, after: files() };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const there = expect.arrayContaining(['secrets.json']);
  it.skipIf(process.platform === 'win32').each(['SIGHUP', 'SIGTERM'] as const)('%s: the file goes with the program', async (signal) => {
    expect(await ended(signal)).toEqual({ during: there, after: [] });
  });
  it.skipIf(process.platform === 'win32')('control: a program that is ended without a chance to clear up leaves it behind, and this test sees it', async () => {
    expect(await ended('SIGHUP', "process.removeAllListeners('SIGHUP');")).toEqual({ during: there, after: there });
  });
});

describe('the link in a file', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  it('goes there and nowhere else, readable by this user only, also when the file was there before', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'link-'));
    const file = path.join(dir, 'owner.txt');
    writeFileSync(file, 'old', { mode: 0o644 });
    const r = await run(['--link-file', file], FIRST);
    expect(readFileSync(file, 'utf8')).toBe(`${URL_}/owner#setup=${r.uploaded!.SETUP_CODE}\n`);
    expect(r.text).not.toContain(r.uploaded!.SETUP_CODE);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});

it('a version is named after the commit, short enough for Cloudflare, and says nothing else', () => {
  expect(versionTag()).toMatch(/^(?:[0-9a-f]{12}(?:-[0-9a-z]{6,7})?|t[0-9a-z]{8,9})$/);
});

describe('the real rehearsal that made the build under test (test/build.ts)', () => {
  it('Cloudflare\'s tool takes the build, both secrets and every setting', () => {
    const all = inject('rehearsal');
    for (const has of ['Rehearsal done. Nothing was uploaded.', 'env.INVITE_KEY ("(hidden)")', 'env.SETUP_CODE ("(hidden)")', 'env.JOIN_LIMIT (60 requests/60s)', 'env.OWNER_LIMIT (10 requests/60s)', 'env.VERSION']) expect(all).toContain(has);
  });
  it('left no secrets behind', () => {
    expect(inject('leftBehind')).toEqual([]);
  });
  it('a setting left over in the terminal cannot send the page to another server', () => {
    const app = path.join(import.meta.dirname, '..', '.cloudflare', 'output', 'v1', 'workers', 'default', 'assets', 'app');
    const scripts = readdirSync(app).filter((f) => f.endsWith('.js')).map((f) => readFileSync(path.join(app, f), 'utf8'));
    expect(scripts.length).toBeGreaterThan(1);
    expect(scripts.filter((code) => code.includes(ELSEWHERE))).toEqual([]);
  });
});
