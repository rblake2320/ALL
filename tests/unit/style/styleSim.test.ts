/**
 * Style is cosmetic: no simulation system may read it (zombie-build-system.md §3.6 "Style never changes a number").
 * Static guard over the simulation sources; the byte-identical run in styleWorld.test.ts is the behavioural guard.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function srcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...srcFiles(p));
    else if (/\.tsx?$/.test(p)) out.push(p);
  }
  return out;
}
/** Source without comments, so a doc mention is not a read. */
const code = (p: string): string => readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** The only simulation files allowed to name the Style: the type, the spec type and world creation (copies it in). */
const ALLOWED = new Set(['src/sim/types.ts', 'src/sim/contracts.ts', 'src/sim/engine/world.ts']);

describe('no simulation code reads the style', () => {
  it('no file under src/sim/systems mentions the style module or an agent .style field', () => {
    const hits: string[] = [];
    for (const p of srcFiles('src/sim/systems')) {
      const c = code(p);
      if (/zombieStyle|\bstyle\s*\?\.|\.style\b|\[\s*['"`]style['"`]\s*\]|\{[^}]*\bstyle\b[^}]*\}\s*=\s*\w*(agent|member)/i.test(c)) hits.push(p);
    }
    expect(hits).toEqual([]);
  });
  it('anywhere under src/sim, a .style read is only a speech-bubble or a wall-paint field, never an agent\'s', () => {
    // the two existing non-agent uses: effects.ts reads a bubble effect's params (p.style), build/plan.ts a wall
    // command's paint (cmd.style). Any other receiver (agent.style, a.style, member?.style...) fails this test.
    const OK_RECEIVERS = new Set(['p', 'cmd']);
    const hits: string[] = [];
    for (const p of srcFiles('src/sim')) {
      if (ALLOWED.has(p.replace(/\\/g, '/'))) continue;
      const c = code(p);
      for (const m of c.matchAll(/([\w$\])]+)\s*\??\.\s*style\b/g)) if (!OK_RECEIVERS.has(m[1])) hits.push(`${p}: ${m[0]}`);
      if (/\[\s*['"`]style['"`]\s*\]/.test(c)) hits.push(`${p}: ['style']`);
    }
    expect(hits).toEqual([]);
  });
  it('outside the allowed files, nothing under src/sim imports the style module', () => {
    const hits = srcFiles('src/sim').filter((p) => !ALLOWED.has(p.replace(/\\/g, '/')) && /zombieStyle/.test(code(p)));
    expect(hits).toEqual([]);
  });
  it('world creation only copies the normalised style onto the agent (no rng, no branch on its value)', () => {
    const w = code('src/sim/engine/world.ts');
    const uses = w.split('\n').filter((l) => /style/i.test(l));
    expect(uses.map((l) => l.trim())).toEqual([
      "import { normalizeStyle } from '../../shared/zombieStyle';",
      'const style = normalizeStyle(spec ? (spec as { style?: unknown }).style : undefined);',
      'if (style) a.style = style;',
    ]);
  });
  it('control: the guards do see a read when one is present', () => {
    const sample = 'export const f = (agent: AgentState) => (agent.style?.walk === "march" ? 2 : 1) * (a ?. style ? 1 : 2);';
    expect(/\.style\b/.test(sample)).toBe(true);
    expect([...sample.matchAll(/([\w$\])]+)\s*\??\.\s*style\b/g)].map((m) => m[1])).toEqual(['agent', 'a']);
  });
});
