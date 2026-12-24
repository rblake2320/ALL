/**
 * Runs once before the tests (both Vitest configs name it): rehearses the deployment with Cloudflare's own tool, which
 * also makes the build that every test then uses. So nobody tests yesterday's build by accident.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestProject } from 'vitest/node';

/** Set in the terminal during the build, and must not end up in it. */
export const ELSEWHERE = 'elsewhere.example';

declare module 'vitest' {
  export interface ProvidedContext {
    rehearsal: string;
    leftBehind: string[];
  }
}

const secretsFolders = (): string[] => readdirSync(tmpdir()).filter((f) => f.startsWith('street-'));

export default function rehearse(project: TestProject): void {
  const before = secretsFolders();
  const r = spawnSync(process.execPath, ['scripts/deploy.mjs', '--dry-run'], { cwd: path.join(import.meta.dirname, '..'), encoding: 'utf8', env: { ...process.env, VITE_TOWN_SERVER: `wss://${ELSEWHERE}` } });
  if (r.status !== 0) throw new Error(`the rehearsal of the deployment failed:\n${r.stdout}\n${r.stderr}`);
  project.provide('rehearsal', r.stdout + r.stderr);
  project.provide('leftBehind', secretsFolders().filter((f) => !before.includes(f)));
}
