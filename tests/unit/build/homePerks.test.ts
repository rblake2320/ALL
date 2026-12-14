/**
 * Phase 2: a cause of death gives a real home perk through the systems that already read trait multipliers.
 * Proves: each perk moves the real number it names (fire chance, limb loss, poisoning chance, need gain);
 * a zombie without a build is untouched to the bit; hostile build values give no perk; negative changes are not scaled;
 * every perk key is one the game actually reads (so no perk is a dead label).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as simModule from '../../../src/sim/index';
import type { SimContext, SimulationAPI } from '../../../src/sim/contracts';
import type { AgentState } from '../../../src/sim/types';
import { NEED_IDS } from '../../../src/sim/types';
import { buildCazCatalog } from '../../../src/game/gddCatalog';
import { randomHousehold } from '../../../src/game/randomZombie';
import { CAUSE_IDS, CAUSE_PERKS, causePerkMult, causePerkNeedGain, homePerkApplies, normalizeBuild, type CauseId, type ZombieBuild } from '../../../src/shared/zombieBuild';
import { fireChance } from '../../../src/sim/systems/home/food/cooking';
import { limbLossChance } from '../../../src/sim/systems/home/decay/limbs';
import { en } from '../../../src/i18n/en';

function newSim(seed = 5): SimulationAPI {
  const m = simModule;
  const h = randomHousehold(seed * 7919, buildCazCatalog(m.loadContent(), m.LOT_TEMPLATES), 2);
  return m.createSimulation(m.createNewWorld({ seed, householdName: h.householdName, members: h.members, lotTemplate: 'empty', difficulty: 'normal' }));
}
const ctxOf = (s: SimulationAPI): SimContext => (s as unknown as { engine: { ctx: SimContext } }).engine.ctx;
const member = (s: SimulationAPI): AgentState => s.state.agents[s.state.household.memberIds[0]];
const build = (cause: CauseId): ZombieBuild => ({ cause, power: 'bone', role: 'wall', weapon: 'club', movement: 'lurch' });
/** A clean member: no traits, so the only multiplier left is the perk. */
function clean(): { s: SimulationAPI; ctx: SimContext; a: AgentState } {
  const s = newSim();
  const a = member(s);
  a.traits = [];
  a.rewardTraits = [];
  delete a.build;
  return { s, ctx: ctxOf(s), a };
}

function srcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...srcFiles(p));
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('the perk table', () => {
  it('every cause has a perk, every perk has a value != 1, and every key is one the game reads', () => {
    const systems = srcFiles('src/sim/systems').map((p) => readFileSync(p, 'utf8')).join('\n');
    for (const id of CAUSE_IDS) {
      const p = CAUSE_PERKS[id];
      const entries = [...Object.entries(p.mult ?? {}), ...Object.entries(p.needGain ?? {})];
      expect(entries.length, id).toBeGreaterThan(0);
      for (const [, v] of entries) expect(v === 1 || !(v >= 0), id).toBe(false);
      // a mult key is only real if some home system asks for it by that exact name, in a call (not a comment)
      for (const k of Object.keys(p.mult ?? {}))
        expect(new RegExp(`traitMult(?:Safe)?\\([^)]*'${k}'\\)`).test(systems), `${id}: ${k} is never read`).toBe(true);
      for (const k of Object.keys(p.needGain ?? {})) expect(NEED_IDS as readonly string[], `${id}: ${k}`).toContain(k);
    }
  });
  it('the text says active, not planned, and each perk line names its number', () => {
    const d = en as Record<string, string>;
    expect(d['build.activePerk']).toMatch(/^Home perk/);
    expect(d['build.plannedPerk']).toBeUndefined();
    expect(d['build.phaseNote']).not.toMatch(/nothing here changes the game yet/);
    const pct = (v: number) => `${Math.round(Math.abs(1 - v) * 100)}%`;
    for (const id of CAUSE_IDS) {
      const v = [...Object.values(CAUSE_PERKS[id].mult ?? {}), ...Object.values(CAUSE_PERKS[id].needGain ?? {})][0];
      const line = d[`build.cause.${id}.perk`];
      expect(line.includes(pct(v)) || (v === 0.5 && /half/i.test(line)), `${id}: "${line}" vs ${v}`).toBe(true);
    }
  });
});

describe('the perks move the real numbers', () => {
  it('Lab: kitchen fire chance is halved through cooking.fireChance', () => {
    const { ctx, a } = clean();
    const base = fireChance(ctx, a, null);
    expect(base).toBeGreaterThan(0);
    a.build = build('lab');
    expect(fireChance(ctx, a, null)).toBeCloseTo(base * 0.5, 12);
  });
  it('Graveyard: limb loss chance is 15% lower through limbs.limbLossChance', () => {
    const { ctx, a } = clean();
    a.needs.preservation = 10;
    const base = limbLossChance(ctx, a);
    expect(base).toBeGreaterThan(0);
    a.build = build('graveyard');
    expect(limbLossChance(ctx, a)).toBeCloseTo(base * 0.85, 12);
  });
  it('Plague: the food-poisoning multiplier is halved through ctx.traitMult', () => {
    const { ctx, a } = clean();
    expect(ctx.traitMult(a, 'spoilSick')).toBe(1);
    a.build = build('plague');
    expect(ctx.traitMult(a, 'spoilSick')).toBe(0.5);
    expect(ctx.traitMult(a, 'fireChance')).toBe(1); // only its own key
  });
  it('Swamp: +15% on Odor Control gains; Curse: +10% on Social gains; losses are not scaled', () => {
    const { ctx, a } = clean();
    a.build = build('swamp');
    a.needs.hygiene = 10;
    expect(ctx.changeNeed(a, 'hygiene', 10)).toBeCloseTo(11.5, 9);
    a.needs.hygiene = 50;
    expect(ctx.changeNeed(a, 'hygiene', -10)).toBeCloseTo(-10, 9);
    a.needs.social = 10;
    expect(ctx.changeNeed(a, 'social', 10)).toBeCloseTo(10, 9);
    a.build = build('curse');
    a.needs.social = 10;
    expect(ctx.changeNeed(a, 'social', 10)).toBeCloseTo(11, 9);
    a.needs.hygiene = 10;
    expect(ctx.changeNeed(a, 'hygiene', 10)).toBeCloseTo(10, 9);
  });
  it('a perk stacks with a trait instead of replacing it (Clumsy x1.5 fire, Lab x0.5 -> x0.75)', () => {
    const { s, ctx, a } = clean();
    void s;
    const clumsy = Object.entries(ctx.content.traits).find(([, t]) => t.mult?.fireChance === 1.5)?.[0];
    expect(clumsy).toBeTruthy();
    a.traits = [clumsy as never];
    a.build = build('lab');
    expect(ctx.traitMult(a, 'fireChance')).toBeCloseTo(0.75, 12);
  });
});

describe('no build, or a bad one, changes nothing', () => {
  it('without a build every perk key is the trait product to the bit', () => {
    const { s, ctx, a } = clean();
    const keys = CAUSE_IDS.flatMap((id) => Object.keys(CAUSE_PERKS[id].mult ?? {}));
    for (const k of keys) expect(Object.is(ctx.traitMult(a, k), 1), k).toBe(true);
    for (const n of NEED_IDS) {
      a.needs[n] = 10;
      expect(ctx.changeNeed(a, n, 7), n).toBe(7);
    }
    expect('build' in member(s)).toBe(false);
  });
  it('hostile builds give no perk: unknown cause, inherited cause, prototype keys, odd types', () => {
    const inherited = Object.create({ cause: 'lab' });
    const hostile: unknown[] = [null, undefined, 7, 'lab', [], {}, { cause: '__proto__' }, { cause: 'toString' }, { cause: 'constructor' }, { cause: 'LAB' }, inherited];
    for (const b of hostile) {
      expect(causePerkMult(b, 'fireChance'), String(JSON.stringify(b))).toBe(1);
      expect(causePerkMult(b, 'toString'), String(JSON.stringify(b))).toBe(1);
      expect(causePerkNeedGain(b, 'social'), String(JSON.stringify(b))).toBe(1);
    }
    expect(causePerkMult({ cause: 'lab' }, '__proto__')).toBe(1);
    expect(causePerkMult({ cause: 'lab' }, 'hasOwnProperty')).toBe(1);
    expect(causePerkNeedGain({ cause: 'swamp' }, 'constructor')).toBe(1);
  });
  it('the table cannot be changed at run time', () => {
    expect(Object.isFrozen(CAUSE_PERKS)).toBe(true);
    for (const id of CAUSE_IDS) {
      expect(Object.isFrozen(CAUSE_PERKS[id])).toBe(true);
      if (CAUSE_PERKS[id].mult) expect(Object.isFrozen(CAUSE_PERKS[id].mult)).toBe(true);
      if (CAUSE_PERKS[id].needGain) expect(Object.isFrozen(CAUSE_PERKS[id].needGain)).toBe(true);
    }
  });
  it('two build-less worlds from one seed stay identical over a simulated day (the byte-level guard is the golden determinism suite)', () => {
    const a = newSim(11);
    const b = newSim(11);
    for (let i = 0; i < 24 * 60; i++) {
      a.step();
      b.step();
    }
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
  });
});

describe('a perk needs the whole build (what the tab tells the player)', () => {
  const full = { cause: 'lab', power: 'bone', role: 'bruiser', weapon: 'club', movement: 'lurch' } as const;
  const fields = ['cause', 'power', 'weapon', 'movement'] as const;
  it('the tab promises a perk exactly when Create-a-Zombie keeps the build', () => {
    // every subset of the four required choices: the text rule and the storage rule must agree
    for (let mask = 0; mask < 16; mask++) {
      const draft: Record<string, string> = {};
      fields.forEach((f, i) => {
        if (mask & (1 << i)) draft[f] = full[f];
      });
      if (draft.power) draft.role = full.role;
      expect(homePerkApplies(draft), JSON.stringify(draft)).toBe(normalizeBuild(draft) !== null);
    }
  });
  it('a partial build in live state gets no perk; the complete one does', () => {
    for (const f of fields) {
      const partial: Record<string, string> = { ...full };
      delete partial[f];
      expect(causePerkMult(partial, 'fireChance'), `without ${f}`).toBe(1);
    }
    expect(causePerkMult({ cause: 'lab' }, 'fireChance')).toBe(1);
    expect(causePerkMult(full, 'fireChance')).toBe(0.5);
    expect(causePerkNeedGain({ ...full, cause: 'curse', movement: 'teleport' }, 'social')).toBe(1);
  });
  it('the tab has a line for a perk still waiting on the other choices, with its number', () => {
    const d = en as Record<string, string>;
    expect(d['build.pendingPerk']).toMatch(/all 5 choices/);
    expect(d['build.pendingPerk']).toContain('{perk}');
    expect(d['build.phaseNote']).toMatch(/Once all 5 choices are made/);
  });
});
