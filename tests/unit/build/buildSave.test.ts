/**
 * The zombie build (AgentState.build) in real saves, through the SaveManager (checksum, migration chain, validation).
 * Decision D-089: an optional field that is absent in old saves and kept by older builds needs no schema version.
 * Proves: every committed schema-v1 save loads with no agent gaining a build and agents deep-equal to the stored
 * ones; a build survives save → load → save → load with no warnings; an older build would keep the field (the
 * validator keeps unknown agent keys), so a newer save is never stripped by an older game.
 */
import { describe, expect, it } from 'vitest';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { noLocks } from '../../../src/persistence/locks';
import { engineRepairHook } from '../../../src/persistence/semanticRepair';
import { validateWorld } from '../../../src/persistence/validation';
import { createNewWorld } from '../../../src/sim';
import { defaultAppearance } from '../../../src/shared/appearance';
import type { NewGameOptions } from '../../../src/sim/contracts';
import { backendOf, fixture, rawV1Payload, V1_NAMES } from '../world/v1Fixtures';
import { makeMeta } from '../persistence/fixtures';

const silent = { warn: () => undefined, error: () => undefined };
const mgr = (backend: ConstructorParameters<typeof SaveManagerImpl>[0]['backend']) => new SaveManagerImpl({ backend, logger: silent, locks: noLocks, repair: engineRepairHook() });
const BUILD = { cause: 'swamp', power: 'bog', role: 'wrangler', weapon: 'polearm', movement: 'crawl' } as const;

describe('builds in saves', () => {
  for (const name of V1_NAMES) {
    it(`${name}: an old save loads with no build on any agent and every agent as stored`, async () => {
      const f = fixture(name);
      const raw = await rawV1Payload(f);
      const res = await mgr(backendOf(f)).load(f.slotId);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.warnings).toEqual([]);
      for (const a of Object.values(res.world.agents)) expect('build' in a, a.id).toBe(false);
      expect(res.world.agents).toEqual(raw.agents);
    });
  }

  it('a build survives save -> load -> save -> load with no warnings, and a build-less member stays build-less', async () => {
    const opts: NewGameOptions = {
      seed: 99,
      householdName: 'Save House',
      lotTemplate: 'starter',
      difficulty: 'normal',
      members: [
        { firstName: 'A', lastName: 'H', appearance: defaultAppearance(), traits: [], aspiration: null, build: BUILD },
        { firstName: 'B', lastName: 'H', appearance: defaultAppearance(), traits: [], aspiration: null },
      ] as never,
    };
    const w = createNewWorld(opts);
    const m = mgr(createMemoryBackend());
    expect((await m.save('s1', 'Save House', w, makeMeta())).ok).toBe(true);
    const one = await m.load('s1');
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.warnings).toEqual([]);
    const byName = (ww: typeof w, n: string) => Object.values(ww.agents).find((a) => a.firstName === n)!;
    expect(byName(one.world, 'A').build).toEqual(BUILD);
    expect('build' in byName(one.world, 'B')).toBe(false);
    expect((await m.save('s1', 'Save House', one.world, makeMeta())).ok).toBe(true);
    const two = await m.load('s1');
    expect(two.ok && two.warnings).toEqual([]);
    if (two.ok) expect(two.world).toEqual(one.world);
  });

  it('an older game keeps the field: the validator keeps agent keys it does not know (control: a known bad field is still reset)', () => {
    const w = createNewWorld({ seed: 5, householdName: 'X', lotTemplate: 'empty', difficulty: 'normal', members: [{ firstName: 'A', lastName: 'X', appearance: defaultAppearance(), traits: [], aspiration: null }] as never });
    const c = JSON.parse(JSON.stringify(w));
    const id = Object.keys(c.agents)[0];
    // a field this build has never heard of plays the part of `build` in a game from before builds existed
    c.agents[id].fieldFromTheFuture = { cause: 'swamp' };
    c.agents[id].voiceSeed = 'not a number';
    const v = validateWorld(c);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect((v.world.agents[id] as unknown as Record<string, unknown>).fieldFromTheFuture).toEqual({ cause: 'swamp' });
    expect(v.world.agents[id].voiceSeed).toBe(0);
  });
});
