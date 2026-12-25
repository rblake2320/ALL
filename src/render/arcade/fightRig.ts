/**
 * Draws Arcade Fight poses (poses.ts) on the shared 22-bone skeleton: the trunk is turned directly, arms and legs reach
 * their hand and foot targets with two-bone inverse kinematics. Rest directions come from the shared rest skeleton
 * (REST_BONES), bone lengths from the body itself, so cast, premium, classic and imported bodies all work.
 *
 * Runs after the rig's own update and is undone (restore) before the next one, like the posture and style layers:
 * the animation mixer writes only values that changed, so nothing of this may stay in the skeleton.
 */
import * as THREE from 'three';
import { REST_BONES } from '../characters/import/restPose';
import { P, POSE_SIZE, type Pose } from './poses';

const DEG = Math.PI / 180;
const NAMES = REST_BONES.map((b) => b[0]);
const REST_LOCAL = new Map(REST_BONES.map((b) => [b[0], new THREE.Quaternion(b[3][0], b[3][1], b[3][2], b[3][3]).normalize()]));
const REST_WORLD = new Map<string, THREE.Quaternion>();
for (const [name, parent] of REST_BONES) {
  const q = REST_LOCAL.get(name)!.clone();
  if (parent) q.premultiply(REST_WORLD.get(parent)!);
  REST_WORLD.set(name, q);
}

const REQUIRED = ['root', 'pelvis', 'spine', 'chest', 'neck', 'head', ...['L', 'R'].flatMap((s) => [`shoulder_${s}`, `upperarm_${s}`, `forearm_${s}`, `hand_${s}`, `thigh_${s}`, `shin_${s}`, `foot_${s}`])];

/**
 * Two-bone reach: where the middle joint goes so a limb of lengths `a` and `b` starting at `from` ends at `to`, bending
 * towards `pole`. `to` is pulled in when it is out of reach. Pure; writes `mid` and `end`.
 */
export function reach(from: THREE.Vector3, to: THREE.Vector3, a: number, b: number, pole: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3): void {
  const dir = end.copy(to).sub(from);
  let d = dir.length();
  if (d < 1e-6) {
    dir.set(0, -1, 0);
    d = 1e-6;
  } else dir.multiplyScalar(1 / d);
  const len = Math.min(Math.max(d, Math.abs(a - b) + 1e-3), (a + b) * 0.998);
  const along = (a * a - b * b + len * len) / (2 * len);
  const out = Math.sqrt(Math.max(0, a * a - along * along));
  // the pole's part at right angles to the limb
  mid.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (mid.lengthSq() < 1e-8) mid.set(dir.y, -dir.x, 0).addScaledVector(dir, 0);
  if (mid.lengthSq() < 1e-8) mid.set(1, 0, 0);
  mid.normalize().multiplyScalar(out).addScaledVector(dir, along).add(from);
  end.copy(dir).multiplyScalar(len).add(from);
}

export type Limb4 = 'handL' | 'handR' | 'footL' | 'footR';

/** A hand crossing the chest is at least this far in front of the shoulder (arm lengths). */
const AHEAD = 0.3;
/** ... and may be further back the further out it is. */
const OPEN = 1.8;
const BACK = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
/**
 * Keep a hand where a shoulder lets it go: not through the chest and not behind the back. `to`: from the shoulder to the
 * hand, in arm lengths. A pose gives it by the ring, and the more the chest is turned, the further behind that can be. It
 * is moved outwards and forwards, always the same way, so a hand on its path never jumps. Changes and returns `to`.
 */
export function inFront(to: THREE.Vector3, side: 1 | -1, chest: THREE.Quaternion): THREE.Vector3 {
  to.applyQuaternion(BACK.copy(chest).invert());
  const out = to.x * side;
  // above the shoulders there is room behind the head
  const need = 1 - THREE.MathUtils.smoothstep(to.y, 0.25, 0.6);
  const line = (x: number): number => Math.max(-0.5, AHEAD - OPEN * Math.max(0, x));
  if (need > 0 && to.z < line(out)) {
    let [a, b] = [0, 3];
    for (let i = 0; i < 16; i++) {
      const s = (a + b) / 2;
      if (to.z + 0.8 * s < line(out + 0.6 * s)) a = s;
      else b = s;
    }
    to.x += side * 0.6 * b * need;
    to.z += 0.8 * b * need;
  }
  return to.applyQuaternion(chest);
}

export class FightRig {
  private readonly bones = new Map<string, THREE.Object3D>();
  private readonly savedQ = new Map<string, THREE.Quaternion>();
  private readonly savedRoot = new THREE.Vector3();
  private readonly savedPelvis = new THREE.Vector3();
  private applied = false;
  private readonly pelvisRest = new THREE.Vector3();
  readonly legLength: number;
  readonly armLength: number;
  /** Neck-top height of the standing body in metres, with the scale the body is drawn at. */
  readonly stature: number;
  private readonly ankle: number;
  private readonly world = new Map<string, THREE.Quaternion>();
  private readonly v = Array.from({ length: 8 }, () => new THREE.Vector3());
  private readonly q = Array.from({ length: 6 }, () => new THREE.Quaternion());
  private readonly e = new THREE.Euler();
  private readonly chestAt = new THREE.Vector3();

  /** Null when the object is not a body on the shared skeleton (the capsule stand-in, a broken import). */
  static on(object: THREE.Object3D): FightRig | null {
    const found = new Map<string, THREE.Object3D>();
    object.traverse((o) => {
      if (NAMES.includes(o.name) && !found.has(o.name)) found.set(o.name, o);
    });
    return REQUIRED.every((n) => found.has(n)) ? new FightRig(object, found) : null;
  }

  private constructor(object: THREE.Object3D, found: Map<string, THREE.Object3D>) {
    for (const n of REQUIRED) {
      this.bones.set(n, found.get(n)!);
      this.savedQ.set(n, new THREE.Quaternion());
      this.world.set(n, new THREE.Quaternion());
    }
    const len = (n: string): number => this.bone(n).position.length();
    this.legLength = len('shin_L') + len('foot_L');
    this.armLength = len('forearm_L') + len('hand_L');
    this.pelvisRest.copy(restPelvis(object) ?? new THREE.Vector3(0, this.legLength - this.bone('thigh_L').position.y + 0.07, 0));
    const trunk = ['spine', 'chest', 'neck', 'head'].reduce((y, n) => y + this.bone(n).position.y, this.pelvisRest.y);
    this.stature = trunk * this.bone('root').getWorldScale(this.chestAt).y;
    this.ankle = Math.max(0.02, this.pelvisRest.y + this.bone('thigh_L').position.y - this.legLength);
  }

  private bone(n: string): THREE.Object3D {
    return this.bones.get(n)!;
  }

  /** Bone lookup for effects (a glow on the fist, stars over the head). */
  joint(n: string): THREE.Object3D | null {
    return this.bones.get(n) ?? null;
  }

  restore(): void {
    if (!this.applied) return;
    for (const [n, q] of this.savedQ) this.bone(n).quaternion.copy(q);
    this.bone('root').position.copy(this.savedRoot);
    this.bone('pelvis').position.copy(this.savedPelvis);
    this.applied = false;
  }

  /** Set the skeleton to `p`, `weight` 0..1 over whatever the clip shows. */
  apply(p: Pose, weight = 1): void {
    if (this.applied) this.restore();
    if (!(weight > 0) || p.length !== POSE_SIZE || !p.every(Number.isFinite)) return;
    for (const [n, q] of this.savedQ) q.copy(this.bone(n).quaternion);
    this.savedRoot.copy(this.bone('root').position);
    this.savedPelvis.copy(this.bone('pelvis').position);
    this.applied = true;
    const w = Math.min(1, weight);
    const L = this.legLength;
    const [hip, from, to, mid, end, pole, dirA, dirB] = this.v;
    const [turn, tmp] = this.q;

    // whole-body tumble about the hips, on the root bone
    const root = this.bone('root');
    const pelvisY = this.pelvisRest.y * p[P.hipY];
    hip.set(this.pelvisRest.x + p[P.hipX] * L, pelvisY, this.pelvisRest.z + p[P.hipZ] * L);
    turn.setFromAxisAngle(dirA.set(1, 0, 0), p[P.tumble] * DEG);
    turn.premultiply(tmp.setFromAxisAngle(dirA.set(0, 1, 0), p[P.spin] * DEG));
    from.copy(hip).applyQuaternion(turn);
    to.copy(hip).sub(from);
    to.y += p[P.lift] * L;
    root.position.lerp(to, w);
    root.quaternion.slerp(turn, w);

    // trunk: the lean and twist build up from hips to chest
    const part = (name: string, k: number, hips: number): THREE.Quaternion => {
      const q = this.world.get(name)!;
      this.e.set(p[P.pitch] * k * DEG, (p[P.yaw] * k + p[P.hipYaw] * hips) * DEG, (p[P.roll] * k + p[P.hipRoll] * hips) * DEG, 'YXZ');
      return q.setFromEuler(this.e);
    };
    const qPelvis = part('pelvis', 0.4, 1);
    const qSpine = part('spine', 0.7, 0.4);
    const qChest = part('chest', 1, 0);
    this.bone('pelvis').position.lerp(hip, w);
    this.set('pelvis', qPelvis, null, w);
    this.set('spine', qSpine, qPelvis, w);
    this.set('chest', qChest, qSpine, w);
    const qHead = this.world.get('head')!;
    this.e.set((p[P.pitch] * 0.35 + p[P.headPitch]) * DEG, (p[P.yaw] + p[P.headYaw]) * DEG, (p[P.roll] + p[P.headRoll]) * DEG, 'YXZ');
    qHead.setFromEuler(this.e);
    const qNeck = this.world.get('neck')!.copy(qChest).slerp(qHead, 0.5);
    this.setDelta('neck', qNeck, 'chest', qChest, w);
    this.setDelta('head', qHead, 'neck', qNeck, w);

    // chest position in character space (rest rotations of the trunk are identity)
    const chest = this.chestAt.copy(hip).add(tmpV.copy(this.bone('spine').position).applyQuaternion(qPelvis)).add(tmpV.copy(this.bone('chest').position).applyQuaternion(qSpine));
    for (const s of ['L', 'R'] as const) {
      const side = s === 'L' ? 1 : -1;
      // ── arm ──
      const qSh = this.world.get(`shoulder_${s}`)!.copy(qChest);
      this.setDelta(`shoulder_${s}`, qSh, 'chest', qChest, w);
      from.copy(chest).add(tmpV.copy(this.bone(`shoulder_${s}`).position).applyQuaternion(qChest));
      tmp.copy(qChest).multiply(REST_WORLD.get(`shoulder_${s}`)!);
      from.add(tmpV.copy(this.bone(`upperarm_${s}`).position).applyQuaternion(tmp));
      const h = s === 'L' ? P.handL : P.handR;
      to.set(p[h], p[h + 1], p[h + 2]);
      inFront(to, side, qChest).multiplyScalar(this.armLength).add(from);
      const lift = p[s === 'L' ? P.elbowL : P.elbowR] * DEG;
      // out and back as the chest is turned, not as the ring lies
      pole.set(side * (0.55 + Math.sin(lift)), -Math.cos(lift), -0.35).applyAxisAngle(UP, p[P.yaw] * DEG);
      this.limb(`upperarm_${s}`, `forearm_${s}`, `hand_${s}`, `shoulder_${s}`, qSh, from, to, pole, mid, end, dirA, dirB, w);
      // ── leg ──
      from.copy(hip).add(tmpV.copy(this.bone(`thigh_${s}`).position).applyQuaternion(qPelvis));
      const f = s === 'L' ? P.footL : P.footR;
      to.set(this.bone(`thigh_${s}`).position.x + p[f] * L, this.ankle + p[f + 1] * L, p[f + 2] * L);
      pole.set(side * 0.18, 0.15, 1);
      this.limb(`thigh_${s}`, `shin_${s}`, null, 'pelvis', qPelvis, from, to, pole, mid, end, dirA, dirB, w);
      const qFoot = this.world.get(`foot_${s}`)!;
      this.e.set(p[s === 'L' ? P.toeL : P.toeR] * DEG, side * 12 * DEG, 0, 'YXZ');
      qFoot.setFromEuler(this.e);
      this.setDelta(`foot_${s}`, qFoot, `shin_${s}`, this.world.get(`shin_${s}`)!, w);
    }
  }

  /** Aim an upper and a lower bone so the limb ends at `to`. */
  private limb(upper: string, lower: string, tip: string | null, parent: string, qParent: THREE.Quaternion, from: THREE.Vector3, to: THREE.Vector3, pole: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3, dirA: THREE.Vector3, dirB: THREE.Vector3, w: number): void {
    const lowerBone = this.bone(lower);
    const tipBone = this.bone(tip ?? lower.replace('shin', 'foot'));
    reach(from, to, lowerBone.position.length(), tipBone.position.length(), pole, mid, end);
    const [, tmp, , qA] = this.q;
    dirA.copy(mid).sub(from).normalize();
    dirB.copy(end).sub(mid).normalize();
    const qU = this.world.get(upper)!;
    // the bone's own direction now, carried by its parent, turned the shortest way to where it must point
    tmpV.copy(lowerBone.position).normalize().applyQuaternion(tmp.copy(qParent).multiply(REST_WORLD.get(upper)!));
    qU.copy(qA.setFromUnitVectors(tmpV, dirA)).multiply(qParent);
    this.setDelta(upper, qU, parent, qParent, w);
    const qL = this.world.get(lower)!;
    tmpV.copy(tipBone.position).normalize().applyQuaternion(tmp.copy(qU).multiply(REST_WORLD.get(lower)!));
    qL.copy(qA.setFromUnitVectors(tmpV, dirB)).multiply(qU);
    this.setDelta(lower, qL, upper, qU, w);
    if (tip) this.setDelta(tip, this.world.get(tip)!.copy(qL), lower, qL, w);
  }

  /**
   * Move the end of a posed limb to `to` in the world, bending the way it already bends. Hand or foot keeps its
   * direction, or takes `turn`. Undone by `restore` like the pose itself.
   */
  moveTip(limb: Limb4, to: THREE.Vector3, turn: THREE.Quaternion | null = null): void {
    if (!this.applied || !Number.isFinite(to.x + to.y + to.z)) return;
    const s = limb.slice(-1);
    const [upper, lower, tip] = (limb.startsWith('hand') ? ['upperarm_', 'forearm_', 'hand_'] : ['thigh_', 'shin_', 'foot_']).map((n) => this.bone(n + s));
    const [from, mid, end, pole, was, now] = this.v;
    const [keep, q, parent] = this.q;
    from.setFromMatrixPosition(upper.matrixWorld);
    was.setFromMatrixPosition(lower.matrixWorld);
    pole.copy(was).sub(from);
    const a = pole.length();
    const b = now.setFromMatrixPosition(tip.matrixWorld).distanceTo(was);
    if (turn) keep.copy(turn);
    else tip.getWorldQuaternion(keep);
    reach(from, to, a, b, pole, mid, end);
    const swing = (bone: THREE.Object3D, now: THREE.Vector3, want: THREE.Vector3): void => {
      q.setFromUnitVectors(now.normalize(), want.normalize()).multiply(bone.getWorldQuaternion(this.q[3]));
      bone.quaternion.copy(bone.parent!.getWorldQuaternion(parent).invert().multiply(q));
      bone.updateWorldMatrix(false, true);
    };
    swing(upper, pole, was.copy(mid).sub(from));
    was.setFromMatrixPosition(lower.matrixWorld);
    swing(lower, now.setFromMatrixPosition(tip.matrixWorld).sub(was), pole.copy(end).sub(was));
    tip.quaternion.copy(lower.getWorldQuaternion(parent).invert().multiply(keep));
    tip.updateWorldMatrix(false, true);
  }

  /** Trunk bones: rest rotation is identity, so the local rotation is parent⁻¹ · own. */
  private set(name: string, q: THREE.Quaternion, qParent: THREE.Quaternion | null, w: number): void {
    const local = this.q[4].copy(q);
    if (qParent) local.premultiply(this.q[5].copy(qParent).invert());
    this.bone(name).quaternion.slerp(local, w);
  }

  /** `q` and `qParent` are turns away from the rest pose in character space; writes the bone's local rotation. */
  private setDelta(name: string, q: THREE.Quaternion, parent: string, qParent: THREE.Quaternion, w: number): void {
    const local = this.q[4].copy(qParent).multiply(REST_WORLD.get(parent)!).invert().multiply(q).multiply(REST_WORLD.get(name)!);
    this.bone(name).quaternion.slerp(local, w);
  }
}
const tmpV = new THREE.Vector3();

/** Where the hips stand in the body's bind pose (clips move the pelvis, so its current position is no use). */
function restPelvis(object: THREE.Object3D): THREE.Vector3 | null {
  let out: THREE.Vector3 | null = null;
  object.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (out || !m.isSkinnedMesh || !m.skeleton) return;
    const i = m.skeleton.bones.findIndex((b) => b?.name === 'pelvis');
    const r = m.skeleton.bones.findIndex((b) => b?.name === 'root');
    if (i < 0 || !m.skeleton.boneInverses[i]) return;
    const at = new THREE.Matrix4().copy(m.skeleton.boneInverses[i]).invert();
    if (r >= 0 && m.skeleton.boneInverses[r]) at.premultiply(m.skeleton.boneInverses[r]);
    const v = new THREE.Vector3().setFromMatrixPosition(at);
    if (Number.isFinite(v.x + v.y + v.z) && v.y > 0.05 && v.y < 3) out = v;
  });
  return out;
}
