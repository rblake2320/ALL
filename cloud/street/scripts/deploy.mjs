/**
 * Puts the street online, or updates it. Run in cloud/street after `npx cf auth login`:
 *
 *   node scripts/deploy.mjs                    the first time: makes the two secrets, uploads, and gives you the
 *                                              one-time owner link. Later: uploads the new code; invites, owner and
 *                                              results stay
 *   node scripts/deploy.mjs --new-owner        an update that also gives a new owner link (the owner key was lost, or
 *                                              the first link ran out unused)
 *   node scripts/deploy.mjs --dry-run          everything except the upload; needs no account
 *
 *   --link-file <file>    write the owner link into this file instead of showing it
 *
 * The signing key is made here, handed to Cloudflare in a file only this user can read, and forgotten: it is never
 * shown and never made twice, because a new one would end every invite.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKER = 'afterlife-street';
const SECRETS = ['INVITE_KEY', 'SETUP_CODE'];
const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** A reason to stop that is written for the person at the keyboard. */
export class Stop extends Error {}

/** What src/setup.ts reads: the second it stops working in base 36, a dot, 32 random bytes. @param {number} now */
export const setupCode = (now) => `${Math.floor((now + 24 * 3_600_000) / 1000).toString(36)}.${randomBytes(32).toString('base64url')}`;

/** @param {string[]} argv */
export function readOptions(argv) {
  const o = { newOwner: false, dryRun: false, linkFile: /** @type {string | null} */ (null) };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--new-owner') o.newOwner = true;
    else if (argv[i] === '--dry-run') o.dryRun = true;
    else if (argv[i] === '--link-file' && argv[i + 1] && !argv[i + 1].startsWith('--')) o.linkFile = path.resolve(argv[++i]);
    else throw new Stop(`Unknown option: ${argv[i]}. The options are --new-owner, --dry-run and --link-file <file>.`);
  }
  return o;
}

/** @param {string} out */
const parsed = (out) => {
  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
};

/**
 * @typedef {{ code: number, out: string, all: string }} Ran  exit code, standard output, and everything it printed
 * @typedef {object} Tools
 * @property {(args: string[], show: boolean) => Promise<Ran>} cf  runs Cloudflare's tool; `show` passes its output on
 * @property {(line: string) => void} say
 * @property {(address: string) => Promise<{ ok?: boolean, code?: string } | null>} ask  the street's /healthz
 * @property {(ms: number) => Promise<void>} pause
 * @property {string} tag  names this version
 * @property {() => number} now
 */

/**
 * @param {ReturnType<typeof readOptions>} o
 * @param {Tools} t
 */
export async function deploy(o, t) {
  let exists = false;
  if (!o.dryRun) {
    if (parsed((await t.cf(['auth', 'whoami'], false)).out)?.authenticated !== true) throw new Stop('You are not signed in to Cloudflare. Run this first, then try again:  npx cf auth login');
    // first time or an update? An unclear answer stops here: taking an update for a first time would end every invite
    const found = await t.cf(['workers', 'scripts', 'search', '--name', WORKER, '--per-page', '100'], false);
    const list = found.code === 0 ? parsed(found.out) : null;
    const kept = await t.cf(['workers', 'secrets', 'list', '--worker', WORKER], false);
    const names = kept.code === 0 ? parsed(kept.out) : null;
    const listed = Array.isArray(list) && list.every((w) => typeof w?.script_name === 'string') ? list.some((w) => w.script_name === WORKER) : null;
    const missing = kept.code !== 0 && /\b(10007|404)\b|does not exist|not found/i.test(kept.all);
    if (Array.isArray(names)) {
      if (!SECRETS.every((s) => names.some((n) => n?.name === s))) throw new Stop(`This account has something else named ${WORKER} (it lacks the street's secrets), so nothing was changed.`);
      exists = true;
    } else if (listed !== false || !missing) throw new Stop(`Cloudflare did not say clearly whether the street exists already, so nothing was changed.\n${found.code === 0 ? '' : found.all.trim()}\n${kept.all.trim()}`.trimEnd());
    t.say(exists ? 'The street exists: this is an update. Invites, owner and results stay.' : 'First time: the street will be created.');
  }

  if ((await t.cf(['build'], true)).code !== 0) throw new Stop('The build failed, so nothing was changed.');

  /** @type {Record<string, string>} */
  const secrets = {};
  if (!exists) secrets.INVITE_KEY = randomBytes(48).toString('base64url');
  if (!exists || o.newOwner) secrets.SETUP_CODE = setupCode(t.now());

  // people on the street are moved to the new code at once and their pages come back by themselves; the default would
  // leave the live room on the old code for minutes while the door already runs the new one
  const args = ['deploy', '--prebuilt', '--durable-objects-code-update-mode', 'immediate', '--tag', t.tag, '--message', 'node scripts/deploy.mjs'];
  if (o.dryRun) args.push('--dry-run');
  const box = mkdtempSync(path.join(tmpdir(), 'street-')); // a folder only this user can open
  /** @type {Ran} */
  let ran;
  try {
    if (Object.keys(secrets).length) {
      const file = path.join(box, 'secrets.json');
      writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
      args.push('--secrets-file', file);
    }
    ran = await t.cf(args, true);
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
  if (ran.code !== 0) throw new Stop(`Cloudflare did not take the deployment (see above).${secrets.SETUP_CODE && !o.dryRun ? ' When that is solved, run this again with --new-owner, so that you get an owner link.' : ''}`);
  if (o.dryRun) {
    t.say('Rehearsal done. Nothing was uploaded.');
    return;
  }

  const address = new RegExp(`https://${WORKER}\\.[a-z0-9-]+\\.workers\\.dev`).exec(ran.all)?.[0];
  if (!address) throw new Stop(`Uploaded, but Cloudflare did not name the street's address. Look for ${WORKER} in the Cloudflare dashboard under Workers.${secrets.SETUP_CODE ? ' Then run this again with --new-owner.' : ''}`);

  // the link first: whatever happens next, it is the only copy
  if (secrets.SETUP_CODE) {
    const link = `${address}/owner#setup=${secrets.SETUP_CODE}`;
    const until = new Date(t.now() + 24 * 3_600_000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    if (o.linkFile) {
      writeFileSync(o.linkFile, `${link}\n`, { mode: 0o600 });
      chmodSync(o.linkFile, 0o600); // the mode above only counts for a new file
      t.say(`The owner link is in ${o.linkFile}. It works once, until ${until}.`);
    } else t.say(`\nYour owner link. It works once, until ${until}. Open it on your own device and send it to nobody:\n\n${link}\n`);
  }

  t.say(`Waiting for ${address} to answer with this version (${t.tag})...`);
  for (let i = 0; i < 45; i++) {
    const health = await t.ask(address);
    if (health?.ok === true && health.code === t.tag) {
      t.say(`The street is online: ${address}\nThe owner page is ${address}/owner`);
      return;
    }
    await t.pause(2000);
  }
  throw new Stop(`Uploaded, but ${address}/healthz has not answered with this version within a minute and a half. A new address can take a few minutes: open it in a browser and look for "code":"${t.tag}".`);
}

/** @type {Tools['cf']} */
const runCf = (args, show) =>
  new Promise((resolve, reject) => {
    const entry = path.join(path.dirname(createRequire(import.meta.url).resolve('cf/package.json')), 'bin', 'cf');
    // no usage reports, and no VITE_ setting of this terminal in the page
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITE_')));
    const child = spawn(process.execPath, [entry, ...args], { cwd: HERE, env: { ...env, CF_SEND_TELEMETRY: 'false' }, stdio: ['inherit', 'pipe', 'pipe'] });
    let out = '';
    let all = '';
    child.stdout.setEncoding('utf8').on('data', (d) => {
      out += d;
      all += d;
      if (show) process.stdout.write(d);
    });
    child.stderr.setEncoding('utf8').on('data', (d) => {
      all += d;
      if (show) process.stderr.write(d);
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, out, all }));
  });

/** The commit this is built from, marked when files differ from it. */
function versionTag() {
  const git = (/** @type {string[]} */ ...a) => spawnSync('git', a, { cwd: HERE, encoding: 'utf8' });
  const sha = git('rev-parse', '--short=12', 'HEAD');
  if (sha.status !== 0) return `t${Date.now().toString(36)}`;
  return sha.stdout.trim() + (git('status', '--porcelain', ':/').stdout.trim() ? '-changed' : '');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Ctrl+C also reaches Cloudflare's tool, which ends; this process then still removes the secrets file
  process.on('SIGINT', () => {});
  try {
    await deploy(readOptions(process.argv.slice(2)), {
      cf: runCf,
      say: (line) => console.log(line),
      ask: async (address) => {
        try {
          return /** @type {{ ok?: boolean, code?: string }} */ (await (await fetch(`${address}/healthz`, { signal: AbortSignal.timeout(8000) })).json());
        } catch {
          return null; // not there yet
        }
      },
      pause: (ms) => new Promise((r) => setTimeout(r, ms)),
      tag: versionTag(),
      now: Date.now,
    });
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    console.error(e.message);
    process.exitCode = 1;
  }
}
