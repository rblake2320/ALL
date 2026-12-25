/**
 * Arcade Fight poses: what a fighter's body does for each engine state, as plain numbers (no three.js). Every body in
 * the game shares one skeleton, so one table fits them all; fightRig.ts turns the numbers into bone rotations.
 *
 * Space: the character's own, x = its left, y = up, z = forward. Hands are given from their shoulder in arm lengths and
 * feet from the floor under the fighter in leg lengths, so short and tall bodies strike the same pose. Every pose is
 * written with the left side leading; a fighter facing the other way is drawn mirrored (mirrorPose). The poses are only
 * the marks a move passes through: motion.ts gives every joint its own weight on the way there.
 */
import type { Fighter } from '../../arcade/engine';
import { RULES, type MoveId } from '../../arcade/moves';
import { signatureParts, type Shape } from '../../arcade/kit';
import { isPowerSlot, moveOf, type AnyMove, type FightPower, type PowerSlot } from '../../arcade/powers';

export const P = {
  hipY: 0, hipX: 1, hipZ: 2, pitch: 3, yaw: 4, roll: 5, headPitch: 6, headYaw: 7, headRoll: 8,
  handL: 9, handR: 12, footL: 15, footR: 18, toeL: 21, toeR: 22, tumble: 23, lift: 24,
  hipYaw: 25, hipRoll: 26, elbowL: 27, elbowR: 28, spin: 29,
} as const;
export const POSE_SIZE = 30;
export type Pose = Float32Array;

type V3 = readonly [number, number, number];
interface PoseSpec {
  hip?: V3; // y (1 = standing height), x, z in leg lengths
  body?: V3; // pitch (+ = forward), yaw (+ = towards its left), roll, degrees
  head?: V3;
  handL?: V3;
  handR?: V3;
  footL?: V3;
  footR?: V3;
  toes?: readonly [number, number];
  /** Whole body turned about the hips (-90 = flat on its back), and lifted (leg lengths). */
  tumble?: number;
  lift?: number;
  /** Hips turned further than the chest (yaw, roll), degrees: what winds a blow up. */
  hips?: readonly [number, number];
  /** Elbows out to the side, degrees (0 = hanging down, 90 = level with the shoulder). */
  elbows?: readonly [number, number];
  /** Whole body turned about its own axis, degrees. A full turn ends where it began. */
  spin?: number;
}

const GUARD: Required<PoseSpec> = {
  hip: [0.86, 0, 0], body: [12, -34, 0], head: [-4, 28, 0], handL: [-0.12, 0.04, 0.6], handR: [0.2, 0.02, 0.42],
  footL: [0.06, 0, 0.36], footR: [-0.12, 0.02, -0.4], toes: [0, 22], tumble: 0, lift: 0, hips: [-8, 0], elbows: [0, 0], spin: 0,
};

function pose(s: PoseSpec, base: Required<PoseSpec> = GUARD): Pose {
  const m = { ...base, ...s };
  return Float32Array.from([...m.hip, ...m.body, ...m.head, ...m.handL, ...m.handR, ...m.footL, ...m.footR, ...m.toes, m.tumble, m.lift, ...m.hips, ...m.elbows, m.spin]);
}

/** How each power's fighter stands and moves between blows, so no two look like the same doll. */
export interface FightStyle {
  stance: Pose;
  /** Beats per second, and how far hips, trunk and hands travel on them. */
  tempo: number;
  bounce: number;
  sway: number;
  hands: number;
}
export const STYLES: Readonly<Record<FightPower, FightStyle>> = {
  // hunched, claws loose, never still
  pestilence: { stance: pose({ hip: [0.76, 0, 0], body: [30, -26, 0], head: [-26, 24, 0], handL: [0.22, -0.22, 0.66], handR: [-0.12, -0.12, 0.5], footL: [0.12, 0, 0.4], footR: [-0.16, 0.02, -0.4], elbows: [44, 48] }), tempo: 1.7, bounce: 0.08, sway: 1.5, hands: 0.13 },
  // a boxer
  bone: { stance: pose({}), tempo: 2, bounce: 0.11, sway: 1, hands: 0.1 },
  // wide and heavy, rocking from foot to foot
  bog: { stance: pose({ hip: [0.72, 0, 0], body: [20, -14, 0], head: [-12, 12, 0], handL: [0.3, -0.12, 0.62], handR: [-0.28, -0.12, 0.56], footL: [0.3, 0, 0.36], footR: [-0.32, 0, -0.34], toes: [0, 8], elbows: [36, 36] }), tempo: 1.1, bounce: 0.09, sway: 2.2, hands: 0.06 },
  // drunken: always about to fall, never does
  fungal: { stance: pose({ hip: [0.82, 0.04, 0], body: [4, -30, 6], head: [-2, 26, -10], handL: [0.02, -0.08, 0.66], handR: [0.1, 0.24, 0.36], footL: [0.02, 0, 0.32], footR: [-0.2, 0.02, -0.34], elbows: [20, 60] }), tempo: 1, bounce: 0.07, sway: 3.4, hands: 0.14 },
  // tall and slow, one hand reaching out in front
  graveCall: { stance: pose({ hip: [0.92, 0, -0.04], body: [2, -44, 0], head: [4, 40, 0], handL: [0, 0.12, 0.84], handR: [-0.24, 0.5, 0.26], footL: [0.02, 0, 0.36], footR: [-0.1, 0.02, -0.34], elbows: [14, 70] }), tempo: 0.8, bounce: 0.05, sway: 1.4, hands: 0.12 },
  // on its toes, front hand hanging low
  voltage: { stance: pose({ hip: [0.9, 0, 0], body: [8, -48, 0], head: [-4, 42, 0], handL: [0.12, -0.42, 0.56], handR: [0.16, 0.08, 0.36], footL: [0.02, 0.03, 0.3], footR: [-0.08, 0.05, -0.32], toes: [12, 32] }), tempo: 2.7, bounce: 0.12, sway: 1, hands: 0.08 },
};
export const STANCE = STYLES.bone.stance;

const BLOCK = pose({ hip: [0.78, 0, -0.1], body: [16, -10, 0], head: [18, 6, 0], handL: [-0.26, 0.4, 0.36], handR: [0.3, 0.34, 0.38], elbows: [-8, -8], hips: [-14, 0] });
const DUCK = pose({ hip: [0.46, 0, -0.04], body: [36, -24, 0], head: [-28, 20, 0], handL: [-0.1, 0.16, 0.5], handR: [0.22, 0.14, 0.4], footL: [0.16, 0, 0.38], footR: [-0.2, 0.04, -0.36], toes: [0, 42] });
const DUCK_BLOCK = pose({ hip: [0.46, 0, -0.08], body: [30, -10, 0], head: [8, 8, 0], handL: [-0.28, 0.42, 0.36], handR: [0.32, 0.36, 0.38], footL: [0.16, 0, 0.38], footR: [-0.2, 0.04, -0.36], toes: [0, 42] });
const JUMP_UP = pose({ hip: [1.02, 0, 0.04], body: [-24, -24, 0], head: [-26, 18, 0], handL: [0.26, 1.02, 0.28], handR: [-0.4, 0.86, 0.06], footL: [0.04, 0.42, 0.24], footR: [-0.06, -0.04, -0.46], toes: [30, 66], elbows: [30, 40] });
const JUMP_TOP = pose({ hip: [0.9, 0, -0.06], body: [50, -8, 0], head: [-34, 6, 0], handL: [0.3, -0.42, 0.56], handR: [-0.32, -0.46, 0.44], footL: [0.12, 0.74, 0.36], footR: [-0.12, 0.62, 0.1], toes: [10, 30], elbows: [30, 30] });
const JUMP_LAND = pose({ hip: [1, 0, 0], body: [4, -30, 0], head: [12, 20, 0], handL: [0.86, 0.62, 0.16], handR: [-0.84, 0.66, 0.02], footL: [0.12, 0.04, 0.42], footR: [-0.14, 0.02, -0.26], toes: [-10, 30], elbows: [80, 80] });

// hurt: where the blow throws the body, then the stagger it recovers from
const HEAD_BACK = pose({ hip: [0.86, 0, -0.26], body: [-30, 14, 8], head: [-44, -20, 12], handL: [0.62, -0.05, 0.5], handR: [-0.6, -0.2, 0.36], footL: [0.06, 0.1, 0.44], footR: [-0.14, 0, -0.5], toes: [-20, 8], hips: [16, 0], elbows: [40, 40] });
const HEAD_SIDE = pose({ hip: [0.78, 0.08, -0.16], body: [16, 62, 22], head: [6, 44, 26], handL: [0.4, -0.5, 0.2], handR: [0.1, 0, 0.6], footL: [0.1, 0, 0.3], footR: [-0.2, 0.05, -0.34], toes: [0, 40], hips: [24, 8], elbows: [30, 60] });
const GUT = pose({ hip: [0.76, 0, -0.38], body: [62, -8, 0], head: [26, 6, 0], handL: [0.14, -0.3, 0.72], handR: [-0.14, -0.34, 0.66], footL: [0.08, 0, 0.26], footR: [-0.12, 0.04, -0.46], toes: [0, 24], elbows: [30, 30] });
const ARCHED = pose({ hip: [1, 0, -0.1], body: [-42, 0, 0], head: [-46, 0, 6], handL: [0.7, 0.3, -0.2], handR: [-0.7, 0.2, -0.24], footL: [0.06, 0.04, 0.2], footR: [-0.1, 0.02, -0.2], toes: [36, 44], elbows: [70, 70] });
const REEL = pose({ hip: [0.74, 0.06, -0.3], body: [26, -44, -12], head: [18, 24, -14], handL: [0.3, -0.62, 0.42], handR: [-0.5, -0.5, 0.2], footL: [0.12, 0, 0.18], footR: [-0.2, 0, -0.6], toes: [0, 26], elbows: [20, 40] });
const LEGS_OUT = pose({ hip: [0.86, 0, 0], body: [24, 0, 18], head: [-16, 0, 10], handL: [0.85, 0.42, 0.2], handR: [-0.85, 0.3, 0.1], footL: [0.1, 0.5, 0.74], footR: [-0.1, 0.32, 0.6], tumble: -36, elbows: [80, 80] });
const FLYING = pose({ hip: [0.96, 0, 0], body: [-16, 0, 0], head: [-26, 0, 0], handL: [0.66, 0.5, 0.42], handR: [-0.7, 0.36, 0.5], footL: [0.14, 0.4, 0.62], footR: [-0.16, 0.18, 0.4], toes: [34, 20], tumble: -58, elbows: [70, 70] });
const LYING = pose({ hip: [0.98, 0, 0], body: [-3, 0, 0], head: [-6, 30, 0], handL: [0.86, 0.14, -0.06], handR: [-0.72, 0.52, -0.06], footL: [0.2, 0.3, 0.44], footR: [-0.16, 0.02, 0.06], toes: [30, 40], tumble: -90, lift: -0.72, elbows: [80, 80], hips: [0, 0] });
const SIT = pose({ hip: [0.34, 0, -0.2], body: [20, 34, 8], head: [6, -14, 0], handL: [0.2, -0.2, 0.6], handR: [-0.6, -0.72, -0.3], footL: [0.16, 0, 0.62], footR: [-0.2, 0, 0.1], toes: [0, 0], tumble: -16, lift: -0.06, elbows: [20, 10] });
const KNEEL = pose({ hip: [0.52, 0, -0.06], body: [50, -10, 0], head: [-14, 0, 0], handL: [0.1, -0.7, 0.5], handR: [-0.1, -0.8, 0.4], footL: [0.12, 0, 0.36], footR: [-0.14, 0.02, -0.46], toes: [0, 50] });

/** The marks of one blow: wound up, landed, carried through, and on heavy ones how it is brought back. */
interface Strike {
  wind: Pose;
  hit: Pose;
  over: Pose;
  back?: Pose;
  /** Which end of the body draws the arc in the air. */
  limb: Limb;
}
export type Limb = 'handL' | 'handR' | 'footR' | 'none';
const STRIKES: Readonly<Record<MoveId | 'slam', Strike>> = {
  jab: {
    limb: 'handL',
    wind: pose({ hip: [0.8, 0, -0.1], body: [10, -14, 0], head: [-2, 10, 0], handL: [-0.02, -0.08, 0.2], hips: [6, 0] }),
    hit: pose({ hip: [0.8, 0, 0.26], body: [18, -72, -4], head: [-10, 62, 0], handL: [-0.02, 0.04, 1.02], handR: [0.26, 0.14, 0.3], footL: [0.06, 0, 0.66], footR: [-0.12, 0.05, -0.34], toes: [0, 42], hips: [-26, 0], elbows: [40, 0] }),
    over: pose({ hip: [0.79, 0, 0.3], body: [22, -78, -6], head: [-12, 66, 0], handL: [-0.14, -0.04, 0.9], handR: [0.26, 0.16, 0.3], footL: [0.06, 0, 0.66], footR: [-0.12, 0.05, -0.3], toes: [0, 46], hips: [-28, 0], elbows: [50, 0] }),
  },
  cross: {
    limb: 'handR',
    wind: pose({ hip: [0.76, 0, -0.12], body: [10, -64, 6], head: [-2, 54, 0], handL: [-0.1, 0.1, 0.62], handR: [-0.1, -0.02, 0.06], hips: [-22, 0], elbows: [0, 40] }),
    hit: pose({ hip: [0.78, 0, 0.34], body: [24, 56, 6], head: [-14, -46, 0], handL: [-0.22, 0.06, 0.24], handR: [0.04, 0.04, 1.02], footL: [0.06, 0, 0.62], footR: [-0.1, 0.09, -0.26], toes: [0, 58], hips: [34, 0], elbows: [0, 50] }),
    over: pose({ hip: [0.74, 0, 0.42], body: [34, 74, 10], head: [-20, -58, 0], handL: [-0.24, 0, 0.18], handR: [0.32, -0.16, 0.92], footL: [0.06, 0, 0.62], footR: [-0.1, 0.12, -0.18], toes: [0, 66], hips: [40, 0], elbows: [0, 70] }),
  },
  hook: {
    limb: 'handL',
    wind: pose({ hip: [0.7, 0.1, -0.02], body: [14, 46, 14], head: [-6, -28, -8], handL: [0.74, -0.14, 0.02], handR: [0.2, 0.12, 0.34], footL: [0.08, 0, 0.34], hips: [24, 6], elbows: [60, 0] }),
    hit: pose({ hip: [0.84, -0.04, 0.24], body: [10, -86, -14], head: [-6, 70, 6], handL: [-0.3, 0.12, 0.94], handR: [0.28, 0.16, 0.28], footL: [0.06, 0.05, 0.54], footR: [-0.12, 0, -0.32], toes: [46, 6], hips: [-46, -4], elbows: [96, 0] }),
    over: pose({ hip: [0.76, -0.1, 0.28], body: [22, -128, -20], head: [-4, 96, 8], handL: [-0.78, 0, 0.5], handR: [0.2, 0.04, 0.3], footL: [0.06, 0.08, 0.5], footR: [-0.14, 0, -0.32], toes: [58, 0], hips: [-60, -6], elbows: [90, 10] }),
  },
  kick: {
    limb: 'footR',
    wind: pose({ hip: [0.94, 0, 0.04], body: [10, -52, 8], head: [-6, 44, 0], handL: [0.06, 0.2, 0.6], handR: [0.1, 0.2, 0.3], footL: [0.04, 0, 0.12], footR: [-0.3, 0.58, 0.06], toes: [0, 40], hips: [-30, 14], elbows: [30, 40] }),
    hit: pose({ hip: [0.98, 0, 0.26], body: [-38, 58, 10], head: [26, -40, 0], handL: [0.6, 0.1, 0.36], handR: [-0.62, -0.5, -0.24], footL: [0.02, 0.05, 0.08], footR: [0, 0.94, 1.16], toes: [22, -50], hips: [52, -16], elbows: [50, 30] }),
    over: pose({ hip: [0.94, 0, 0.3], body: [-20, 84, 16], head: [14, -58, 0], handL: [0.3, -0.1, 0.5], handR: [-0.7, -0.3, -0.4], footL: [0.02, 0.05, 0.08], footR: [0.62, 0.8, 0.86], toes: [26, -40], hips: [74, -14], elbows: [40, 50] }),
    back: pose({ hip: [0.86, 0, 0.16], body: [18, 20, 0], head: [-10, -10, 0], handL: [0, 0.2, 0.5], handR: [-0.1, 0.1, 0.4], footL: [0.06, 0, 0.14], footR: [0, 0.44, 0.4], toes: [0, 30], hips: [16, 6], elbows: [20, 20] }),
  },
  sweep: {
    limb: 'footR',
    wind: pose({ hip: [0.42, 0, -0.04], body: [40, -60, 0], head: [-26, 46, 0], handL: [0.3, -0.6, 0.5], handR: [-0.3, -0.4, 0.2], footL: [0.12, 0, 0.2], footR: [-0.72, 0.04, -0.3], toes: [20, 0], hips: [-26, 0], spin: -36 }),
    hit: pose({ hip: [0.36, 0, 0.06], body: [30, 20, -16], head: [-16, -10, 0], handL: [0.6, -0.56, 0], handR: [-0.7, -0.4, -0.2], footL: [0.12, 0.04, 0.06], footR: [0.04, 0.05, 1.24], toes: [36, -56], hips: [30, 0], elbows: [20, 40], spin: 24 }),
    over: pose({ hip: [0.42, 0, 0.04], body: [30, 30, -10], head: [-16, -10, 0], handL: [0.5, -0.4, 0.1], handR: [-0.6, -0.3, 0], footL: [0.12, 0.04, 0.06], footR: [-0.1, 0.05, 1], toes: [30, -30], hips: [30, 0], elbows: [30, 40], spin: 230 }),
    back: pose({ hip: [0.6, 0, 0], body: [34, -20, 0], head: [-20, 20, 0], footL: [0.12, 0, 0.3], footR: [-0.2, 0.02, -0.2], toes: [0, 30], spin: 345 }),
  },
  heavy: {
    limb: 'handR',
    wind: pose({ hip: [1, 0, -0.16], body: [-40, -20, 0], head: [22, 14, 0], handL: [-0.24, 0.84, -0.34], handR: [0.3, 0.84, -0.4], footL: [0.06, 0.34, 0.36], footR: [-0.1, 0.06, -0.24], toes: [-10, 34], hips: [-12, 0], elbows: [70, 70], lift: 0.14 }),
    hit: pose({ hip: [0.66, 0, 0.42], body: [56, 6, 0], head: [-36, -4, 0], handL: [-0.24, -0.12, 0.98], handR: [0.26, -0.1, 0.98], footL: [0.08, 0, 0.84], footR: [-0.12, 0.08, -0.4], toes: [0, 60], hips: [14, 0], elbows: [30, 30] }),
    over: pose({ hip: [0.54, 0, 0.46], body: [78, 10, 0], head: [-44, -4, 0], handL: [-0.2, -0.78, 0.6], handR: [0.24, -0.78, 0.58], footL: [0.08, 0, 0.84], footR: [-0.12, 0.16, -0.44], toes: [0, 72], hips: [18, 0], elbows: [20, 20] }),
    back: pose({ hip: [0.7, 0, 0.2], body: [40, -20, 6], head: [-20, 14, 0], handL: [0.1, -0.3, 0.6], handR: [0, -0.4, 0.4], footL: [0.08, 0, 0.56], footR: [-0.12, 0, -0.4], toes: [0, 40], elbows: [20, 20] }),
  },
  uppercut: {
    limb: 'handR',
    wind: pose({ hip: [0.42, -0.06, -0.02], body: [40, -62, -10], head: [-18, 48, 0], handL: [-0.1, 0.2, 0.46], handR: [-0.2, -0.86, -0.06], footL: [0.12, 0, 0.36], footR: [-0.14, 0.03, -0.3], toes: [0, 40], hips: [-26, 0], elbows: [0, 20] }),
    hit: pose({ hip: [1.03, 0, 0.2], body: [-24, 60, 6], head: [-16, -44, 0], handL: [0.3, -0.5, 0], handR: [0.12, 0.96, 0.34], footL: [0.04, 0.06, 0.26], footR: [-0.08, 0.14, -0.22], toes: [36, 62], hips: [40, 0], elbows: [20, 30], lift: 0.16 }),
    over: pose({ hip: [1.02, 0, 0.16], body: [-32, 104, 10], head: [-26, -60, 0], handL: [0.4, -0.6, -0.1], handR: [0.3, 1, 0], footL: [0.06, 0.2, 0.2], footR: [-0.1, 0.42, 0.06], toes: [44, 60], hips: [54, 0], elbows: [30, 40], lift: 0.4 }),
    back: pose({ hip: [0.66, 0, 0.06], body: [34, 20, 0], head: [-16, -8, 0], handL: [0.4, 0, 0.4], handR: [-0.3, 0.2, 0.4], footL: [0.1, 0, 0.36], footR: [-0.14, 0, -0.34], toes: [0, 30], elbows: [40, 40] }),
  },
  airKick: {
    limb: 'footR',
    wind: pose({ hip: [0.96, 0, 0], body: [24, -30, 0], head: [-14, 24, 0], handL: [0.1, 0.3, 0.5], handR: [-0.2, 0.3, 0.3], footL: [0.04, 0.5, 0.2], footR: [0, 0.6, 0.2], toes: [30, 10], elbows: [40, 40] }),
    hit: pose({ hip: [1, 0, 0.14], body: [-34, 44, 8], head: [26, -30, 0], handL: [0.5, 0.36, 0.4], handR: [-0.7, 0.1, -0.4], footL: [0.04, 0.6, -0.02], footR: [0.02, 0.3, 1.12], toes: [50, -40], hips: [30, -10], elbows: [60, 50] }),
    over: pose({ hip: [1, 0, 0.16], body: [-28, 50, 10], head: [22, -34, 0], handL: [0.6, 0.3, 0.3], handR: [-0.76, 0.2, -0.3], footL: [0.04, 0.56, -0.06], footR: [0.04, 0.24, 1.1], toes: [50, -40], hips: [36, -10], elbows: [60, 60] }),
  },
  grab: {
    limb: 'none',
    wind: pose({ hip: [0.74, 0, -0.1], body: [12, 0, 0], head: [-8, 0, 0], handL: [0.8, 0.12, 0.3], handR: [-0.8, 0.12, 0.3], hips: [0, 0], elbows: [60, 60] }),
    hit: pose({ hip: [0.76, 0, 0.36], body: [34, 0, 0], head: [-24, 0, 0], handL: [-0.1, 0.1, 0.98], handR: [0.1, 0.06, 0.98], footL: [0.08, 0, 0.72], footR: [-0.12, 0.08, -0.34], toes: [0, 50], hips: [0, 0], elbows: [50, 50] }),
    over: pose({ hip: [0.7, 0, 0.4], body: [44, 0, 0], head: [-28, 0, 0], handL: [-0.32, -0.02, 0.8], handR: [0.32, -0.06, 0.8], footL: [0.08, 0, 0.72], footR: [-0.12, 0.1, -0.34], toes: [0, 54], hips: [0, 0], elbows: [60, 60] }),
  },
  slam: {
    limb: 'handR',
    wind: pose({ hip: [0.5, 0, -0.26], body: [44, -76, 0], head: [-26, 64, 0], handL: [0, 0, 0.6], handR: [-0.3, -0.2, -0.76], footL: [0.12, 0, 0.44], footR: [-0.16, 0.04, -0.52], toes: [0, 44], hips: [-30, 0], elbows: [20, 50] }),
    hit: pose({ hip: [0.78, 0, 0.5], body: [46, 50, 0], head: [-36, -40, 0], handL: [0.2, -0.3, -0.3], handR: [0.04, 0.2, 1.02], footL: [0.08, 0, 0.94], footR: [-0.1, 0.3, -0.7], toes: [0, 76], hips: [30, 0], elbows: [30, 60] }),
    over: pose({ hip: [0.6, 0, 0.56], body: [74, 80, 6], head: [-40, -56, 0], handL: [0.3, 0.1, -0.6], handR: [0.4, -0.6, 0.76], footL: [0.08, 0, 0.94], footR: [-0.1, 0.36, -0.6], toes: [0, 80], hips: [40, 0], elbows: [50, 50] }),
    back: pose({ hip: [0.6, 0, 0.3], body: [44, 0, 0], head: [-24, 0, 0], footL: [0.08, 0, 0.6], footR: [-0.12, 0, -0.4], toes: [0, 44] }),
  },
};

/** Every power set has three casts of its own (docs/ARCADE_FIGHT.md): nothing here is shared between two sets. */
const CASTS: Readonly<Record<FightPower, Readonly<Record<PowerSlot, Strike>>>> = {
  pestilence: {
    // breathes in deep, then coughs the swarm out with the whole body
    first: {
      limb: 'none',
      wind: pose({ hip: [0.92, 0, -0.2], body: [-34, -10, 0], head: [-30, 6, 0], handL: [0.5, 0, -0.2], handR: [-0.5, 0, -0.24], hips: [0, 0], elbows: [60, 60] }),
      hit: pose({ hip: [0.7, 0, 0.26], body: [56, -4, 0], head: [-46, 2, 0], handL: [0.6, 0.1, -0.44], handR: [-0.6, 0.1, -0.48], footL: [0.1, 0, 0.62], footR: [-0.14, 0.06, -0.4], toes: [0, 46], hips: [0, 0], elbows: [40, 40] }),
      over: pose({ hip: [0.64, 0, 0.3], body: [70, 10, 8], head: [-50, -10, -6], handL: [0.7, 0.3, -0.5], handR: [-0.7, 0.3, -0.5], footL: [0.1, 0, 0.62], footR: [-0.14, 0.1, -0.4], toes: [0, 54], hips: [0, 0], elbows: [50, 50] }),
    },
    // claws scoop the sickness up out of the floor
    second: {
      limb: 'handR',
      wind: pose({ hip: [0.44, 0, 0], body: [66, -20, 0], head: [-40, 16, 0], handL: [0.3, -0.86, 0.3], handR: [-0.2, -0.86, 0], footL: [0.2, 0, 0.4], footR: [-0.22, 0, -0.4], toes: [0, 40], elbows: [30, 30] }),
      hit: pose({ hip: [0.86, 0, 0.18], body: [0, 24, 0], head: [-14, -16, 0], handL: [0.4, 0.4, 0.8], handR: [-0.24, 0.5, 0.82], footL: [0.12, 0, 0.5], footR: [-0.16, 0.05, -0.34], toes: [0, 36], hips: [14, 0], elbows: [60, 60] }),
      over: pose({ hip: [0.94, 0, 0.14], body: [-18, 30, 0], head: [-24, -20, 0], handL: [0.66, 0.74, 0.3], handR: [-0.6, 0.8, 0.3], footL: [0.12, 0, 0.5], footR: [-0.16, 0.06, -0.34], toes: [0, 40], hips: [14, 0], elbows: [80, 80] }),
    },
    // curls up shaking, then bursts open
    super: {
      limb: 'none',
      wind: pose({ hip: [0.44, 0, -0.1], body: [74, 0, 0], head: [40, 0, 0], handL: [-0.4, -0.2, 0.36], handR: [0.4, -0.2, 0.36], footL: [0.16, 0, 0.2], footR: [-0.16, 0, -0.2], toes: [0, 20], hips: [0, 0], elbows: [30, 30] }),
      hit: pose({ hip: [1.02, 0, 0.12], body: [-40, 0, 0], head: [-44, 0, 0], handL: [0.86, 0.5, -0.1], handR: [-0.86, 0.5, -0.1], footL: [0.24, 0, 0.3], footR: [-0.24, 0.04, -0.3], toes: [10, 30], hips: [0, 0], elbows: [90, 90], lift: 0.2 }),
      over: pose({ hip: [0.84, 0, 0.16], body: [-20, 0, 0], head: [-34, 0, 0], handL: [0.94, 0.1, 0.3], handR: [-0.94, 0.1, 0.3], footL: [0.26, 0, 0.36], footR: [-0.26, 0.04, -0.34], toes: [0, 30], hips: [0, 0], elbows: [90, 90] }),
    },
  },
  bone: {
    // a sidearm boomerang throw that turns the thrower right round
    first: {
      limb: 'handR',
      wind: pose({ hip: [0.74, 0, -0.18], body: [6, -96, 8], head: [-4, 78, 0], handL: [-0.2, 0.1, 0.8], handR: [-0.86, 0.16, -0.4], footL: [0.08, 0.16, 0.44], footR: [-0.14, 0, -0.36], hips: [-34, 0], elbows: [30, 90] }),
      hit: pose({ hip: [0.78, 0, 0.34], body: [26, 50, -8], head: [-14, -42, 0], handL: [0.6, -0.1, -0.2], handR: [0, 0.12, 1.02], footL: [0.06, 0, 0.7], footR: [-0.1, 0.12, -0.3], toes: [0, 64], hips: [36, 0], elbows: [50, 90] }),
      over: pose({ hip: [0.74, 0, 0.3], body: [36, 100, -8], head: [-18, -70, 0], handL: [0.7, 0, -0.4], handR: [0.8, -0.2, 0.5], footL: [0.06, 0, 0.6], footR: [0.2, 0.2, 0.2], toes: [0, 50], hips: [50, 0], elbows: [60, 80], spin: 60 }),
    },
    // arms cross, then snap out: the cage locks
    second: {
      limb: 'none',
      wind: pose({ hip: [0.7, 0, 0], body: [34, 0, 0], head: [20, 0, 0], handL: [-0.62, 0.1, 0.36], handR: [0.62, 0.02, 0.4], footL: [0.18, 0, 0.26], footR: [-0.18, 0, -0.26], hips: [0, 0], elbows: [40, 40] }),
      hit: pose({ hip: [0.8, 0, 0], body: [-22, 0, 0], head: [-10, 0, 0], handL: [0.74, 0.5, 0.2], handR: [-0.74, 0.5, 0.2], footL: [0.26, 0, 0.26], footR: [-0.26, 0, -0.26], toes: [0, 0], hips: [0, 0], elbows: [96, 96] }),
      over: pose({ hip: [0.7, 0, 0], body: [-8, 0, 0], head: [2, 0, 0], handL: [0.56, 0.3, 0.4], handR: [-0.56, 0.3, 0.4], footL: [0.26, 0, 0.26], footR: [-0.26, 0, -0.26], toes: [0, 0], hips: [0, 0], elbows: [90, 90] }),
    },
    super: STRIKES.slam,
  },
  bog: {
    // heaves a load of mud up from the floor, both arms
    first: {
      limb: 'handR',
      wind: pose({ hip: [0.46, 0, -0.16], body: [60, -66, 0], head: [-26, 52, 0], handL: [-0.4, -0.72, 0.4], handR: [-0.3, -0.84, 0], footL: [0.24, 0, 0.36], footR: [-0.28, 0, -0.42], toes: [0, 20], hips: [-20, 0], elbows: [20, 20] }),
      hit: pose({ hip: [0.86, 0, 0.26], body: [8, 44, 0], head: [-16, -34, 0], handL: [0.1, 0.24, 0.98], handR: [0.04, 0.2, 1], footL: [0.2, 0, 0.56], footR: [-0.24, 0.08, -0.36], toes: [0, 50], hips: [26, 0], elbows: [40, 40] }),
      over: pose({ hip: [0.92, 0, 0.3], body: [-16, 70, 0], head: [-18, -50, 0], handL: [0.4, 0.8, 0.5], handR: [0.3, 0.76, 0.6], footL: [0.2, 0, 0.56], footR: [-0.2, 0.14, -0.3], toes: [0, 60], hips: [34, 0], elbows: [60, 60] }),
    },
    // a sumo stamp
    second: {
      limb: 'footR',
      wind: pose({ hip: [0.86, 0.22, 0], body: [-6, 0, 26], head: [6, 0, -16], handL: [0.6, -0.4, 0.3], handR: [-0.6, 0.1, 0.4], footL: [0.26, 0, 0.1], footR: [-0.72, 0.7, 0.1], toes: [0, 20], hips: [0, 20], elbows: [40, 60] }),
      hit: pose({ hip: [0.52, 0, 0.08], body: [44, 0, 0], head: [-32, 0, 0], handL: [0.46, -0.6, 0.4], handR: [-0.46, -0.6, 0.4], footL: [0.36, 0, 0.12], footR: [-0.36, 0, 0.2], toes: [0, 0], hips: [0, 0], elbows: [60, 60] }),
      over: pose({ hip: [0.44, 0, 0.08], body: [54, 0, 0], head: [-36, 0, 0], handL: [0.5, -0.68, 0.36], handR: [-0.5, -0.68, 0.36], footL: [0.36, 0, 0.12], footR: [-0.36, 0, 0.2], toes: [0, 0], hips: [0, 0], elbows: [60, 60] }),
    },
    // drags the whole swamp round from behind
    super: {
      limb: 'handR',
      wind: pose({ hip: [0.5, -0.1, -0.24], body: [20, -118, 0], head: [-6, 90, 0], handL: [-0.5, -0.5, 0.6], handR: [-0.5, -0.56, 0.4], footL: [0.26, 0, 0.4], footR: [-0.3, 0, -0.44], toes: [10, 10], hips: [-44, 0], elbows: [30, 30] }),
      hit: pose({ hip: [0.62, 0, 0.36], body: [36, 26, 0], head: [-28, -20, 0], handL: [0.24, 0, 0.98], handR: [-0.1, -0.04, 1], footL: [0.24, 0, 0.72], footR: [-0.26, 0.08, -0.42], toes: [0, 54], hips: [24, 0], elbows: [50, 50] }),
      over: pose({ hip: [0.56, 0.1, 0.4], body: [40, 96, 0], head: [-26, -70, 0], handL: [0.6, 0.2, 0.6], handR: [0.4, 0.1, 0.8], footL: [0.24, 0, 0.72], footR: [-0.2, 0.14, -0.36], toes: [0, 64], hips: [44, 0], elbows: [60, 60] }),
    },
  },
  fungal: {
    // a big sloppy clap
    first: {
      limb: 'none',
      wind: pose({ hip: [0.86, 0, -0.18], body: [-24, -10, 10], head: [-12, 6, -14], handL: [0.92, 0.2, -0.1], handR: [-0.92, 0.3, -0.1], footL: [0.06, 0.16, 0.4], hips: [0, 0], elbows: [90, 90] }),
      hit: pose({ hip: [0.72, 0, 0.24], body: [36, 0, -8], head: [-26, 0, 10], handL: [-0.2, 0.06, 0.92], handR: [0.2, 0.06, 0.92], footL: [0.06, 0, 0.62], footR: [-0.14, 0.05, -0.36], toes: [0, 40], hips: [0, 0], elbows: [70, 70] }),
      over: pose({ hip: [0.78, 0, 0.12], body: [10, 0, -14], head: [-20, 0, 16], handL: [0.5, 0.5, 0.6], handR: [-0.5, 0.5, 0.6], footL: [0.06, 0, 0.62], footR: [-0.14, 0.05, -0.36], toes: [0, 40], hips: [0, 0], elbows: [80, 80] }),
    },
    // plucks one off its shoulder, throws the head back and swallows it
    second: {
      limb: 'none',
      wind: pose({ hip: [0.84, 0, 0], body: [10, 20, 12], head: [6, 20, 10], handL: [0, -0.3, 0.4], handR: [0.8, 0.24, 0.2], hips: [0, 0], elbows: [10, 80] }),
      hit: pose({ hip: [0.92, 0, -0.06], body: [-30, 0, 0], head: [-46, 0, 0], handL: [0.3, -0.5, 0.2], handR: [0.32, 0.46, 0.34], hips: [0, 0], elbows: [20, 100] }),
      over: pose({ hip: [0.78, 0, 0], body: [16, 0, 0], head: [14, 0, 8], handL: [-0.1, -0.44, 0.4], handR: [0.2, -0.4, 0.4], hips: [0, 0], elbows: [40, 40] }),
    },
    // squats and jumps into a star
    super: {
      limb: 'none',
      wind: pose({ hip: [0.36, 0, 0], body: [48, 0, 0], head: [20, 0, 0], handL: [-0.3, -0.5, 0.5], handR: [0.3, -0.5, 0.5], footL: [0.2, 0, 0.16], footR: [-0.2, 0, -0.16], toes: [0, 20], hips: [0, 0], elbows: [40, 40] }),
      hit: pose({ hip: [1.02, 0, 0], body: [-22, 0, 0], head: [-34, 0, 0], handL: [0.8, 0.62, 0], handR: [-0.8, 0.62, 0], footL: [0.62, 0.14, 0], footR: [-0.62, 0.14, 0], toes: [30, 30], hips: [0, 0], elbows: [90, 90], lift: 0.5 }),
      over: pose({ hip: [0.5, 0, 0], body: [30, 0, 0], head: [-22, 0, 0], handL: [0.84, 0, 0.2], handR: [-0.84, 0, 0.2], footL: [0.36, 0, 0.14], footR: [-0.36, 0, -0.14], toes: [0, 0], hips: [0, 0], elbows: [80, 80] }),
    },
  },
  graveCall: {
    // reaches down and hauls the hands up like a rope
    first: {
      limb: 'handL',
      wind: pose({ hip: [0.54, 0, 0.16], body: [58, -50, 0], head: [-34, 40, 0], handL: [0, -0.7, 0.68], handR: [-0.4, 0.4, -0.2], footL: [0.08, 0, 0.5], footR: [-0.12, 0.05, -0.4], toes: [0, 44], elbows: [20, 80] }),
      hit: pose({ hip: [0.96, 0, 0], body: [-16, -30, 0], head: [-10, 24, 0], handL: [0.06, 0.86, 0.5], handR: [-0.4, -0.5, 0.1], footL: [0.04, 0, 0.4], footR: [-0.1, 0.02, -0.34], elbows: [30, 20] }),
      over: pose({ hip: [0.98, 0, -0.08], body: [-30, -20, 0], head: [-6, 16, 0], handL: [0.2, 1, 0.1], handR: [-0.5, -0.6, 0], footL: [0.04, 0, 0.4], footR: [-0.1, 0.02, -0.34], elbows: [40, 20] }),
    },
    // the hand shoots out, and draws the soul back to the mouth
    second: {
      limb: 'handR',
      wind: pose({ hip: [0.82, 0, -0.16], body: [-4, -70, 0], head: [2, 60, 0], handL: [0, 0.1, 0.6], handR: [-0.4, 0.44, -0.3], hips: [-20, 0], elbows: [0, 90] }),
      hit: pose({ hip: [0.82, 0, 0.32], body: [22, 48, 0], head: [-14, -40, 0], handL: [0.5, 0.3, -0.3], handR: [0.02, 0.1, 1.02], footL: [0.06, 0, 0.66], footR: [-0.1, 0.08, -0.34], toes: [0, 54], hips: [26, 0], elbows: [80, 40] }),
      over: pose({ hip: [0.88, 0, -0.04], body: [-22, -20, 0], head: [-26, 16, 0], handL: [0.6, 0.5, 0], handR: [0.32, 0.36, 0.4], footL: [0.06, 0, 0.56], footR: [-0.1, 0, -0.38], hips: [-10, 0], elbows: [90, 90] }),
    },
    // rises off the floor, arms conducting the dead
    super: {
      limb: 'none',
      wind: pose({ hip: [0.7, 0, 0], body: [40, 0, 0], head: [30, 0, 0], handL: [0.2, -0.8, 0.3], handR: [-0.2, -0.8, 0.3], footL: [0.08, 0, 0.16], footR: [-0.08, 0, -0.16], hips: [0, 0], elbows: [40, 40] }),
      hit: pose({ hip: [1.04, 0, 0], body: [-28, 0, 0], head: [-40, 0, 0], handL: [0.6, 0.8, 0.14], handR: [-0.6, 0.8, 0.14], footL: [0.06, 0, 0.02], footR: [-0.06, 0.04, -0.1], toes: [56, 60], hips: [0, 0], elbows: [80, 80], lift: 0.34 }),
      over: pose({ hip: [0.96, 0, 0.1], body: [22, 0, 0], head: [-20, 0, 0], handL: [0.3, 0.2, 0.94], handR: [-0.3, 0.2, 0.94], footL: [0.08, 0, 0.1], footR: [-0.08, 0.04, -0.14], toes: [46, 50], hips: [0, 0], elbows: [40, 40], lift: 0.2 }),
    },
  },
  voltage: {
    // a fencer's lunge down one straight arm
    first: {
      limb: 'handL',
      wind: pose({ hip: [0.84, 0, -0.2], body: [-8, -30, 0], head: [-4, 26, 0], handL: [-0.3, 0.2, 0.16], handR: [-0.3, 0.5, -0.2], footL: [0.04, 0.12, 0.26], hips: [0, 0], elbows: [70, 90] }),
      hit: pose({ hip: [0.6, 0, 0.36], body: [10, -92, 0], head: [-6, 82, 0], handL: [0, 0.14, 1.03], handR: [-0.56, 0.36, -0.66], footL: [0.04, 0, 0.94], footR: [-0.08, 0.05, -0.56], toes: [0, 60], hips: [-30, 0], elbows: [30, 70] }),
      over: pose({ hip: [0.66, 0, 0.24], body: [-4, -86, 0], head: [0, 76, 0], handL: [0, 0.4, 0.94], handR: [-0.56, 0.5, -0.5], footL: [0.04, 0, 0.9], footR: [-0.08, 0.05, -0.54], toes: [0, 54], hips: [-26, 0], elbows: [30, 70] }),
    },
    // flies in flat behind the fist
    second: {
      limb: 'handR',
      wind: pose({ hip: [0.5, 0, -0.3], body: [52, -70, 0], head: [-36, 58, 0], handL: [0, 0, 0.7], handR: [-0.3, -0.1, -0.5], footL: [0.06, 0, 0.3], footR: [-0.1, 0.06, -0.6], toes: [0, 60], hips: [-24, 0], elbows: [0, 60] }),
      hit: pose({ hip: [0.84, 0, 0.4], body: [58, 40, 0], head: [-50, -30, 0], handL: [0.4, -0.2, -0.7], handR: [0, 0.3, 1], footL: [0.06, 0.24, 0.3], footR: [-0.08, 0.36, -0.86], toes: [40, 80], hips: [20, 0], elbows: [40, 40], lift: 0.12 }),
      over: pose({ hip: [0.62, 0, 0.44], body: [48, 78, 0], head: [-36, -60, 0], handL: [0.4, 0, -0.6], handR: [0.5, 0.04, 0.8], footL: [0.06, 0, 0.8], footR: [-0.1, 0.1, -0.44], toes: [0, 60], hips: [36, 0], elbows: [50, 70] }),
    },
    // calls it down with one fist, and drives it into the floor
    super: {
      limb: 'handR',
      wind: pose({ hip: [1.02, 0, 0], body: [-22, -30, 0], head: [-34, 20, 0], handL: [0.4, -0.5, -0.1], handR: [-0.1, 1.02, 0.04], footL: [0.08, 0.04, 0.2], footR: [-0.1, 0.06, -0.2], toes: [40, 44], hips: [0, 0], elbows: [40, 20], lift: 0.3 }),
      hit: pose({ hip: [0.4, 0, 0.16], body: [70, 30, 0], head: [-40, -20, 0], handL: [0.7, 0.3, -0.5], handR: [0.1, -0.8, 0.5], footL: [0.12, 0, 0.46], footR: [-0.16, 0.02, -0.46], toes: [0, 56], hips: [16, 0], elbows: [60, 20] }),
      over: pose({ hip: [0.36, 0, 0.16], body: [74, 34, 0], head: [-20, -20, 0], handL: [0.76, 0.4, -0.4], handR: [0.1, -0.84, 0.46], footL: [0.12, 0, 0.46], footR: [-0.16, 0.02, -0.46], toes: [0, 58], hips: [16, 0], elbows: [70, 20] }),
    },
  },
};
/** A special power is thrown the way its shape goes. */
const BY_SHAPE: Readonly<Record<Shape, Strike>> = {
  bolt: CASTS.voltage.first, wave: CASTS.bog.super, trap: CASTS.bog.second, burst: CASTS.pestilence.super, rush: CASTS.voltage.second, grasp: CASTS.graveCall.second,
};
export const strikeOf = (f: Pick<Fighter, 'power'> & Partial<Pick<Fighter, 'signature'>>, id: AnyMove): Strike =>
  id === 'signature' ? BY_SHAPE[signatureParts(f.signature ?? 'bolt-plain-even').shape] : isPowerSlot(id) ? CASTS[f.power][id] : STRIKES[id];
/** Teeth in the shoulder: both hands holding on, head driven down and in. Held through the freeze of the blow. */
const HELD = pose({ hip: [0.84, 0, -0.1], body: [-12, 8, 6], head: [-24, 26, 24], handL: [0.3, -0.3, 0.5], handR: [-0.3, -0.34, 0.46], footL: [0.1, 0, 0.2], footR: [-0.14, 0.03, -0.4], toes: [0, 34], elbows: [46, 46] });
const BITE = pose({ hip: [0.86, 0, 0.4], body: [24, 10, 4], head: [-8, -16, -20], handL: [0.24, 0.42, 0.72], handR: [-0.2, 0.3, 0.74], footL: [0.08, 0, 0.6], footR: [-0.12, 0.04, -0.4], toes: [0, 40], elbows: [70, 60] });
const HEAVE = pose({ hip: [0.94, 0, -0.1], body: [-30, 40, 0], head: [10, -14, 0], handL: [-0.1, 0.9, 0.2], handR: [0.1, 0.9, 0.2], toes: [0, 30], elbows: [60, 60] });
const HURL = pose({ hip: [0.62, 0, 0.34], body: [66, -10, 0], head: [-38, 6, 0], handL: [0.1, -0.5, 0.84], handR: [-0.1, -0.5, 0.84], footL: [0.08, 0, 0.74], footR: [-0.12, 0.2, -0.4], toes: [0, 60], elbows: [30, 30] });

export function mix(a: Pose, b: Pose, k: number, out: Pose): Pose {
  const u = k <= 0 ? 0 : k >= 1 ? 1 : k;
  for (let i = 0; i < POSE_SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * u;
  return out;
}

/** The same pose with left and right swapped. */
export function mirrorPose(p: Pose): Pose {
  p[P.hipX] = -p[P.hipX];
  for (const i of [P.yaw, P.roll, P.headYaw, P.headRoll, P.hipYaw, P.hipRoll, P.spin]) p[i] = -p[i];
  for (const [l, r] of [[P.handL, P.handR], [P.footL, P.footR]] as const) {
    for (let k = 0; k < 3; k++) {
      const s = k === 0 ? -1 : 1;
      const t = p[l + k];
      p[l + k] = p[r + k] * s;
      p[r + k] = t * s;
    }
  }
  for (const [l, r] of [[P.toeL, P.toeR], [P.elbowL, P.elbowR]] as const) {
    const t = p[l];
    p[l] = p[r];
    p[r] = t;
  }
  return p;
}

const ease = (u: number): number => {
  const v = Math.min(1, Math.max(0, u));
  return v * v * (3 - 2 * v);
};

/** What hurt this fighter last: which way the body gives. */
export type HurtKind = 'head' | 'side' | 'gut' | 'up' | 'legs';
export function hurtKind(move: AnyMove | null): HurtKind {
  switch (move) {
    case 'sweep':
      return 'legs';
    case 'hook':
      return 'side';
    case 'uppercut':
      return 'up';
    case 'kick':
    case 'airKick':
    case 'second':
    case 'signature':
    case 'super':
      return 'gut';
    default:
      return 'head';
  }
}
const HURT: Readonly<Record<HurtKind, Pose>> = { head: HEAD_BACK, side: HEAD_SIDE, gut: GUT, up: ARCHED, legs: LEGS_OUT };

export interface PoseContext {
  /** Seconds, for breathing and footwork. */
  time: number;
  hurt: HurtKind;
  /** 0..1: how much idle motion to show (little with Reduce motion). */
  life: number;
}

/** The hips start a blow, the trunk follows, the hand arrives last: frames each part runs ahead of the hand. */
const LEAD = new Float32Array(POSE_SIZE);
for (const i of [P.hipY, P.hipX, P.hipZ, P.hipYaw, P.hipRoll, P.spin, P.footL, P.footL + 1, P.footL + 2]) LEAD[i] = 2.2;
for (const i of [P.pitch, P.yaw, P.roll]) LEAD[i] = 1.2;

const between = (a: number, b: number, t: number): number => (b <= a ? 1 : (t - a) / (b - a));

/** Where an attack is at frame `t`: wound up, landed exactly when the engine lands it, carried through, brought back. */
function attackPose(f: Fighter, id: AnyMove, stance: Pose, out: Pose): void {
  const m = moveOf(f.power, id, f.signature);
  const s = strikeOf(f, id);
  const total = m.startup + m.active + m.recovery;
  // quick blows are half wind-up; heavy ones load up for longer and then go off like a spring
  const loaded = m.startup * (m.startup > 10 ? 0.72 : 0.5);
  const landed = m.startup - 0.5;
  const through = landed + Math.min(8, m.active + 3);
  const back = s.back ? through + (total - through) * 0.45 : through;
  for (let i = 0; i < POSE_SIZE; i++) {
    const t = f.t + 1.2 + (f.t < through ? LEAD[i] : 0); // 1.2: what the joints need to get there (motion.ts)
    if (t <= loaded) out[i] = s.wind[i];
    else if (t <= landed) out[i] = s.wind[i] + (s.hit[i] - s.wind[i]) * between(loaded, landed, t) ** 1.6;
    else if (t <= through || id === 'airKick') out[i] = s.hit[i] + (s.over[i] - s.hit[i]) * ease(between(landed, through, t));
    else if (s.back && t <= back) out[i] = s.over[i] + (s.back[i] - s.over[i]) * ease(between(through, back, t));
    else {
      const from = s.back ?? s.over;
      // a turn that went most of the way round goes on to the full one
      const home = i === P.spin && Math.abs(from[i]) > 180 ? Math.sign(from[i]) * 360 : stance[i];
      out[i] = from[i] + (home - from[i]) * ease(between(back + 1, total - 1, t));
    }
  }
}

/**
 * Where the body wants to be, into `out`. `blend` is how hard the joints pull towards it (see Joints in motion.ts):
 * blows snap, everything else flows.
 */
export function fighterPose(f: Fighter, ctx: PoseContext, out: Pose): { blend: number } {
  const air = f.y > 0 || f.vy > 0;
  const style = STYLES[f.power];
  const stance = style.stance;
  const T = ctx.time;
  let blend = 17;
  switch (f.act) {
    case 'attack': {
      const id = f.move ?? 'jab';
      const m = moveOf(f.power, id, f.signature);
      blend = 62;
      if (id === 'grab' && f.contact === 2) {
        // pull in, bite, wind up, hurl: the hurl is there when the engine lets the victim go
        const u = (f.t - m.startup - 1) / RULES.holdFrames;
        if (u < 0.6) mix(STRIKES.grab.hit, BITE, ease(u / 0.35), out);
        else if (u < 0.85) mix(BITE, HEAVE, ease((u - 0.6) / 0.25), out);
        else mix(HEAVE, HURL, ease((u - 0.85) / 0.2), out);
        blend = 34;
        break;
      }
      attackPose(f, id, stance, out);
      if (f.t > m.startup + m.active + 6) blend = 30;
      // the strain of a big one shows before it goes off
      if (m.startup > 11 && f.t < m.startup * 0.7) {
        const k = ctx.life * (f.t / m.startup);
        out[P.pitch] += Math.sin(T * 46) * 2.4 * k;
        out[P.handL + 1] += Math.sin(T * 53) * 0.03 * k;
        out[P.handR + 1] += Math.sin(T * 49 + 1) * 0.03 * k;
      }
      break;
    }
    case 'hitstun': {
      blend = 48;
      if (f.falling) {
        out.set(ctx.hurt === 'legs' ? LEGS_OUT : FLYING);
        // arms and legs trail through the air; the body goes on turning over
        const w = f.t * 0.24;
        if (ctx.hurt !== 'legs') out[P.tumble] = -24 - 60 * ease(f.t / 26);
        flail(out, w, 0.24 * Math.max(0.4, ctx.life));
        blend = 24;
        break;
      }
      const u = f.t / Math.max(1, f.len);
      const hurt = HURT[ctx.hurt];
      if (u < 0.3) out.set(hurt);
      else if (u < 0.62) mix(hurt, REEL, ease((u - 0.3) / 0.32), out);
      else mix(REEL, stance, ease((u - 0.62) / 0.38), out);
      if (u >= 0.3) blend = 26;
      break;
    }
    case 'blockstun': {
      blend = 44;
      out.set(f.ducking ? DUCK_BLOCK : BLOCK);
      const k = 1 - ease(f.t / Math.max(1, f.len));
      out[P.hipZ] -= 0.2 * k;
      out[P.hipY] -= 0.08 * k;
      out[P.pitch] -= 16 * k;
      out[P.handL + 2] -= 0.14 * k;
      out[P.handR + 2] -= 0.14 * k;
      out[P.footR + 2] -= 0.14 * k;
      break;
    }
    case 'thrown':
      blend = 26;
      if (f.t < RULES.holdFrames) {
        // caught: bent back over the bite, fighting to get loose
        const k = Math.sin(f.t * 1.1) * ctx.life;
        out.set(HELD);
        out[P.yaw] += 7 * k;
        out[P.headRoll] += 6 * k;
        out[P.hipX] += 0.03 * k;
        blend = 38;
        break;
      }
      out.set(FLYING);
      out[P.tumble] = -40 - 50 * ease((f.t - RULES.holdFrames) / (RULES.throwFrames - RULES.holdFrames));
      flail(out, f.t * 0.3, 0.26 * Math.max(0.4, ctx.life));
      break;
    case 'down':
    case 'ko':
      if (air) {
        blend = 16;
        out.set(FLYING);
        flail(out, f.t * 0.2, 0.2 * ctx.life);
        break;
      }
      // the bounce off the boards is a jolt (Joints.thud); then the body goes limp, still breathing
      blend = 15;
      out.set(LYING);
      out[P.pitch] += 1.6 * Math.sin(T * 3.4) * ctx.life;
      break;
    case 'getUp': {
      blend = 24;
      const u = f.t / Math.max(1, f.len);
      if (u < 0.35) mix(LYING, SIT, ease(u / 0.35), out);
      else if (u < 0.68) mix(SIT, KNEEL, ease((u - 0.35) / 0.33), out);
      else mix(KNEEL, stance, ease((u - 0.68) / 0.32), out);
      break;
    }
    default:
      if (air) {
        // push off, tuck, reach for the floor
        const v = Math.max(-1, Math.min(1, f.vy / 110));
        if (v > 0) mix(JUMP_TOP, JUMP_UP, v, out);
        else mix(JUMP_TOP, JUMP_LAND, -v, out);
        blend = 20;
      } else if (f.blocking) {
        out.set(f.ducking ? DUCK_BLOCK : BLOCK);
        blend = 34;
        out[P.hipY] += 0.012 * Math.sin(T * 7) * ctx.life;
      } else if (f.ducking) {
        out.set(DUCK);
        blend = 26;
        footwork(f, style, T, ctx.life * 0.45, out);
      } else {
        out.set(stance);
        if (f.walking !== 0) walkSteps(f, out);
        footwork(f, style, T, ctx.life * (f.walking !== 0 ? 0.45 : 1), out);
      }
  }
  return { blend };
}

/** Limbs swinging loose while a body is in the air. */
function flail(out: Pose, w: number, k: number): void {
  out[P.handL + 1] += Math.sin(w) * k * 1.6;
  out[P.handL + 2] += Math.cos(w) * k;
  out[P.handR + 1] += Math.sin(w + 2.1) * k * 1.6;
  out[P.handR + 2] += Math.cos(w + 2.1) * k;
  out[P.footL + 1] += Math.sin(w * 0.9 + 1) * k;
  out[P.footR + 1] += Math.sin(w * 0.9 + 3.4) * k;
  out[P.headYaw] += Math.sin(w * 0.8) * k * 60;
  out[P.roll] += Math.sin(w * 0.6) * k * 50;
}

/** Never standing still: weight goes from foot to foot, the head slips, the hands circle, and now and then a feint. */
function footwork(f: Fighter, style: FightStyle, time: number, life: number, out: Pose): void {
  if (life <= 0) return;
  const t = time + (f.facing === 1 ? 0 : 0.37); // two of a kind never move as one
  const beat = t * style.tempo * Math.PI;
  const hop = Math.abs(Math.sin(beat));
  const side = Math.sin(beat);
  const slow = Math.sin(t * 1.3) + 0.6 * Math.sin(t * 2.17 + 1);
  out[P.hipY] += style.bounce * (hop - 0.75) * life;
  out[P.hipZ] += 0.09 * side * life;
  out[P.hipX] += 0.035 * style.sway * side * life;
  out[P.hipRoll] += 2.6 * style.sway * side * life;
  out[P.hipYaw] += 9 * side * life;
  out[P.roll] += (-2.2 * style.sway * side + 1.2 * style.sway * slow) * life;
  out[P.yaw] += (8 * Math.sin(beat + 0.6) + 2.5 * slow) * life;
  out[P.pitch] += (6 * hop + 1.6 * style.sway * Math.sin(t * 1.9)) * life;
  out[P.headRoll] += 1.6 * style.sway * Math.sin(beat - 0.7) * life;
  out[P.headPitch] -= 2.4 * hop * life;
  // the free foot comes off the floor on every beat
  out[P.footL + 1] += Math.max(0, side) * 0.1 * life;
  out[P.toeL] += Math.max(0, side) * 16 * life;
  out[P.footR + 1] += Math.max(0, -side) * 0.1 * life;
  out[P.toeR] += Math.max(0, -side) * 16 * life;
  const h = style.hands * life;
  out[P.handL] += h * 0.6 * Math.cos(beat * 0.5);
  out[P.handL + 1] += h * Math.sin(beat + 0.9);
  out[P.handL + 2] += h * Math.cos(beat + 0.9);
  out[P.handR] += h * 0.5 * Math.sin(beat * 0.5 + 1);
  out[P.handR + 1] += h * Math.sin(beat + 2.4);
  out[P.handR + 2] += h * Math.cos(beat + 2.4);
  // a feint: front shoulder and hand jump forward and come back
  const c = (t * 0.31) % 1;
  const feint = c < 0.09 ? Math.sin((c / 0.09) * Math.PI) * life : 0;
  out[P.yaw] -= 20 * feint;
  out[P.hipZ] += 0.1 * feint;
  out[P.handL + 2] += 0.26 * feint;
  // worn out: the guard sinks and the breath gets deep
  const tired = Math.max(0, 0.35 - f.health / Math.max(1, f.maxHealth)) / 0.35;
  if (tired > 0) {
    const breath = Math.sin(t * 6.5);
    out[P.pitch] += (12 + 5 * breath) * tired * life;
    out[P.hipY] -= 0.06 * tired * life;
    out[P.handL + 1] -= (0.22 + 0.05 * breath) * tired * life;
    out[P.handR + 1] -= (0.26 + 0.05 * breath) * tired * life;
    out[P.headPitch] += 8 * tired * life;
  }
}

/** Shuffling steps in stance: driven by the distance walked, so the feet never slide. */
function walkSteps(f: Fighter, out: Pose): void {
  const phase = (f.x * f.facing) / 720;
  const u = phase - Math.floor(phase);
  const foot = (at: number, shift: number): void => {
    const v = (u + shift) % 1;
    // on the floor (moving back under the body) for 60% of the step, in the air for the rest
    const down = v < 0.6;
    const k = down ? v / 0.6 : (v - 0.6) / 0.4;
    out[at + 2] += down ? 0.22 - 0.44 * k : -0.22 + 0.44 * ease(k);
    out[at + 1] += down ? 0 : 0.17 * Math.sin(Math.PI * k);
  };
  foot(P.footL, 0);
  foot(P.footR, 0.5);
  out[P.footL + 2] -= 0.08;
  out[P.footR + 2] += 0.08;
  out[P.hipY] += 0.03 * Math.cos(u * Math.PI * 4);
  // leans into where it is going, hips and shoulders swinging against each other
  out[P.pitch] += 8 * f.walking * f.facing;
  out[P.hipZ] += 0.06 * f.walking * f.facing;
  out[P.hipYaw] += 12 * Math.sin(u * Math.PI * 2);
  out[P.yaw] -= 9 * Math.sin(u * Math.PI * 2);
  out[P.hipRoll] += 5 * Math.sin(u * Math.PI * 2 + 0.6);
}
