/**
 * The guide (docs/ONLINE_STREET.md, docs/SHARED_TOWN.md) and the rules for agents say what the code does. Every number
 * here comes from the code, so changing a limit without its line in the guide fails. Data collected: none.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BURST_SECONDS, GIVE_UP_TICKS, HOLD_TICKS, DEFAULT_MESSAGES_PER_SECOND } from '../../../src/shared/townNet/host';
import { MAX_CLIENT_MESSAGE_BYTES, MAX_STEPS_PER_MESSAGE, TOWN_NAMES, TOWN_PROTOCOL_VERSION } from '../../../src/shared/townNet/protocol';
import { PAGE_FIELDS, REPORT_EVERY_MS, SERVER_FIELDS, TARGETS } from '../../../src/shared/townNet/report';
import { ROOM_CAPACITY, SNAP_EVERY_TICKS, TOWN_TICK_HZ, WALK_SPEED } from '../../../src/shared/townNet/room';
import { MAX_INVITES, MAX_LABEL, RUN_LIMIT_MS, RUNS_KEPT } from '../src/book';
import { SETUP_LASTS_MS } from '../src/setup';
import { SIGN_IN, WORKER } from '../scripts/steps.mjs';

const ROOT = path.join(import.meta.dirname, '..', '..', '..');
/** One line per paragraph, so that a sentence is found wherever its line breaks are. */
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8').replace(/([^\n|])\n(?=[^\n|#\-])\s*/g, '$1 ');
const guide = read('docs/ONLINE_STREET.md');
const town = read('docs/SHARED_TOWN.md');
const config = readFileSync(path.join(import.meta.dirname, '..', 'cloudflare.config.ts'), 'utf8');
const perMinute = (name: string): number => Number(new RegExp(`${name}: bindings\\.rateLimit\\(\\{[^}]*limit: (\\d+), period: 60`).exec(config)?.[1]);
/** street.ts needs Cloudflare to be imported, so its numbers are read from the text. */
const street = readFileSync(path.join(import.meta.dirname, '..', 'src', 'street.ts'), 'utf8');
const inStreet = (name: string): number => Number(new RegExp(`const ${name} = ([\\d_]+);`).exec(street)?.[1].replaceAll('_', ''));
const thousand = (n: number): string => n.toLocaleString('en-US');

describe('the guide says what the code does', () => {
  it.each([
    ['players', `| Players at once | ${inStreet('STREETS') * ROOM_CAPACITY}, on ${inStreet('STREETS')} streets of ${ROOM_CAPACITY} |`],
    ['invites', `| Invites; nickname | ${MAX_INVITES}; ${MAX_LABEL} characters |`],
    ['windows', `| Windows for one invite | ${inStreet('WINDOWS_PER_INVITE')} |`],
    ['tries to enter', `| Tries to enter from one address | ${perMinute('JOIN_LIMIT')} a minute`],
    ['tries to sign in', `| Tries to sign in as the owner | ${perMinute('OWNER_LIMIT')} a minute`],
    ['messages', `| ${MAX_CLIENT_MESSAGE_BYTES} characters; ${DEFAULT_MESSAGES_PER_SECOND} a second, and ${BURST_SECONDS} seconds' worth at once`],
    ['going on after the goodbye', `| Somebody who goes on sending after being shown out | After ${inStreet('LATE_MS') / 1000} seconds their invite is switched off`],
    ['falling behind', `Gets no more positions after ${HOLD_TICKS / TOWN_TICK_HZ} seconds, ended ${GIVE_UP_TICKS / TOWN_TICK_HZ} seconds later`],
    ['owner link', `it works once, for ${SETUP_LASTS_MS / 3_600_000} hours`],
    ['runs kept', `The street keeps the last ${RUNS_KEPT} runs and switches a forgotten one off after two hours`],
    ['how often a run notes', `note their numbers every ${REPORT_EVERY_MS / 1000} seconds`],
    ['version', `{"ok":true,"v":${TOWN_PROTOCOL_VERSION},`],
    ['pictures', `| ${TARGETS.fps} or more; ${TARGETS.frameP95} ms |`],
    ['delay', `| Delay to the street and back, middle and worst | ${TARGETS.delay} ms |`],
    ['news', `| Longest wait for news of the others | ${thousand(TARGETS.gapMax)} ms |`],
    ['pulled back', `| Times a minute, biggest jump | ${TARGETS.pullsPerMinute} a minute |`],
    ['the street', `| ${TARGETS.tickRate} or more; ${TARGETS.serverGapMax} ms; none; none |`],
    ['the name', `npx cf workers delete ${WORKER}`],
  ])('%s', (_what, line) => {
    expect(guide).toContain(line);
  });
  it('the sign-in asks for three permissions, never for the whole account', () => {
    expect(SIGN_IN).toBe('npx cf auth login --scopes account:read user:read workers_scripts:write');
    expect(guide.split('cf auth login').length - 1).toBe(1);
    expect(guide).toContain(SIGN_IN);
  });
  it('the log cannot say who came in when: Cloudflare blanks headers named like these, and writes no line per request', () => {
    const headers = ['INVITE', 'WINDOW'].map((n) => new RegExp(`const ${n}_HEADER = '([^']+)'`).exec(street)?.[1]);
    for (const h of headers) expect(h).toMatch(/^x-street-.*(auth|jwt|key|secret|token)/);
    expect(config).toContain('logs: { enabled: true, invocationLogs: false }');
    expect(config).toContain('traces: { enabled: false }');
    expect(guide).toContain('and no invite.');
  });
  it('a forgotten run ends after two hours', () => {
    expect(RUN_LIMIT_MS).toBe(2 * 3_600_000);
  });
});

describe('docs/SHARED_TOWN.md says what is sent', () => {
  it.each([
    ['positions', `Positions, ${TOWN_TICK_HZ / SNAP_EVERY_TICKS} times a second`],
    ['names', `(${TOWN_NAMES.length} names, \`TOWN_NAMES\`)`],
    ['run numbers', `the ${PAGE_FIELDS.length} whole numbers of \`PAGE_FIELDS\``],
    ['pace', `| Walking pace | ${WALK_SPEED} tiles a second`],
    ['message', `| Message size | ${MAX_CLIENT_MESSAGE_BYTES} characters, at most ${MAX_STEPS_PER_MESSAGE} steps |`],
    ['rate', `| Messages per connection | ${DEFAULT_MESSAGES_PER_SECOND} a second, and ${BURST_SECONDS} seconds' worth at once`],
    ['the window\'s word', 'a random word the page makes up when it opens'],
    ['players', `| Players per room | ${ROOM_CAPACITY} |`],
  ])('%s', (_what, line) => {
    expect(town).toContain(line);
  });
  it('what the page asks a visitor to agree to names everything a run sends', () => {
    const gate = readFileSync(path.join(import.meta.dirname, '..', 'street.html'), 'utf8');
    for (const words of ['speed, size and quality of the picture', 'delay', 'dropped connections', 'memory', 'whether a graphics chip is used']) {
      expect(gate, `the gate: ${words}`).toContain(words);
      expect(town, `the document: ${words}`).toContain(words);
    }
  });
  it('the decision names the right count', () => {
    expect(read('docs/DECISIONS.md')).toContain(`${PAGE_FIELDS.length} numbers from each page and ${SERVER_FIELDS.length} from the street every ${REPORT_EVERY_MS / 1000} seconds`);
  });
});

it('every button and message the guide names is on the pages', () => {
  const files = ['cloud/street/owner.html', 'cloud/street/street.html', 'cloud/street/pages/owner.ts', 'cloud/street/pages/results.ts', 'cloud/street/src/api.ts', 'cloud/street/src/index.ts', 'cloud/street/scripts/steps.mjs', 'src/town/status.ts', 'src/town/main.ts'];
  const pages = files.map((f) => readFileSync(path.join(ROOT, f), 'utf8')).join('\n').replaceAll('${WORKER}', WORKER);
  // the bold words that are Cloudflare's or the browser's own, and those that are not a button
  const elsewhere = ['Workers & Pages', 'Deployments', 'Rollback', 'Logs', 'Use graphics acceleration when available', 'WebGL: Hardware accelerated', 'test for invited adults', 'owner link', 'owner key', 'Before', 'The runs.', 'After.', 'What these runs cannot show:'];
  const bold = [...guide.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]).filter((w) => !elsewhere.includes(w));
  const quoted = [...guide.split('## Troubleshooting')[1].split('## For developers')[0].matchAll(/^\| (?:"([^"]+)"|`([^`]+)`)/gm)].map((m) => m[1] ?? m[2]);
  expect(bold.length).toBeGreaterThan(8);
  expect(quoted.length).toBeGreaterThan(6);
  // "All 8 checks passed" has its number put in
  expect([...bold, ...quoted].filter((words) => !words.split(/ \d+ /).every((part) => pages.includes(part)))).toEqual([]);
});

it('every link in the two documents leads somewhere', () => {
  for (const file of ['docs/ONLINE_STREET.md', 'docs/SHARED_TOWN.md']) {
    const text = readFileSync(path.join(ROOT, file), 'utf8');
    const links = [...text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]).filter((l) => !/^https?:/.test(l));
    expect(links.length).toBeGreaterThan(1);
    for (const link of links) {
      const [to, part] = link.split('#');
      const target = to === '' ? path.join(ROOT, file) : path.resolve(path.join(ROOT, 'docs'), to);
      const headings = readFileSync(target).toString('utf8').matchAll(/^#+ (.+)$/gm);
      if (part) expect([...headings].map((h) => h[1].toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/ /g, '-')), `${file}: ${link}`).toContain(part);
    }
  }
});
