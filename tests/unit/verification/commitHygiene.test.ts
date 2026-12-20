// Commit hygiene (AGENTS.md rule 14): adversarial suite. Proves each AI marker is caught in the places it hides
// (author, committer, trailer, body, odd case and spacing), that ordinary contributors and ordinary words pass,
// and that the CLI reads a real git range: only the pull request's own commits, merges included.
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const lib = await import(pathToFileURL(path.resolve('scripts/lib/commitHygiene.mjs')).href);
const { checkCommits, parseLog } = lib as {
  checkCommits: (c: unknown) => { sha: string; rule: string; why: string }[];
  parseLog: (t: string) => Record<string, string>[];
};
const CLI = path.resolve('scripts/check-commit-hygiene.mjs');

const ok = { sha: 'a'.repeat(40), authorName: 'Ada', authorEmail: 'ada@example.org', committerName: 'Ada', committerEmail: 'ada@example.org', message: 'Fix the stove\n' };
const rules = (over: Partial<typeof ok>) => checkCommits([{ ...ok, ...over }]).map((f) => f.rule);

describe('checkCommits', () => {
  it('passes an ordinary contributor and ordinary words (control)', () => {
    expect(checkCommits([ok])).toEqual([]);
    for (const message of [
      'Claude the zombie learns to dance', // a character name is not an AI marker
      'Co-authored-by: Ada Lovelace <ada@example.org>', // a human co-author is fine
      'Use the opus 5 build of the shader', // no "claude" prefix
      'session_123 cleanup in the save manager',
    ])
      expect(rules({ message }), message).toEqual([]);
  });
  it('catches an Anthropic author or committer, whatever the case and spacing', () => {
    expect(rules({ authorName: 'Claude', authorEmail: 'noreply@anthropic.com' })).toEqual(['ai-author']);
    expect(rules({ authorEmail: 'NoReply@Anthropic.COM ' })).toEqual(['ai-author']);
    expect(rules({ committerEmail: 'bot@anthropic.com' })).toEqual(['ai-committer']);
  });
  it('catches every trailer, link and model marker, in subject, body or trailer, any case', () => {
    expect(rules({ message: 'x\n\nCo-Authored-By: Claude Something <noreply@anthropic.com>' })).toContain('ai-coauthor');
    expect(rules({ message: 'x\n\n   co-authored-by: claude <someone@example.org>' })).toContain('ai-coauthor');
    expect(rules({ message: 'x\n\nClaude-Session: https://example.org' })).toContain('session-trailer');
    expect(rules({ message: 'see https://claude.ai/code/session_01AbCdEf for context' })).toContain('session-link');
    expect(rules({ message: 'tuned with claude-opus-5-5' })).toContain('model-id');
    expect(rules({ message: 'tuned with CLAUDE-SONNET-4-6' })).toContain('model-id');
    expect(rules({ message: 'Reviewed by Claude Fable 5.2' })).toContain('model-name');
  });
  it('one bad commit among clean ones is reported with its own sha only', () => {
    const bad = { ...ok, sha: 'b'.repeat(40), authorEmail: 'noreply@anthropic.com' };
    const f = checkCommits([ok, bad, ok]);
    expect(f).toHaveLength(1);
    expect(f[0].sha).toBe('b'.repeat(12));
  });
  it('never throws on hostile input', () => {
    for (const v of [null, undefined, 7, 'x', {}, [null, 1, 'a', {}], [{ sha: 5, message: { toString: () => 'claude-opus-5' } }]])
      expect(() => checkCommits(v)).not.toThrow();
  });
});

describe('parseLog', () => {
  it('keeps multi-line messages and fields apart', () => {
    const t = ['s1', 'A', 'a@x', 'C', 'c@x', 'subject\n\nbody line\nCo-authored-by: Z <z@x>\n'].join('\x1f') + '\x1e\n' + ['s2', 'B', 'b@x', 'B', 'b@x', 'two\n'].join('\x1f') + '\x1e\n';
    const c = parseLog(t);
    expect(c.map((x) => x.sha)).toEqual(['s1', 's2']);
    expect(c[0].message).toContain('body line\nCo-authored-by');
    expect(c[1].authorEmail).toBe('b@x');
  });
});

describe('the CLI on a real git range', () => {
  const git = (cwd: string, args: string[], env: Record<string, string> = {}) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...env } });
  const who = (name: string, email: string) => ({ GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email });
  const run = (cwd: string, base: string, head: string) => spawnSync('node', [CLI, base, head], { cwd, encoding: 'utf8' });

  it('checks only the pull request commits: a dirty main is ignored, a dirty branch commit or merge fails', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hygiene-'));
    try {
      git(dir, ['init', '-q', '-b', 'main']);
      fs.writeFileSync(path.join(dir, 'a'), '1');
      git(dir, ['add', '.']);
      // main already holds an AI-authored commit: it is history, not this PR's business
      git(dir, ['commit', '-q', '-m', 'old\n\nCo-Authored-By: Claude <noreply@anthropic.com>'], who('Claude', 'noreply@anthropic.com'));
      git(dir, ['checkout', '-q', '-b', 'feature']);
      fs.writeFileSync(path.join(dir, 'b'), '2');
      git(dir, ['add', '.']);
      git(dir, ['commit', '-q', '-m', 'clean change'], who('Ada', 'ada@example.org'));
      const clean = run(dir, 'main', 'feature');
      expect(clean.status, clean.stdout + clean.stderr).toBe(0);
      expect(clean.stdout).toMatch(/1 commit\(s\) checked, clean/);

      fs.writeFileSync(path.join(dir, 'c'), '3');
      git(dir, ['add', '.']);
      git(dir, ['commit', '-q', '-m', 'more\n\nClaude-Session: https://claude.ai/code/session_01XyZ'], who('Ada', 'ada@example.org'));
      const dirty = run(dir, 'main', 'feature');
      expect(dirty.status).toBe(1);
      expect(dirty.stdout).toMatch(/session-trailer/);
      expect(dirty.stdout).toMatch(/session-link/);

      // a merge commit made by an assistant is caught too
      git(dir, ['reset', '-q', '--hard', 'HEAD~1']);
      git(dir, ['checkout', '-q', 'main']);
      fs.writeFileSync(path.join(dir, 'd'), '4');
      git(dir, ['add', '.']);
      git(dir, ['commit', '-q', '-m', 'main moves on'], who('Ada', 'ada@example.org'));
      git(dir, ['checkout', '-q', 'feature']);
      git(dir, ['merge', '-q', '--no-ff', '-m', 'Merge main', 'main'], who('Claude', 'noreply@anthropic.com'));
      const merged = run(dir, 'main', 'feature');
      expect(merged.status).toBe(1);
      expect(merged.stdout).toMatch(/ai-author/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('refuses missing or option-like arguments with exit 2', () => {
    expect(spawnSync('node', [CLI], { encoding: 'utf8' }).status).toBe(2);
    expect(spawnSync('node', [CLI, '--output=/tmp/x', 'HEAD'], { encoding: 'utf8' }).status).toBe(2);
    expect(spawnSync('node', [CLI, 'main', 'a b'], { encoding: 'utf8' }).status).toBe(2);
  });
});
