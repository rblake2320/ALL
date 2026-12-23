/** What the screens need from the player's own characters (docs/community/OWN_CHARACTERS.md). */
import type { OwnBodyId } from '../shared/ownBodies';

/** Characters one device keeps. */
export const MAX_OWN = 24;
export const OWN_NAME_MAX = 24;

/** Size choices: standing height in metres, or 'made' = the height the model was made at. */
export const OWN_SIZES = { short: 1.45, average: 1.75, tall: 1.95 } as const;
export type OwnSize = keyof typeof OWN_SIZES | 'made';

export interface OwnCharacter {
  id: OwnBodyId;
  name: string;
  height: number;
  /** Height as made (m), or null when the file's own size was not usable. */
  madeHeight: number | null;
  triangles: number;
  thumb: string;
  crop: { fx: number; fy: number; size: number };
  /** Order in the list (1 = first added). */
  order: number;
}

export interface AddOptions {
  /** Name to give it; left out = "My character N" (players who may not type names never set this). */
  name?: string;
  progress?: (f: number) => void;
  cancelled?: () => boolean;
}

export interface OwnCharacters {
  /** Resolves when the list has been read from this device. Never rejects. */
  ready: Promise<void>;
  /** False = this browser keeps nothing after the page closes. */
  readonly durable: boolean;
  list(): OwnCharacter[];
  /** Convert and keep a character. Rejects with ImportError. The same file again gives the character already kept. */
  add(file: Uint8Array, opts?: AddOptions): Promise<OwnCharacter>;
  rename(id: OwnBodyId, name: string): Promise<void>;
  resize(id: OwnBodyId, size: OwnSize): Promise<void>;
  remove(id: OwnBodyId): Promise<void>;
  /** GLB for the renderer; null = not on this device, or damaged. */
  load(id: OwnBodyId): Promise<Uint8Array | null>;
}
