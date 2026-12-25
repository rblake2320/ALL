/** Profile entitlement boundary for premium character bodies, undead pet looks and premium furniture. */
import { isPremiumBodyId } from '../shared/premiumBodies';
import { BUYABLE_OBJECT_IDS, petVariantId, tierOf } from '../economy/catalog';
import { START_TEMPLATE_IDS, createStartTemplate } from '../sim/world/startTemplates';
import type { EconomyFacade } from '../economy/facade';

export function canUseBody(body: unknown, economy: EconomyFacade | null | undefined): boolean {
  if (!isPremiumBodyId(body)) return true;
  try {
    // A missing, loading or broken profile must not grant access. The economy
    // facade filters locally forged premium grants before exposing this set.
    return economy?.ready === true && economy.wallet.entitlements.has(`body:${body}`);
  } catch {
    return false;
  }
}

/** Returns the first body this profile cannot use; never mutates the save. */
export function unownedPremiumBody(world: { agents?: Record<string, { appearance?: { body?: unknown } }> }, economy: EconomyFacade | null | undefined): string | null {
  for (const agent of Object.values(world.agents ?? {})) {
    const body = agent?.appearance?.body;
    if (isPremiumBodyId(body) && !canUseBody(body, economy)) return body;
  }
  return null;
}

/**
 * May this profile show a pet of `species` in its undead look (store unlock `petvariant:undead_<species>`,
 * src/economy/catalog.ts)? Fails closed exactly like `canUseBody`: a missing, loading or broken profile grants nothing.
 */
export function canUsePetLook(species: unknown, economy: EconomyFacade | null | undefined): boolean {
  if (typeof species !== 'string') return false;
  try {
    return economy?.ready === true && economy.wallet.entitlements.has(petVariantId(species));
  } catch {
    return false;
  }
}

/** Returns the species of the first pet wearing an undead look this profile cannot use; never mutates the save. */
export function unownedPetLook(world: { pets?: { pets?: readonly { species?: unknown; variant?: unknown }[] } | null }, economy: EconomyFacade | null | undefined): string | null {
  const pets = world.pets?.pets;
  if (!Array.isArray(pets)) return null;
  for (const pet of pets) {
    if (pet?.variant === 'undead' && !canUsePetLook(pet.species, economy)) return typeof pet.species === 'string' ? pet.species : 'pet';
  }
  return null;
}

const BUYABLE = new Set(BUYABLE_OBJECT_IDS);

/** A buyable object whose catalogue tier is `premium` (Grave Gold; the entitlement id is the object id). */
export function isPremiumObject(defId: unknown): defId is string {
  return typeof defId === 'string' && BUYABLE.has(defId) && tierOf(defId) === 'premium';
}

let allowance: ReadonlyMap<string, number> | null = null;

/**
 * How many of each premium object a lot may hold without the entitlement: the most that any start template spawns
 * (the starter and furnished lots include a lantern post and a headstone, and neighbour lots are furnished from the same
 * templates). Derived from the template data, so a template change moves the allowance with it. Placement transforms
 * (mirror, shift) never change counts.
 */
export function premiumObjectAllowance(): ReadonlyMap<string, number> {
  if (allowance) return allowance;
  const max = new Map<string, number>();
  for (const id of START_TEMPLATE_IDS) {
    const counts = new Map<string, number>();
    for (const o of createStartTemplate(id).objects) if (isPremiumObject(o.defId)) counts.set(o.defId, (counts.get(o.defId) ?? 0) + 1);
    for (const [defId, n] of counts) max.set(defId, Math.max(max.get(defId) ?? 0, n));
  }
  allowance = max;
  return max;
}

/** May this profile own any number of `defId`? Non-premium objects: always. Fails closed like `canUseBody`. */
export function canUsePremiumObject(defId: unknown, economy: EconomyFacade | null | undefined): boolean {
  if (!isPremiumObject(defId)) return true;
  try {
    return economy?.ready === true && economy.wallet.entitlements.has(defId);
  } catch {
    return false;
  }
}

interface ObjectLike { defId?: unknown; regionId?: unknown }
interface PremiumObjectWorld {
  objects?: Record<string, ObjectLike | null | undefined> | null;
  town?: { homeLotId?: unknown; regions?: Record<string, { snapshot?: { objects?: unknown } | null } | null | undefined> | null } | null;
}

/**
 * Returns the first premium object some lot of this world holds more of than its start-template allowance while this
 * profile lacks its entitlement; never mutates the save. A lot is counted as its objects in `world.objects` (by
 * `regionId`, absent = the home) plus the objects of its dormant snapshot (thawing empties the snapshot, so a real
 * save never holds a lot's furniture twice).
 */
export function unownedPremiumObject(world: PremiumObjectWorld, economy: EconomyFacade | null | undefined): string | null {
  const home = typeof world.town?.homeLotId === 'string' ? world.town.homeLotId : '';
  const perLot = new Map<string, Map<string, number>>();
  const add = (lot: string, o: ObjectLike | null | undefined): void => {
    const defId = o?.defId;
    if (!isPremiumObject(defId)) return;
    const counts = perLot.get(lot) ?? new Map<string, number>();
    counts.set(defId, (counts.get(defId) ?? 0) + 1);
    perLot.set(lot, counts);
  };
  for (const o of Object.values(world.objects ?? {})) add(typeof o?.regionId === 'string' ? o.regionId : home, o);
  for (const [id, rec] of Object.entries(world.town?.regions ?? {})) {
    const objs = rec?.snapshot?.objects;
    if (objs && typeof objs === 'object' && !Array.isArray(objs)) for (const o of Object.values(objs as Record<string, ObjectLike>)) add(id, o);
  }
  const allowed = premiumObjectAllowance();
  for (const counts of perLot.values()) {
    for (const [defId, n] of counts) if (n > (allowed.get(defId) ?? 0) && !canUsePremiumObject(defId, economy)) return defId;
  }
  return null;
}
