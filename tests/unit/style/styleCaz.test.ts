/**
 * Create-a-Zombie carries the Style from the tab to the game: patches are untrusted (only listed, non-default slots
 * are kept; null / {} / all defaults clear it), copies are independent, and finalizeCaz hands it to createNewWorld.
 */
import { describe, expect, it } from 'vitest';
import { cloneCaz, finalizeCaz, sanitizeMemberPatch, updateMember } from '../../../src/game/cazState';
import { createNewWorld } from '../../../src/sim';
import { defaultAppearance } from '../../../src/shared/appearance';
import type { NewMemberSpec } from '../../../src/sim/contracts';
import type { CazState } from '../../../src/game/contracts';

const base = (): NewMemberSpec => ({ firstName: 'Ada', lastName: 'Bones', appearance: defaultAppearance(), traits: ['clumsy', 'lazy', 'artistic'], aspiration: 'tycoon' });
const caz = (members: NewMemberSpec[]): CazState => ({ householdName: 'Bones', members, activeIndex: 0, lotTemplate: 'starter', difficulty: 'normal' }) as CazState;

describe('sanitizeMemberPatch: style', () => {
  it('keeps listed non-default slots of a patch and replaces the whole style', () => {
    let m = sanitizeMemberPatch(base(), { style: { walk: 'sneak', idle: 'hum', stance: 'upright' } });
    expect(m.style).toEqual({ walk: 'sneak', idle: 'hum', stance: 'upright' });
    m = sanitizeMemberPatch(m, { style: { walk: 'sneak', idle: 'sway', stance: 'upright' } });
    expect(m.style).toEqual({ walk: 'sneak', stance: 'upright' });
  });
  it('null, {}, all defaults or nothing valid clear the style; a patch without the key leaves it', () => {
    const styled = sanitizeMemberPatch(base(), { style: { walk: 'march' } });
    for (const clear of [null, {}, { walk: 'shamble', idle: 'sway', stance: 'hunched' }, { walk: 'nope' }, 'march', 3, []]) {
      const m = sanitizeMemberPatch(styled, { style: clear });
      expect('style' in m, JSON.stringify(clear)).toBe(false);
    }
    expect(sanitizeMemberPatch(styled, { firstName: 'Bea' }).style).toEqual({ walk: 'march' });
  });
  it('ignores hostile patches: inherited style, getter style, inherited slots, extra keys', () => {
    const inherited = Object.create({ style: { walk: 'march' } });
    const getter = {};
    Object.defineProperty(getter, 'style', { enumerable: true, get: () => ({ walk: 'march' }) });
    for (const p of [inherited, getter]) expect('style' in sanitizeMemberPatch(base(), p)).toBe(false);
    const m = sanitizeMemberPatch(base(), { style: { __proto__: { walk: 'march' }, idle: 'scratch', groan: 'yodel', walk2: 'x' } });
    expect(m.style).toEqual({ idle: 'scratch' });
    expect(Object.getPrototypeOf(m.style)).toBe(Object.prototype);
  });
  it('copies are independent: editing a clone never changes the original', () => {
    const s = caz([sanitizeMemberPatch(base(), { style: { walk: 'limp' } })]);
    const c = cloneCaz(s);
    (c.members[0].style as Record<string, string>).walk = 'march';
    expect(s.members[0].style).toEqual({ walk: 'limp' });
    const u = updateMember(s, 0, { style: { stance: 'lopsided' } });
    expect(u.members[0].style).toEqual({ stance: 'lopsided' });
    expect(s.members[0].style).toEqual({ walk: 'limp' });
  });
});

describe('finalizeCaz: style', () => {
  it('hands the style to createNewWorld, which stores it on the zombie; a zombie without one gets no field', () => {
    const a = sanitizeMemberPatch(base(), { style: { walk: 'dragFoot', idle: 'headTilt', stance: 'lopsided' } });
    const b = { ...base(), firstName: 'Bo' };
    const opts = finalizeCaz(caz([a, b]), 99);
    expect(opts.members[0].style).toEqual({ walk: 'dragFoot', idle: 'headTilt', stance: 'lopsided' });
    expect('style' in opts.members[1]).toBe(false);
    // the hand-off is a copy
    (a.style as Record<string, string>).walk = 'march';
    expect(opts.members[0].style!.walk).toBe('dragFoot');
    const w = createNewWorld(opts);
    const agents = Object.values(w.agents).filter((x) => x.role === 'household');
    expect(agents.find((x) => x.firstName === 'Ada')!.style).toEqual({ walk: 'dragFoot', idle: 'headTilt', stance: 'lopsided' });
    expect('style' in agents.find((x) => x.firstName === 'Bo')!).toBe(false);
  });
  it('a member state edited past the patch rules (hostile in-memory state) is still normalised at the hand-off', () => {
    const m = { ...base(), style: { walk: 'march', idle: 'nope', stance: 'hunched' } as never };
    expect(finalizeCaz(caz([m]), 1).members[0].style).toEqual({ walk: 'march' });
    const junk = { ...base(), style: 'march' as never };
    expect('style' in finalizeCaz(caz([junk]), 1).members[0]).toBe(false);
  });
});
