/**
 * BEASTS: living-dead fighters with bite wounds, for Arcade Fight only (D-094).
 *
 * Built and stored like the premium bodies (a detailed and a light file on the shared 22-bone rig, tools/blender/cast/
 * premium with `--set beasts`), but free. They are kept out of the home and the town on purpose, because those stay
 * E10+: `isCastBodyId` does not know them, so a save, Create-a-Zombie, the sim and town visitors can never wear one.
 * Only the ring asks for them (`CharacterFactory.create(..., { ring: true })`).
 *
 * This list and tools/blender/cast/premium/beasts.json are the same data (tests/unit/premium-assets pins them). Never
 * rename an id.
 */
import type { CastBodyDef } from './cast';
import type { PremiumDetail } from './premiumBodies';

export const BEAST_BODY_IDS = ['slab', 'gnash', 'maw', 'oldkeys'] as const;
export type BeastBodyId = (typeof BEAST_BODY_IDS)[number];

export const BEAST_BODIES: readonly CastBodyDef[] = [
  { id: 'slab', name: 'Slab', sourceId: 'slab', category: 'beast', height: 2.05, blurb: 'Two hundred kilos of bad mood in an apron.' },
  { id: 'gnash', name: 'Gnash', sourceId: 'gnash', category: 'beast', height: 1.8, blurb: 'Bitten once. Has not stopped biting since.' },
  { id: 'maw', name: 'Hollow Maw', sourceId: 'maw', category: 'beast', height: 2.0, blurb: 'Came up from under the old chapel. Hungry.' },
  { id: 'oldkeys', name: 'Old Keys', sourceId: 'oldkeys', category: 'beast', height: 1.85, blurb: 'Locks the cemetery gate at night. From the inside.' },
];

export function isBeastBodyId(v: unknown): v is BeastBodyId {
  return typeof v === 'string' && (BEAST_BODY_IDS as readonly string[]).includes(v);
}

/** GLB path of a beast, relative to the assets base url. */
export function beastGlbPath(id: BeastBodyId, detail: PremiumDetail): string {
  return `models/characters/beasts/${id}${detail === 'low' ? '_low' : ''}.glb`;
}
