/**
 * How thick a fighter's body is, measured from its own skin: for every bone, the distance from the bone to the surface,
 * by place along the bone and by direction round it. With it contact.ts can tell when two bodies would run into each
 * other, for every body in the game and for a player's own, without testing thousands of triangles a frame.
 */
import * as THREE from 'three';
import { FINGER } from './hands';

const ROWS = 8;
const TURNS = 16;
/** Bone, and the joint it points at (null: as far as its own skin goes). */
const PARTS: readonly (readonly [string, string | null])[] = [
  ['pelvis', 'spine'], ['spine', 'chest'], ['chest', 'neck'], ['neck', 'head'], ['head', null],
  ...(['L', 'R'] as const).flatMap((s) => [[`upperarm_${s}`, `forearm_${s}`], [`forearm_${s}`, `hand_${s}`], [`hand_${s}`, null], [`thigh_${s}`, `shin_${s}`], [`shin_${s}`, `foot_${s}`], [`foot_${s}`, null]] as const),
];
export type PartKind = 'core' | 'arm' | 'leg';

const SIDE = new THREE.Vector3();
const [A, B] = [new THREE.Vector3(), new THREE.Vector3()];

export class Part {
  /** Ends of the bone in the world, set by BodyShape.update. */
  readonly a = new THREE.Vector3();
  readonly b = new THREE.Vector3();
  readonly kind: PartKind;
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly z = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private scale = 1;
  private readonly most: number;
  /** Its picked points: from this one up to, not including, that one. */
  from = 0;
  to = 0;
  /** 0..1 of the length measured on the open hand: a fist is shorter. */
  share = 1;

  constructor(
    readonly name: string,
    readonly bone: THREE.Object3D,
    /** Along the bone and two directions across it, in the bone's own space. */
    private readonly axis: THREE.Vector3,
    private readonly e1: THREE.Vector3,
    private readonly e2: THREE.Vector3,
    readonly length: number,
    private readonly table: Float32Array,
    /** How far the skin goes past the start and the end of the bone. */
    private readonly caps: readonly [number, number],
  ) {
    this.kind = /^(upperarm|forearm|hand)/.test(name) ? 'arm' : /^(thigh|shin|foot)/.test(name) ? 'leg' : 'core';
    this.most = Math.max(...table, ...caps);
  }

  /** No skin of this part is further from the bone (metres). */
  get reach(): number {
    return this.most * this.scale;
  }

  /** Moved sideways as it is. */
  shift(x: number, z: number): void {
    this.a.x += x;
    this.b.x += x;
    this.a.z += z;
    this.b.z += z;
  }

  update(): void {
    const m = this.bone.matrixWorld;
    this.a.setFromMatrixPosition(m);
    this.b.copy(this.axis).multiplyScalar(this.length * this.share).applyMatrix4(m);
    this.scale = Math.hypot(m.elements[0], m.elements[1], m.elements[2]);
    this.bone.getWorldQuaternion(this.q);
    this.x.copy(this.e1).applyQuaternion(this.q);
    this.y.copy(this.e2).applyQuaternion(this.q);
    this.z.copy(this.axis).applyQuaternion(this.q);
  }

  /** A point of the skin: `t` along the bone, `turn` 0..1 round it. */
  skin(t: number, turn: number, out: THREE.Vector3): THREE.Vector3 {
    const w = turn * Math.PI * 2;
    SIDE.copy(this.x).multiplyScalar(Math.cos(w)).addScaledVector(this.y, Math.sin(w));
    return out.copy(this.a).lerp(this.b, t).addScaledVector(SIDE, this.radius(t, SIDE));
  }

  /** Metres from the bone to the skin at `t` (0..1 along it) in world direction `dir`. */
  radius(t: number, dir: THREE.Vector3): number {
    const row = Math.min(ROWS - 1, Math.max(0, t * ROWS - 0.5));
    const turn = ((Math.atan2(dir.dot(this.y), dir.dot(this.x)) / (Math.PI * 2) + 1) % 1) * TURNS;
    const r0 = Math.floor(row);
    const c0 = Math.floor(turn) % TURNS;
    const r1 = Math.min(ROWS - 1, r0 + 1);
    const c1 = (c0 + 1) % TURNS;
    const u = row - r0;
    const v = turn - Math.floor(turn);
    const T = this.table;
    const wide = (T[r0 * TURNS + c0] * (1 - v) + T[r0 * TURNS + c1] * v) * (1 - u) + (T[r1 * TURNS + c0] * (1 - v) + T[r1 * TURNS + c1] * v) * u;
    // off an end of the bone the skin is a dome, not as wide as the side
    const past = dir.dot(this.z);
    const cap = t <= 0 && past < 0 ? this.caps[0] : t >= 1 && past > 0 ? this.caps[1] : 0;
    const off = t <= 0 || t >= 1 ? past : 0;
    if (off === 0 || wide < 1e-5) return this.scale * wide;
    return this.scale / Math.sqrt((1 - off * off) / (wide * wide) + (off * off) / Math.max(1e-6, cap * cap));
  }
}

/** One point of the skin: where it is in the space of each bone that carries it. */
interface Pick {
  part: string;
  bones: THREE.Object3D[];
  at: number[];
  weight: number[];
}
/** Skin points are picked this far apart (metres in the bind pose): closer on limbs, which could cross between two of them,
 *  and closest on hands and feet. */
const APART = 0.075;
const APART_LIMB = 0.045;
const APART_TIP = 0.032;

export class BodyShape {
  readonly parts: readonly Part[];
  /** Picked points of the real skin in the world (x, y, z), and the part each belongs to. */
  readonly points: Float32Array;
  readonly owner: readonly Part[];
  /** Whether a point is beyond the knuckles. */
  readonly finger: readonly boolean[];
  /** Per limb, what moves with it: its parts and the points any of its bones carries. */
  private readonly limbs = new Map<string, { parts: Part[]; points: number[] }>();

  private constructor(
    parts: Part[],
    private readonly picks: readonly Pick[],
    /** How far down the thighs one piece of cloth goes round both (0..1 of their length; 0: trousers). */
    readonly skirt: number,
  ) {
    this.parts = parts;
    this.points = new Float32Array(picks.length * 3);
    this.finger = picks.map((k) => k.bones.some((b, i) => FINGER.test(b.name) && k.weight[i] > 0.3));
    this.owner = picks.map((k) => parts.find((p) => p.name === k.part)!);
    for (const p of parts) {
      p.from = Math.max(0, this.owner.indexOf(p));
      p.to = this.owner.lastIndexOf(p) + 1;
    }
    for (const s of ['L', 'R'])
      for (const [tip, chain] of [['hand', /^(upperarm|forearm|hand|fingers\d)_/], ['foot', /^(thigh|shin|foot)_/]] as const) {
        const mine = (n: string): boolean => chain.test(n) && n.endsWith(s);
        this.limbs.set(tip + s, { parts: parts.filter((p) => mine(p.name)), points: picks.flatMap((k, i) => (k.bones.some((b) => mine(b.name)) ? [i] : [])) });
      }
  }

  /** How deep `p` is in the cloth between the thighs (less than 0: outside), and which way is out. */
  between(p: THREE.Vector3, out: THREE.Vector3): { depth: number; t: number; near: Part } | null {
    const [l, r] = [this.part('thigh_L'), this.part('thigh_R')];
    if (this.skirt === 0 || !l || !r) return null;
    // the line from one thigh to the other at the height of the point
    A.copy(l.a).add(r.a).multiplyScalar(0.5);
    B.copy(l.b).add(r.b).multiplyScalar(0.5).sub(A);
    const t = out.copy(p).sub(A).dot(B) / Math.max(1e-6, B.lengthSq());
    if (t < 0 || t > this.skirt) return null;
    A.copy(l.a).lerp(l.b, t);
    B.copy(r.a).lerp(r.b, t).sub(A);
    const s = THREE.MathUtils.clamp(out.copy(p).sub(A).dot(B) / Math.max(1e-6, B.lengthSq()), 0, 1);
    out.copy(p).sub(A.addScaledVector(B, s));
    const d = out.length();
    if (d < 1e-5) return null;
    out.multiplyScalar(1 / d);
    return { depth: l.radius(t, out) * (1 - s) + r.radius(t, out) * s - d, t, near: s < 0.5 ? l : r };
  }

  part(name: string): Part | undefined {
    return this.parts.find((p) => p.name === name);
  }

  /** Read the pose off the bones. */
  update(): void {
    for (const p of this.parts) p.update();
    for (let i = 0; i < this.picks.length; i++) this.skin(i);
  }

  /** The same when only this limb (handL, footR …) has moved. */
  moved(limb: string): void {
    const l = this.limbs.get(limb);
    if (!l) return;
    for (const p of l.parts) p.update();
    for (const i of l.points) this.skin(i);
  }

  /** The same when the whole body has moved sideways as it is. */
  shift(x: number, z: number): void {
    for (const p of this.parts) p.shift(x, z);
    for (let i = 0; i < this.points.length; i += 3) {
      this.points[i] += x;
      this.points[i + 2] += z;
    }
  }

  /** The place on the skin nearest to `to`. */
  nearest(to: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    let best = Infinity;
    let at = 0;
    for (let i = 0; i < this.points.length; i += 3) {
      const d = (this.points[i] - to.x) ** 2 + (this.points[i + 1] - to.y) ** 2 + (this.points[i + 2] - to.z) ** 2;
      if (d < best) [best, at] = [d, i];
    }
    return out.fromArray(this.points, at);
  }

  private skin(i: number): void {
    const { bones, at, weight } = this.picks[i];
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < bones.length; k++) {
      const e = bones[k].matrixWorld.elements;
      const px = at[k * 3];
      const py = at[k * 3 + 1];
      const pz = at[k * 3 + 2];
      const w = weight[k];
      x += w * (e[0] * px + e[4] * py + e[8] * pz + e[12]);
      y += w * (e[1] * px + e[5] * py + e[9] * pz + e[13]);
      z += w * (e[2] * px + e[6] * py + e[10] * pz + e[14]);
    }
    this.points[i * 3] = x;
    this.points[i * 3 + 1] = y;
    this.points[i * 3 + 2] = z;
  }

  /** Null when there is no skin to measure. */
  static of(root: THREE.Object3D): BodyShape | null {
    const bones = new Map<string, THREE.Object3D>();
    const skin = new Map<string, number[]>();
    const picks: Pick[] = [];
    const taken = new Set<string>();
    const joined: THREE.Vector3[] = [];
    const [v, m, w] = [new THREE.Vector3(), new THREE.Matrix4(), new THREE.Vector3()];
    root.traverse((o) => {
      if (PARTS.some(([n]) => n === o.name) && !bones.has(o.name)) bones.set(o.name, o);
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh || !mesh.skeleton || !mesh.visible) return;
      const { position: p, skinIndex: si, skinWeight: sw } = mesh.geometry.attributes;
      if (!p || !si || !sw) return;
      const names = mesh.skeleton.bones.map((b) => b?.name ?? '');
      const leg = (i: number): number => {
        let best = 0;
        for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
        return si.getComponent(i, best);
      };
      const toBone = mesh.skeleton.boneInverses.map((inv) => m.clone().multiplyMatrices(inv, mesh.bindMatrix));
      for (let i = 0; i < p.count; i++) {
        const b = leg(i);
        const at = names[b]?.replace('shoulder_L', 'chest').replace('shoulder_R', 'chest').replace(FINGER, 'hand_');
        if (!at || !toBone[b] || !PARTS.some(([n]) => n === at)) continue;
        const home = at === names[b] ? b : names.indexOf(at);
        if (home < 0) continue;
        v.fromBufferAttribute(p as THREE.BufferAttribute, i).applyMatrix4(toBone[home]);
        let list = skin.get(at);
        if (!list) skin.set(at, (list = []));
        list.push(v.x, v.y, v.z);
        const cell = /^(hand|foot)/.test(at) ? APART_TIP : /^(forearm|shin|upperarm)/.test(at) ? APART_LIMB : APART;
        const key = `${at} ${Math.round(v.x / cell)} ${Math.round(v.y / cell)} ${Math.round(v.z / cell)}`;
        if (taken.has(key)) continue;
        taken.add(key);
        const pick: Pick = { part: at, bones: [], at: [], weight: [] };
        for (let k = 0; k < 4; k++) {
          const share = sw.getComponent(i, k);
          const j = si.getComponent(i, k);
          if (share <= 0 || !toBone[j]) continue;
          w.fromBufferAttribute(p as THREE.BufferAttribute, i).applyMatrix4(toBone[j]);
          pick.bones.push(mesh.skeleton.bones[j]);
          pick.at.push(w.x, w.y, w.z);
          pick.weight.push(share);
        }
        const all = pick.weight.reduce((x, y) => x + y, 0);
        pick.weight = pick.weight.map((x) => x / all);
        picks.push(pick);
      }
      // cloth from one thigh to the other: a skirt, unless it is only the seat of the trousers
      const tris = mesh.geometry.index;
      for (let t = 0; tris && t < tris.count; t += 3) {
        const three = [0, 1, 2].map((k) => tris.getX(t + k));
        const on = three.map((i) => names[leg(i)]);
        if (!on.includes('thigh_L') || !on.includes('thigh_R')) continue;
        const i = three[on.indexOf('thigh_L')];
        v.fromBufferAttribute(p as THREE.BufferAttribute, i).applyMatrix4(toBone[names.indexOf('thigh_L')]);
        joined.push(v.clone());
      }
    });
    const parts: Part[] = [];
    for (const [name, next] of PARTS) {
      const bone = bones.get(name);
      const pts = skin.get(name);
      if (!bone || !pts || pts.length < 24) continue;
      const child = next ? bones.get(next) : undefined;
      const axis = child ? child.position.clone() : new THREE.Vector3(0, 1, 0);
      if (axis.lengthSq() < 1e-8) axis.set(0, 1, 0);
      let length = axis.length();
      axis.normalize();
      if (!child) {
        // hands, feet and head end where their skin ends (a few stray points aside)
        const far: number[] = [];
        for (let i = 0; i < pts.length; i += 3) far.push(pts[i] * axis.x + pts[i + 1] * axis.y + pts[i + 2] * axis.z);
        far.sort((p, q) => p - q);
        length = Math.max(0.02, far[Math.floor(far.length * 0.97)]);
      }
      const e1 = new THREE.Vector3(Math.abs(axis.x) < 0.9 ? 1 : 0, Math.abs(axis.x) < 0.9 ? 0 : 1, 0);
      e1.addScaledVector(axis, -e1.dot(axis)).normalize();
      const e2 = new THREE.Vector3().crossVectors(axis, e1);
      const over: [number[], number[]] = [[], []];
      const cells: number[][] = Array.from({ length: ROWS * TURNS }, () => []);
      for (let i = 0; i < pts.length; i += 3) {
        v.set(pts[i], pts[i + 1], pts[i + 2]);
        const t = v.dot(axis) / length;
        if (t < 0) over[0].push(-t * length);
        if (t > 1) over[1].push((t - 1) * length);
        if (t < -0.35 || t > 1.25) continue;
        const [x, y] = [v.dot(e1), v.dot(e2)];
        const row = Math.min(ROWS - 1, Math.max(0, Math.floor(t * ROWS)));
        const turn = Math.round(((Math.atan2(y, x) / (Math.PI * 2) + 1) % 1) * TURNS) % TURNS;
        cells[row * TURNS + turn].push(Math.hypot(x, y));
      }
      parts.push(new Part(name, bone, axis, e1, e2, length, fill(cells), [cap(over[0]), cap(over[1])]));
    }
    // points of one part lie side by side
    return parts.some((p) => p.name === 'chest') ? new BodyShape(parts, parts.flatMap((p) => picks.filter((k) => k.part === p.name)), skirtOf(joined, bones.get('shin_L')?.position)) : null;
  }
}

/** Shorter than this is the seat of a pair of trousers. */
const SEAT = 0.35;
const skirtOf = (joined: THREE.Vector3[], knee?: THREE.Vector3): number => {
  if (!knee) return 0;
  const to = cap(joined.map((v) => v.dot(knee) / Math.max(1e-6, knee.lengthSq())));
  return to > SEAT ? Math.min(1, to) : 0;
};

const cap = (far: number[]): number => (far.length ? far.sort((a, b) => a - b)[Math.floor((far.length - 1) * 0.9)] : 0);

/** The surface per cell (nearly the farthest point: one loose thread is not the body); empty cells take after their neighbours. */
function fill(cells: number[][]): Float32Array {
  const out = Float32Array.from(cells, (c) => (c.length ? c.sort((a, b) => a - b)[Math.floor((c.length - 1) * 0.9)] : -1));
  for (let pass = 0; pass < ROWS + TURNS && out.some((r) => r < 0); pass++) {
    const was = out.slice();
    for (let i = 0; i < out.length; i++) {
      if (was[i] >= 0) continue;
      const [r, c] = [Math.floor(i / TURNS), i % TURNS];
      const near = [r * TURNS + ((c + 1) % TURNS), r * TURNS + ((c + TURNS - 1) % TURNS), r > 0 ? i - TURNS : -1, r < ROWS - 1 ? i + TURNS : -1].filter((k) => k >= 0 && was[k] >= 0);
      if (near.length) out[i] = near.reduce((s, k) => s + was[k], 0) / near.length;
    }
  }
  return out.map((r) => Math.max(0, r));
}
