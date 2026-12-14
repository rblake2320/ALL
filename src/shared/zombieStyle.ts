/**
 * The zombie STYLE chosen in Create-a-Zombie, phase 3 step 1: walk, idle and stance (docs/CHARACTER_BUILD.md §5,
 * docs/contract-requests/zombie-build-system.md §3.6). The lists are the approved ones of §3.6; groan set,
 * expressions, emotes and the signature pose come later.
 *
 * PURE and COSMETIC. "Style never changes a number" (§3.6): a style is stored on the agent (AgentState.style) only so
 * the renderer can draw it. No sim system reads it (tests/unit/style/styleSim.test.ts greps for that).
 *
 * ABSENT MEANS DEFAULT. The defaults (shamble, sway, hunched) are what the shared clips already do, so a zombie or a
 * save without a style looks exactly as before. normalizeStyle keeps only the fields that differ from the default
 * and gives null when none do, so choosing the defaults writes nothing and default worlds stay byte-identical.
 */

export const WALK_STYLE_IDS = ['shamble', 'limp', 'stagger', 'march', 'sneak', 'sway', 'dragFoot'] as const;
export type WalkStyleId = (typeof WALK_STYLE_IDS)[number];

export const IDLE_STYLE_IDS = ['sway', 'twitch', 'headTilt', 'scratch', 'hum'] as const;
export type IdleStyleId = (typeof IDLE_STYLE_IDS)[number];

export const STANCE_IDS = ['hunched', 'upright', 'lopsided'] as const;
export type StanceId = (typeof STANCE_IDS)[number];

/** A complete style: every slot filled. */
export interface FullZombieStyle {
  walk: WalkStyleId;
  idle: IdleStyleId;
  stance: StanceId;
}

/** A stored style: only the slots that differ from DEFAULT_STYLE (an absent slot is the default). */
export type ZombieStyle = Partial<FullZombieStyle>;

/** Today's look: the shared walk and idle clips as they are, with their hunched carriage. */
export const DEFAULT_STYLE: Readonly<FullZombieStyle> = Object.freeze({ walk: 'shamble', idle: 'sway', stance: 'hunched' });

const KEYS = ['walk', 'idle', 'stance'] as const;

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

export const isWalkStyleId = (v: unknown): v is WalkStyleId => oneOf(WALK_STYLE_IDS, v);
export const isIdleStyleId = (v: unknown): v is IdleStyleId => oneOf(IDLE_STYLE_IDS, v);
export const isStanceId = (v: unknown): v is StanceId => oneOf(STANCE_IDS, v);

/**
 * Own data fields only: a value inherited through a prototype, or held behind a getter, never counts (hostile or odd
 * objects; a getter could answer differently on each read).
 */
function ownSlot(v: object, k: string): unknown {
  try {
    const d = Object.getOwnPropertyDescriptor(v, k);
    return d && 'value' in d ? d.value : undefined;
  } catch {
    return undefined; // a hostile Proxy trap never breaks a load or the UI
  }
}

/**
 * The stored form of any input: listed, non-default slots only, or null when nothing is left. Unknown keys, unknown
 * values, inherited values, getters, arrays and non-objects are all dropped.
 */
export function normalizeStyle(v: unknown): ZombieStyle | null {
  if (!v || typeof v !== 'object') return null;
  try {
    if (Array.isArray(v)) return null;
  } catch {
    return null; // Array.isArray throws on a revoked Proxy
  }
  const out: ZombieStyle = {};
  const walk = ownSlot(v, 'walk');
  const idle = ownSlot(v, 'idle');
  const stance = ownSlot(v, 'stance');
  if (isWalkStyleId(walk) && walk !== DEFAULT_STYLE.walk) out.walk = walk;
  if (isIdleStyleId(idle) && idle !== DEFAULT_STYLE.idle) out.idle = idle;
  if (isStanceId(stance) && stance !== DEFAULT_STYLE.stance) out.stance = stance;
  return out.walk || out.idle || out.stance ? out : null;
}

/** Every slot filled: the stored choice where there is a valid one, the default otherwise. Never throws. */
export function resolveStyle(v: unknown): FullZombieStyle {
  const s = normalizeStyle(v);
  return { walk: s?.walk ?? DEFAULT_STYLE.walk, idle: s?.idle ?? DEFAULT_STYLE.idle, stance: s?.stance ?? DEFAULT_STYLE.stance };
}

/** True when the input draws exactly as a zombie with no style (absent, empty, all defaults, or nothing valid). */
export const isDefaultStyle = (v: unknown): boolean => normalizeStyle(v) === null;

/** A short stable key of a style (cheap change detection in the renderer; '' for the default look). */
export function styleKey(v: unknown): string {
  const s = resolveStyle(v);
  return s.walk === DEFAULT_STYLE.walk && s.idle === DEFAULT_STYLE.idle && s.stance === DEFAULT_STYLE.stance ? '' : `${s.walk}|${s.idle}|${s.stance}`;
}

/** The slot ids, for UI loops. */
export const STYLE_SLOTS = KEYS;
