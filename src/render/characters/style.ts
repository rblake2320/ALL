/**
 * Style layer (phase 3 step 1, docs/CHARACTER_BUILD.md §5): the zombie's chosen walk, idle and stance drawn on the
 * SHARED rig at runtime, so every body (Classic, cast, premium) gets every style without new clip files.
 *
 * - Stance: a constant carriage of the spine, chest, neck and head (upright straightens the hunch, lopsided tilts the
 *   body to one side). Off while the clip is seated, lying, crawling or bent to the floor (OFF_FEET_ANIMS and the
 *   hands-down prone clips).
 * - Walk: every variant plays the shared 'walk' clip at its own speed (WALK_TIME_SCALE in plan.ts); this layer adds
 *   the upper-body motion of each variant over it (limp's deeper dip onto the stiff leg in step with the clip,
 *   drag-foot's lean away from it, stagger's irregular roll, sway's side roll, march's straight back, sneak's low
 *   lean). A zombie that lost a leg hops on its own clip and keeps only its stance.
 * - Idle: a small motion over the idle clip (twitch, head tilt, a scratch of the head, a humming bob).
 *
 * Every offset is a pure function of render time and a per-zombie seed (no randomness, nothing the simulation sees).
 * The default style (shamble, sway, hunched) is all zeros, so a zombie without a style is drawn exactly as before:
 * the layer then edits no bone at all.
 *
 * Like the posture layer (posture.ts) the edit is a pre-multiplied rotation about the build's semantic axes, applied
 * after the AnimationMixer and undone (restore()) before it runs again, allocation free per frame. Rigs apply it after
 * the posture layer and restore it before the posture layer (reverse order: both may touch the neck, head and
 * shoulders). Arm channels (the scratch) are only applied when the carry hold layer is idle and nothing is carried, so
 * the hold layer's own restore (called outside update) never meets an arm this layer edited, and never on a hand that
 * holds a cast body's sculpted prop (styleScratchArm).
 */
import * as THREE from 'three';
import type { AnyAnimState, LimbState } from '../../shared/appearance';
import { DEFAULT_STYLE, type FullZombieStyle, type IdleStyleId, type StanceId, type WalkStyleId } from '../../shared/zombieStyle';

/** The slots this layer draws (the resting face is the face's and the posture layer's job, the groan the audio's). */
export type MotionStyle = Pick<FullZombieStyle, 'walk' | 'idle' | 'stance'>;
import { HANDS_DOWN_PRONE_ANIMS, OFF_FEET_ANIMS } from './plan';

export const STYLE_BONES = [
  'spine', 'chest', 'neck', 'head', 'shoulder_L', 'shoulder_R', 'upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R',
] as const;
export type StyleBone = (typeof STYLE_BONES)[number];
/** Floats per style frame: (x, y, z) degrees for each STYLE_BONES entry. */
export const STYLE_SIZE = STYLE_BONES.length * 3;
/** Bones 0..5 carry the body (spine to shoulders); 6..9 are the arm channels used by the scratch idle. */
const ARM_FROM = 6;
/**
 * Largest offset on a body bone (small enough never to fight the clip underneath) and on an arm bone (the scratch has
 * to lift a hanging arm to the head), in degrees.
 */
export const STYLE_MAX_BODY_DEG = 16;
export const STYLE_MAX_ARM_DEG = 130;

const TAU = Math.PI * 2;
const SPINE = 0;
const CHEST = 1;
const NECK = 2;
const HEAD = 3;
const SHOULDER_L = 4;
const SHOULDER_R = 5;
const UPPERARM_L = 6;
const FOREARM_L = 7;
const UPPERARM_R = 8;
const FOREARM_R = 9;

function add(out: Float32Array, bone: number, x: number, y: number, z: number, w: number): void {
  out[bone * 3] += x * w;
  out[bone * 3 + 1] += y * w;
  out[bone * 3 + 2] += z * w;
}

const fin = (t: number): number => (Number.isFinite(t) ? t : 0);
const frac = (x: number): number => x - Math.floor(x);
/** Smooth 0 -> 1 -> 0 bump over u in [0, 1] (0 outside). */
const bump = (u: number): number => (u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u) ** 2);

/** Stance carriage (constant), weighted by `w`, added into `out`. Hunched is the clips' own pose: zero. */
export function addStance(stance: StanceId, w: number, out: Float32Array): void {
  if (!(w > 0)) return;
  switch (stance) {
    case 'upright': // straighten the hunch, chin level
      add(out, SPINE, -6, 0, 0, w);
      add(out, CHEST, -5, 0, 0, w);
      add(out, NECK, -2, 0, 0, w);
      add(out, HEAD, 4, 0, 0, w);
      break;
    case 'lopsided': // the whole upper body leans to one side, the head half catches it
      add(out, SPINE, 0, 5, 0, w);
      add(out, CHEST, 0, 4, 0, w);
      add(out, NECK, 0, -3, 0, w);
      add(out, HEAD, 0, -3, 2, w);
      break;
    default:
      break;
  }
}

/**
 * A smooth pulse (0..1) at `center` of a cycle phase (0..1, wrapping), `width` either side; 0 elsewhere. Matches the
 * build's pulse() timing of the walk clip (clips_move.py: lurch 0.26, sag 0.77).
 */
export function phasePulse(phaseIn: number, center: number, width: number): number {
  const p = frac(fin(phaseIn));
  let d = Math.abs(p - center);
  if (d > 0.5) d = 1 - d;
  return d >= width ? 0 : Math.cos((Math.PI / 2) * (d / width)) ** 2;
}

/**
 * Upper-body motion of a walk variant, weighted by `w`, added into `out`. `t` is the walk clock (s, advancing with
 * the cycle's speed); `phase` is where the shared walk clip is in its 1 s cycle (0..1), so limp's dip lands on the
 * clip's own sag onto the stiff right leg.
 */
export function addWalk(walk: WalkStyleId, tIn: number, phase: number, w: number, out: Float32Array): void {
  if (!(w > 0)) return;
  const t = fin(tIn);
  switch (walk) {
    case 'limp': {
      // a heavier drop onto the stiff right leg on every sag beat: the body pitches and rolls over it
      const dip = phasePulse(phase, 0.77, 0.18);
      add(out, SPINE, 5 * dip, -6 * dip, 0, w);
      add(out, CHEST, 2 * dip, -3 * dip, 0, w);
      add(out, HEAD, -3 * dip, 3 * dip, 0, w);
      break;
    }
    case 'stagger': {
      // irregular roll: two sines of unrelated frequency never repeat in step; a slower yaw on top
      const roll = 5 * Math.sin(TAU * 0.53 * t) + 3 * Math.sin(TAU * 1.37 * t + 1.1);
      const yaw = 3 * Math.sin(TAU * 0.71 * t + 0.4);
      add(out, SPINE, 1.5, roll * 0.6, yaw, w);
      add(out, CHEST, 0, roll * 0.4, yaw * 0.5, w);
      add(out, HEAD, 0, -roll * 0.3, 0, w);
      break;
    }
    case 'march': // a straight back and a lifted chin
      add(out, SPINE, -5, 0, 0, w);
      add(out, CHEST, -5, 0, 0, w);
      add(out, HEAD, 2, 0, 0, w);
      break;
    case 'sneak': // low over the walk, the head up to watch ahead
      add(out, SPINE, 8, 0, 0, w);
      add(out, CHEST, 6, 0, 0, w);
      add(out, NECK, -4, 0, 0, w);
      add(out, HEAD, -6, 0, 0, w);
      break;
    case 'sway': {
      const s = Math.sin(TAU * 0.85 * t);
      add(out, SPINE, 0, 5 * s, 0, w);
      add(out, CHEST, 0, 3 * s, 0, w);
      add(out, HEAD, 0, -2 * s, 0, w);
      break;
    }
    case 'dragFoot': {
      // leans away from the dragged right foot, eyes down on it, and hitches up over the good leg each step
      const hitch = phasePulse(phase, 0.26, 0.2);
      add(out, SPINE, 3, 4, 0, w);
      add(out, CHEST, 0, 2 + 3 * hitch, 0, w);
      add(out, HEAD, 5, -2, 0, w);
      break;
    }
    default: // shamble: the clip alone
      break;
  }
}

/**
 * Idle motion at idle time `t` (s) for a zombie with `seed`, weighted by `w`, added into `out`. `arm` is the arm the
 * scratch may raise ('L' or 'R'), or null to leave both arms alone (carrying, holding, or no usable arm).
 */
export function addIdle(idle: IdleStyleId, tIn: number, seed: number, arm: 'L' | 'R' | null, w: number, out: Float32Array): void {
  if (!(w > 0)) return;
  const t = fin(tIn);
  const phase = ((seed >>> 0) % 1000) / 1000;
  switch (idle) {
    case 'twitch': {
      // a sharp jerk of the head every 2.6 s, alternating sides
      const n = t / 2.6 + phase;
      const p = bump(frac(n) / 0.12);
      const dir = Math.floor(n) % 2 === 0 ? 1 : -1;
      add(out, NECK, 0, 4 * p * dir, 0, w);
      add(out, HEAD, 0, 0, 10 * p * dir, w);
      add(out, SHOULDER_L, 0, -6 * p, 0, w);
      break;
    }
    case 'headTilt':
      add(out, NECK, 0, 3, 0, w);
      add(out, HEAD, 0, 11 + 1.5 * Math.sin(TAU * 0.3 * t + phase * TAU), 0, w);
      break;
    case 'scratch': {
      // every 5 s the hand comes up to scratch the head for ~2.2 s; the head leans into it
      const e = bump(frac(t / 5 + phase) / 0.44);
      if (e <= 0) break;
      // (angles fitted on the classic rig's idle: the hand ends beside the top of the head, ~4 cm off the skull)
      const wiggle = 8 * Math.sin(TAU * 5 * t);
      if (arm === 'L') {
        add(out, SHOULDER_L, 0, -8 * e, 0, w);
        add(out, UPPERARM_L, -120 * e, 0, 0, w);
        add(out, FOREARM_L, (-120 + wiggle) * e, 0, 0, w);
        add(out, HEAD, 0, 6 * e, 0, w);
      } else if (arm === 'R') {
        // the left side's motion mirrored (x, -y, -z), as posture.ts mirrors the shoulders
        add(out, SHOULDER_R, 0, 8 * e, 0, w);
        add(out, UPPERARM_R, -120 * e, 0, 0, w);
        add(out, FOREARM_R, (-120 + wiggle) * e, 0, 0, w);
        add(out, HEAD, 0, -6 * e, 0, w);
      }
      break;
    }
    case 'hum': {
      const b = Math.sin(TAU * 0.55 * t + phase * TAU);
      add(out, CHEST, 1.5 * b, 0, 0, w);
      add(out, NECK, 2 * b, 0, 0, w);
      add(out, HEAD, 4 * b, 0, 0, w);
      break;
    }
    default: // sway: the idle clip already sways
      break;
  }
}

/**
 * The arm the scratch idle may raise: the left, else the right; never an arm that is lost, that holds a sculpted prop
 * (`propL` / `propR`: a cast body's shield, cane, phone or a prop welded into the hand, heldProps.ts) or, with `busy`,
 * any arm (something is carried, or the carry hold pose is still on).
 */
export function styleScratchArm(limbs: LimbState, busy: boolean, propL: boolean, propR: boolean): 'L' | 'R' | null {
  if (busy) return null;
  if (limbs.armL !== 'missing' && !propL) return 'L';
  if (limbs.armR !== 'missing' && !propR) return 'R';
  return null;
}

/** How strongly the stance applies over `clip` (0..1): off for seated, lying, crawling and floor-bent clips. */
export function styleStandGain(clip: AnyAnimState): number {
  return OFF_FEET_ANIMS.has(clip) || HANDS_DOWN_PRONE_ANIMS.has(clip) ? 0 : 1;
}

/** The clip the walk variant's upper-body motion rides on: the shared walk (a lost leg's hop keeps its own motion). */
export function isStyleWalkClip(clip: AnyAnimState): boolean {
  return clip === 'walk';
}

/** Weights of one frame, summed over the crossfading clips by the rig. */
export interface StyleWeights {
  /** Stance weight (Σ clip weight × styleStandGain). */
  stand: number;
  /** Walk-variant weight (Σ weight of the walk clip × how much the walker is moving). */
  loco: number;
  /** Idle-variant weight (Σ weight of the idle clip). */
  idle: number;
}

/**
 * The whole style frame (degrees) into `out` (STYLE_SIZE floats). Pure. All zero for the default style, and for
 * any style while every weight is 0. Arm channels stay zero unless `arm` names a free arm.
 */
const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

export function styleFrame(style: MotionStyle, wts: StyleWeights, walkT: number, walkPhase: number, idleT: number, seed: number, arm: 'L' | 'R' | null, out: Float32Array): Float32Array {
  out.fill(0);
  addStance(style.stance, clamp01(wts.stand), out);
  addWalk(style.walk, walkT, walkPhase, clamp01(wts.loco), out);
  addIdle(style.idle, idleT, seed, arm, clamp01(wts.idle), out);
  return out;
}

const DEG = Math.PI / 180;
const X_SEM = new THREE.Vector3(1, 0, 0); // character lateral (+ = left)
const Y_SEM = new THREE.Vector3(0, 0, -1); // Blender +Y (back) in glTF / three axes
const Z_SEM = new THREE.Vector3(0, 1, 0); // up

/** Per-rig style state: the chosen style, its clocks and the bones it edits (see module doc). */
export class StyleLayer {
  private readonly bones: (THREE.Object3D | null)[];
  /** Semantic x / y / z axes of each bone in its parent's rest frame. */
  private readonly axes: THREE.Vector3[][];
  private readonly saved: THREE.Quaternion[];
  private readonly frame = new Float32Array(STYLE_SIZE);
  private readonly qa = new THREE.Quaternion();
  private readonly qb = new THREE.Quaternion();
  private style: MotionStyle = { ...DEFAULT_STYLE };
  private plain = true;
  private idleT = 0;
  private walkT = 0;
  /** 0..1: an arm that has just become free (carry put down, hold faded) eases in instead of popping mid-scratch. */
  private armRamp = 0;
  private armSide: 'L' | 'R' | null = null;
  /** Which bones were edited last frame (restore only those). */
  private readonly edited = new Uint8Array(STYLE_BONES.length);
  private applied = false;

  /** `find` resolves bone names on a rig still in its REST pose (axes are measured from it). */
  constructor(find: (name: string) => THREE.Object3D | null | undefined) {
    this.bones = STYLE_BONES.map((n) => find(n) ?? null);
    this.saved = STYLE_BONES.map(() => new THREE.Quaternion());
    const pq = new THREE.Quaternion();
    this.axes = this.bones.map((b) => {
      if (b?.parent) b.parent.getWorldQuaternion(pq);
      else pq.identity();
      pq.invert();
      return [X_SEM.clone().applyQuaternion(pq), Y_SEM.clone().applyQuaternion(pq), Z_SEM.clone().applyQuaternion(pq)];
    });
  }

  /** The style to draw (already resolved: every slot filled). */
  setStyle(style: MotionStyle): void {
    this.style = { walk: style.walk, idle: style.idle, stance: style.stance };
    this.plain = style.walk === DEFAULT_STYLE.walk && style.idle === DEFAULT_STYLE.idle && style.stance === DEFAULT_STYLE.stance;
  }

  /** True when the layer is drawing something this frame (tests / debugging). */
  get active(): boolean {
    return this.applied;
  }

  /** Undo last frame's edit (call before the AnimationMixer runs, and before the posture layer's restore). */
  restore(): void {
    if (!this.applied) return;
    for (let i = 0; i < this.bones.length; i++) if (this.edited[i]) this.bones[i]?.quaternion.copy(this.saved[i]);
    this.edited.fill(0);
    this.applied = false;
  }

  /**
   * Advance the clocks and apply this frame's style. `walkRate` is the walk cycle's own speed (its clip time scale),
   * so a variant's sway keeps step with the feet; `walkPhase` is the walk clip's place in its cycle (0..1); `arm` is
   * the arm the scratch may use (null = none).
   */
  apply(dtIn: number, wts: StyleWeights, walkRate: number, walkPhase: number, seed: number, arm: 'L' | 'R' | null): void {
    const dt = Number.isFinite(dtIn) && dtIn > 0 ? dtIn : 0;
    this.idleT += dt;
    this.walkT += dt * (Number.isFinite(walkRate) && walkRate > 0 ? walkRate : 0);
    // keep the clocks small (float precision over a long session); every motion repeats within 1000 s closely enough
    if (this.idleT > 1e5) this.idleT -= 1e5;
    if (this.walkT > 1e5) this.walkT -= 1e5;
    if (arm !== this.armSide) {
      this.armSide = arm;
      this.armRamp = 0;
    }
    this.armRamp = arm === null ? 0 : Math.min(1, this.armRamp + dt / 0.4);
    if (this.plain) return; // the default style draws nothing: today's pose, untouched
    const f = styleFrame(this.style, wts, this.walkT, walkPhase, this.idleT, seed, arm, this.frame);
    for (let i = ARM_FROM * 3; i < STYLE_SIZE; i++) f[i] *= this.armRamp;
    for (let i = 0; i < this.bones.length; i++) {
      const b = this.bones[i];
      const x = f[i * 3];
      const y = f[i * 3 + 1];
      const z = f[i * 3 + 2];
      if (!b || Math.abs(x) + Math.abs(y) + Math.abs(z) < 0.01) continue;
      if (i >= ARM_FROM && arm === null) continue;
      const ax = this.axes[i];
      this.saved[i].copy(b.quaternion);
      // same order as posture.ts: x applied first -> D = Rz * Ry * Rx
      this.qa.setFromAxisAngle(ax[2], z * DEG);
      this.qb.setFromAxisAngle(ax[1], y * DEG);
      this.qa.multiply(this.qb);
      this.qb.setFromAxisAngle(ax[0], x * DEG);
      this.qa.multiply(this.qb);
      b.quaternion.premultiply(this.qa);
      this.edited[i] = 1;
      this.applied = true;
    }
  }
}
