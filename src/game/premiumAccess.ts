/** Profile entitlement boundary for premium character bodies and undead pet looks. */
import { isPremiumBodyId } from '../shared/premiumBodies';
import { petVariantId } from '../economy/catalog';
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
