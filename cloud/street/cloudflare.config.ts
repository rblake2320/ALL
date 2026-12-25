import { bindings, defineConfig, exports } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

/** The invite-only street on Cloudflare: one Worker (the door and the two pages) and one live room. */
export default defineConfig({
  worker: {
    name: 'afterlife-street',
    entrypoint,
    compatibilityDate: '2026-12-17',
    // reached at https://afterlife-street.<the account's name>.workers.dev; no second address per version
    workersDev: true,
    previewUrls: false,
    observability: {
      // only the lines src/ writes itself: Cloudflare's own line per request would hold the visitor's address
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: false },
    },
    assets: {
      // the door answers everything except the hashed page files and the models, which cost nothing and count nowhere
      runWorkerFirst: ['/*', '!/app/*', '!/assets/*'],
      htmlHandling: 'none',
      notFoundHandling: 'none',
    },
    env: {
      ASSETS: bindings.assets(),
      /** Which version is running, for /healthz: scripts/deploy.mjs waits until the new one answers. */
      VERSION: bindings.versionMetadata(),
      /** Tries to enter the street, per internet address and minute. */
      JOIN_LIMIT: bindings.rateLimit({ namespace: '7301', simple: { limit: 60, period: 60 } }),
      /** Tries to become or sign in as the owner. */
      OWNER_LIMIT: bindings.rateLimit({ namespace: '7302', simple: { limit: 10, period: 60 } }),
      /** Seals the invites and the owner key. Replacing it makes every invite and the owner key stop working. */
      INVITE_KEY: bindings.secret(),
      /** src/setup.ts. */
      SETUP_CODE: bindings.secret(),
    },
    exports: { Street: exports.durableObject({ storage: 'sqlite' }) },
  },
});
