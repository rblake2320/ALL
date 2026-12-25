export interface CharacterOptions {
  naming?: 'camel' | 'snake' | ((key: string) => string);
  scale?: number;
  yaw?: number;
  drop?: string[];
  noSkin?: boolean;
  detail?: number;
  text?: string;
  faceted?: boolean;
  picture?: boolean;
  /** How many times as big as a person's. */
  head?: number;
  /** How many times as long as a person's. */
  arms?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  edit?: (json: any) => void;
}
export function makePng(w?: number, h?: number, opts?: { text?: string; rgb?: number[][] }): Uint8Array;
export function makeCharacter(opts?: CharacterOptions): Uint8Array;
export function packGlb(json: unknown, bin: Uint8Array): Uint8Array;
