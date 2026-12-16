/** Pure Create-a-Zombie helpers: trait picking rules, voice seeds, household summaries. */
import type { TraitInfo } from './data';
import { TRAITS_REQUIRED } from './data';
import type { ZombieAppearance } from '../../shared/appearance';
import { isPremiumBodyId, type PremiumBodyId } from '../../shared/premiumBodies';

/**
 * The look the Create-a-Zombie turntable draws: the member's own, or the same zombie with the premium body being
 * previewed. A preview exists only here: it is never written to the household, so it cannot be started, saved or
 * validated (the ownership rule in src/game/premiumAccess.ts is untouched). Anything that is not a premium body id
 * gives the member's own look back, the same object.
 */
export function stageAppearance(app: ZombieAppearance, tryOn: unknown): ZombieAppearance {
  return isPremiumBodyId(tryOn) ? ({ ...app, body: tryOn } as ZombieAppearance) : app;
}

/**
 * The preview to keep after the editor changed: none once the player left the Body tab, switched to another
 * member, or the household gained or lost a member (removing the active member leaves the index where it was but
 * puts another zombie there, so the index alone cannot tell), and none for an id that is not a premium body.
 * The two counts are optional so older callers keep their meaning; a count that is given must match.
 */
export function keptTryOn(tryOn: unknown, tab: string, member: number, startedOn: number, count?: number, startedCount?: number): PremiumBodyId | null {
  if (count !== undefined || startedCount !== undefined) {
    if (!Number.isInteger(count) || (count as number) < 1 || count !== startedCount) return null;
  }
  return isPremiumBodyId(tryOn) && tab === 'body' && member === startedOn ? tryOn : null;
}

/** What pressing a body tile does (CazBodyPicker). */
export type BodyPress = { kind: 'preview'; body: string | null } | { kind: 'choose'; body: string } | { kind: 'endPreview' } | null;

/**
 * Pressing a locked body previews it (or ends its own preview); pressing a free body chooses it; pressing the body
 * already chosen does nothing, except that it ends a preview that is showing, because the player has just said
 * which zombie they want to see.
 */
export function bodyPress(id: string, value: string, locked: boolean, previewing: boolean, previewShowing: boolean): BodyPress {
  if (locked) return { kind: 'preview', body: previewing ? null : id };
  if (id !== value) return { kind: 'choose', body: id };
  return previewShowing ? { kind: 'endPreview' } : null;
}

export type TraitBlock = { kind: 'conflict'; withId: string } | { kind: 'full' } | null;

function conflictsOf(id: string, traits: readonly TraitInfo[]): Set<string> {
  const out = new Set<string>();
  for (const tr of traits) {
    if (tr.id === id) for (const c of tr.conflicts) out.add(c);
    else if (tr.conflicts.includes(id)) out.add(tr.id); // conflicts are treated symmetrically
  }
  return out;
}

/** Why `id` can't be added right now (null = can toggle). Selected traits are never blocked (can be removed). */
export function traitBlockReason(id: string, selected: readonly string[], traits: readonly TraitInfo[]): TraitBlock {
  const sel = Array.isArray(selected) ? selected : [];
  if (sel.includes(id)) return null;
  const c = conflictsOf(id, traits);
  const hit = sel.find((s) => c.has(s));
  if (hit) return { kind: 'conflict', withId: hit };
  if (sel.length >= TRAITS_REQUIRED) return { kind: 'full' };
  return null;
}

/** Toggle a trait respecting the 3-trait limit and conflicts. Returns a new array (or the same one if unchanged). */
export function toggleTrait(selected: readonly string[], id: string, traits: readonly TraitInfo[]): string[] {
  const sel = Array.isArray(selected) ? [...selected] : [];
  if (!traits.some((tr) => tr.id === id && !tr.reward)) return sel;
  if (sel.includes(id)) return sel.filter((s) => s !== id);
  if (traitBlockReason(id, sel, traits) !== null) return sel;
  return [...sel, id];
}

/** Clean a trait list: known, non-reward, unique, conflict-free (first wins), at most 3. */
export function sanitizeTraits(selected: readonly unknown[], traits: readonly TraitInfo[]): string[] {
  const out: string[] = [];
  if (!Array.isArray(selected)) return out;
  for (const raw of selected) {
    if (typeof raw !== 'string') continue;
    if (out.length >= TRAITS_REQUIRED) break;
    const tr = traits.find((x) => x.id === raw);
    if (!tr || tr.reward || out.includes(raw)) continue;
    if (traitBlockReason(raw, out, traits) !== null) continue;
    out.push(raw);
  }
  return out;
}

/** Stable voice timbre seed from a member's identity (FNV-1a). */
export function voiceSeed(firstName: string, lastName: string, index: number): number {
  const s = `${firstName ?? ''}\u0000${lastName ?? ''}\u0000${Number.isFinite(index) ? index : 0}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1_000_000;
}

/** Expression that suits a preview pose. */
export function poseExpression(pose: string): 'neutral' | 'happy' | 'sleepy' | 'angry' {
  switch (pose) {
    case 'dance':
    case 'wave':
    case 'laugh':
      return 'happy';
    case 'groan':
      return 'sleepy';
    default:
      return 'neutral';
  }
}

/** Wrap a yaw angle into (-π, π]. */
export function wrapYaw(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0;
  const tau = Math.PI * 2;
  let y = yaw % tau;
  if (y > Math.PI) y -= tau;
  if (y <= -Math.PI) y += tau;
  return y;
}

/** Yaw (radians, any range) → whole degrees in [0, 360) for the turntable's aria-valuenow. */
export function yawDegrees(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0;
  const deg = Math.round((yaw * 180) / Math.PI) % 360;
  const d = deg < 0 ? deg + 360 : deg;
  return d === 360 || Object.is(d, -0) ? 0 : d;
}
