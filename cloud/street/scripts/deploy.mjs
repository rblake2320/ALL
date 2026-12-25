/**
 * Puts the street online, or updates it. Run in cloud/street after signing in (SIGN_IN in steps.mjs):
 *
 *   npm run deploy                          the first time: makes the two secrets, uploads, and gives you the one-time
 *                                           owner link. Later: uploads the new code; invites, owner and results stay
 *   npm run deploy -- --new-owner           an update that also gives a new owner link (the owner key was lost, or the
 *                                           first link ran out unused)
 *   npm run deploy -- --dry-run             everything except the upload; needs no account
 *
 *   -- --link-file <file>                   write the owner link into this file instead of showing it
 *
 * The signing key is made here, handed to Cloudflare in a file only this user can read, and forgotten: it is never
 * shown and never made twice, because a new one would end every invite.
 */
import { deploy, readOptions, runCf, Stop, versionTag } from './steps.mjs';

// Ctrl+C also reaches Cloudflare's tool, which ends; this process then still removes the secrets file. Only when nothing
// is left to do but wait for the street does it end at once.
let waiting = false;
process.on('SIGINT', () => {
  if (waiting) process.exit(130);
});
try {
  await deploy(readOptions(process.argv.slice(2)), {
    cf: runCf,
    say: (line) => console.log(line),
    ask: async (address) => {
      waiting = true;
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
