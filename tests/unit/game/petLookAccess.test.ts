/**
 * Security review 2026-12-16, item 4: the undead pet look is a store unlock (src/economy/catalog.ts: "a pet wears the
 * undead look only with the entitlement"), but it was checked only for the in-game 'look' command. A save edited or
 * shared with `pets.pets[i].variant = 'undead'` loaded and rendered the paid look without the entitlement. The load
 * gate now treats it like a premium body: checked before and after journal replay and when a new world starts; a
 * save that holds an unowned look is refused and left unchanged.
 */
import { describe, expect, it } from 'vitest';
import { canUsePetLook, unownedPetLook } from '../../../src/game/premiumAccess';
import { PET_VARIANT_SPECIES, petVariantId } from '../../../src/economy/catalog';
import type { PetState, PetsState, WorldState } from '../../../src/sim/types';
import { createHarness, startedHarness } from './controllerHarness';
import { makeWorld } from './fakes';

const facade = (species: readonly string[] = [], ready = true) => ({
  ready,
  wallet: { entitlements: new Set(species.map((s) => petVariantId(s))) },
  age: { bracket: 'adult' },
  isUsable: (id: string) => species.some((s) => petVariantId(s) === id),
});

function pet(species: PetState['species'], variant: PetState['variant'], id = 'p1'): PetState {
  return {
    id, species, name: 'Stitches', trait: 'lazy', adoptedTick: 0,
    needs: { appetite: 80, hygiene: 80, fun: 80, affection: 80 },
    neglectMin: 0, guardUntil: 0, variant, pos: { x: 3.5, z: 3.5 },
  } as unknown as PetState;
}

function withPets(world: WorldState, pets: PetState[]): WorldState {
  const state: PetsState = { version: 1, nextId: pets.length + 1, strays: [], pets, away: [], pending: [] };
  (world as WorldState & { pets?: PetsState }).pets = state;
  return world;
}

const slotInfo = (slotId: string) => ({ slotId, name: slotId, savedAt: '', createdAt: '', playMinutes: 0, meta: {} as never, isAutosave: false, recoveredFromBackup: false, bytes: 1 });

describe('undead pet look entitlement', () => {
  it('fails closed while profile data is absent, pending or broken; permits only the owned species', () => {
    for (const species of PET_VARIANT_SPECIES) {
      expect(canUsePetLook(species, null)).toBe(false);
      expect(canUsePetLook(species, facade([species], false) as never)).toBe(false);
      expect(canUsePetLook(species, { ready: true, get wallet() { throw new Error('offline'); } } as never)).toBe(false);
      expect(canUsePetLook(species, facade(['cat']) as never)).toBe(species === 'cat');
    }
    const world = withPets(makeWorld(), [pet('dog', 'normal', 'p1'), pet('cat', 'undead', 'p2')]);
    expect(unownedPetLook(world, null)).toBe('cat');
    expect(unownedPetLook(world, facade(['dog']) as never)).toBe('cat');
    expect(unownedPetLook(world, facade(['cat']) as never)).toBeNull();
    expect(unownedPetLook(withPets(makeWorld(), [pet('dog', 'normal')]), null)).toBeNull();
    expect(unownedPetLook(makeWorld(), null)).toBeNull(); // no pets block at all
  });

  it('refuses to load a save whose pet wears an unowned undead look, without changing the save or the session', async () => {
    const h = await startedHarness();
    const previous = h.game.sim;
    const world = withPets(makeWorld(), [pet('cat', 'undead')]);
    const original = JSON.stringify(world);
    h.saves.slots.set('edited', { world, info: slotInfo('edited') });
    const result = await h.game.loadGame('edited');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/undead pet look.*not own/i);
    expect(h.game.sim).toBe(previous);
    expect(JSON.stringify(h.saves.slots.get('edited')!.world)).toBe(original);
  });

  it('an imported file with an unowned undead look is stored as given but cannot be loaded', async () => {
    const h = await startedHarness();
    const previous = h.game.sim;
    const world = withPets(makeWorld(), [pet('crow', 'undead')]);
    const imported = await h.game.importSave(new File([JSON.stringify(world)], 'shared.alsave'));
    expect(imported.ok).toBe(true);
    const slotId = (imported as { slotId?: string }).slotId ?? 'import-1';
    const result = await h.game.loadGame(slotId);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/undead pet look.*not own/i);
    expect(h.game.sim).toBe(previous);
    expect(h.saves.slots.get(slotId)!.world.pets!.pets[0].variant).toBe('undead');
  });

  it('an undead look that appears only after journal replay is refused too', async () => {
    const h = await startedHarness();
    const previous = h.game.sim;
    h.saves.slots.set('replayed', { world: withPets(makeWorld(), [pet('raccoon', 'normal')]), info: slotInfo('replayed') });
    // Stand-in for a replayed (forged) journal entry: the world the session would enter differs from the stored one.
    h.simModule.configure = (sim) => {
      const s = sim.state as WorldState & { pets?: PetsState };
      if (s.pets?.pets[0]?.species === 'raccoon') s.pets.pets[0].variant = 'undead';
    };
    const result = await h.game.loadGame('replayed');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/undead pet look.*not own/i);
    expect(h.game.sim).toBe(previous);
  });

  it('loads an owned undead look', async () => {
    const h = await createHarness({ economy: facade(['dog']) });
    h.saves.slots.set('owned', { world: withPets(makeWorld(), [pet('dog', 'undead')]), info: slotInfo('owned') });
    const pending = h.game.loadGame('owned');
    await h.until(() => h.game.screen === 'game');
    expect((await pending).ok).toBe(true);
    expect(h.game.sim!.state.pets!.pets[0].variant).toBe('undead');
  });

  it('startGame refuses a new world that would start with an unowned undead look', async () => {
    const h = await createHarness();
    h.game.beginNewGame();
    h.simModule.configure = (sim) => {
      withPets(sim.state as WorldState, [pet('cat', 'undead')]);
    };
    h.env.randoms.push(0xc0ffee);
    let settled = false;
    const p = h.game.startGame().then(() => void (settled = true));
    await h.until(() => settled || h.game.screen === 'game');
    expect(h.game.screen).toBe('caz');
    expect(h.game.sim).toBeNull();
    await p;
  });
});
