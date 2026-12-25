/**
 * How a fighter's body gets from one pose to the next. Each joint is a damped spring with its own weight, so limbs lag,
 * overshoot and settle instead of sliding between poses together, and a blow can throw the body about (jolt).
 * Picture only: the fight itself never reads any of this (docs/ARCADE_FIGHT.md).
 */
import { P, POSE_SIZE, type HurtKind, type Pose } from './poses';

/** Per joint: speed relative to the pull asked for, and damping (1 = no overshoot). */
const SPEED = new Float32Array(POSE_SIZE).fill(1);
const DAMP = new Float32Array(POSE_SIZE).fill(0.82);
const set = (at: readonly number[], speed: number, damp: number): void => {
  for (const i of at) {
    SPEED[i] = speed;
    DAMP[i] = damp;
  }
};
const v3 = (i: number): number[] => [i, i + 1, i + 2];
set([P.headPitch, P.headYaw, P.headRoll], 0.66, 0.5); // the head snaps back last
set([P.pitch, P.yaw, P.roll], 0.9, 0.66);
set([P.hipY], 0.85, 0.6);
set([P.hipYaw, P.hipRoll], 1, 0.7);
set([...v3(P.handL), ...v3(P.handR)], 1.05, 0.68);
set([...v3(P.footL), ...v3(P.footR)], 1.15, 0.95); // planted feet must not wobble
set([P.elbowL, P.elbowR, P.toeL, P.toeR], 0.9, 0.7);
set([P.tumble, P.lift, P.spin], 1, 0.9);

/** Longest step the springs are worked out in; a slow picture takes several. */
const STEP = 1 / 240;

export class Joints {
  readonly at: Pose;
  private readonly v = new Float32Array(POSE_SIZE);

  constructor(
    start: Pose,
    /** Reduce motion: no overshoot and hardly a jolt. */
    private readonly calm = false,
  ) {
    this.at = Float32Array.from(start);
  }

  /** Pull towards `target` for `dt` seconds. `pull` = how hard (radians per second of the spring). */
  update(target: Pose, pull: number, dt: number): Pose {
    // a finished turn is the same as none: take the short way
    const turns = Math.round((this.at[P.spin] - target[P.spin]) / 360) * 360;
    this.at[P.spin] -= turns;
    const n = Math.min(60, Math.ceil(dt / STEP));
    if (!(n > 0)) return this.at;
    const h = Math.min(STEP, dt / n);
    for (let i = 0; i < POSE_SIZE; i++) {
      const w = Math.min(150, pull * SPEED[i]);
      const c = 2 * (this.calm ? 1 : DAMP[i]) * w;
      let x = this.at[i];
      let v = this.v[i];
      for (let k = 0; k < n; k++) {
        v = (v + (target[i] - x) * w * w * h) / (1 + c * h);
        x += v * h;
      }
      this.at[i] = x;
      this.v[i] = v;
    }
    return this.at;
  }

  /** A blow lands on this body. `facing` = the way it faces (drawn mirrored when -1), `power` 0..1. */
  jolt(kind: HurtKind, facing: 1 | -1, power: number): void {
    const k = (this.calm ? 0.2 : 1) * (0.5 + power);
    const v = this.v;
    v[P.hipZ] -= 2.6 * k;
    v[P.hipY] -= (kind === 'up' ? -2.4 : 1.4) * k;
    if (kind === 'gut') {
      v[P.pitch] += 620 * k;
      v[P.headPitch] += 420 * k;
    } else if (kind === 'side') {
      v[P.yaw] += 760 * k * facing;
      v[P.headYaw] += 900 * k * facing;
      v[P.headRoll] += 520 * k * facing;
    } else {
      v[P.pitch] -= 420 * k;
      v[P.headPitch] -= (kind === 'up' ? 1200 : 900) * k;
      v[P.headRoll] += 260 * k * facing;
    }
    for (const h of [P.handL, P.handR]) {
      v[h] += (h === P.handL ? 3 : -3) * k;
      v[h + 1] += 2.4 * k;
    }
  }

  /** A guarded blow: pushed back behind the arms. */
  shove(power: number): void {
    const k = (this.calm ? 0.2 : 1) * (0.5 + power);
    this.v[P.hipZ] -= 1.8 * k;
    this.v[P.pitch] -= 260 * k;
    this.v[P.headPitch] -= 200 * k;
    for (const h of [P.handL, P.handR]) this.v[h + 2] -= 3.4 * k;
  }

  /** The whole body hits the boards: it bounces, and arms, legs and head fly up after it. */
  thud(): void {
    const k = this.calm ? 0.15 : 1;
    const v = this.v;
    v[P.lift] += 5.5 * k;
    v[P.tumble] += 260 * k;
    v[P.headPitch] += 700 * k;
    v[P.handL + 2] += 13 * k;
    v[P.handR + 2] += 10 * k;
    v[P.footL + 2] += 5 * k;
    v[P.footL + 1] += 7 * k;
    v[P.footR + 1] += 9 * k;
  }

  /** Feet meet the floor: the knees take it. */
  land(power: number): void {
    const k = this.calm ? 0.2 : 1;
    this.v[P.hipY] -= 3.4 * power * k;
    this.v[P.pitch] += 180 * power * k;
    this.v[P.handL + 1] -= 4 * power * k;
    this.v[P.handR + 1] -= 4 * power * k;
  }
}
