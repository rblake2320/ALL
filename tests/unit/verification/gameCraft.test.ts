/** docs/GAME_CRAFT.md is only worth reading while every rule says where it comes from, when it was checked and what checks it. */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../../..');
const text = readFileSync(path.join(ROOT, 'docs/GAME_CRAFT.md'), 'utf8');

export function faults(md: string): string[] {
  const out: string[] = [];
  let rows = 0;
  for (const line of md.split(/\r?\n/)) {
    if (!line.startsWith('|') || /^\|\s*(Rule\s*\||-)/.test(line)) continue;
    rows++;
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    const name = cells[0]?.slice(0, 50);
    if (cells.length !== 6) {
      out.push(`${name}: ${cells.length} cells`);
      continue;
    }
    const [, why, by, source, on, until] = cells;
    if (!why) out.push(`${name}: no reason`);
    if (!/^measured here$|\]\(https:\/\/[^)\s]+\)/.test(source)) out.push(`${name}: no source`);
    if (source === 'measured here' && by === 'by eye') out.push(`${name}: neither a source nor a check`);
    const [a, b] = [on, until].map((d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(d) : NaN));
    if (!(b > a)) out.push(`${name}: dates`);
    else if (b - a > 370 * 864e5) out.push(`${name}: more than a year between checks`);
    for (const [, f] of by.matchAll(/`((?:tests|src|tools|scripts)\/[^`]+)`/g)) if (!existsSync(path.join(ROOT, f))) out.push(`${name}: ${f} does not exist`);
  }
  if (rows < 5) out.push(`only ${rows} rules`);
  return out;
}

describe('the game craft guide', () => {
  it('every rule has a reason, a source or a check, and dates; every file it names exists', () => {
    expect(faults(text)).toEqual([]);
  });

  it('and is where every session is sent first', () => {
    expect(readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8')).toContain('docs/GAME_CRAFT.md');
  });

  it('control: a rule without source, dates or an existing file is caught', () => {
    const row = '| Bodies touch | because | `tests/unit/arcade/contact.test.ts` | measured here | 2026-12-24 | 2027-06-24 |';
    const good = Array(5).fill(row).join('\n');
    expect(faults(good)).toEqual([]);
    for (const [from, to] of [['measured here', 'everyone knows'], ['2027-06-24', '2026-01-01'], ['2027-06-24', '2029-01-01'], ['contact.test', 'gone.test'], ['because', ''], ['`tests/unit/arcade/contact.test.ts`', 'by eye']]) {
      expect(faults(`${good}\n${row.replace(from, to)}`), `${from} -> ${to}`).toHaveLength(1);
    }
  });
});
