/**
 * Commit hygiene for this public repository (AGENTS.md rule 14). A commit in a pull request may not carry an AI
 * assistant's identity or session data. Contributors keep their own names; only the markers below are refused.
 *
 * Refused (any case, any spacing):
 * - an author or committer email at an AI vendor domain (anthropic.com, openai.com, cursor, cognition/devin) or an
 *   AI bot's GitHub address (Copilot, Codex, ... @github.com or @users.noreply.github.com), or an author or
 *   committer whose whole name is an assistant's ("Claude", "Copilot[bot]", "Cursor Agent"; "Claude Smith" passes);
 * - a Co-Authored-By trailer whose name is an assistant's ("Claude Opus 5", "Copilot") or whose address is an AI
 *   vendor's ("Claude Smith <cs@example.org>" passes);
 * - an assistant session trailer (Claude-Session) or a session link (claude.ai/code, chatgpt.com/codex);
 * - a model id (claude-opus-..., gpt-5..., gemini-2..., o3-mini ...) or a model name (Claude Opus 5, GPT-5).
 *
 * PURE: parseCommitObject reads one raw commit object (`git cat-file commit <sha>`), checkCommits reports findings.
 */

/** @typedef {{ sha: string, authorName: string, authorEmail: string, committerName: string, committerEmail: string, message: string }} Commit */

// Only names no person is likely to commit under on their own: a human "Devin" or "Cody" must not fail.
const AI_NAMES = String.raw`claude|codex|chatgpt|openai|copilot|gemini|cursor(?:\s+agent)?|amazon\s+q|codewhisperer|tabnine|windsurf`;
const AI_SUFFIX = String.raw`(?:\s+(?:code|agent|ai|assistant|bot|opus|sonnet|haiku|fable|instant)\b[^<\n]*)?`;
const AI_EMAIL = new RegExp(String.raw`(@(?:[\w-]+\.)*(?:anthropic\.com|openai\.com|cursor\.(?:com|sh)|cognition\.ai|devin\.ai)\s*$)|((?:^|\+)(?:${AI_NAMES})(?:-?\w*)?(?:\[bot\])?@(?:users\.noreply\.)?github\.com\s*$)`, 'i');
const AI_PERSON = new RegExp(String.raw`^\s*(?:${AI_NAMES})(?:\s+(?:code|agent|ai|assistant|bot))?(?:\[bot\])?\s*$`, 'i');

const RULES = [
  { id: 'ai-coauthor', re: new RegExp(String.raw`^\s*co-authored-by:\s*(?:(?:${AI_NAMES})${AI_SUFFIX}(?:\[bot\])?\s*<|[^\n]*@(?:[\w-]+\.)*(?:anthropic\.com|openai\.com)\s*>)`, 'im'), why: 'AI co-author trailer' },
  { id: 'session-trailer', re: /^\s*(?:claude|codex|chatgpt|copilot|cursor)-session\s*:/im, why: 'AI session trailer' },
  { id: 'session-link', re: /claude\.ai\/code\/session_[A-Za-z0-9]+|chatgpt\.com\/codex\/tasks?\/[A-Za-z0-9_-]+/i, why: 'AI session link' },
  { id: 'model-id', re: /\b(?:claude-(?:opus|sonnet|haiku|fable|instant)-\d|gpt-\d|gemini-\d|o\d-(?:mini|pro|preview))/i, why: 'model id' },
  { id: 'model-name', re: /\b(?:claude\s+(?:opus|sonnet|haiku|fable)\s+\d|gpt-?\d(?:\.\d+)?\s+(?:astra|turbo|codex)|gemini\s+\d(?:\.\d+)?\s+(?:pro|flash|ultra))/i, why: 'model name' },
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
    for (const [role, name, email] of [['author', c.authorName, c.authorEmail], ['committer', c.committerName, c.committerEmail]]) {
      const n = String(name ?? '');
      const e = String(email ?? '');
      if (AI_EMAIL.test(e) || AI_PERSON.test(n)) out.push({ sha, rule: `ai-${role}`, why: `${role} ${n} <${e}>` });
    }
    const msg = String(c.message ?? '');
    for (const r of RULES) if (r.re.test(msg)) out.push({ sha, rule: r.id, why: r.why });
  }
  return out;
}

/**
 * Parse one raw commit object (`git cat-file commit <sha>`): header lines, a blank line, then the message verbatim.
 * No separator characters are involved, so nothing in a message can split or forge a commit. Returns null for an
 * object without an author or committer line (the caller treats that as a failure, never as clean).
 */
export function parseCommitObject(sha, raw) {
  const text = String(raw ?? '');
  const cut = text.indexOf('\n\n');
  const head = cut < 0 ? text : text.slice(0, cut);
  const message = cut < 0 ? '' : text.slice(cut + 2);
  const person = (kind) => {
    const line = head.split('\n').find((l) => l.startsWith(kind + ' '));
    const m = line && /^\S+ (.*) <([^>]*)> \d+ [+-]\d{4}$/.exec(line);
    return m ? { name: m[1], email: m[2] } : null;
  };
  const a = person('author');
  const c = person('committer');
  if (!a || !c) return null;
  return { sha: String(sha), authorName: a.name, authorEmail: a.email, committerName: c.name, committerEmail: c.email, message };
}
