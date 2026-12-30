/**
 * Powers in the ring (docs/ARCADE_FIGHT.md). The six sets are the rot powers of Create-a-Zombie (src/shared/zombieBuild.ts;
 * a test keeps the two lists equal), each with two powers that cost part of the power bar and one that needs it full.
 * Every number is here; the engine knows only these fields, never a power's name.
 */
import { signatureMove, type Signature } from './kit';
import { MOVES, type MoveDef, type MoveId } from './moves';

export const FIGHT_POWERS = ['pestilence', 'bone', 'bog', 'fungal', 'graveCall', 'voltage'] as const;
export type FightPower = (typeof FIGHT_POWERS)[number];
export const isFightPower = (v: unknown): v is FightPower => typeof v === 'string' && (FIGHT_POWERS as readonly string[]).includes(v);

/** Something a power leaves in the ring: it flies (speed > 0) or stays where it appears (speed 0). */
export interface ShotDef {
  /** Where it appears, ahead of the fighter. */
  ahead: number;
  speed: number;
  /** Half its width. */
  radius: number;
  /** Frames before it can hit (a warning on the ground), and frames it lasts after that. */
  arm: number;
  life: number;
}

export interface PowerMove extends MoveDef {
  /** Part of the power bar it costs. */
  cost: number;
  shot?: ShotDef;
  /** Frames of poison / slowness it leaves on whoever it hits. */
  poison?: number;
  slow?: number;
  /** Health it gives its user when it hits, percent of the damage. */
  drain?: number;
  /** Given to its user as it goes off. */
  heal?: number;
  shield?: number;
}

export type PowerSlot = 'first' | 'second' | 'super';
export const POWER_SLOTS: readonly PowerSlot[] = ['first', 'second', 'super'];

const strike = (m: Partial<PowerMove> & Pick<PowerMove, 'cost' | 'startup' | 'damage'>): PowerMove => ({
  active: 4, recovery: 20, reach: 1050, low: 200, high: 1600, hitstun: 24, blockstun: 14, push: 40, lunge: 0, hitstop: 8, rank: 6, ...m,
});
const SUPER = { cost: 1000, rank: 8, hitstop: 18, knockdown: true, blockstun: 20 } as const;

export const POWERS: Readonly<Record<FightPower, Readonly<Record<PowerSlot, PowerMove>>>> = {
  // wears a fighter down from afar
  pestilence: {
    first: strike({ cost: 300, startup: 13, damage: 45, recovery: 18, push: 20, poison: 240, shot: { ahead: 500, speed: 46, radius: 260, arm: 0, life: 110 } }),
    second: strike({ cost: 350, startup: 14, damage: 40, recovery: 20, low: 0, poison: 300, slow: 120, shot: { ahead: 650, speed: 0, radius: 620, arm: 12, life: 100 } }),
    super: strike({ ...SUPER, startup: 20, damage: 170, recovery: 28, hitstun: 34, push: 90, launch: 60, poison: 360, shot: { ahead: 500, speed: 70, radius: 480, arm: 0, life: 90 } }),
  },
  // protects itself, then hits hard up close
  bone: {
    first: strike({ cost: 300, startup: 12, damage: 72, recovery: 20, push: 50, low: 700, high: 1400, shot: { ahead: 500, speed: 105, radius: 170, arm: 0, life: 60 } }),
    second: strike({ cost: 350, startup: 12, damage: 0, active: 2, recovery: 14, shield: 125 }),
    super: strike({ ...SUPER, startup: 18, active: 9, damage: 230, recovery: 32, reach: 1080, low: 300, high: 1900, hitstun: 34, push: 110, lunge: 74, launch: 70 }),
  },
  // holds a fighter in place
  bog: {
    first: strike({ cost: 300, startup: 12, damage: 80, recovery: 17, push: 20, slow: 200, low: 200, high: 1200, shot: { ahead: 500, speed: 64, radius: 220, arm: 0, life: 80 } }),
    second: strike({ cost: 350, startup: 12, damage: 90, recovery: 18, hitstun: 38, push: 0, slow: 150, low: 0, high: 500, shot: { ahead: 1500, speed: 0, radius: 560, arm: 12, life: 40 } }),
    super: strike({ ...SUPER, startup: 22, damage: 200, recovery: 30, hitstun: 34, push: 130, launch: 50, slow: 240, low: 0, high: 1300, shot: { ahead: 400, speed: 84, radius: 420, arm: 0, life: 80 } }),
  },
  // outlasts everyone
  fungal: {
    first: strike({ cost: 300, startup: 9, damage: 85, recovery: 15, push: 80, poison: 180, low: 200, high: 1500, shot: { ahead: 700, speed: 0, radius: 520, arm: 0, life: 18 } }),
    second: strike({ cost: 350, startup: 20, damage: 0, active: 2, recovery: 16, heal: 165 }),
    super: strike({ ...SUPER, startup: 20, damage: 170, recovery: 30, hitstun: 34, push: 100, launch: 90, drain: 50, low: 0, high: 2000, shot: { ahead: 0, speed: 0, radius: 1350, arm: 0, life: 10 } }),
  },
  // takes health from others
  graveCall: {
    first: strike({ cost: 300, startup: 12, damage: 80, recovery: 20, hitstun: 26, push: 0, launch: 60, knockdown: true, low: 0, high: 400, shot: { ahead: 1300, speed: 0, radius: 330, arm: 16, life: 16 } }),
    second: strike({ cost: 350, startup: 12, damage: 95, recovery: 22, reach: 1250, drain: 90 }),
    super: strike({ ...SUPER, startup: 20, damage: 190, recovery: 30, hitstun: 34, push: 60, launch: 80, drain: 35, low: 0, high: 1300, shot: { ahead: 500, speed: 60, radius: 400, arm: 0, life: 100 } }),
  },
  // fast, and always in your face
  voltage: {
    first: strike({ cost: 300, startup: 9, damage: 60, recovery: 21, push: 40, low: 800, high: 1400, shot: { ahead: 500, speed: 150, radius: 190, arm: 0, life: 45 } }),
    second: strike({ cost: 350, startup: 10, damage: 76, active: 12, recovery: 23, reach: 940, lunge: 105, hitstun: 28, push: 60 }),
    super: strike({ ...SUPER, startup: 18, damage: 215, recovery: 32, hitstun: 36, push: 90, launch: 80, low: 0, high: 2600, shot: { ahead: 1500, speed: 0, radius: 760, arm: 14, life: 12 } }),
  },
};

export type AnyMove = MoveId | PowerSlot | 'signature';
/** A power of the set, or the fighter's own special power. */
export const isPowerSlot = (id: AnyMove): id is PowerSlot | 'signature' => id === 'first' || id === 'second' || id === 'super' || id === 'signature';
/** The numbers of a move for a fighter with this power set and this special power. */
export function moveOf(power: FightPower, id: AnyMove, signature: Signature | null = null): MoveDef & Partial<PowerMove> {
  if (id === 'signature') return signatureMove(signature ?? 'bolt-plain-even');
  return isPowerSlot(id) ? POWERS[power][id] : MOVES[id];
}

// ───────────── power-ups that drop into the ring ─────────────

export const ITEM_KINDS = ['snack', 'fury', 'lid', 'jolt'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const ITEMS = {
  /** First drop, and frames between drops. */
  first: 60 * 9,
  every: 60 * 13,
  /** Frames it falls (cannot be taken yet) and frames it then waits. */
  fall: 45,
  stay: 60 * 8,
  /** How far from the middle a pair lands; both are the same kind, one on each side. */
  pairX: 2300,
  reach: 420,
  snackHeal: 130,
  furyFrames: 60 * 6,
  /** Extra damage while furious, percent. */
  furyDamage: 30,
  lidShield: 130,
  joltMeter: 400,
} as const;

// ───────────── stat points earned by fighting ─────────────

export const STATS = ['might', 'grit', 'spirit'] as const;
export type Stat = (typeof STATS)[number];
export type StatPoints = Record<Stat, number>;
export const STAT_MAX = 10;
/** Per point: might = damage, grit = health, spirit = how fast the power bar fills. Never more than 20% (spirit 30%). */
export const STAT_STEP: Readonly<Record<Stat, number>> = { might: 2, grit: 2, spirit: 3 };
export function cleanStats(v: unknown): StatPoints {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const n = (k: Stat): number => {
    const x = Object.prototype.hasOwnProperty.call(o, k) ? o[k] : 0;
    return typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(STAT_MAX, Math.trunc(x))) : 0;
  };
  return { might: n('might'), grit: n('grit'), spirit: n('spirit') };
}

export const EFFECTS = {
  /** Poison takes this much every `poisonEvery` frames, and never the last of a fighter's health. */
  poisonDamage: 3,
  poisonEvery: 20,
  /** Walking speed while slowed, percent. */
  slowWalk: 55,
  startMeter: 300,
} as const;
