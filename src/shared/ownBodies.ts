/**
 * OWN BODIES — characters a player brought from a file on this device (src/ownCharacters, docs/community/OWN_CHARACTERS.md).
 *
 * The id is made from the file's fingerprint (`own-` + the first 32 hex digits of its SHA-256), so the same file is the same
 * character on every device, and nothing about a world depends on which characters are installed: the simulation, saves and
 * the look rules only check the FORM of the id. A device that does not have the character shows the classic body
 * and keeps the id. Names, pictures and heights live here, for the screens only; they are never saved into a world.
 */
export type OwnBodyId = `own-${string}`;

const OWN_ID_RE = /^own-[0-9a-f]{32}$/;

export function isOwnBodyId(v: unknown): v is OwnBodyId {
  return typeof v === 'string' && OWN_ID_RE.test(v);
}

/** Id of a character from the lowercase hex SHA-256 of its file. */
export function ownBodyId(sha256: string): OwnBodyId {
  const id = `own-${sha256.slice(0, 32)}`;
  if (!isOwnBodyId(id)) throw new Error('not a SHA-256');
  return id;
}

export interface OwnBodyInfo {
  id: OwnBodyId;
  name: string;
  /** Standing height (m). */
  height: number;
  /** `data:` picture of the character ('' = none). */
  thumb: string;
  /** Where the face is in the picture (castArt.ts FaceCrop). */
  crop: { fx: number; fy: number; size: number };
}

const known = new Map<OwnBodyId, OwnBodyInfo>();
const listeners = new Set<() => void>();

/** Replace the list of characters on this device (src/ownCharacters only). */
export function setOwnBodies(list: readonly OwnBodyInfo[]): void {
  known.clear();
  for (const b of list) known.set(b.id, b);
  for (const f of [...listeners]) f();
}

export function ownBodies(): OwnBodyInfo[] {
  return [...known.values()];
}

export function ownBody(id: unknown): OwnBodyInfo | null {
  return isOwnBodyId(id) ? known.get(id) ?? null : null;
}

export function onOwnBodies(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
