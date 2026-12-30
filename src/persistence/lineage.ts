/**
 * World lineage (security review 2026-12-16, "autosave clobber by import"; docs/SECURITY.md §4 step 9; D-090).
 *
 * A world's autosave slot, default manual slot and crash-journal namespace were derived from its seed alone. The seed
 * is plain save data that anyone can copy into a file (the checksums are not a signature), so an imported file carrying
 * another world's seed autosaved over that world. The IMPORTER — trusted, local code — therefore stamps every imported
 * world with a fresh random lineage (`WorldState.lineage`), replacing whatever the file says, and the game derives the
 * slot names from (seed, lineage). Worlds made in-game never get one: their slots, payloads and the AC-1 determinism
 * hashes are exactly what they were before the field existed.
 *
 * The lineage is not a secret and not a signature: it only has to be different from every other world's on this
 * device, and nothing outside the importer can choose it.
 */
import type { WorldState } from '../sim/types';

/** What validation accepts (generated lineages are 16 hex chars). Short enough that `auto-<seed8>-<lineage>` ≤ 40. */
export const LINEAGE_RE = /^[a-z0-9]{8,20}$/;

/** A fresh lineage: 16 lowercase hex chars (64 bits) from the platform CSPRNG. */
export function newWorldLineage(): string {
  const b = new Uint8Array(8);
  try {
    globalThis.crypto.getRandomValues(b);
  } catch {
    // No Web Crypto (never on the supported browsers, Electron or Node 22): uniqueness, not secrecy, is what matters.
    for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** The world's lineage when it is well-formed, else null (absent: a world made in-game). */
export function worldLineage(world: Pick<WorldState, 'lineage'> | null | undefined): string | null {
  const l = world?.lineage;
  return typeof l === 'string' && LINEAGE_RE.test(l) ? l : null;
}

/**
 * Rollback guard (D-091). A build that does not know `lineage` drops it on load (validation keeps only known fields),
 * names the session from the seed again, and could autosave an imported world into another world's slot. So a world
 * WITH a lineage is stored at its world schema + LINEAGE_SCHEMA_OFFSET, in the header and in the payload alike: every
 * build before this rule only accepts versions up to its own schema, so it refuses such a save as a newer game's
 * ("update the game") instead of loading it. Worlds without a lineage, every world made in the game, are stored at the
 * plain schema exactly as before, and in memory every world keeps the plain schema.
 *
 * An offset (not "+1") so a marked save can never be mistaken for a real future world schema.
 */
export const LINEAGE_SCHEMA_OFFSET = 100;

/** The schema version a world is stored at (header and payload): its world schema, plus the offset with a lineage. */
export function storedSchemaVersion(worldSchema: number, world: Pick<WorldState, 'lineage'>): number {
  return worldLineage(world) !== null ? worldSchema + LINEAGE_SCHEMA_OFFSET : worldSchema;
}

/** The world schema of a stored version, and whether the save was marked as carrying a lineage. */
export function worldSchemaOf(stored: number): { schema: number; lineage: boolean } {
  return stored > LINEAGE_SCHEMA_OFFSET ? { schema: stored - LINEAGE_SCHEMA_OFFSET, lineage: true } : { schema: stored, lineage: false };
}

