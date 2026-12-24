import { defineConfig } from 'vitest/config';

/**
 * The same built street with real browsers in front of it. Needs Playwright and its Chromium, which are not among this
 * folder's packages: `npm install --no-save playwright@1.63.0 axe-core@4.10.3` in the repository's root, then
 * `npx playwright install chromium`.
 */
export default defineConfig({
  test: {
    include: ['test/browser/**/*.e2e.ts'],
    environment: 'node',
    globalSetup: './test/build.ts',
    testTimeout: 240_000,
    hookTimeout: 180_000,
    // one long story per file: what follows a failed step says nothing
    bail: 1,
  },
});
