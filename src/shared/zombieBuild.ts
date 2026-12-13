/**
 * The zombie BUILD chosen in Create-a-Zombie: the DCUO-style part of a character (docs/CHARACTER_BUILD.md).
 *
 * The lists are the owner-approved ones of docs/contract-requests/zombie-build-system.md §3 (decided 2026-11-12):
 * five causes of death, six rot powers with two roles each, eight weapon styles, five movement modes. Mechanics and
 * structure follow the reference game; every name and every effect here is our own.
 *
 * PURE. A build is stored on the agent (AgentState.build) and in Create-a-Zombie (NewMemberSpec.build). Phase 1
 * stores and shows the build; the home perks, life abilities and Frontier fight use of each choice arrive in later
 * phases and are labelled as such in the UI (CHARACTER_BUILD.md §4), never presented as active.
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
