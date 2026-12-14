/**
 * The zombie BUILD chosen in Create-a-Zombie: the MMO-style part of a character (docs/CHARACTER_BUILD.md).
 *
 * The lists are the owner-approved ones of docs/contract-requests/zombie-build-system.md §3 (decided 2026-11-12):
 * five causes of death, six rot powers with two roles each, eight weapon styles, five movement modes. Mechanics and
 * structure follow the reference game; every name and every effect here is our own.
 *
 * PURE. A build is stored on the agent (AgentState.build) and in Create-a-Zombie (NewMemberSpec.build), and only a
 * complete one is kept. Phase 2: the cause of death gives a home perk (CAUSE_PERKS below) once the build is complete.
 * Rot-power life abilities and Frontier fight use arrive in later phases and are labelled as such in the UI
 * (CHARACTER_BUILD.md §4), never presented as active.
 */

export const CAUSE_IDS = ['plague', 'graveyard', 'swamp', 'lab', 'curse'] as const;
export type CauseId = (typeof CAUSE_IDS)[number];

export const ROT_POWER_IDS = ['pestilence', 'bone', 'bog', 'fungal', 'graveCall', 'voltage'] as const;
export type RotPowerId = (typeof ROT_POWER_IDS)[number];

export const ROLE_IDS = ['bruiser', 'wall', 'wrangler', 'mender'] as const;
export type RoleId = (typeof ROLE_IDS)[number];

export const WEAPON_STYLE_IDS = ['claws', 'club', 'blade', 'polearm', 'thrown', 'launcher', 'chains', 'contraption'] as const;
export type WeaponStyleId = (typeof WEAPON_STYLE_IDS)[number];

export const MOVEMENT_IDS = ['lurch', 'crawl', 'sprint', 'leap', 'burrow'] as const;
export type MovementId = (typeof MOVEMENT_IDS)[number];

export interface ZombieBuild {
  cause: CauseId;
  power: RotPowerId;
  role: RoleId;
  weapon: WeaponStyleId;
  movement: MovementId;
}

/** The two roles each rot power can take (zombie-build-system.md §3.2); the first is its default. */
export const POWER_ROLES: Readonly<Record<RotPowerId, readonly [RoleId, RoleId]>> = {
  pestilence: ['bruiser', 'wrangler'],
  bone: ['wall', 'bruiser'],
  bog: ['wrangler', 'wall'],
  fungal: ['mender', 'wrangler'],
  graveCall: ['bruiser', 'mender'],
  voltage: ['bruiser', 'wrangler'],
};

/** Natural pairings shown as "fits" in the picker (zombie-build-system.md §3.4 "Fits"); advice, never a rule. */
export const MOVEMENT_FITS: Readonly<Record<MovementId, readonly (RoleId | WeaponStyleId | CauseId | RotPowerId)[]>> = {
  lurch: ['wall'],
  crawl: [],
  sprint: ['bruiser', 'thrown'],
  leap: ['wrangler', 'chains'],
  burrow: ['graveyard', 'bog'],
};

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);
/** Own enumerable data fields only: values inherited through a prototype never count (hostile or odd objects). */
const own = (v: object): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const k of ['cause', 'power', 'role', 'weapon', 'movement']) if (Object.prototype.hasOwnProperty.call(v, k)) out[k] = (v as Record<string, unknown>)[k];
  return out;
};

export const isCauseId = (v: unknown): v is CauseId => oneOf(CAUSE_IDS, v);
export const isRotPowerId = (v: unknown): v is RotPowerId => oneOf(ROT_POWER_IDS, v);
export const isWeaponStyleId = (v: unknown): v is WeaponStyleId => oneOf(WEAPON_STYLE_IDS, v);
export const isMovementId = (v: unknown): v is MovementId => oneOf(MOVEMENT_IDS, v);

/**
 * A valid build, or null. Every field must be a listed id; a role outside the chosen power's two falls back to that
 * power's default role (a power change never leaves an impossible role behind). Anything else, including unknown
 * extra keys, gives back only the five known fields.
 */
export function normalizeBuild(v: unknown): ZombieBuild | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const b = own(v);
  if (!isCauseId(b.cause) || !isRotPowerId(b.power) || !isWeaponStyleId(b.weapon) || !isMovementId(b.movement)) return null;
  const roles = POWER_ROLES[b.power];
  const role = oneOf(roles, b.role) ? b.role : roles[0];
  return { cause: b.cause, power: b.power, role, weapon: b.weapon, movement: b.movement };
}

/** A partly chosen build in Create-a-Zombie: any subset of the fields, each valid or absent. */
export type BuildDraft = Partial<ZombieBuild>;

export function normalizeDraft(v: unknown): BuildDraft {
  const out: BuildDraft = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const b = own(v);
  if (isCauseId(b.cause)) out.cause = b.cause;
  if (isRotPowerId(b.power)) {
    out.power = b.power;
    out.role = oneOf(POWER_ROLES[b.power], b.role) ? (b.role as RoleId) : POWER_ROLES[b.power][0];
  }
  if (isWeaponStyleId(b.weapon)) out.weapon = b.weapon;
  if (isMovementId(b.movement)) out.movement = b.movement;
  return out;
}

/** How many of the five choices a draft has (the step counter in Create-a-Zombie). */
export const draftSteps = (d: BuildDraft): number => ['cause', 'power', 'role', 'weapon', 'movement'].filter((k) => (d as Record<string, unknown>)[k] !== undefined).length;

// ─────────────────────────────── phase 2: home perks ───────────────────────────────

/**
 * What each cause of death does at home. Every key here is one the home systems already read through the
 * trait multipliers (`mult` → traitMult, `needGain` → positive need changes), so a perk is a real effect,
 * not a label. A zombie with no build gets none of these and its numbers are untouched.
 */
export interface CausePerk {
  /** multiplies traitMult(agent, key) */
  readonly mult?: Readonly<Record<string, number>>;
  /** multiplies positive changes to these needs */
  readonly needGain?: Readonly<Record<string, number>>;
}

export const CAUSE_PERKS: Readonly<Record<CauseId, CausePerk>> = Object.freeze({
  plague: Object.freeze({ mult: Object.freeze({ spoilSick: 0.5 }) }), // eating.ts food poisoning chance
  graveyard: Object.freeze({ mult: Object.freeze({ limbLoss: 0.85 }) }), // decay/limbs.ts loss chance
  swamp: Object.freeze({ needGain: Object.freeze({ hygiene: 1.15 }) }), // washing and every other Odor Control gain
  lab: Object.freeze({ mult: Object.freeze({ fireChance: 0.5 }) }), // cooking.ts kitchen fire chance
  curse: Object.freeze({ needGain: Object.freeze({ social: 1.1 }) }), // every Social gain
});

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * The perk of a COMPLETE build only (the same rule as normalizeBuild, without allocating: this runs on every
 * multiplier lookup). A partial build never reaches the sim through Create-a-Zombie or a load, but state that skips
 * validation must not get a perk the player was told needs all five choices.
 */
const perkOf = (build: unknown): CausePerk | undefined => {
  if (!build || typeof build !== 'object' || Array.isArray(build)) return undefined;
  if (!hasOwn(build, 'cause') || !hasOwn(build, 'power') || !hasOwn(build, 'weapon') || !hasOwn(build, 'movement')) return undefined;
  const b = build as Record<string, unknown>;
  if (!isRotPowerId(b.power) || !isWeaponStyleId(b.weapon) || !isMovementId(b.movement)) return undefined;
  return isCauseId(b.cause) ? CAUSE_PERKS[b.cause] : undefined;
};

/** True when a Create-a-Zombie draft is complete, so the zombie is made with its build and gets its home perk. */
export const homePerkApplies = (draft: unknown): boolean => normalizeBuild(draft) !== null;

const pick = (table: Readonly<Record<string, number>> | undefined, key: string): number => {
  if (!table || !hasOwn(table, key)) return 1;
  const v = table[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 1;
};

/** The cause perk's multiplier for a trait-mult key; exactly 1 with no build. */
export const causePerkMult = (build: unknown, key: string): number => pick(perkOf(build)?.mult, key);

/** The cause perk's multiplier for a positive change to a need; exactly 1 with no build. */
export const causePerkNeedGain = (build: unknown, need: string): number => pick(perkOf(build)?.needGain, need);
