/**
 * Commit hygiene for this public repository (AGENTS.md rule 14). A commit in a pull request may not carry an AI
 * assistant's identity or session data: no Anthropic noreply author or committer, no AI co-author or session
 * trailer, no session link, no model id. Contributors keep their own names; only these markers are refused.
 *
 * PURE: takes parsed commits, returns findings. scripts/check-commit-hygiene.mjs reads them from git.
 */

/** @typedef {{ sha: string, authorName: string, authorEmail: string, committerName: string, committerEmail: string, message: string }} Commit */

const BANNED_EMAIL = /@anthropic\.com\s*$/i;
const RULES = [
  { id: 'ai-coauthor', re: /^\s*co-authored-by:\s*[^\n]*(anthropic\.com|\bclaude\b)/im, why: 'AI co-author trailer' },
  { id: 'session-trailer', re: /^\s*claude-session:/im, why: 'AI session trailer' },
  { id: 'session-link', re: /claude\.ai\/code\/session_[A-Za-z0-9]+/i, why: 'AI session link' },
  { id: 'model-id', re: /\bclaude-(?:opus|sonnet|haiku|fable)-\d/i, why: 'model id' },
  { id: 'model-name', re: /\bclaude\s+(?:opus|sonnet|haiku|fable)\s+\d/i, why: 'model name' },
];

/**
 * @param {Commit[]} commits
 * @returns {{ sha: string, rule: string, why: string }[]}
 */
export function checkCommits(commits) {
  const out = [];
  for (const c of Array.isArray(commits) ? commits : []) {
    if (!c || typeof c !== 'object') continue;
    const sha = String(c.sha ?? '').slice(0, 12);
    if (BANNED_EMAIL.test(String(c.authorEmail ?? ''))) out.push({ sha, rule: 'ai-author', why: `author ${c.authorName} <${c.authorEmail}>` });
    if (BANNED_EMAIL.test(String(c.committerEmail ?? ''))) out.push({ sha, rule: 'ai-committer', why: `committer ${c.committerName} <${c.committerEmail}>` });
    const msg = String(c.message ?? '');
    for (const r of RULES) if (r.re.test(msg)) out.push({ sha, rule: r.id, why: r.why });
  }
  return out;
}

/** Field and record separators for `git log --format`, chosen so no commit message can contain them. */
export const FIELD = '\x1f';
export const RECORD = '\x1e';
export const GIT_FORMAT = ['%H', '%an', '%ae', '%cn', '%ce', '%B'].join('%x1f') + '%x1e';

/** Parse the output of `git log --format=GIT_FORMAT`. */
export function parseLog(text) {
  const commits = [];
  for (const rec of String(text ?? '').split(RECORD)) {
    const r = rec.replace(/^\s+/, '');
    if (!r) continue;
    const [sha, authorName, authorEmail, committerName, committerEmail, ...rest] = r.split(FIELD);
    commits.push({ sha, authorName, authorEmail, committerName, committerEmail, message: rest.join(FIELD) });
  }
  return commits;
}
