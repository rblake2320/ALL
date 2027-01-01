/**
 * Sculpted bodies the player can recolour (W-213): their skin, hair, top, bottom and shoes follow the look's own colours, which every look
 * has had from the start. `rotten` is how far gone the zombie is: absent = fresh, 1 stitched, 2 bitten, 3 rotten.
 */
import type { BodyId } from './cast';

/** Whether the stages of `rotten` are drawn for this body. */
export const PAINTED_BODIES: Readonly<Partial<Record<BodyId, { rotten: boolean }>>> = { starter: { rotten: true }, scrapper: { rotten: false } };

export const isPainted = (id: unknown): boolean => typeof id === 'string' && Object.prototype.hasOwnProperty.call(PAINTED_BODIES, id);
export const canRot = (id: unknown): boolean => isPainted(id) && PAINTED_BODIES[id as BodyId]!.rotten;

export type Rotten = 1 | 2 | 3;
export const ROTTEN_STAGES = ['fresh', 'stitched', 'bitten', 'rotten'] as const;

/** A stored value, or undefined for fresh and for anything that is no stage. */
export const cleanRotten = (v: unknown): Rotten | undefined => (v === 1 || v === 2 || v === 3 ? v : undefined);
