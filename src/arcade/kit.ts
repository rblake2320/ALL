/**
 * Who a fighter is beyond its power set (docs/ARCADE_FIGHT.md): a class with abilities that open by level, and one
 * special power of its own. Both are picked from fixed lists. A creator never gives a number: shape, effect and tempo are words,
 * and the strength of every combination is worked out here, so nothing a player builds can be stronger than the game
 * allows. A test fights every combination.
 */
import type { PowerMove } from './powers';

/** The roles of Create-a-Zombie (src/shared/zombieBuild.ts; a test keeps the two lists equal). */
export const CLASSES = ['bruiser', 'wall', 'wrangler', 'mender'] as const;
export type FightClass = (typeof CLASSES)[number];
/** Player levels at which a class ability opens. */
export const ABILITY_LEVELS = [3, 8, 14] as const;
export const abilitiesAt = (level: number): number => ABILITY_LEVELS.filter((l) => level >= l).length;

/** The most a fighter can be ahead through anything earned or chosen, percent. The engine cuts off whatever is above. */
export const LIMITS = { damage: 20, health: 20, meter: 30 } as const;

export const CLASS_NUMBERS = {
  /** Bruiser: heavy blows, then while in trouble, then fury after the special power. */
  heavy: 8,
  cornered: 12,
  corneredAt: 30,
  furyFrames: 150,
  /** Wall: a shield at the bell, no loss through the guard, then a shield once a round when low. */
  bellShield: 30,
  digIn: 45,
  digInAt: 30,
  /** Wrangler: throws that slow, longer slowness, a cheaper special power. */
  throwSlow: 150,
  slow: 40,
  discount: 120,
  /** Mender: shorter poison, more from every healing, then healing once a round when low. */
  poison: 50,
  healing: 20,
  notYet: 60,
  notYetAt: 25,
} as const;

export const SHAPES = ['bolt', 'wave', 'trap', 'burst', 'rush', 'grasp'] as const;
export const EFFECT_WORDS = ['plain', 'poison', 'slow', 'drain', 'launch'] as const;
export const TEMPOS = ['quick', 'even', 'heavy'] as const;
export type Shape = (typeof SHAPES)[number];
export type EffectWord = (typeof EFFECT_WORDS)[number];
export type Tempo = (typeof TEMPOS)[number];
/** `shape-effect-tempo`: the whole definition, short enough to store and to send. */
export type Signature = `${Shape}-${EffectWord}-${Tempo}`;

export const SIGNATURES: readonly Signature[] = SHAPES.flatMap((s) => EFFECT_WORDS.flatMap((e) => TEMPOS.map((t): Signature => `${s}-${e}-${t}`)));
const KNOWN: ReadonlySet<string> = new Set(SIGNATURES);
export const isSignature = (v: unknown): v is Signature => typeof v === 'string' && KNOWN.has(v);
export const signatureParts = (s: Signature): { shape: Shape; effect: EffectWord; tempo: Tempo } => {
  const [shape, effect, tempo] = s.split('-') as [Shape, EffectWord, Tempo];
  return { shape, effect, tempo };
};

export const SIGNATURE_COST = 400;
const BASE = { cost: SIGNATURE_COST, active: 4, recovery: 21, reach: 1050, low: 200, high: 1600, hitstun: 25, blockstun: 14, push: 40, lunge: 0, hitstop: 9, rank: 6 };
/** Damage before effect and tempo, and how the shape reaches the other fighter. */
const SHAPE: Readonly<Record<Shape, Partial<PowerMove> & { damage: number; startup: number }>> = {
  bolt: { damage: 83, startup: 12, low: 700, high: 1450, shot: { ahead: 500, speed: 112, radius: 180, arm: 0, life: 58 } },
  wave: { damage: 91, startup: 14, low: 0, high: 700, shot: { ahead: 500, speed: 66, radius: 260, arm: 0, life: 76 } },
  trap: { damage: 94, startup: 12, low: 0, high: 600, hitstun: 32, push: 0, shot: { ahead: 1400, speed: 0, radius: 480, arm: 14, life: 40 } },
  burst: { damage: 114, startup: 7, low: 100, high: 1700, push: 80, shot: { ahead: 500, speed: 0, radius: 700, arm: 0, life: 14 } },
  rush: { damage: 91, startup: 11, active: 11, recovery: 23, reach: 950, lunge: 98, push: 60 },
  grasp: { damage: 126, startup: 9, reach: 1200, recovery: 22 },
};
/** An effect is paid for with damage. */
const EFFECT: Readonly<Record<EffectWord, { damage: number; add: Partial<PowerMove> }>> = {
  plain: { damage: 112, add: {} },
  poison: { damage: 82, add: { poison: 220 } },
  slow: { damage: 94, add: { slow: 180 } },
  drain: { damage: 76, add: { drain: 60 } },
  launch: { damage: 122, add: { launch: 72, knockdown: true } },
};
/** Faster out means less damage. */
const TEMPO: Readonly<Record<Tempo, { damage: number; startup: number; recovery: number }>> = {
  quick: { damage: 80, startup: -3, recovery: -3 },
  even: { damage: 100, startup: 0, recovery: 0 },
  heavy: { damage: 130, startup: 4, recovery: 2 },
};
function build(s: Signature): PowerMove {
  const { shape, effect, tempo } = signatureParts(s);
  const [a, e, t] = [SHAPE[shape], EFFECT[effect], TEMPO[tempo]];
  const recovery = (a.recovery ?? BASE.recovery) + t.recovery;
  return Object.freeze({ ...BASE, ...a, ...e.add, damage: Math.trunc((a.damage * e.damage * t.damage) / 10000), startup: a.startup + t.startup, recovery });
}
const MOVES_BY_SIGNATURE: Readonly<Record<string, PowerMove>> = Object.freeze(Object.fromEntries(SIGNATURES.map((s) => [s, build(s)])));
export const signatureMove = (s: Signature): PowerMove => MOVES_BY_SIGNATURE[s];

/** One special power each: no two of the game's own bodies share one (a test says so). */
export const BODY_SIGNATURES: Readonly<Record<string, Signature>> = {
  classic: 'bolt-plain-even', walker: 'grasp-plain-even', cone: 'rush-plain-heavy', hardhat: 'trap-plain-heavy', runner: 'rush-plain-quick', thief: 'grasp-drain-quick',
  gold: 'burst-plain-even', bride: 'grasp-drain-heavy', nurse: 'bolt-poison-quick', granny: 'grasp-launch-even', screamer: 'burst-launch-quick', clown: 'trap-launch-even',
  shield: 'rush-launch-even', sneezer: 'burst-poison-even', boss: 'wave-plain-heavy', strongman: 'grasp-launch-heavy', ringmaster: 'wave-slow-even', fortune: 'trap-drain-even',
  mascot: 'rush-slow-heavy', crimson: 'wave-drain-heavy', civilian: 'grasp-slow-even', business: 'bolt-slow-even', gamer: 'bolt-plain-quick', jogger: 'rush-poison-quick',
  pizza: 'bolt-launch-heavy', streamer: 'burst-slow-quick', tourist: 'wave-slow-quick', patient: 'burst-poison-heavy', waitress: 'bolt-launch-even', sexton: 'trap-plain-even',
  fisherman: 'grasp-slow-heavy', lowside: 'rush-drain-even',
  slab: 'burst-slow-heavy', gnash: 'rush-drain-quick', maw: 'grasp-poison-quick', oldkeys: 'trap-slow-heavy',
};

/** What a fight is told about a fighter. Any other field, and every number, is ignored. */
export interface Kit {
  cls: FightClass | null;
  /** How many abilities of the class are open, 0 to 3. */
  open: number;
  signature: Signature | null;
}
/** Anything to a legal kit. This is the one gate: a kit from storage, a creator or another machine goes through it. */
export function cleanKit(v: unknown): Kit {
  const own = (k: string): unknown => (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, k) ? (v as Record<string, unknown>)[k] : undefined);
  const [cls, open, signature] = [own('cls'), own('open'), own('signature')];
  return {
    cls: typeof cls === 'string' && (CLASSES as readonly string[]).includes(cls) ? (cls as FightClass) : null,
    open: typeof open === 'number' && Number.isFinite(open) ? Math.max(0, Math.min(ABILITY_LEVELS.length, Math.trunc(open))) : 0,
    signature: isSignature(signature) ? signature : null,
  };
}
