#!/usr/bin/env node
/**
 * Fails when a commit in BASE..HEAD carries an AI assistant's identity or session data (AGENTS.md rule 14).
 *   node scripts/check-commit-hygiene.mjs <base> <head>
 * Exit 0 clean, 1 findings or an unreadable commit, 2 bad arguments or git error.
 */
import { execFileSync } from 'node:child_process';
import { checkCommits, parseCommitObject } from './lib/commitHygiene.mjs';

const [base, head] = process.argv.slice(2);
const ref = /^[A-Za-z0-9._/~^-]+$/;
if (!base || !head || !ref.test(base) || !ref.test(head) || base.startsWith('-') || head.startsWith('-')) {
  console.error('usage: node scripts/check-commit-hygiene.mjs <base> <head>');
  process.exit(2);
}
const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
let shas;
try {
  shas = git(['rev-list', `${base}..${head}`, '--']).split('\n').filter(Boolean);
} catch (e) {
  console.error(`git rev-list failed: ${e.message}`);
  process.exit(2);
}
const commits = [];
let unreadable = 0;
for (const sha of shas) {
  if (!/^[0-9a-f]{40,64}$/.test(sha)) { unreadable++; continue; }
  const c = parseCommitObject(sha, git(['cat-file', 'commit', sha]));
  if (c) commits.push(c);
  else { unreadable++; console.log(`::error title=Commit hygiene::${sha.slice(0, 12)} has no readable author or committer`); }
}
const findings = checkCommits(commits);
if (findings.length === 0 && unreadable === 0) {
  console.log(`commit hygiene: ${commits.length} commit(s) checked, clean`);
  process.exit(0);
}
for (const f of findings) console.log(`::error title=Commit hygiene::${f.sha} ${f.why} (${f.rule})`);
console.log(`commit hygiene: ${findings.length} finding(s), ${unreadable} unreadable, in ${shas.length} commit(s). Rewrite the listed commits (author, committer, message) or squash-merge with a clean message. See AGENTS.md rule 14.`);
process.exit(1);
