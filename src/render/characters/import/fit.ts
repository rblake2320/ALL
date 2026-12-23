/**
 * Fits an imported character to the shared clips the way the Blender build fits the game's own bodies
 * (tools/blender/cast/lib/measure.py): the clips are played on the converted body with the runtime's own retarget rule,
 * the mesh is skinned on the CPU, and the pelvis values are chosen so the character sits on seats, keeps its feet above the
 * floor while seated and lies on a mattress. Also scales the carry anchors to its arms.
 */
import * as THREE from 'three';
import { DIM } from '../../../shared/dimensions';
import { DEFAULT_PELVIS_RULE, SIT_THIGH_LIFT_MAX, retargetClip } from '../cast';
import type { RetargetInfo } from '../cast';
import { REST_BONES } from './restPose';

/** Lowest point of the classic body's seat in 'sit' and of its back in 'sleep', and the middle of the lying body. */
export const CLASSIC_SEAT_MIN = 0.402;
export const CLASSIC_BACK_LOW = -0.018;
export const CLASSIC_LIE_CENTER = 0.013;
export const CLASSIC_KNEE_Z = 0.272;
const SEAT_AHEAD = 0.12;
const FLOOR_GAP = 0.003;
const SIT_CLIPS = ['sit', 'sitEat', 'sitTalk', 'sitTV', 'sitComputer', 'sitRead', 'sitChess'] as const;

export interface FitBody {
  /** Rest positions (m, feet on 0, front +Z). */
  positions: Float32Array;
  /** Four bones (index into REST_BONES) and weights per vertex. */
  bones: Uint8Array;
  weights: Float32Array;
  /** Rest local position of every bone (REST_BONES order). */
  local: readonly (readonly [number, number, number])[];
}

export interface FitSource {
  /** zombie.glb: scene (rest pose, Rig extras) and prepared clips. */
  scene: THREE.Object3D;
  clips: ReadonlyMap<string, THREE.AnimationClip>;
}

export interface FitResult {
  pelvisRest: [number, number, number];
  pelvisScale: number;
  seatPelvisOffset: [number, number, number];
  lyingOffset: [number, number, number];
  sitThighLift: number;
  sitThighLiftByClip: Record<string, number>;
}

const INDEX = new Map(REST_BONES.map((b, i) => [b[0], i]));
const PARENT = REST_BONES.map((b) => (b[1] === null ? -1 : INDEX.get(b[1])!));
const ROT = REST_BONES.map((b) => new THREE.Quaternion(...b[3]).normalize());
const NAMES = new Set(REST_BONES.map((b) => b[0]));
const bone = (n: string): number => INDEX.get(n)!;

function matrices(local: readonly (readonly [number, number, number])[], rot: readonly THREE.Quaternion[], pelvis: readonly number[]): THREE.Matrix4[] {
  const out: THREE.Matrix4[] = [];
  const one = new THREE.Vector3(1, 1, 1);
  REST_BONES.forEach((b, i) => {
    const p = b[0] === 'pelvis' ? pelvis : local[i];
    const m = new THREE.Matrix4().compose(new THREE.Vector3(p[0], p[1], p[2]), rot[i], one);
    out.push(PARENT[i] < 0 ? m : m.premultiply(out[PARENT[i]]));
  });
  return out;
}

/** Plays clips on the body. */
export class Poser {
  private readonly bind: THREE.Matrix4[];

  constructor(private readonly body: FitBody, private readonly source: FitSource) {
    this.bind = matrices(body.local, ROT, body.local[bone('pelvis')]).map((m) => m.invert());
  }

  info(fit: FitResult): RetargetInfo {
    const rest = new Map(REST_BONES.map((b, i) => [b[0], ROT[i]]));
    const zp = this.source.scene.getObjectByName('pelvis')?.position;
    return {
      castRest: rest, zombieRest: rest, zombiePelvis: zp ? [zp.x, zp.y, zp.z] : [0, 0.66, 0], castPelvis: fit.pelvisRest,
      pelvisScale: fit.pelvisScale, seatPelvisOffset: fit.seatPelvisOffset, lyingOffset: fit.lyingOffset,
      sitThighLift: fit.sitThighLift, sitThighLiftByClip: fit.sitThighLiftByClip, sitClips: DEFAULT_PELVIS_RULE.sitClips,
    };
  }

  /** Bone matrices of `clip` at share `u` (0..1) of its length, or null when zombie.glb has no such clip. */
  pose(clip: string, u: number, fit: FitResult): THREE.Matrix4[] | null {
    const src = this.source.clips.get(clip);
    if (!src) return null;
    const c = retargetClip(src, this.info(fit), NAMES);
    const rot = ROT.map((q) => q.clone());
    let pelvis: number[] = [...this.body.local[bone('pelvis')]];
    for (const t of c.tracks) {
      const dot = t.name.lastIndexOf('.');
      const i = INDEX.get(t.name.slice(0, dot));
      if (i === undefined) continue;
      const v = (t as unknown as { createInterpolant(): { evaluate(t: number): ArrayLike<number> } }).createInterpolant().evaluate(c.duration * u);
      if (t.name.endsWith('.quaternion')) rot[i].set(v[0], v[1], v[2], v[3]).normalize();
      else if (t.name === 'pelvis.position') pelvis = [v[0], v[1], v[2]];
    }
    return matrices(this.body.local, rot, pelvis);
  }

  /** Places of the vertices `which` in a pose (x, y, z per vertex). */
  skin(pose: readonly THREE.Matrix4[], which: ArrayLike<number>): Float32Array {
    const skin = pose.map((m, i) => new THREE.Matrix4().multiplyMatrices(m, this.bind[i]).elements);
    const { positions: p, bones, weights } = this.body;
    const out = new Float32Array(which.length * 3);
    for (let k = 0; k < which.length; k++) {
      const i = which[k];
      for (let j = 0; j < 4; j++) {
        const w = weights[i * 4 + j];
        if (!w) continue;
        const e = skin[bones[i * 4 + j]];
        for (let a = 0; a < 3; a++) out[k * 3 + a] += w * (e[a] * p[i * 3] + e[4 + a] * p[i * 3 + 1] + e[8 + a] * p[i * 3 + 2] + e[12 + a]);
      }
    }
    return out;
  }
}

/** The bone that moves a vertex most. */
export function strongest(body: Pick<FitBody, 'bones' | 'weights'>, i: number): string {
  let b = 0;
  for (let k = 1; k < 4; k++) if (body.weights[i * 4 + k] > body.weights[i * 4 + b]) b = k;
  return REST_BONES[body.bones[i * 4 + b]][0];
}

function pick(body: FitBody, test: (bone: string, y: number, z: number) => boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < body.positions.length / 3; i++) if (test(strongest(body, i), body.positions[i * 3 + 1], body.positions[i * 3 + 2])) out.push(i);
  return out;
}

/** Hip mass: what touches a seat. */
export function seatVertices(body: FitBody): number[] {
  const hip = body.local[bone('pelvis')][1] + body.local[bone('thigh_L')][1];
  const thigh = Math.hypot(...body.local[bone('shin_L')]);
  const band = (y: number): boolean => y > hip - 0.35 * thigh && y < hip + 0.12;
  const pelvis = pick(body, (b, y) => b === 'pelvis' && band(y));
  return pelvis.length >= 20 ? pelvis : pick(body, (b, y) => /^(pelvis|thigh_[LR])$/.test(b) && band(y));
}

const lowest = (p: Float32Array, test: (z: number) => boolean = () => true): number => {
  let lo = Infinity;
  for (let i = 0; i < p.length; i += 3) if (test(p[i + 2]) && p[i + 1] < lo) lo = p[i + 1];
  return lo;
};

/** Lowest point of the hip mass in 'sit'. */
export function seatLow(poser: Poser, seat: readonly number[], fit: FitResult): number {
  let lo = Infinity;
  for (const u of [0, 0.5]) {
    const pose = poser.pose('sit', u, fit);
    if (!pose) continue;
    const pz = pose[bone('pelvis')].elements[14];
    lo = Math.min(lo, lowest(poser.skin(pose, seat), (z) => z < pz + SEAT_AHEAD));
  }
  return lo;
}

const clamp = (v: number, m: number): number => Math.max(-m, Math.min(m, v));
const round = (v: number): number => Math.round(v * 1e4) / 1e4;

export function fitBody(body: FitBody, source: FitSource): FitResult {
  const pelvis = body.local[bone('pelvis')];
  const fit: FitResult = {
    pelvisRest: [pelvis[0], pelvis[1], pelvis[2]],
    pelvisScale: Math.max(0.35, Math.min(2.8, pelvis[1] / 0.66)),
    seatPelvisOffset: [0, 0, 0], lyingOffset: [0, 0, 0], sitThighLift: 0, sitThighLiftByClip: {},
  };
  const poser = new Poser(body, source);
  const seat = seatVertices(body);
  const low = seatLow(poser, seat, fit);
  if (Number.isFinite(low)) fit.seatPelvisOffset[1] = round(clamp(CLASSIC_SEAT_MIN - low, 0.45));
  const mid = poser.pose('sit', 0.5, fit);
  if (mid) {
    const knee = Math.max(mid[bone('shin_L')].elements[14], mid[bone('shin_R')].elements[14]);
    const forward = Math.min(0.15, Math.max(0, CLASSIC_KNEE_Z - knee));
    fit.seatPelvisOffset[2] = forward >= 0.005 ? round(forward) : 0;
  }
  const feet = pick(body, (b, y) => /^(shin|foot)_[LR]$/.test(b) && y < 0.12);
  for (const clip of SIT_CLIPS) {
    const under = (lift: number): number => {
      let lo = Infinity;
      for (const u of [0, 0.5, 1]) {
        const pose = poser.pose(clip, u, { ...fit, sitThighLiftByClip: { [clip]: lift } });
        if (pose) lo = Math.min(lo, lowest(poser.skin(pose, feet)));
      }
      return lo;
    };
    // smallest lift that keeps the feet on the floor, to half a degree
    let lift = 0;
    if (feet.length && under(0) < FLOOR_GAP) {
      let a = 0;
      let b = SIT_THIGH_LIFT_MAX;
      if (under(b) < FLOOR_GAP) lift = b;
      else {
        while (b - a > 0.5) {
          const m = (a + b) / 2;
          if (under(m) < FLOOR_GAP) a = m;
          else b = m;
        }
        lift = Math.ceil(b * 2) / 2;
      }
    }
    fit.sitThighLiftByClip[clip] = lift;
    fit.sitThighLift = Math.max(fit.sitThighLift, lift);
  }
  // lying: the back on the mattress; hats and hair may sink in a little, capes fold
  const hip = pelvis[1] + body.local[bone('thigh_L')][1];
  const back = pick(body, (b, y, z) => (b === 'spine' || b === 'chest') && !(z < -0.3 && y < hip));
  const torso = back.length ? back : pick(body, (b) => b === 'pelvis');
  const lie = [0, 0.5].map((u) => poser.pose('sleep', u, fit)).filter((x): x is THREE.Matrix4[] => x !== null);
  if (lie.length && torso.length) {
    let lo = 0;
    for (const p of lie) lo += lowest(poser.skin(p, torso)) / lie.length;
    fit.lyingOffset[1] = round(clamp(CLASSIC_BACK_LOW - lo, 0.45));
    const all = poser.skin(lie[0], pick(body, () => true));
    let a = Infinity;
    let b = -Infinity;
    for (let i = 2; i < all.length; i += 3) {
      a = Math.min(a, all[i]);
      b = Math.max(b, all[i]);
    }
    fit.lyingOffset[2] = round(clamp(CLASSIC_LIE_CENTER - (a + b) / 2, 0.45));
  }
  return fit;
}
/** Middle (z) of the classic body in 'sleep'. */

/** zombie.glb's carry anchors with their offsets scaled to this body's arms (JSON text for the Rig extras), or null. */
export function scaledAnchors(source: FitSource, armRatio: number): string | null {
  const raw: unknown = source.scene.getObjectByName('Rig')?.userData.carryAnchors;
  let data: unknown = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object') return null;
  const k = Math.max(0.5, Math.min(1.6, armRatio));
  const scale = (e: unknown): unknown => {
    if (!e || typeof e !== 'object') return e;
    const { matrix, extra } = e as { matrix?: unknown; extra?: unknown };
    if (!Array.isArray(matrix) || matrix.length !== 16) return e;
    const m = (matrix as number[]).map((v, i) => (i >= 12 && i < 15 ? Math.round(v * k * 1e6) / 1e6 : v));
    return { ...e, matrix: m, ...(extra ? { extra: scale(extra) } : {}) };
  };
  return JSON.stringify(Object.fromEntries(Object.entries(data as Record<string, unknown>).map(([n, e]) => [n, scale(e)])));
}

/** Seat height the fits aim at (docs / tests). */
export const SEAT = DIM.SEAT_HEIGHT;
