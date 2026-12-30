/**
 * Premium furniture already placed in a save (owner decision 2026-12-24, following the 2026-12-16 security review): an
 * edited or shared save could hold premium (Grave Gold) objects the profile does not own, and it loaded. Opening a
 * save, journal replay and a new world now apply the same gate as premium bodies and undead pet looks.
 *
 * The game itself places premium objects: the start templates (home and furnished neighbour lots) include a lantern
 * post and a headstone. So the gate allows, per lot, as many of each premium object as the start templates spawn,
 * and refuses only more than that without the entitlement. Without the allowance every normal save would be refused.
 */
import { describe, expect, it } from 'vitest';
import { canUsePremiumObject, isPremiumObject, premiumObjectAllowance, unownedPremiumObject } from '../../../src/game/premiumAccess';
import { BUYABLE_OBJECT_IDS } from '../../../src/economy/catalog';
import { START_TEMPLATE_IDS } from '../../../src/sim/world/startTemplates';
import { createNewWorld } from '../../../src/sim';
import type { ObjectState, WorldState } from '../../../src/sim/types';
import { createHarness, startedHarness } from './controllerHarness';
import { makeObject, makeWorld } from './fakes';

const facade = (owned: readonly string[] = [], ready = true) => ({
  ready, wallet: { entitlements: new Set(owned) }, age: { bracket: 'adult' }, isUsable: (id: string) => owned.includes(id),
});
const slotInfo = (slotId: string) => ({ slotId, name: slotId, savedAt: '', createdAt: '', playMinutes: 0, meta: {} as never, isAutosave: false, recoveredFromBackup: false, bytes: 1 });
const lantern = (id: string, over: Partial<ObjectState> = {}) => makeObject(id, 'lantern_post', { placement: { kind: 'floor', x: 3, z: 3, rot: 0 }, ...over });
const rug = (id: string) => makeObject(id, 'rug_funeral', { placement: { kind: 'floor', x: 5, z: 5, rot: 0 } });

/** The fake world with extra objects added to the home lot. */
function homeWith(...extra: ObjectState[]): WorldState {
  const w = makeWorld();
  for (const o of extra) w.objects[o.id] = o;
  return w;
}

describe('premium furniture entitlement', () => {
  it('knows the premium objects and the start-template allowance', () => {
    expect(BUYABLE_OBJECT_IDS.filter(isPremiumObject).sort()).toEqual(['headstone_decor', 'lantern_post', 'rug_funeral']);
    expect(Object.fromEntries(premiumObjectAllowance())).toEqual({ headstone_decor: 1, lantern_post: 1 });
    expect(isPremiumObject('fridge_humming')).toBe(false);
    expect(isPremiumObject('body:gold')).toBe(false);
  });

  it('fails closed while profile data is absent, pending or broken; free objects are always usable', () => {
    for (const id of ['rug_funeral', 'lantern_post', 'headstone_decor']) {
      expect(canUsePremiumObject(id, null)).toBe(false);
      expect(canUsePremiumObject(id, facade([id], false) as never)).toBe(false);
      expect(canUsePremiumObject(id, { ready: true, get wallet() { throw new Error('offline'); } } as never)).toBe(false);
      expect(canUsePremiumObject(id, facade([id]) as never)).toBe(true);
    }
    expect(canUsePremiumObject('fridge_humming', null)).toBe(true);
  });

  it('counts per lot: home objects, active neighbour objects and dormant snapshots, each against the allowance', () => {
    expect(unownedPremiumObject(homeWith(lantern('p1')), null)).toBeNull(); // the template's one lantern
    expect(unownedPremiumObject(homeWith(lantern('p1'), lantern('p2')), null)).toBe('lantern_post');
    expect(unownedPremiumObject(homeWith(rug('p1')), null)).toBe('rug_funeral'); // no template spawns a rug
    expect(unownedPremiumObject(homeWith(rug('p1'), lantern('p2'), lantern('p3')), facade(['rug_funeral', 'lantern_post']) as never)).toBeNull();
    expect(unownedPremiumObject(homeWith(lantern('p1'), lantern('p2')), facade(['rug_funeral']) as never)).toBe('lantern_post');
    // A neighbour lot with its own template lantern is fine next to the home's.
    expect(unownedPremiumObject(homeWith(lantern('p1'), lantern('p2', { regionId: 'wormwood:n1' })), null)).toBeNull();
    expect(unownedPremiumObject(homeWith(lantern('p2', { regionId: 'wormwood:n1' }), lantern('p3', { regionId: 'wormwood:n1' })), null)).toBe('lantern_post');
    // A dormant lot's snapshot counts with that lot's live objects.
    const w = homeWith(lantern('p2', { regionId: 'wormwood:n1' })) as WorldState & { town: { regions: Record<string, unknown> } };
    w.town = { homeLotId: 'mildew_n2', regions: { 'wormwood:n1': { id: 'wormwood:n1', snapshot: { savedTick: 0, lot: {}, objects: { p3: lantern('p3') }, data: {} } } } } as never;
    expect(unownedPremiumObject(w, null)).toBe('lantern_post');
    expect(unownedPremiumObject({}, null)).toBeNull();
  });

  it('every start template, canonical and varied, opens without any entitlement', () => {
    for (const lotTemplate of START_TEMPLATE_IDS) {
      for (const startVariation of [false, true]) {
        const world = createNewWorld({ seed: 7, householdName: 'Gate', members: [{ firstName: 'Mort' }], lotTemplate, startVariation } as never);
        expect(unownedPremiumObject(world, null), `${lotTemplate} variation=${startVariation}`).toBeNull();
      }
    }
  });

  it('refuses to load a save with premium furniture beyond the allowance, without changing the save or the session', async () => {
    const h = await startedHarness();
    const previous = h.game.sim;
    const world = homeWith(lantern('p1'), rug('p2'));
    const original = JSON.stringify(world);
    h.saves.slots.set('edited', { world, info: slotInfo('edited') });
    const result = await h.game.loadGame('edited');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/premium furniture.*not own/i);
    expect(h.game.sim).toBe(previous);
    expect(JSON.stringify(h.saves.slots.get('edited')!.world)).toBe(original);
  });

  it('loads a save that holds only the start-template premium pieces, with no entitlement', async () => {
    const h = await createHarness();
    h.saves.slots.set('normal', { world: homeWith(lantern('p1'), makeObject('p2', 'headstone_decor')), info: slotInfo('normal') });
    const pending = h.game.loadGame('normal');
    await h.until(() => h.game.screen === 'game');
    expect((await pending).ok).toBe(true);
  });

  it('loads extra premium furniture the profile owns', async () => {
    const h = await createHarness({ economy: facade(['rug_funeral', 'lantern_post']) });
    h.saves.slots.set('owned', { world: homeWith(lantern('p1'), lantern('p2'), rug('p3')), info: slotInfo('owned') });
    const pending = h.game.loadGame('owned');
    await h.until(() => h.game.screen === 'game');
    expect((await pending).ok).toBe(true);
    expect(h.game.sim!.state.objects.p3.defId).toBe('rug_funeral');
  });

  it('an imported file with unowned premium furniture is stored as given but cannot be loaded', async () => {
    const h = await startedHarness();
    const previous = h.game.sim;
    const imported = await h.game.importSave(new File([JSON.stringify(homeWith(rug('p1')))], 'shared.alsave'));
    expect(imported.ok).toBe(true);
    const slotId = (imported as { slotId?: string }).slotId ?? 'import-1';
    const result = await h.game.loadGame(slotId);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/premium furniture.*not own/i);
    expect(h.game.sim).toBe(previous);
    expect(h.saves.slots.get(slotId)!.world.objects.p1.defId).toBe('rug_funeral');
  });

  it('premium furniture that appears only after journal replay is refused too', async () => {
    const h = await startedHarness();
    const previous = h.game.sim;
    h.saves.slots.set('replayed', { world: homeWith(), info: slotInfo('replayed') });
    // Stand-in for a replayed (forged) journal entry: the world the session would enter differs from the stored one.
    h.simModule.configure = (sim) => {
      const s = sim.state as WorldState;
      if (!s.objects.p9) s.objects.p9 = rug('p9');
    };
    const result = await h.game.loadGame('replayed');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/premium furniture.*not own/i);
    expect(h.game.sim).toBe(previous);
  });

  it('startGame refuses a new world that would start with unowned premium furniture', async () => {
    const h = await createHarness();
    h.game.beginNewGame();
    h.simModule.configure = (sim) => {
      (sim.state as WorldState).objects.p9 = rug('p9');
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
