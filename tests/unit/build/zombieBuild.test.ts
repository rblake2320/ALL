/**
 * The DCUO-style zombie build (src/shared/zombieBuild.ts): the approved lists, validation against hostile input, the
 * Create-a-Zombie draft, world creation and saves. Phase 1 stores the build only; nothing here changes simulation.
 */
import { describe, expect, it } from 'vitest';
import {
  CAUSE_IDS, MOVEMENT_IDS, POWER_ROLES, ROT_POWER_IDS, WEAPON_STYLE_IDS, draftSteps, normalizeBuild, normalizeDraft,
} from '../../../src/shared/zombieBuild';
import { sanitizeMemberPatch } from '../../../src/game/cazState';
import { en } from '../../../src/i18n/en';

const FULL = { cause: 'lab', power: 'voltage', role: 'wrangler', weapon: 'contraption', movement: 'leap' } as const;
const HOSTILE: unknown[] = [null, undefined, 0, 'lab', [], [FULL], () => FULL, { __proto__: FULL }, Object.create(FULL)];

describe('the approved lists (zombie-build-system.md §3, owner decision 2026-11-12)', () => {
  it('has five causes, six rot powers with two roles each, eight weapon styles, five movement modes', () => {
    expect(CAUSE_IDS).toHaveLength(5);
    expect(ROT_POWER_IDS).toHaveLength(6);
    expect(WEAPON_STYLE_IDS).toHaveLength(8);
    expect(MOVEMENT_IDS).toHaveLength(5);
    for (const p of ROT_POWER_IDS) expect(new Set(POWER_ROLES[p]).size).toBe(2);
  });
  it('every choice has a name and a description in the text file, and every cause a planned perk', () => {
    const d = en as Record<string, string>;
    for (const id of CAUSE_IDS) for (const k of ['', '.desc', '.perk']) expect(d[`build.cause.${id}${k}`], `${id}${k}`).toBeTruthy();
    for (const id of ROT_POWER_IDS) for (const k of ['', '.desc']) expect(d[`build.power.${id}${k}`]).toBeTruthy();
    for (const id of WEAPON_STYLE_IDS) for (const k of ['', '.desc']) expect(d[`build.weapon.${id}${k}`]).toBeTruthy();
    for (const id of MOVEMENT_IDS) for (const k of ['', '.desc']) expect(d[`build.movement.${id}${k}`]).toBeTruthy();
    for (const p of ROT_POWER_IDS) for (const r of POWER_ROLES[p]) expect(d[`build.role.${r}`]).toBeTruthy();
  });
  it('the UI claims only the home perk as active; powers and fight moves are still later (phase 2)', () => {
    const d = en as Record<string, string>;
    expect(d['build.activePerk']).toMatch(/^Home perk/);
    expect(d['build.phaseNote']).toMatch(/cause of death already works at home/);
    expect(d['build.phaseNote']).toMatch(/arrive in later updates/);
  });
});

describe('normalizeBuild', () => {
  it('keeps exactly the five known fields of a complete build', () => {
    expect(normalizeBuild({ ...FULL, extra: 'x', power2: 'bone' })).toEqual(FULL);
  });
  it('rejects anything incomplete, unknown or hostile', () => {
    for (const v of HOSTILE) expect(normalizeBuild(v), String(v)).toBeNull();
    for (const k of ['cause', 'power', 'weapon', 'movement'] as const) {
      expect(normalizeBuild({ ...FULL, [k]: undefined })).toBeNull();
      expect(normalizeBuild({ ...FULL, [k]: 'LAB' })).toBeNull();
      expect(normalizeBuild({ ...FULL, [k]: '__proto__' })).toBeNull();
    }
  });
  it('a role the power cannot take falls back to the power default; control: an allowed role is kept', () => {
    expect(normalizeBuild({ ...FULL, power: 'bone', role: 'mender' })!.role).toBe('wall');
    expect(normalizeBuild({ ...FULL, power: 'bone', role: 'bruiser' })!.role).toBe('bruiser');
  });
});

describe('Create-a-Zombie draft', () => {
  const base = { firstName: 'A', lastName: 'B', appearance: {} as never, traits: [], aspiration: null };
  it('keeps the listed choices made so far and counts them', () => {
    const d = normalizeDraft({ cause: 'plague', weapon: 'nope', movement: 'crawl' });
    expect(d).toEqual({ cause: 'plague', movement: 'crawl' });
    expect(draftSteps(d)).toBe(2);
    expect(draftSteps(normalizeDraft({ power: 'fungal' }))).toBe(2); // power brings its default role
    expect(draftSteps(normalizeDraft(FULL))).toBe(5);
  });
  it('a member patch stores the draft, drops garbage, and clears it with null; other fields untouched', () => {
    const m1 = sanitizeMemberPatch(base as never, { build: { cause: 'swamp', power: 'bog' } });
    expect(m1.build).toEqual({ cause: 'swamp', power: 'bog', role: 'wrangler' });
    const m2 = sanitizeMemberPatch(m1, { build: { cause: 'atlantis' } });
    expect(m2.build).toBeUndefined();
    const m3 = sanitizeMemberPatch(m1, { build: null });
    expect(m3.build).toBeUndefined();
    expect(m3.firstName).toBe('A');
    const m4 = sanitizeMemberPatch(m1, { firstName: 'C' });
    expect(m4.build).toEqual(m1.build);
    expect(m4.build).not.toBe(m1.build); // copied, never shared
  });
});

describe('Create-a-Zombie -> new game (finalizeCaz)', () => {
  it('passes a complete build to the new game and leaves an incomplete one out', async () => {
    const { finalizeCaz } = await import('../../../src/game/cazState');
    const m = (build?: unknown) => ({ firstName: 'A', lastName: 'B', appearance: {} as never, traits: [], aspiration: null, ...(build ? { build } : {}) });
    const opts = finalizeCaz({ householdName: 'H', members: [m(FULL), m({ cause: 'lab' }), m()], activeIndex: 0, lotTemplate: 'starter', difficulty: 'normal' } as never, 7);
    expect(opts.members[0].build).toEqual(FULL);
    expect('build' in opts.members[1]).toBe(false);
    expect('build' in opts.members[2]).toBe(false);
  });
});
