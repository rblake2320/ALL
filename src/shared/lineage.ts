/**
 * Import lineage: the storage identity of a world that came in through an imported file.
 *
 * A world's autosave slot, its default manual slot and its crash-journal namespace are named from its seed
 * ("auto-<seed hex>"). An imported file can carry ANY seed, including that of a world the player already has (every
 * exported save shows its seed; an older export of the player's own world has it anyway), so a seed is not an
 * identity. The importer stamps a fresh random lineage on every imported world (src/persistence/saveManager.ts,
 * prepareImport), whatever the file says, and the slot names take it in (src/game/saves.ts). Worlds created in the
 * game have no lineage, so their slots and their saves are exactly what they were before.
 *
 * Not read by the simulation: it is storage identity only, like the slot id.
 */

/** 12 characters of [a-z0-9] (about 62 bits): unique per import, and short enough for a slot id (≤ 40 chars). */
export const LINEAGE_RE = /^[a-z0-9]{12}$/;

export function isLineage(v: unknown): v is string {
  return typeof v === 'string' && LINEAGE_RE.test(v);
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A fresh lineage from a cryptographic random source (Math.random only where none exists: uniqueness, not secrecy). */
export function newLineage(): string {
  let out = '';
  const bytes = new Uint8Array(32);
  while (out.length < 12) {
    try {
      globalThis.crypto.getRandomValues(bytes);
    } catch {
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    // 252 = 7 × 36: rejecting the top 4 byte values keeps every character equally likely
    for (let i = 0; i < bytes.length && out.length < 12; i++) if (bytes[i] < 252) out += ALPHABET[bytes[i] % 36];
  }
  return out;
}
