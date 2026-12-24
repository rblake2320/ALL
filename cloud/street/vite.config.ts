import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig, type Plugin } from 'vite';

const repo = new URL('../../', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', repo), 'utf8')) as { version: string };

/**
 * Headers for the files Cloudflare serves without asking src/index.ts. Everything in /app has a name made from its
 * content, so a browser may keep it for ever; the models in /assets keep their names, so a browser asks again.
 */
const HEADERS = `/app/*
  Cache-Control: public, max-age=31536000, immutable
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex
  Cross-Origin-Resource-Policy: same-origin
/assets/*
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex
  Cross-Origin-Resource-Policy: same-origin
`;
const staticHeaders = (): Plugin => ({
  name: 'street-static-headers',
  apply: 'build',
  applyToEnvironment: (env) => env.name === 'client',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: '_headers', source: HEADERS });
  },
});

/** `cf build` runs this: the two pages (from the game's own sources) and the Worker, into .cloudflare/output. */
export default defineConfig({
  publicDir: fileURLToPath(new URL('public', repo)),
  plugins: [cloudflare({ inspectorPort: false }), staticHeaders()],
  define: {
    'import.meta.env.VITE_TOWN_SERVER': JSON.stringify('same-origin'),
    __AFTERLIFE_VERSION__: JSON.stringify(version),
    __AFTERLIFE_BUILD__: JSON.stringify('street'),
    __AFTERLIFE_CHECKLIST__: JSON.stringify('none'),
  },
  esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 2500 },
  environments: {
    client: {
      build: {
        assetsDir: 'app',
        assetsInlineLimit: 0,
        license: { fileName: 'assets/licenses.md' },
        rollupOptions: { input: { street: 'street.html', owner: 'owner.html' } },
      },
    },
  },
});
