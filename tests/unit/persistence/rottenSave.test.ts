/**
 * How rotten a zombie is (`appearance.rotten`, W-213) in real saves, through the SaveManager. Decision D-111: an optional
 * field, absent in old saves, needs no schema version.
 * Proves: every committed schema-v1 save loads with everyone fresh and the agents as stored; a stage survives
 * save -> load -> save -> load with no warnings; junk never survives a load.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { noLocks } from '../../../src/persistence/locks';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { engineRepairHook } from '../../../src/persistence/semanticRepair';
import { defaultAppearance } from '../../../src/shared/appearance';
import { createNewWorld } from '../../../src/sim';
import type { NewGameOptions } from '../../../src/sim/contracts';
import { backendOf, fixture, rawV1Payload, V1_NAMES } from '../world/v1Fixtures';
import { makeMeta } from './fixtures';

const silent = { warn: () => undefined, error: () => undefined };
const mgr = (backend: ConstructorParameters<typeof SaveManagerImpl>[0]['backend']) => new SaveManagerImpl({ backend, logger: silent, locks: noLocks, repair: engineRepairHook() });

describe('how rotten a zombie is, in saves', () => {
  for (const name of V1_NAMES) {
    it(`${name}: an old save loads with everyone fresh and every zombie as stored`, async () => {
      const f = fixture(name);
      const res = await mgr(backendOf(f)).load(f.slotId);
      if (!res.ok) throw new Error('the save did not load');
      expect(res.warnings).toEqual([]);
      for (const a of Object.values(res.world.agents)) expect('rotten' in a.appearance, a.id).toBe(false);
      expect(res.world.agents).toEqual((await rawV1Payload(f)).agents);
    });
  }

  it('survives save -> load -> save -> load with no warnings; who has none stays without', async () => {
    const member = (firstName: string, look: object) => ({ firstName, lastName: 'H', appearance: { ...defaultAppearance(), ...look }, traits: [], aspiration: null });
    const opts = { seed: 99, householdName: 'Save House', lotTemplate: 'starter', difficulty: 'normal', members: [member('A', { body: 'starter', rotten: 2 }), member('B', {})] } as unknown as NewGameOptions;
    let world = createNewWorld(opts);
    const m = mgr(createMemoryBackend());
    for (let i = 0; i < 2; i++) {
      expect((await m.save('s1', 'Save House', world, makeMeta())).ok).toBe(true);
      const res = await m.load('s1');
      if (!res.ok) throw new Error('the save did not load');
      expect(res.warnings).toEqual([]);
      world = res.world;
      const look = (n: string) => Object.values(world.agents).find((a) => a.firstName === n)!.appearance;
      expect(look('A')).toMatchObject({ body: 'starter', rotten: 2 });
      expect('rotten' in look('B')).toBe(false);
    }
  });

  it('junk in a save is dropped with a note, and the rest of the look stays', async () => {
    const world = createNewWorld({ seed: 7, householdName: 'Junk', lotTemplate: 'starter', difficulty: 'normal', members: [{ firstName: 'A', lastName: 'J', appearance: { ...defaultAppearance(), body: 'starter', topColor: '#3f5a4a' }, traits: [], aspiration: null }] } as unknown as NewGameOptions);
    const a = Object.values(world.agents).find((x) => x.firstName === 'A')!;
    (a.appearance as unknown as Record<string, unknown>).rotten = 'all the way';
    const m = mgr(createMemoryBackend());
    expect((await m.save('s1', 'Junk', world, makeMeta())).ok).toBe(true);
    const res = await m.load('s1');
    if (!res.ok) throw new Error('the save did not load');
    const look = res.world.agents[a.id].appearance;
    expect('rotten' in look).toBe(false);
    expect(look).toMatchObject({ body: 'starter', topColor: '#3f5a4a' });
    expect(res.warnings.length).toBeGreaterThan(0);
  });
});
