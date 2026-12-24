/**
 * Arcade Fight poses: what a fighter's body does for each engine state, as plain numbers (no three.js). Every body in
 * the game shares one skeleton, so one table fits them all; fightRig.ts turns the numbers into bone rotations.
 *
 * Space: the character's own, x = its left, y = up, z = forward. Hands are given from their shoulder in arm lengths and
 * feet from the floor under the fighter in leg lengths, so short and tall bodies strike the same pose. Every pose is
 * written with the left side leading; a fighter facing the other way is drawn mirrored (mirrorPose).
 */
import type { Fighter } from '../../arcade/engine';
import { MOVES, RULES, type MoveId } from '../../arcade/moves';

export const P = {
  hipY: 0, hipX: 1, hipZ: 2, pitch: 3, yaw: 4, roll: 5, headPitch: 6, headYaw: 7, headRoll: 8,
  handL: 9, handR: 12, footL: 15, footR: 18, toeL: 21, toeR: 22, tumble: 23, lift: 24,
} as const;
export const POSE_SIZE = 25;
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
}

const GUARD: Required<PoseSpec> = {
  hip: [0.9, 0, 0], body: [9, -32, 0], head: [-2, 26, 0], handL: [-0.12, 0.02, 0.62], handR: [0.2, -0.02, 0.5],
  footL: [0.04, 0, 0.34], footR: [-0.08, 0, -0.36], toes: [0, 14], tumble: 0, lift: 0,
};

function pose(s: PoseSpec, base: Required<PoseSpec> = GUARD): Pose {
  const m = { ...base, ...s };
  return Float32Array.from([...m.hip, ...m.body, ...m.head, ...m.handL, ...m.handR, ...m.footL, ...m.footR, ...m.toes, m.tumble, m.lift]);
}

export const STANCE = pose({});
const BLOCK = pose({ hip: [0.86, 0, -0.06], body: [6, -14, 0], head: [16, 10, 0], handL: [-0.3, 0.42, 0.42], handR: [0.34, 0.36, 0.44] });
const DUCK = pose({ hip: [0.52, 0, -0.04], body: [30, -24, 0], head: [-22, 20, 0], footL: [0.12, 0, 0.36], footR: [-0.16, 0, -0.34], toes: [0, 34] });
const DUCK_BLOCK = pose({ hip: [0.52, 0, -0.06], body: [24, -12, 0], head: [6, 10, 0], handL: [-0.3, 0.42, 0.42], handR: [0.34, 0.36, 0.44], footL: [0.12, 0, 0.36], footR: [-0.16, 0, -0.34], toes: [0, 34] });
const JUMP = pose({ hip: [0.98, 0, 0], body: [14, -20, 0], handL: [0.35, 0.2, 0.55], handR: [-0.3, 0.1, 0.4], footL: [0.02, 0.36, 0.2], footR: [-0.04, 0.2, -0.24], toes: [20, 40] });

const GUT = pose({ hip: [0.82, 0, -0.2], body: [40, -12, 0], head: [22, 8, 0], handL: [0.1, -0.5, 0.5], handR: [-0.1, -0.5, 0.45], footL: [0.06, 0, 0.3], footR: [-0.1, 0, -0.34] });
const HEAD_BACK = pose({ hip: [0.88, 0, -0.16], body: [-20, 6, 6], head: [-34, -14, 8], handL: [0.55, -0.15, 0.45], handR: [-0.5, -0.3, 0.3], footL: [0.06, 0, 0.36], footR: [-0.1, 0, -0.42] });
const LEGS_OUT = pose({ hip: [0.86, 0, 0], body: [18, 0, 14], head: [-10, 0, 0], handL: [0.8, 0.3, 0.2], handR: [-0.8, 0.2, 0.1], footL: [0.1, 0.35, 0.6], footR: [-0.1, 0.2, 0.5], tumble: -30, lift: 0 });
const FLYING = pose({ hip: [0.96, 0, 0], body: [-12, 0, 0], head: [-20, 0, 0], handL: [0.6, 0.55, 0.3], handR: [-0.6, 0.5, 0.35], footL: [0.12, 0.3, 0.5], footR: [-0.12, 0.16, 0.36], toes: [30, 20], tumble: -58 });
const LYING = pose({ hip: [0.98, 0, 0], body: [-3, 0, 0], head: [-6, 24, 0], handL: [0.86, 0.1, -0.06], handR: [-0.8, 0.42, -0.06], footL: [0.18, 0.12, 0.3], footR: [-0.14, 0.02, 0.06], toes: [30, 40], tumble: -90, lift: -0.72 });
const KNEEL = pose({ hip: [0.5, 0, -0.1], body: [38, 0, 0], head: [10, 0, 0], handL: [0.1, -0.7, 0.5], handR: [-0.1, -0.8, 0.4], footL: [0.12, 0, 0.36], footR: [-0.14, 0, -0.42], toes: [0, 46] });

interface Strike {
  wind: Pose;
  hit: Pose;
}
const STRIKES: Readonly<Record<MoveId, Strike>> = {
  jab: {
    wind: pose({ body: [6, -20, 0], handL: [-0.08, -0.05, 0.36] }),
    hit: pose({ hip: [0.86, 0, 0.16], body: [14, -58, 0], head: [-6, 50, 0], handL: [-0.04, 0.02, 1.02], handR: [0.24, 0.06, 0.4], footL: [0.04, 0, 0.56], footR: [-0.08, 0, -0.34], toes: [0, 24] }),
  },
  cross: {
    wind: pose({ body: [8, -48, 0], handR: [0, 0.02, 0.24] }),
    hit: pose({ hip: [0.84, 0, 0.24], body: [18, 40, 0], head: [-8, -34, 0], handL: [-0.2, 0.1, 0.4], handR: [0.06, 0.05, 1.02], footL: [0.05, 0, 0.56], footR: [-0.08, 0, -0.32], toes: [0, 42] }),
  },
  hook: {
    wind: pose({ hip: [0.82, 0, 0], body: [6, 24, -6], head: [0, -14, 0], handL: [0.72, 0.02, 0.3] }),
    hit: pose({ hip: [0.86, 0, 0.18], body: [12, -76, 8], head: [-4, 62, 0], handL: [-0.36, 0.14, 0.9], handR: [0.24, 0.1, 0.4], footL: [0.06, 0, 0.5], footR: [-0.1, 0, -0.3], toes: [30, 10] }),
  },
  kick: {
    wind: pose({ hip: [0.96, 0, 0.06], body: [-4, 0, 0], footL: [0.02, 0, 0.1], footR: [0, 0.62, 0.42], toes: [0, 20] }),
    hit: pose({ hip: [0.98, 0, 0.16], body: [-26, 24, 0], head: [16, -14, 0], handL: [0.3, -0.1, 0.5], handR: [-0.4, -0.35, 0.2], footL: [0.02, 0, 0.06], footR: [0.02, 0.84, 1.12], toes: [0, -66] }),
  },
  sweep: {
    wind: pose({ hip: [0.5, 0, -0.06], body: [30, -40, 0], head: [-20, 30, 0], footL: [0.1, 0, 0.24], footR: [-0.5, 0.02, -0.1], toes: [10, 0] }),
    hit: pose({ hip: [0.44, 0, 0.04], body: [18, 30, -10], head: [-10, -20, 0], handL: [0.5, -0.4, 0.2], handR: [-0.5, -0.5, -0.2], footL: [0.12, 0, 0.12], footR: [0.02, 0.06, 1.2], toes: [30, -50] }),
  },
  heavy: {
    wind: pose({ hip: [0.98, 0, -0.12], body: [-24, -8, 0], head: [14, 6, 0], handL: [-0.3, 0.9, -0.12], handR: [0.3, 0.92, -0.16], footL: [0.04, 0.12, 0.22], footR: [-0.08, 0, -0.34] }),
    hit: pose({ hip: [0.72, 0, 0.34], body: [44, 0, 0], head: [-26, 0, 0], handL: [-0.26, -0.24, 0.94], handR: [0.26, -0.2, 0.95], footL: [0.06, 0, 0.74], footR: [-0.1, 0, -0.42], toes: [0, 48] }),
  },
  uppercut: {
    wind: pose({ hip: [0.56, 0, 0], body: [30, -44, 0], head: [-14, 30, 0], handR: [0, -0.75, 0.2], footL: [0.1, 0, 0.36], footR: [-0.12, 0, -0.3], toes: [0, 30] }),
    hit: pose({ hip: [1.02, 0, 0.14], body: [-14, 46, 0], head: [-10, -36, 0], handL: [0.1, -0.4, 0.3], handR: [0.12, 0.98, 0.3], footL: [0.04, 0, 0.3], footR: [-0.08, 0.05, -0.3], toes: [20, 50] }),
  },
  airKick: {
    wind: pose({ hip: [0.98, 0, 0], body: [4, 0, 0], footL: [0.02, 0.4, 0.1], footR: [0, 0.5, 0.3], toes: [20, 0] }),
    hit: pose({ hip: [1, 0, 0.1], body: [-22, 22, 0], head: [16, -14, 0], handL: [0.4, 0.2, 0.4], handR: [-0.6, 0.1, -0.1], footL: [0.02, 0.44, -0.05], footR: [0.02, 0.36, 1.06], toes: [40, -50] }),
  },
  grab: {
    wind: pose({ hip: [0.84, 0, 0], body: [14, 0, 0], head: [-8, 0, 0], handL: [0.55, 0.12, 0.5], handR: [-0.55, 0.12, 0.5] }),
    hit: pose({ hip: [0.86, 0, 0.26], body: [24, 0, 0], head: [-14, 0, 0], handL: [-0.12, 0.1, 0.98], handR: [0.12, 0.06, 0.98], footL: [0.06, 0, 0.58], footR: [-0.1, 0, -0.34], toes: [0, 30] }),
  },
  power: {
    wind: pose({ hip: [0.6, 0, -0.16], body: [30, -46, 0], head: [-22, 40, 0], handL: [-0.1, -0.35, 0.35], handR: [0.1, -0.35, -0.55], footL: [0.1, 0, 0.4], footR: [-0.14, 0, -0.46], toes: [0, 34] }),
    hit: pose({ hip: [0.74, 0, 0.4], body: [38, 10, 0], head: [-34, -8, 0], handL: [-0.16, 0.24, 0.98], handR: [0.16, 0.18, 0.98], footL: [0.06, 0, 0.78], footR: [-0.08, 0.1, -0.7], toes: [0, 62] }),
  },
};
const HEAVE = pose({ hip: [0.92, 0, 0], body: [-18, 30, 0], head: [6, -10, 0], handL: [-0.1, 0.85, 0.35], handR: [0.1, 0.85, 0.35] });
const HURL = pose({ hip: [0.76, 0, 0.22], body: [40, 0, 0], head: [-26, 0, 0], handL: [0.1, -0.3, 0.9], handR: [-0.1, -0.3, 0.9], footL: [0.06, 0, 0.6], footR: [-0.1, 0, -0.36] });

export function mix(a: Pose, b: Pose, k: number, out: Pose): Pose {
  const u = k <= 0 ? 0 : k >= 1 ? 1 : k;
  for (let i = 0; i < POSE_SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * u;
  return out;
}

/** The same pose with left and right swapped. */
export function mirrorPose(p: Pose): Pose {
  p[P.hipX] = -p[P.hipX];
  for (const i of [P.yaw, P.roll, P.headYaw, P.headRoll]) p[i] = -p[i];
  for (const [l, r] of [[P.handL, P.handR], [P.footL, P.footR]] as const) {
    for (let k = 0; k < 3; k++) {
      const s = k === 0 ? -1 : 1;
      const t = p[l + k];
      p[l + k] = p[r + k] * s;
      p[r + k] = t * s;
    }
  }
  const toe = p[P.toeL];
  p[P.toeL] = p[P.toeR];
  p[P.toeR] = toe;
  return p;
}

const ease = (u: number): number => {
  const v = Math.min(1, Math.max(0, u));
  return v * v * (3 - 2 * v);
};

/** What hurt this fighter last: picks between a gut hit, a snapped head and swept legs. */
export type HurtKind = 'head' | 'gut' | 'legs';
export function hurtKind(move: MoveId | null): HurtKind {
  if (move === 'sweep') return 'legs';
  return move === 'kick' || move === 'airKick' || move === 'power' ? 'gut' : 'head';
}

export interface PoseContext {
  /** Seconds, for breathing. */
  time: number;
  hurt: HurtKind;
  /** 0..1: how much idle motion to show (0 with Reduce motion). */
  life: number;
}

/**
 * The pose for a fighter, into `out`. `blend` is how fast the drawn pose should move to it (per second): strikes snap,
 * everything else flows.
 */
export function fighterPose(f: Fighter, ctx: PoseContext, out: Pose): { blend: number } {
  const air = f.y > 0 || f.vy > 0;
  let blend = 16;
  switch (f.act) {
    case 'attack': {
      const id = f.move ?? 'jab';
      const m = MOVES[id];
      const s = STRIKES[id];
      blend = 44;
      if (id === 'grab' && f.contact === 2) {
        const u = (f.t - m.startup) / 14;
        if (u < 0.6) mix(s.hit, HEAVE, ease(u / 0.6), out);
        else mix(HEAVE, HURL, ease((u - 0.6) / 0.5), out);
      } else if (f.t <= m.startup) {
        // most of the start-up is the wind-up, so a heavy blow can be seen coming; the last frames are the blow itself
        const snap = Math.min(4, m.startup - 2);
        const w = m.startup - snap;
        if (f.t <= w) mix(STANCE, s.wind, ease(f.t / w), out);
        else mix(s.wind, s.hit, (f.t - w) / snap, out);
      } else if (f.t <= m.startup + m.active + 3 || id === 'airKick') out.set(s.hit);
      else {
        mix(s.hit, STANCE, ease((f.t - m.startup - m.active - 3) / Math.max(1, m.recovery - 3)), out);
        blend = 24;
      }
      break;
    }
    case 'hitstun':
      blend = 40;
      if (f.falling) out.set(ctx.hurt === 'legs' ? LEGS_OUT : FLYING);
      else mix(ctx.hurt === 'gut' ? GUT : HEAD_BACK, STANCE, ease((f.t - f.len * 0.5) / (f.len * 0.5)), out);
      break;
    case 'blockstun':
      blend = 34;
      out.set(f.ducking ? DUCK_BLOCK : BLOCK);
      out[P.hipZ] -= 0.12 * (1 - ease(f.t / Math.max(1, f.len)));
      out[P.pitch] -= 8 * (1 - ease(f.t / Math.max(1, f.len)));
      break;
    case 'thrown': {
      blend = 26;
      out.set(FLYING);
      out[P.tumble] = -40 - 300 * ease(f.t / RULES.throwFrames) * 0.166;
      break;
    }
    case 'down':
    case 'ko':
      blend = air ? 14 : 22;
      if (air) out.set(FLYING);
      else out.set(LYING);
      break;
    case 'getUp':
      blend = 18;
      if (f.t < f.len * 0.5) mix(LYING, KNEEL, ease(f.t / (f.len * 0.5)), out);
      else mix(KNEEL, STANCE, ease((f.t - f.len * 0.5) / (f.len * 0.5)), out);
      break;
    default:
      if (air) out.set(JUMP);
      else if (f.blocking) out.set(f.ducking ? DUCK_BLOCK : BLOCK);
      else if (f.ducking) out.set(DUCK);
      else {
        out.set(STANCE);
        if (f.walking !== 0) walkSteps(f, out);
        else {
          const b = Math.sin(ctx.time * 5.2) * ctx.life;
          out[P.hipY] += 0.016 * b;
          out[P.handL + 1] += 0.03 * Math.sin(ctx.time * 5.2 + 0.8) * ctx.life;
          out[P.handR + 1] += 0.03 * Math.sin(ctx.time * 5.2 + 1.6) * ctx.life;
          out[P.roll] += 2.2 * Math.sin(ctx.time * 2.6) * ctx.life;
        }
      }
  }
  return { blend };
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
    out[at + 1] += down ? 0 : 0.14 * Math.sin(Math.PI * k);
  };
  foot(P.footL, 0);
  foot(P.footR, 0.5);
  out[P.footL + 2] -= 0.08;
  out[P.footR + 2] += 0.08;
  out[P.hipY] += 0.02 * Math.cos(u * Math.PI * 4);
}
