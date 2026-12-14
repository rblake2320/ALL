/**
 * A Create-a-Zombie build reaches the game and survives a save (validateWorld), while a world made without builds
 * is byte-for-byte what it was (no field written, no random number drawn).
 */
import { describe, expect, it } from 'vitest';
import { createNewWorld } from '../../../src/sim';
import { validateWorld } from '../../../src/persistence/validation';
import { canonicalJson } from '../../../src/persistence/canonicalJson';
import { defaultAppearance } from '../../../src/shared/appearance';
import type { NewGameOptions } from '../../../src/sim/contracts';

const FULL = { cause: 'graveyard', power: 'graveCall', role: 'mender', weapon: 'chains', movement: 'burrow' } as const;
const opts = (builds: (Record<string, unknown> | undefined)[]): NewGameOptions => ({
  seed: 4242,
  householdName: 'Build House',
  lotTemplate: 'starter',
  difficulty: 'normal',
  members: builds.map((b, i) => ({ firstName: `M${i}`, lastName: 'House', appearance: defaultAppearance(), traits: [], aspiration: null, ...(b === undefined ? {} : { build: b }) })) as never,
});
const household = (w: ReturnType<typeof createNewWorld>) => Object.values(w.agents).filter((a) => a.role === 'household').sort((a, b) => a.firstName.localeCompare(b.firstName));

describe('build -> game -> save', () => {
  it('a complete build is on the agent and survives validation; a partial or broken one is not kept', () => {
    const w = createNewWorld(opts([FULL, { cause: 'lab' }, { ...FULL, weapon: 'laser' }]));
    const [a, b, c] = household(w);
    expect(a.build).toEqual(FULL);
    expect('build' in b).toBe(false);
    expect('build' in c).toBe(false);
    const v = validateWorld(JSON.parse(JSON.stringify(w)));
    expect(v.ok).toBe(true);
    if (v.ok) expect(household(v.world)[0].build).toEqual(FULL);
  });
  it('a world without builds is identical to one made before builds existed (no field, no rng drawn)', () => {
    const none = createNewWorld(opts([undefined, undefined]));
    const withOne = createNewWorld(opts([FULL, undefined]));
    for (const a of household(none)) expect('build' in a).toBe(false);
    // the only difference a build makes is the build field itself: same rng stream, same everything else
    const strip = (w: typeof withOne) => { const c = JSON.parse(JSON.stringify(w)); for (const a of Object.values(c.agents) as Record<string, unknown>[]) delete a.build; return canonicalJson(c); };
    expect(strip(withOne)).toBe(canonicalJson(JSON.parse(JSON.stringify(none))));
  });
  it('a hand-edited save with a broken build loads with the build dropped, never fails', () => {
    const w = JSON.parse(JSON.stringify(createNewWorld(opts([FULL]))));
    const id = Object.keys(w.agents).find((k) => w.agents[k].role === 'household')!;
    for (const bad of [{ cause: 'x' }, 'lab', 7, [], { ...FULL, power: 'fire' }]) {
      w.agents[id].build = bad;
      const v = validateWorld(w);
      expect(v.ok).toBe(true);
      if (v.ok) expect('build' in v.world.agents[id]).toBe(false);
    }
    // control: a valid build is kept as it is
    w.agents[id].build = { ...FULL, role: 'bruiser' };
    const v = validateWorld(w);
    expect(v.ok && v.world.agents[id].build).toEqual({ ...FULL, role: 'bruiser' });
  });
});
