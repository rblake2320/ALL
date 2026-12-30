/**
 * How tall a zombie is (W-191). In Create-a-Zombie the player chooses it in feet and inches, from three to seven feet;
 * the look then carries `stature`, the height of the whole body in metres, hat and hair included as they were sculpted.
 * A look without it (every zombie from before, and the neighbours) keeps the height it always had: the body's own, a little
 * up or down with `height`.
 */
import type { ZombieAppearance } from './appearance';
import { castBody, isCastBodyId } from './cast';
import { DIM } from './dimensions';

export const INCH = 0.0254;
export const STATURE_MIN = 36 * INCH;
export const STATURE_MAX = 84 * INCH;

/** A chosen height to the millimetre, brought into range; undefined for what is no number: the body's own height counts then. */
export function cleanStature(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(STATURE_MAX, Math.max(STATURE_MIN, v)) * 1000) / 1000 : undefined;
}

const share = (height: unknown): number => (typeof height === 'number' && Number.isFinite(height) ? Math.min(1, Math.max(0, height)) : 0.5);
/** Scale of the classic body for `height` alone (0..1 -> 0.88..1.08). */
export const heightScale = (height: unknown): number => 0.88 + 0.2 * share(height);
/**
 * Scale of a sculpted body for `height` alone (0..1 -> 0.94..1.06): six percent around the body's own height (its model is
 * exactly that tall, so 0.5 is as designed).
 */
export const castHeightScale = (height: unknown): number => 0.94 + 0.12 * share(height);

type Look = Partial<Pick<ZombieAppearance, 'height' | 'stature' | 'body'>> | null | undefined;

/** Height of a look's model at scale 1 (m). */
export function modelHeight(look: Look): number {
  return isCastBodyId(look?.body) ? castBody(look.body).height : DIM.CHARACTER_HEIGHT;
}

/** How much a look's model is scaled. */
export function bodyScale(look: Look): number {
  const chosen = cleanStature(look?.stature);
  if (chosen !== undefined) return chosen / modelHeight(look);
  return isCastBodyId(look?.body) ? castHeightScale(look.height) : heightScale(look?.height);
}

/** How tall a look is (m), chosen or not. */
export const statureOf = (look: Look): number => bodyScale(look) * modelHeight(look);

/** 5'8" */
export function feetAndInches(m: number): string {
  const inches = Math.round(m / INCH);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}
