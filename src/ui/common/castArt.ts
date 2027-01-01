/**
 * UI-side helpers for cast bodies (src/shared/cast.ts): thumbnail URLs, the portrait face crop, CAZ grouping and
 * which Create-a-Zombie options still apply to a cast body. Pure + DOM-free so it is unit-testable.
 */
import { canRot, isPainted } from '../../shared/paint';
import type { ZombieAppearance } from '../../shared/appearance';
import { SCULPTED_BODIES, SCULPTED_BODY_IDS, castBody, isCastBodyId, type CastBodyDef, type CastBodyId, type CastCategory } from '../../shared/cast';
import { isOwnBodyId, ownBody, type OwnBodyInfo } from '../../shared/ownBodies';
import { isPremiumBodyId } from '../../shared/premiumBodies';
import { t } from '../../i18n';

/** Category order + i18n key of each heading in the CAZ body picker. */
export const CAST_CATEGORY_ORDER: readonly CastCategory[] = ['own', 'premium', 'zombie', 'boss', 'turned'];

export interface CastGroup {
  category: CastCategory;
  bodies: CastBodyDef[];
}

/**
 * Every sculpted body grouped by category in CAST_CATEGORY_ORDER (catalogue order inside a group), with the player's own
 * characters first. No own characters = no such group.
 */
/** The bodies a player can make their own come first. */
const painted = (bodies: readonly CastBodyDef[]): CastBodyDef[] => [...bodies.filter((b) => isPainted(b.id)), ...bodies.filter((b) => !isPainted(b.id))];

export function castGroups(own: readonly OwnBodyInfo[] = []): CastGroup[] {
  const mine = own.map((o) => castBody(o.id));
  return CAST_CATEGORY_ORDER.map((category) => ({ category, bodies: category === 'own' ? mine : painted(SCULPTED_BODIES.filter((b) => b.category === category)) })).filter((g) => g.category !== 'own' || g.bodies.length > 0);
}

/** The appearance's cast body, or null for the procedural ("classic") body — also for junk values. */
export function castBodyOf(app: Partial<ZombieAppearance> | null | undefined): CastBodyId | null {
  const b = app && typeof app === 'object' ? (app as { body?: unknown }).body : undefined;
  return isCastBodyId(b) ? b : null;
}

function assetBase(): string {
  let base = '/';
  try {
    const b = import.meta.env?.BASE_URL;
    if (typeof b === 'string' && b.length > 0) base = b;
  } catch {
    /* non-Vite host */
  }
  return base.endsWith('/') ? base : `${base}/`;
}

/** Name of a body on the screens: the player's own name for a character they brought, else the translated name. */
export function castName(id: CastBodyId | 'classic'): string {
  if (isOwnBodyId(id)) return ownBody(id)?.name ?? t('ownChar.missingName');
  return t(`cast.${id}`);
}

/**
 * URL of the square CAZ thumbnail baked by tools/blender/cast (public/assets/ui/cast/<id>.webp; premium: ui/premium).
 * An own character's picture was drawn on this device when it was added ('' = not on this device).
 */
export function castThumbUrl(id: CastBodyId): string {
  if (isOwnBodyId(id)) return ownBody(id)?.thumb ?? '';
  return `${assetBase()}assets/ui/${isPremiumBodyId(id) ? 'premium' : 'cast'}/${id}.webp`;
}

/**
 * Face crop of a thumbnail inside the 100×100 portrait viewBox: the image is drawn `size` units wide with its
 * (fx, fy) point (fractions of the image) at the portrait centre. Tuned to the thumbnail framing of
 * tools/blender/cast (camera on the bust); a missing/odd image falls back to the procedural SVG portrait.
 */
export interface FaceCrop {
  fx: number;
  fy: number;
  size: number;
}
const DEFAULT_CROP: FaceCrop = { fx: 0.5, fy: 0.3, size: 175 };
/**
 * Per-body face crops, measured on the published 256² thumbnails (alpha bbox → head band → face centre) and checked
 * on a contact sheet: the thumbnails are full-figure renders whose head size varies (tall headwear, bosses, props).
 * Re-measure if tools/blender/cast changes the thumbnail camera.
 */
const CROP_OVERRIDES: Partial<Record<CastBodyId, Partial<FaceCrop>>> = {
  walker: { fx: 0.484, fy: 0.234, size: 169 },
  cone: { fx: 0.498, fy: 0.256, size: 186 },
  hardhat: { fx: 0.479, fy: 0.224, size: 167 },
  runner: { fx: 0.5, fy: 0.221, size: 166 },
  thief: { fx: 0.521, fy: 0.227, size: 168 },
  gold: { fx: 0.512, fy: 0.221, size: 166 },
  bride: { fx: 0.516, fy: 0.221, size: 166 },
  nurse: { fx: 0.52, fy: 0.224, size: 167 },
  granny: { fx: 0.486, fy: 0.224, size: 167 },
  screamer: { fx: 0.514, fy: 0.227, size: 168 },
  clown: { fx: 0.512, fy: 0.221, size: 166 },
  shield: { fx: 0.494, fy: 0.237, size: 140 },
  sneezer: { fx: 0.514, fy: 0.215, size: 165 },
  boss: { fx: 0.506, fy: 0.221, size: 166 },
  strongman: { fx: 0.498, fy: 0.354, size: 121 },
  ringmaster: { fx: 0.484, fy: 0.224, size: 167 },
  fortune: { fx: 0.494, fy: 0.221, size: 166 },
  mascot: { fx: 0.504, fy: 0.215, size: 165 },
  civilian: { fx: 0.496, fy: 0.224, size: 167 },
  business: { fx: 0.504, fy: 0.218, size: 166 },
  gamer: { fx: 0.5, fy: 0.221, size: 166 },
  jogger: { fx: 0.516, fy: 0.212, size: 165 },
  pizza: { fx: 0.498, fy: 0.221, size: 166 },
  streamer: { fx: 0.5, fy: 0.215, size: 165 },
  tourist: { fx: 0.49, fy: 0.224, size: 167 },
};

export function castFaceCrop(id: CastBodyId): FaceCrop {
  if (isOwnBodyId(id)) return { ...DEFAULT_CROP, ...(ownBody(id)?.crop ?? {}) };
  return { ...DEFAULT_CROP, ...(CROP_OVERRIDES[id] ?? {}) };
}

/** Image rectangle (viewBox units) for a crop. */
export function faceCropRect(c: FaceCrop): { x: number; y: number; w: number; h: number } {
  const w = c.size;
  return { x: 50 - c.fx * w, y: 50 - c.fy * w, w, h: w };
}

/**
 * Bodies whose GLB has NO separate eye material, so the eye colour cannot apply (docs/contract-requests/cast.md §2.7:
 * every cast body ships one baked atlas material, `eyeMaterial: null`). Remove an id here if a rebuilt body gains one.
 */
const NO_EYE_MATERIAL = new Set<CastBodyId>(SCULPTED_BODY_IDS);

export function castEyeColorApplies(id: CastBodyId): boolean {
  return !isOwnBodyId(id) && !NO_EYE_MATERIAL.has(id);
}

/** Create-a-Zombie options and whether they still apply to `body` (null = classic: everything applies). */
export type CazLookOption = 'height' | 'build' | 'skinTone' | 'eyeStyle' | 'eyeColor' | 'stitches' | 'hair' | 'outfit' | 'accessory' | 'voice' | 'colours' | 'rotten';

export function lookOptionApplies(body: CastBodyId | null, option: CazLookOption): boolean {
  if (option === 'rotten') return canRot(body);
  if (body === null) return true;
  switch (option) {
    case 'skinTone':
    case 'colours':
      return isPainted(body);
    case 'height':
    case 'voice':
      return true;
    case 'eyeColor':
      return castEyeColorApplies(body);
    default:
      return false;
  }
}
