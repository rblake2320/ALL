/**
 * The zombie STYLE chosen in Create-a-Zombie, phase 3: walk, idle and stance (step 1), resting face and groan set
 * (step 2) (docs/CHARACTER_BUILD.md §5, docs/contract-requests/zombie-build-system.md §3.6). The lists are the approved
 * ones of §3.6; emotes and the signature pose come later.
 *
 * PURE and COSMETIC. "Style never changes a number" (§3.6): a style is stored on the agent (AgentState.style) only so
 * the renderer can draw it and the audio engine can voice it. No sim system reads it
 * (tests/unit/style/styleSim.test.ts greps for that).
 *
 * ABSENT MEANS DEFAULT. The defaults (shamble, sway, hunched, mood, mumble) are what the shared clips, the face and the
 * voice already do, so a zombie or a save without a style looks and sounds exactly as before. normalizeStyle keeps only the fields that differ from the default
 * and gives null when none do, so choosing the defaults writes nothing and default worlds stay byte-identical.
 */

export const WALK_STYLE_IDS = ['shamble', 'limp', 'stagger', 'march', 'sneak', 'sway', 'dragFoot'] as const;
export type WalkStyleId = (typeof WALK_STYLE_IDS)[number];

export const IDLE_STYLE_IDS = ['sway', 'twitch', 'headTilt', 'scratch', 'hum'] as const;
export type IdleStyleId = (typeof IDLE_STYLE_IDS)[number];

export const STANCE_IDS = ['hunched', 'upright', 'lopsided'] as const;
export type StanceId = (typeof STANCE_IDS)[number];

/** The face at rest: shown only while the game asks for no expression ('mood' = the plain face, as before). */
export const FACE_STYLE_IDS = ['mood', 'laugh', 'angry', 'smug'] as const;
export type FaceStyleId = (typeof FACE_STYLE_IDS)[number];

/** How the voice sounds, on top of its pitch ('mumble' = the voice as before). */
export const GROAN_SET_IDS = ['mumble', 'rasp', 'gurgle', 'howl'] as const;
export type GroanSetId = (typeof GROAN_SET_IDS)[number];

/** A complete style: every slot filled. */
export interface FullZombieStyle {
  walk: WalkStyleId;
  idle: IdleStyleId;
  stance: StanceId;
  face: FaceStyleId;
  groan: GroanSetId;
}

/** A stored style: only the slots that differ from DEFAULT_STYLE (an absent slot is the default). */
export type ZombieStyle = Partial<FullZombieStyle>;

/** The look and voice of a zombie without a style: the shared clips, the mood-driven face and the plain voice. */
export const DEFAULT_STYLE: Readonly<FullZombieStyle> = Object.freeze({ walk: 'shamble', idle: 'sway', stance: 'hunched', face: 'mood', groan: 'mumble' });

const KEYS = ['walk', 'idle', 'stance', 'face', 'groan'] as const;

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

export const isWalkStyleId = (v: unknown): v is WalkStyleId => oneOf(WALK_STYLE_IDS, v);
export const isIdleStyleId = (v: unknown): v is IdleStyleId => oneOf(IDLE_STYLE_IDS, v);
export const isStanceId = (v: unknown): v is StanceId => oneOf(STANCE_IDS, v);
export const isFaceStyleId = (v: unknown): v is FaceStyleId => oneOf(FACE_STYLE_IDS, v);
export const isGroanSetId = (v: unknown): v is GroanSetId => oneOf(GROAN_SET_IDS, v);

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
  const face = ownSlot(v, 'face');
  const groan = ownSlot(v, 'groan');
  if (isWalkStyleId(walk) && walk !== DEFAULT_STYLE.walk) out.walk = walk;
  if (isIdleStyleId(idle) && idle !== DEFAULT_STYLE.idle) out.idle = idle;
  if (isStanceId(stance) && stance !== DEFAULT_STYLE.stance) out.stance = stance;
  if (isFaceStyleId(face) && face !== DEFAULT_STYLE.face) out.face = face;
  if (isGroanSetId(groan) && groan !== DEFAULT_STYLE.groan) out.groan = groan;
  return KEYS.some((k) => out[k] !== undefined) ? out : null;
}

/** Every slot filled: the stored choice where there is a valid one, the default otherwise. Never throws. */
export function resolveStyle(v: unknown): FullZombieStyle {
  return { ...DEFAULT_STYLE, ...normalizeStyle(v) };
}

/** True when the input looks and sounds exactly as a zombie with no style (absent, empty, all defaults, or nothing valid). */
export const isDefaultStyle = (v: unknown): boolean => normalizeStyle(v) === null;

/** A short stable key of a style (cheap change detection in the renderer; '' for the default). */
export function styleKey(v: unknown): string {
  const s = normalizeStyle(v);
  return s ? KEYS.map((k) => s[k] ?? DEFAULT_STYLE[k]).join('|') : '';
}

/** The slot ids, for UI loops. */
export const STYLE_SLOTS = KEYS;
