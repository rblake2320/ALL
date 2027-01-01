/**
 * Fits a movement to the body that performs it.
 *
 * Every body plays zombie.glb's clips joint for joint (retargetClip in cast.ts). On a body of other proportions the same
 * joint angles put the feet through the floor and the hands into the head. Here both bodies are measured on their own
 * skin: where the animator's body touched the floor the new one touches it too, nothing goes below the floor, and a hand
 * or forearm that would be inside the head, the trunk or a thigh is moved out to the skin.
 *
 * Works for any body with the game's bones, a player's own included. Runs once per body and clip, before the clip is
 * first played; it adds nothing per frame, and a clip that already fits comes back as it was.
 */
import * as THREE from 'three';
import { FINGER_BONE } from './fingers';
import { BONE_NAMES } from './names';

const { Quaternion, Vector3 } = THREE;
type Q = THREE.Quaternion;
type V = THREE.Vector3;

/** Parts of a body that can touch something, by the bone that carries them. */
const PARTS = ['foot_L', 'foot_R', 'shin_L', 'shin_R', 'thigh_L', 'thigh_R', 'hand_L', 'hand_R', 'forearm_L', 'forearm_R', 'upperarm_L', 'upperarm_R', 'pelvis', 'spine', 'chest', 'neck', 'head'] as const;
type PartName = (typeof PARTS)[number];

/** Bones of one body: parents come before children. */
interface Skeleton {
  names: string[];
  index: Map<string, number>;
  parent: number[];
  rest: Q[];
  offset: V[];
}

/** Points of the skin furthest out in every direction, in the space of the bone that carries them: enough to find how low a part reaches. */
type Hull = V[];

/** What an arm can be inside of: how deep a place is in it (m, less than 0 outside), in the bone's space. */
interface Room {
  readonly middle: V;
  readonly reach: number;
  depth(x: number, y: number, z: number): number;
}

/** How deep every place in and round a part is in it, on a grid in the bone's space. */
class Solid implements Room {
  readonly min = new Vector3(Infinity, Infinity, Infinity);
  readonly middle = new Vector3();
  readonly reach: number;
  private readonly n: [number, number, number];
  private deep: Float32Array | null = null;

  /** `at`: places on the skin, `out`: the way out at each. */
  constructor(private readonly at: V[], private readonly out: V[]) {
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const p of at) {
      this.min.min(p);
      max.max(p);
    }
    this.middle.addVectors(this.min, max).multiplyScalar(0.5);
    this.reach = max.distanceTo(this.middle);
    this.min.addScalar(-CELL);
    this.n = [0, 1, 2].map((k) => Math.ceil((max.getComponent(k) + CELL - this.min.getComponent(k)) / CELL) + 1) as [number, number, number];
  }

  private fill(): Float32Array {
    const [nx, ny, nz] = this.n;
    const { at, out } = this;
    const deep = new Float32Array(nx * ny * nz);
    for (let i = 0, k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let l = 0; l < nx; l++, i++) {
      const [x, y, z] = [this.min.x + l * CELL, this.min.y + j * CELL, this.min.z + k * CELL];
      let near = Infinity;
      let best = 0;
      for (let m = 0; m < at.length; m++) {
        const p = at[m];
        const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y) + (p.z - z) * (p.z - z);
        if (d < near) {
          near = d;
          best = m;
        }
      }
      const [p, o] = [at[best], out[best]];
      const along = (p.x - x) * o.x + (p.y - y) * o.y + (p.z - z) * o.z;
      deep[i] = along > 0 ? Math.max(along, 0.7 * Math.sqrt(near)) : -Math.sqrt(near);
    }
    return (this.deep = deep);
  }

  /** How deep a place in the bone's space is. */
  depth(x: number, y: number, z: number): number {
    const nx = this.n[0];
    const nxy = nx * this.n[1];
    const fx = (x - this.min.x) / CELL;
    const fy = (y - this.min.y) / CELL;
    const fz = (z - this.min.z) / CELL;
    if (!(fx >= 0 && fy >= 0 && fz >= 0 && fx < nx - 1 && fy < this.n[1] - 1 && fz < this.n[2] - 1)) return -Infinity;
    const g = this.deep ?? this.fill();
    const l = Math.floor(fx);
    const j = Math.floor(fy);
    const k = Math.floor(fz);
    const u = fx - l;
    const v = fy - j;
    const w = fz - k;
    const i = l + nx * j + nxy * k;
    // the eight corners round the place, x first, then y, then z
    const a = g[i];
    const b = g[i + 1];
    const c = g[i + nx];
    const d = g[i + nx + 1];
    const e = g[i + nxy];
    const f = g[i + nxy + 1];
    const h = g[i + nxy + nx];
    const o = g[i + nxy + nx + 1];
    const near = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    const far = (e * (1 - u) + f * u) * (1 - v) + (h * (1 - u) + o * u) * v;
    return near * (1 - w) + far * w;
  }
}
/** Size of the grid (m). */
const CELL = 0.02;

/** A place on the skin that follows more than one bone: where it is in each bone's space, and how much it follows it. */
interface Soft {
  bones: number[];
  weights: number[];
  at: V[];
}

/** One body, measured at rest. */
export interface FitBody {
  skeleton: Skeleton;
  hull: Partial<Record<PartName, Hull>>;
  /** Places spread over the skin of the hands and forearms, their middles too. */
  arms: Partial<Record<PartName, V[]>>;
  /** How far a part reaches from its joint (m), and the box round it in its bone's space. */
  long: Partial<Record<PartName, number>>;
  box: Partial<Record<PartName, { middle: V; half: V }>>;
  /** What a body sits on: the skin of the hips and thighs that faces back or down at rest. */
  under: Partial<Record<PartName, Soft[]>>;
  /**
   * What a body lies on: the skin of the trunk, and of the end of each thigh at the hip, while the knee may be anywhere.
   * A belly stretches between the bones, by up to 3 cm on a round body, so these places are moved as the skin is.
   */
  soft: Partial<Record<PartName, Soft[]>>;
  solid: Partial<Record<PartName, Room>>;
  /** The foot's sideways axis (the rig's x at rest) in the foot bone's space: toes go down turning about it. */
  ankle: Partial<Record<PartName, V>>;
  /** How far the trunk reaches round its own axis; null when it cannot be told. */
  girth: Girth | null;
  /** How the hand under a plate turns so that its palm faces up, by clip (palms.ts). */
  plates?: Readonly<Record<string, Q>>;
}

/** How far the trunk reaches from its own axis at even steps from the hips to the neck (m). */
export interface Girth {
  side: number[];
  front: number[];
  back: number[];
  /** The joints of the axis from below, how high each is on it (0 hips, 1 neck), and how its bone stood at rest. */
  axis: { i: number; h: number; rest: Q }[];
  /** Half the thickness of the arm at the elbow. */
  elbow: number;
}

/** Skin points are kept this far apart (m). */
const APART = 0.022;

/** The places on a hand or forearm are kept this far apart (m). */
const SPREAD = 0.036;

/** What an arm can be inside of. */
const HAS_ROOM: readonly string[] = ['head', 'neck', 'chest', 'spine', 'pelvis', 'thigh_L', 'thigh_R'];

/** Directions spread evenly over a ball. */
const DIRECTIONS: V[] = Array.from({ length: 96 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 96;
  const r = Math.sqrt(1 - y * y);
  const a = i * Math.PI * (3 - Math.sqrt(5));
  return new Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
});

function hullOf(points: V[]): Hull {
  const out = new Set<V>();
  for (const d of DIRECTIONS) {
    let best = -Infinity;
    let at = points[0];
    for (const p of points) {
      const v = p.dot(d);
      if (v > best) {
        best = v;
        at = p;
      }
    }
    out.add(at);
  }
  return [...out];
}

/** Skin this much further from the bone than the middle one round it is loose cloth, a coat's tails or a skirt's hem: a body sits on its flesh, not on that. */
const LOOSE = 1.5;

/** The points of a limb that are not loose cloth. */
function flesh(points: V[]): V[] {
  const ring = (p: V): number => Math.floor(p.y / 0.06);
  const far = new Map<number, number[]>();
  for (const p of points) {
    const list = far.get(ring(p)) ?? [];
    if (!list.length) far.set(ring(p), list);
    list.push(Math.hypot(p.x, p.z));
  }
  for (const list of far.values()) list.sort((a, b) => a - b);
  return points.filter((p) => {
    const list = far.get(ring(p))!;
    return Math.hypot(p.x, p.z) <= LOOSE * list[list.length >> 1];
  });
}

const LEVELS = 12;
/** The value below which this part of a sorted row lies. */
const upTo = (row: readonly number[], part: number): number => row[Math.min(row.length - 1, Math.floor(row.length * part))];

/** How many of a mesh's vertices are its skin: the eyelids of a living face come after them, and lie inside the head while the eyes are open. */
export const skinCount = (mesh: THREE.Object3D): number => {
  const n = (mesh.userData as { face?: { vertices?: unknown } }).face?.vertices;
  return typeof n === 'number' && n > 0 ? n : Infinity;
};

/**
 * The vertices of a mesh by the place they are at, in an order that depends on the places alone. A file stores a place once
 * for every piece of the texture that meets there, and in any order; where the seams of the texture run must not change how
 * the body moves.
 */
export function places(p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, count = p.count): number[][] {
  const order = Array.from({ length: Math.min(count, p.count) }, (_, i) => i).sort((a, b) => p.getX(a) - p.getX(b) || p.getY(a) - p.getY(b) || p.getZ(a) - p.getZ(b) || a - b);
  const out: number[][] = [];
  for (const i of order) {
    const j = out[out.length - 1]?.[0];
    if (j !== undefined && p.getX(i) === p.getX(j) && p.getY(i) === p.getY(j) && p.getZ(i) === p.getZ(j)) out[out.length - 1].push(i);
    else out.push([i]);
  }
  return out;
}

function girthOf(root: THREE.Object3D, skeleton: Skeleton, points: ReadonlyMap<string, V[]>): Girth | null {
  const bone = (n: string): THREE.Object3D | undefined => root.getObjectByName(n);
  const joints = ['pelvis', 'spine', 'chest', 'neck'].flatMap((n) => (bone(n) && skeleton.index.has(n) ? [{ i: skeleton.index.get(n)!, bone: bone(n)!, at: bone(n)!.getWorldPosition(new Vector3()) }] : []));
  if (joints.length < 3) return null;
  const hips = (bone('thigh_L')!.getWorldPosition(V1).y + bone('thigh_R')!.getWorldPosition(V2).y) / 2;
  const tall = joints[joints.length - 1].at.y - hips;
  if (!(tall > 0.1)) return null;
  const rows = Array.from({ length: LEVELS }, () => ({ side: [] as number[], deep: [] as number[] }));
  // at the hips the sides belong to the thighs
  for (const part of ['pelvis', 'spine', 'chest', 'thigh_L', 'thigh_R']) for (const q of points.get(part) ?? []) {
    const at = bone(part)!.localToWorld(V1.copy(q));
    const n = Math.round(((at.y - hips) / tall) * (LEVELS - 1));
    if (n < 0 || n >= LEVELS) continue;
    let k = 0;
    while (k + 2 < joints.length && at.y > joints[k + 1].at.y) k++;
    const [a, b] = [joints[k].at, joints[k + 1].at];
    const o = V2.copy(a).lerp(b, THREE.MathUtils.clamp((at.y - a.y) / Math.max(1e-4, b.y - a.y), 0, 1));
    rows[n].side.push(Math.abs(at.x - o.x));
    rows[n].deep.push(at.z - o.z);
  }
  if (rows.filter((r) => r.side.length > 5).length < LEVELS / 2) return null;
  for (const r of rows) for (const row of [r.side, r.deep]) row.sort((a, b) => a - b);
  const known = (f: (r: (typeof rows)[number]) => number): number[] => {
    const row = rows.map((r) => (r.side.length > 5 ? f(r) : NaN));
    return blur(row.map((v, n) => (Number.isFinite(v) ? v : row.map((w, m) => [Math.abs(m - n), w] as const).filter(([, w]) => Number.isFinite(w)).sort((a, b) => a[0] - b[0])[0][1])), 1, false);
  };
  const near = (['L', 'R'] as const).flatMap((s) => {
    const along = skeleton.index.get(`hand_${s}`);
    const long = along === undefined ? 0 : skeleton.offset[along].length();
    return (points.get(`forearm_${s}`) ?? []).filter((q) => q.y < 0.3 * long).map((q) => Math.hypot(q.x, q.z));
  }).sort((a, b) => a - b);
  return {
    side: known((r) => upTo(r.side, 0.95)),
    front: known((r) => Math.max(0.03, upTo(r.deep, 0.97))),
    back: known((r) => Math.max(0.03, -upTo(r.deep, 0.03))),
    axis: joints.map((j) => ({ i: j.i, h: (j.at.y - hips) / tall, rest: j.bone.getWorldQuaternion(new Quaternion()) })),
    elbow: near.length ? upTo(near, 0.5) : 0.04,
  };
}

/** Where a place is round the trunk: how high (0 hips, 1 neck), how far from the trunk's axis, how far the skin is out in that direction, and the direction (rig space). */
function roundTrunk(p: Posed, q: V): { h: number; far: number; skin: number; out: V } {
  const g = p.body.girth!;
  const last = g.axis.length - 2;
  let [best, seg, along] = [Infinity, 0, 0];
  for (let n = 0; n <= last; n++) {
    const a = p.at[g.axis[n].i];
    const d = V1.subVectors(p.at[g.axis[n + 1].i], a);
    const u = THREE.MathUtils.clamp(V2.subVectors(q, a).dot(d) / Math.max(1e-6, d.lengthSq()), n === 0 ? -1 : 0, n === last ? 2 : 1);
    const off = V2.copy(a).addScaledVector(d, u).distanceTo(q);
    if (off < best) [best, seg, along] = [off, n, u];
  }
  const [a, b] = [g.axis[seg], g.axis[seg + 1]];
  const o = V1.copy(p.at[a.i]).lerp(p.at[b.i], along);
  T1.copy(p.turn[a.i]).multiply(INV.copy(a.rest).invert());
  const [side, ahead] = [V3.set(1, 0, 0).applyQuaternion(T1), V4.set(0, 0, 1).applyQuaternion(T1)];
  o.subVectors(q, o);
  const [x, z] = [o.dot(side), o.dot(ahead)];
  const far = Math.max(1e-4, Math.hypot(x, z));
  const h = THREE.MathUtils.lerp(a.h, b.h, along);
  const n = THREE.MathUtils.clamp(h, 0, 1) * (LEVELS - 1);
  const read = (row: readonly number[]): number => THREE.MathUtils.lerp(row[Math.floor(n)], row[Math.ceil(n)], n % 1);
  const skin = 1 / Math.hypot(x / far / read(g.side), z / far / read(z > 0 ? g.front : g.back));
  return { h, far, skin, out: new Vector3().addScaledVector(side, x / far).addScaledVector(ahead, z / far) };
}

/** Where a place on a finger is in the space of the hand, with the fingers as they stand now. */
function inHand(root: THREE.Object3D, mesh: THREE.SkinnedMesh, i: number, hand: string): V {
  const at = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
  return root.getObjectByName(hand)?.worldToLocal(at) ?? at;
}

/** How far a place is from the trunk (m, below 0: in it): from its skin where that is near, from its outline further off. */
function besideTrunk(p: Posed, at: V): number {
  let deep = -Infinity;
  for (const n of ['pelvis', 'spine', 'chest'] as const) {
    const [i, solid] = [p.id(n), p.body.solid[n]];
    if (i < 0 || !solid) continue;
    const q = V1.copy(at).sub(p.at[i]).applyQuaternion(INV.copy(p.turn[i]).invert());
    deep = Math.max(deep, solid.depth(q.x, q.y, q.z));
  }
  if (deep > 0) return -deep;
  const { h, far, skin } = roundTrunk(p, at);
  return Math.min(-deep, h > 0.9 || h < -0.25 ? Infinity : Math.max(0, far - skin));
}

function shapes(points: ReadonlyMap<string, V[]>, hull: FitBody['hull']): Pick<FitBody, 'arms' | 'long' | 'box'> {
  const arms: FitBody['arms'] = {};
  for (const [name, list] of points) {
    if (!/^(hand|forearm)_/.test(name) || !hull[name as PartName]) continue;
    const cells = new Map(list.map((q) => [`${Math.round(q.x / SPREAD)} ${Math.round(q.y / SPREAD)} ${Math.round(q.z / SPREAD)}`, q]));
    arms[name as PartName] = [...cells.values()];
  }
  const long: FitBody['long'] = {};
  const box: FitBody['box'] = {};
  for (const name of points.keys()) {
    const pts = hull[name as PartName];
    if (!pts) continue;
    long[name as PartName] = Math.max(...pts.map((v) => v.length()));
    const b = new THREE.Box3().setFromPoints(pts);
    box[name as PartName] = { middle: b.getCenter(new Vector3()), half: b.getSize(new Vector3()).multiplyScalar(0.5) };
  }
  return { arms, long, box };
}

/** The skin of a hand, its fingers as they stand now, in the space of the hand bone. */
export interface HandSkin {
  all: V[];
  /** What something can lie on: palm and fingers, without the thumb. */
  palm: V[];
  /** What of it moves with the hand alone; nearer the wrist it follows the forearm, too, when the hand bends. */
  firm: V[];
}

/** The skin of the hands that have fingers, by `hand_L` and `hand_R`. */
export function handSkin(root: THREE.Object3D): Map<string, HandSkin> {
  root.updateMatrixWorld(true);
  const skins = new Map<string, HandSkin>();
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.skeleton?.bones.some((b) => b && FINGER_BONE.test(b.name))) return;
    const { position: p, skinIndex: si, skinWeight: sw } = mesh.geometry.attributes;
    const part = mesh.skeleton.bones.map((b) => FINGER_BONE.exec(b?.name ?? '')?.[2] ?? /^hand_([LR])$/.exec(b?.name ?? '')?.[1]);
    for (const [i] of places(p as THREE.BufferAttribute, skinCount(mesh))) {
      let k = 0;
      for (let j = 1; j < 4; j++) if (sw.getComponent(i, j) > sw.getComponent(i, k)) k = j;
      const side = part[si.getComponent(i, k)];
      if (!side) continue;
      const name = `hand_${side}`;
      let skin = skins.get(name);
      if (!skin) skins.set(name, (skin = { all: [], palm: [], firm: [] }));
      const at = inHand(root, mesh, i, name);
      skin.all.push(at);
      if (/^thumb[23]_/.test(mesh.skeleton.bones[si.getComponent(i, k)].name)) continue;
      skin.palm.push(at);
      let own = 0;
      for (let j = 0; j < 4; j++) if (part[si.getComponent(i, j)] === side) own += sw.getComponent(i, j);
      if (own > 0.95) skin.firm.push(at);
    }
  });
  return skins;
}

/** The same body with its fingers as they stand now: only the hands are measured again. */
export function withHands(fit: FitBody, root: THREE.Object3D): FitBody {
  const points = new Map([...handSkin(root)].map(([name, skin]) => [name, skin.all] as const));
  const hull = { ...fit.hull };
  for (const [name, list] of points) if (list.length >= 4) hull[name as PartName] = hullOf(list);
  const { arms, long, box } = shapes(points, hull);
  return { ...fit, hull, arms: { ...fit.arms, ...arms }, long: { ...fit.long, ...long }, box: { ...fit.box, ...box } };
}

/** The same body, `by` times as tall. */
export function atSize(body: FitBody, by: number): FitBody {
  const v = (p: V): V => p.clone().multiplyScalar(by);
  const row = (r: readonly number[]): number[] => r.map((x) => x * by);
  const each = <T, U>(parts: Partial<Record<PartName, T>>, f: (part: T) => U): Partial<Record<PartName, U>> =>
    Object.fromEntries(Object.entries(parts).map(([n, part]) => [n, f(part as T)])) as Partial<Record<PartName, U>>;
  const soft = (list: Soft[]): Soft[] => list.map((s) => ({ ...s, at: s.at.map(v) }));
  const g = body.girth;
  return {
    skeleton: { ...body.skeleton, offset: body.skeleton.offset.map(v) },
    hull: each(body.hull, (h) => h.map(v)),
    arms: each(body.arms, (a) => a.map(v)),
    long: each(body.long, (l) => l * by),
    box: each(body.box, (b) => ({ middle: v(b.middle), half: v(b.half) })),
    under: each(body.under, soft),
    soft: each(body.soft, soft),
    solid: each(body.solid, (r): Room => ({ middle: v(r.middle), reach: r.reach * by, depth: (x, y, z) => by * r.depth(x / by, y / by, z / by) })),
    ankle: body.ankle,
    girth: g && { ...g, side: row(g.side), front: row(g.front), back: row(g.back), elbow: g.elbow * by },
    plates: body.plates,
  };
}

/** How high a body's shoulders are above the floor when it stands, and above its hip joints (m). */
export function shoulderHeight(body: FitBody): { standing: number; seated: number } {
  const p = new Posed(body);
  p.solve();
  const at = (n: string): number => (p.id(n) < 0 ? 0 : p.at[p.id(n)].y);
  const y = Math.max(at('upperarm_L'), at('upperarm_R'), at('chest'));
  return { standing: y, seated: y - at('thigh_L') };
}

/** Parts whose skin stretches enough to matter for what a body sits or lies on. */
const BENDS = /^(pelvis|spine|chest|neck|head|thigh_[LR])$/;
const TRUNK = ['pelvis', 'spine', 'chest', 'neck', 'head'] as const;

function softly(p: THREE.BufferAttribute, si: THREE.BufferAttribute, sw: THREE.BufferAttribute, i: number, names: readonly string[], toBone: readonly THREE.Matrix4[], index: ReadonlyMap<string, number>): Soft {
  const out: Soft = { bones: [], weights: [], at: [] };
  let sum = 0;
  for (let j = 0; j < 4; j++) {
    const [b, w] = [si.getComponent(i, j), sw.getComponent(i, j)];
    const bone = index.get(names[b]);
    if (!(w > 0.01) || bone === undefined || !toBone[b]) continue;
    out.bones.push(bone);
    out.weights.push(w);
    out.at.push(new Vector3().fromBufferAttribute(p, i).applyMatrix4(toBone[b]));
    sum += w;
  }
  out.weights = out.weights.map((w) => w / sum);
  return out;
}

/** Null when the body has not got the game's bones or no skin on them. */
export function measureFitBody(root: THREE.Object3D, use: (mesh: THREE.Object3D) => boolean = () => true): FitBody | null {
  const skeleton: Skeleton = { names: [], index: new Map(), parent: [], rest: [], offset: [] };
  root.updateMatrixWorld(true);
  for (const name of BONE_NAMES) {
    const b = root.getObjectByName(name);
    if (!b) continue;
    let up = b.parent;
    while (up && !skeleton.index.has(up.name)) up = up.parent;
    skeleton.index.set(name, skeleton.names.length);
    skeleton.names.push(name);
    skeleton.parent.push(up ? skeleton.index.get(up.name)! : -1);
    skeleton.rest.push(b.quaternion.clone());
    skeleton.offset.push(b.position.clone());
  }
  const points = new Map<string, V[]>();
  const from = new Map<V, () => Soft>();
  const skins = new Map<string, Map<string, [V, V]>>();
  const [m, v, n] = [new THREE.Matrix4(), new Vector3(), new Vector3()];
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !mesh.skeleton || !use(mesh)) return;
    const { position: p, normal: no, skinIndex: si, skinWeight: sw } = mesh.geometry.attributes;
    if (!p || !si || !sw) return;
    const names = mesh.skeleton.bones.map((b) => b?.name ?? '');
    const toBone = mesh.skeleton.boneInverses.map((inv) => m.clone().multiplyMatrices(inv, mesh.bindMatrix));
    for (const same of places(p as THREE.BufferAttribute, skinCount(mesh))) {
      const i = same[0];
      let k = 0;
      for (let j = 1; j < 4; j++) if (sw.getComponent(i, j) > sw.getComponent(i, k)) k = j;
      const b = si.getComponent(i, k);
      const finger = FINGER_BONE.exec(names[b]);
      const name = finger ? `hand_${finger[2]}` : names[b];
      if (!toBone[b] || !(PARTS as readonly string[]).includes(name)) continue;
      let list = points.get(name);
      if (!list) points.set(name, (list = []));
      const place = finger ? inHand(root, mesh, i, name) : v.fromBufferAttribute(p as THREE.BufferAttribute, i).applyMatrix4(toBone[b]).clone();
      list.push(place);
      if (BENDS.test(name)) from.set(place, () => softly(p as THREE.BufferAttribute, si as THREE.BufferAttribute, sw as THREE.BufferAttribute, i, names, toBone, skeleton.index));
      if (!no || !HAS_ROOM.includes(name)) continue;
      n.set(0, 0, 0);
      for (const t of same) n.add(V1.fromBufferAttribute(no as THREE.BufferAttribute, t));
      n.transformDirection(toBone[b]);
      let cells = skins.get(name);
      if (!cells) skins.set(name, (cells = new Map()));
      const cell = `${Math.round(v.x / APART)} ${Math.round(v.y / APART)} ${Math.round(v.z / APART)}`;
      const have = cells.get(cell);
      if (have) have[1].add(n);
      else cells.set(cell, [place, n.clone()]);
    }
  });
  const hull: FitBody['hull'] = {};
  for (const [name, list] of points) if (list.length >= 4) hull[name as PartName] = hullOf(list);
  const soft: FitBody['soft'] = {};
  const softened = (list: readonly V[]): Soft[] => list.flatMap((q) => (from.has(q) ? [from.get(q)!()] : []));
  for (const t of TRUNK) if (hull[t]) soft[t] = softened(hull[t]);
  for (const side of ['L', 'R'] as const) {
    const shin = skeleton.index.get(`shin_${side}`);
    const along = shin === undefined ? null : skeleton.offset[shin];
    const near = along && flesh(points.get(`thigh_${side}`) ?? []).filter((q) => q.dot(along) < 0.35 * along.lengthSq());
    if (near && near.length >= 4) soft[`thigh_${side}`] = softened(hullOf(near));
  }
  const { arms, long, box } = shapes(points, hull);
  const solid: FitBody['solid'] = {};
  const under: FitBody['under'] = {};
  for (const [name, cells] of skins) {
    const all = [...cells.values()].filter(([, out]) => out.lengthSq() > 1e-4);
    if (all.length < 12) continue;
    solid[name as PartName] = new Solid(all.map(([at]) => at), all.map(([, out]) => out.normalize()));
    if (!/^(pelvis|thigh_[LR])$/.test(name)) continue;
    const turn = root.getObjectByName(name)!.getWorldQuaternion(new Quaternion());
    let firm = new Set(flesh(all.map(([at]) => at)));
    if (name === 'pelvis') {
      // a skirt that hangs from the hips is not what the body sits on: nothing further below the hip joints than a thigh is thick
      const [thigh, shin] = [root.getObjectByName('thigh_L'), skeleton.index.get('shin_L')];
      const bone = root.getObjectByName('pelvis')!;
      const joint = thigh ? thigh.getWorldPosition(new Vector3()).y : -Infinity;
      const thick = shin === undefined ? 0 : 0.3 * skeleton.offset[shin].length();
      firm = new Set(all.map(([at]) => at).filter((at) => bone.localToWorld(V1.copy(at)).y > joint - thick));
    }
    under[name as PartName] = softened(all.filter(([at, out]) => firm.has(at) && Math.min(n.copy(out).applyQuaternion(turn).y, n.z) < -0.25).map(([at]) => at));
  }
  const ankle: FitBody['ankle'] = {};
  for (const side of ['L', 'R'] as const) {
    const b = root.getObjectByName(`foot_${side}`);
    if (b) ankle[`foot_${side}`] = new Vector3(1, 0, 0).applyQuaternion(b.getWorldQuaternion(new Quaternion()).invert()).normalize();
  }
  for (const need of ['pelvis', 'head', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']) if (!skeleton.index.has(need)) return null;
  return hull.foot_L && hull.foot_R ? { skeleton, hull, arms, long, box, under, soft, solid, ankle, girth: girthOf(root, skeleton, points) } : null;
}

/** A body in a pose. */
export class Posed {
  /** Turn of each bone against its parent. */
  readonly q: Q[];
  readonly pelvis = new Vector3();
  /** Turn and place of each bone in the rig's own space. */
  readonly turn: Q[];
  readonly at: V[];
  /** The axis an elbow bends about, in the space of its upper arm, where it has been learnt (learnBends). */
  readonly hinges: (V | null)[];

  constructor(readonly body: FitBody) {
    const s = body.skeleton;
    this.q = s.rest.map((q) => q.clone());
    this.turn = s.rest.map(() => new Quaternion());
    this.at = s.rest.map(() => new Vector3());
    this.hinges = s.rest.map(() => null);
    this.pelvis.copy(s.offset[s.index.get('pelvis')!]);
  }

  id(name: string): number {
    return this.body.skeleton.index.get(name) ?? -1;
  }

  /** Work out where the bones `from` up to, not including, `to` are. */
  solve(from = 0, to = this.q.length): void {
    const s = this.body.skeleton;
    for (let i = from; i < to; i++) {
      const up = s.parent[i];
      const off = s.names[i] === 'pelvis' ? this.pelvis : s.offset[i];
      if (up < 0) {
        this.turn[i].copy(this.q[i]);
        this.at[i].copy(off);
      } else {
        this.turn[i].multiplyQuaternions(this.turn[up], this.q[i]);
        this.at[i].copy(off).applyQuaternion(this.turn[up]).add(this.at[up]);
      }
    }
  }

  /** Give a bone this turn in the rig's space. */
  face(i: number, turn: Q): void {
    const up = this.body.skeleton.parent[i];
    this.q[i].copy(turn);
    if (up >= 0) this.q[i].premultiply(INV.copy(this.turn[up]).invert());
    this.q[i].normalize();
  }

  /** Height of the lowest skin of a part, turned a little further about a joint if asked. */
  low(part: PartName, further?: Q): number {
    const i = this.id(part);
    const hull = this.body.hull[part];
    if (i < 0 || !hull) return Infinity;
    const { x, y, z, w } = further ? T2.multiplyQuaternions(further, this.turn[i]) : this.turn[i];
    // the row of the rotation that gives a point's height
    const [a, b, c] = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)];
    let low = Infinity;
    for (let n = 0; n < hull.length; n++) {
      const p = hull[n];
      const h = a * p.x + b * p.y + c * p.z;
      if (h < low) low = h;
    }
    return low + this.at[i].y;
  }

  /** Height of the lowest of these places of the skin. */
  lowest(places: readonly Soft[] | undefined): number {
    let low = Infinity;
    for (const s of places ?? []) {
      let y = 0;
      for (let k = 0; k < s.bones.length; k++) {
        const { x, y: qy, z, w } = this.turn[s.bones[k]];
        const p = s.at[k];
        y += s.weights[k] * (2 * (x * qy + w * z) * p.x + (1 - 2 * (x * x + z * z)) * p.y + 2 * (qy * z - w * x) * p.z + this.at[s.bones[k]].y);
      }
      if (y < low) low = y;
    }
    return low;
  }

  /** Turn bone `i` by `by` (rig space) about its own joint; the next `keep` bones of the limb hold the turn they had. */
  bend(i: number, by: Q, keep = 0): void {
    const held = keep > 0 ? this.turn[i + 1].clone() : null;
    this.face(i, T1.multiplyQuaternions(by, this.turn[i]));
    this.solve(i, i + 1 + keep);
    if (held) {
      this.face(i + 1, held);
      this.solve(i + 1, i + 1 + keep);
    }
  }

  /**
   * Bring the end of a limb (upper bone, next, end) to `to`. The joint between bends the way it did, the end keeps its
   * turn. `soft`: the limb stops this part of its length short of straight, gently, or its joint would snap at the end of a reach.
   */
  reach(upper: number, to: V, soft = 0): void {
    const [mid, end] = [upper + 1, upper + 2];
    const held = this.turn[end].clone();
    const [la, lb] = [this.at[mid].distanceTo(this.at[upper]), this.at[end].distanceTo(this.at[mid])];
    let d = to.distanceTo(this.at[upper]);
    const room = soft * (la + lb);
    if (room > 0 && d > la + lb - room) d = la + lb - room * Math.exp((la + lb - room - d) / room);
    const far = THREE.MathUtils.clamp(d, Math.abs(la - lb) + 1e-3, la + lb - 1e-4);
    const want = Math.acos(THREE.MathUtils.clamp((far * far - la * la - lb * lb) / (2 * la * lb), -1, 1));
    const known = this.hinges[upper];
    for (let n = 0; n < (known ? 2 : 1); n++) {
      const a = V1.copy(this.at[mid]).sub(this.at[upper]);
      const b = V2.copy(this.at[end]).sub(this.at[mid]);
      const hinge = V3;
      if (known) hinge.copy(known).applyQuaternion(this.turn[upper]);
      else {
        // the axis the joint bends about; on a straight limb the bone's own, and in between a little of both, so that it never flips
        const own = V4.set(1, 0, 0).applyQuaternion(this.turn[mid]);
        hinge.crossVectors(a, b).divideScalar(la * lb);
        hinge.addScaledVector(own, hinge.dot(own) < 0 ? -0.08 : 0.08).normalize();
      }
      const now = Math.atan2(V4.crossVectors(a, b).dot(hinge), a.dot(b));
      this.face(mid, T1.multiplyQuaternions(T2.setFromAxisAngle(hinge, want - now), this.turn[mid]));
      this.solve(mid, end + 1);
    }
    const from = V1.copy(this.at[end]).sub(this.at[upper]).normalize();
    this.face(upper, T1.multiplyQuaternions(T2.setFromUnitVectors(from, V2.copy(to).sub(this.at[upper]).normalize()), this.turn[upper]));
    this.solve(upper, end);
    this.face(end, held);
    this.solve(end, end + 1);
  }
}
const [INV, T1, T2] = [new Quaternion(), new Quaternion(), new Quaternion()];
const [V1, V2, V3, V4] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

/** Reads a clip's pose at any time. */
export function reader(clip: THREE.AnimationClip, body: FitBody): (t: number, into: Posed) => void {
  const s = body.skeleton;
  const turns: [number, THREE.Interpolant][] = [];
  let hips: THREE.Interpolant | null = null;
  for (const t of clip.tracks) {
    const [bone, prop] = [t.name.slice(0, t.name.lastIndexOf('.')), t.name.slice(t.name.lastIndexOf('.') + 1)];
    const i = s.index.get(bone);
    if (i === undefined) continue;
    const it = (t as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant();
    if (prop === 'quaternion') turns.push([i, it]);
    else if (prop === 'position' && bone === 'pelvis') hips = it;
  }
  return (t, into) => {
    for (let i = 0; i < s.rest.length; i++) into.q[i].copy(s.rest[i]);
    for (const [i, it] of turns) into.q[i].fromArray(it.evaluate(t) as unknown as number[]).normalize();
    if (hips) into.pelvis.fromArray(hips.evaluate(t) as unknown as number[]);
    else into.pelvis.copy(s.offset[s.index.get('pelvis')!]);
    into.solve();
  };
}

// ───────────────────────────── the floor ─────────────────────────────

const smooth = (from: number, to: number, x: number): number => THREE.MathUtils.smoothstep(x, from, to);
/** How sure it is that the animator's body stands on a part at this height (m): a foot far through the floor is a mistake of the clip, not a stand. */
const onFloor = (y: number): number => (1 - smooth(0.02, 0.06, y)) * smooth(-0.035, -0.005, y);
/** A body lying down may press this far into a mattress or the floor (m). */
const PRESS = 0.004;
/** Furthest an ankle turns from rest, toes up and toes down. */
const ANKLE = [-0.6, 1.45] as const;
/** Lifting the ankle this much costs as much as turning the foot that much. */
const [LIFT, TILT] = [0.06, 0.6];

/** What a body lies on; its neck carries the head. */
const BACK = ['pelvis', 'spine', 'chest'] as const;
/** Furthest a neck bends to lift the head (rad): as far as a pillow does. What is still too low then, a veil or a ponytail, sinks into it. */
const NOD = 0.52;

/** A head bigger than the animator's would lie in the floor or the mattress: the neck lifts it until it lies on it, as on a pillow, while the back stays where it is. */
function pillow(p: Posed): void {
  const [neck, head] = [p.id('neck'), p.id('head')];
  if (neck < 0 || head < 0) return;
  const low = (): number => Math.min(p.lowest(p.body.soft.neck), p.lowest(p.body.soft.head));
  if (low() >= -PRESS) return;
  const axis = V5.subVectors(p.at[head], p.at[neck]).cross(V6.set(0, 1, 0));
  if (axis.lengthSq() < 1e-6) return;
  axis.normalize();
  const [n, h] = [p.q[neck].clone(), p.q[head].clone()];
  const nod = (a: number): number => {
    p.q[neck].copy(n);
    p.q[head].copy(h);
    p.solve(neck);
    p.bend(neck, BY.setFromAxisAngle(axis, a / 2), 0);
    p.solve(neck + 1);
    p.bend(head, BY.setFromAxisAngle(axis, a / 2), 0);
    p.solve(head + 1);
    return low();
  };
  let [less, more] = [0, NOD];
  if (nod(more) < -PRESS) return;
  for (let k = 0; k < 9; k++) {
    const a = (less + more) / 2;
    if (nod(a) < -PRESS) less = a;
    else more = a;
  }
  nod(more);
}

/** The lowest skin of the hips: what a body sits or lies on. */
const seatOf = (p: Posed): number => Math.min(...(['pelvis', 'thigh_L', 'thigh_R'] as const).map((t) => p.lowest(p.body.soft[t])));

/** Lift a bone's far end until nothing of its part is below the floor. */
function lift(p: Posed, part: PartName, keep: number): void {
  const i = p.id(part);
  if (i < 0) return;
  for (let n = 0; n < 4; n++) {
    const below = -p.low(part);
    if (!(below > 0.0005)) return;
    const along = V1.copy(p.at[i + 1] ?? p.at[i]).sub(p.at[i]);
    const flat = Math.hypot(along.x, along.z);
    if (flat < 0.02) return;
    AXIS.set(-along.z, 0, along.x).divideScalar(flat); // turning about it takes the far end up
    p.bend(i, BY.setFromAxisAngle(AXIS, Math.min(0.5, below / flat)), keep);
  }
}
const AXIS = new Vector3();
const BY = new Quaternion();

/** Lying down, a leg that hangs in the air comes down until its calf or heel lies at height `want`: first from the hip, then from the knee, never past straight. */
function layDown(p: Posed, leg: 'L' | 'R', want: number, sure: number): void {
  const [thigh, shin, foot] = [`thigh_${leg}`, `shin_${leg}`, `foot_${leg}`] as PartName[];
  const over = (): number => Math.min(p.low(shin), p.low(foot)) - want;
  const all = over() * sure;
  if (!(all > 0.002)) return;
  const stop = over() - all;
  for (const part of [thigh, shin]) {
    const i = p.id(part);
    for (let n = 0; n < 5; n++) {
      const left = over() - stop;
      if (!(left > 0.001)) return;
      const end = V1.copy(p.at[p.id(foot)]).sub(p.at[i]);
      const flat = Math.hypot(end.x, end.z);
      if (flat < 0.1) break;
      AXIS.set(end.z, 0, -end.x).divideScalar(flat); // turning about it takes the far end down
      let turn = Math.min(0.2, left / flat);
      if (part === shin) {
        // how far the knee is from straight
        const [a, b] = [V2.copy(p.at[i]).sub(p.at[i - 1]).normalize(), V3.copy(p.at[i + 1]).sub(p.at[i]).normalize()];
        const bent = Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1));
        if (V4.crossVectors(a, b).dot(AXIS) < 0) turn = Math.min(turn, bent - 0.02); // it straightens
        else break;
      }
      // the part itself may not go into the mattress
      while (turn > 0.004 && p.low(part, BY.setFromAxisAngle(AXIS, turn)) < Math.min(p.low(part), -PRESS) - 0.001) turn /= 2;
      if (!(turn > 0.004)) break;
      p.bend(i, BY.setFromAxisAngle(AXIS, turn), 0);
      p.solve(i, p.id(foot) + 1);
    }
  }
}

/** Foot `part` with its lowest skin at height `want`: the ankle turns and rises, whichever changes the pose least. `side` +1: toes down, -1: toes up. */
function plant(p: Posed, part: PartName, want: number, side: number): void {
  const i = p.id(part);
  const axis = p.body.ankle[part];
  if (i < 0 || !axis) return;
  const flat = want - p.low(part);
  let tilt = 0;
  let up = flat;
  if (flat > 0.004) {
    const rel = BY.copy(p.body.skeleton.rest[i]).invert().multiply(p.q[i]);
    const now = 2 * Math.atan2(rel.x * axis.x + rel.y * axis.y + rel.z * axis.z, rel.w);
    const most = Math.max(0, side > 0 ? ANKLE[1] - now : now - ANKLE[0]);
    AXIS.copy(axis).applyQuaternion(p.turn[i]);
    const cost = (a: number): number => (Math.max(0, want - p.low(part, BY.setFromAxisAngle(AXIS, side * a))) / LIFT) ** 2 + (a / TILT) ** 2;
    let best = cost(0);
    for (let a = 0.06; a <= most; a += 0.06) {
      const c = cost(a);
      if (c < best) [best, tilt] = [c, a];
    }
    for (let d = 0.03; tilt > 0 && d > 0.002; d /= 2) for (const a of [tilt - d, tilt + d]) if (a > 0 && a <= most && cost(a) < best) [best, tilt] = [cost(a), a];
    if (tilt > 0) {
      p.face(i, T1.multiplyQuaternions(BY.setFromAxisAngle(AXIS, side * tilt), p.turn[i]));
      p.solve(i, i + 1);
      up = Math.max(0, want - p.low(part));
    }
  }
  if (Math.abs(up) > 0.0005) p.reach(i - 2, GOAL.copy(p.at[i]).setY(p.at[i].y + up));
}
const GOAL = new Vector3();

/** How much the foot turns to get out of the floor, toes down or toes up, over a whole clip: one way per foot, or it would flip. */
function waysOut(steps: number, pose: (k: number) => Posed, part: PartName): number {
  let [down, up] = [0, 0];
  for (let k = 0; k <= steps; k += 3) {
    const p = pose(k);
    const [i, axis] = [p.id(part), p.body.ankle[part]];
    if (i < 0 || !axis || p.low(part) > -0.02) continue;
    AXIS.copy(axis).applyQuaternion(p.turn[i]);
    const rel = BY.copy(p.body.skeleton.rest[i]).invert().multiply(p.q[i]);
    const now = 2 * Math.atan2(rel.x * axis.x + rel.y * axis.y + rel.z * axis.z, rel.w);
    const need = (side: number, most: number): number => {
      for (let a = 0.1; a <= most; a += 0.1) if (p.low(part, BY.setFromAxisAngle(AXIS, side * a)) >= -0.01) return a;
      return Math.max(0, most) - 4 * Math.min(0, p.low(part, BY.setFromAxisAngle(AXIS, side * Math.max(0, most)))) + 1;
    };
    down += need(1, ANKLE[1] - now);
    up += need(-1, now - ANKLE[0]);
  }
  return down < up ? 1 : -1;
}

// ───────────────────────────── the seat ─────────────────────────────

/** No seat's edge is further in front of the middle of the body than this (m): behind it the thighs rest on the seat. */
const LIP = 0.2;
/** How far hips and thighs press into a cushion (m). */
const SINK = 0.01;

/** The lowest skin of a part that is over the seat, turned a little further about its joint if asked. `near`: only what is this close to the joint, along the seat (m). */
function onSeat(p: Posed, part: PartName, further?: Q, near = Infinity): number {
  const joint = p.at[p.id(part)];
  const first = p.id(part);
  let low = Infinity;
  for (const s of p.body.under[part] ?? []) {
    const at = V1.set(0, 0, 0);
    for (let k = 0; k < s.bones.length; k++) {
      const b = s.bones[k];
      const place = V2.copy(s.at[k]).applyQuaternion(p.turn[b]).add(p.at[b]);
      // the thigh turns, and the shin and foot with it
      if (further && b >= first && b <= first + 2) place.sub(joint).applyQuaternion(further).add(joint);
      at.addScaledVector(place, s.weights[k]);
    }
    if (at.z < LIP && at.z - joint.z < near) low = Math.min(low, at.y);
  }
  return low;
}

/** The hip joints are never further above the seat than this part of the thigh's length: whatever is thicker is a skirt or a gown. */
const THICK = 0.45;
/** The knees go no higher than this above the hips (slope). */
const LEVEL = 0.1;

/** Put a body on a seat of this height for a whole clip: the hips at one height, for a sitting body does not bob, and each thigh raised until it lies on the seat. `down`: the hips may also be too high. */
function sit(poses: readonly Posed[], height: number, down: boolean): void {
  const p0 = poses[0];
  const most = height + THICK * p0.body.skeleton.offset[p0.id('shin_L')].length();
  const thighs = ['thigh_L', 'thigh_R'] as const;
  // most of a sitting clip is the same pose again: what was found for it is kept
  const before = thighs.map(() => ({ turn: new Quaternion(0, 0, 0, 0), y: NaN, by: 0 }));
  const raise = (p: Posed): void => {
    for (const [t, part] of thighs.entries()) {
      const i = p.id(part);
      const last = before[t];
      if (Math.abs(last.turn.dot(p.turn[i])) > 1 - 1e-9 && Math.abs(last.y - p.at[i].y) < 1e-5) {
        if (last.by > 0) p.bend(i, BY.setFromAxisAngle(AXIS.set(-1, 0, 0), last.by), 2);
        continue;
      }
      last.turn.copy(p.turn[i]);
      last.y = p.at[i].y;
      last.by = 0;
      const slope = Math.asin(THREE.MathUtils.clamp(V1.copy(p.at[i + 1]).sub(p.at[i]).normalize().y, -1, 1));
      const enough = (a: number): boolean => onSeat(p, part, BY.setFromAxisAngle(AXIS.set(-1, 0, 0), a)) >= height - SINK;
      let [lo, hi] = [0, Math.max(0, LEVEL - slope)];
      if (enough(0) || hi === 0) continue;
      for (let n = 0; n < 9; n++) {
        const mid = (lo + hi) / 2;
        if (enough(mid)) hi = mid;
        else lo = mid;
      }
      last.by = hi;
      p.bend(i, BY.setFromAxisAngle(AXIS.set(-1, 0, 0), hi), 2);
    }
  };
  for (let n = 0; n < 2; n++) {
    let up = down ? -Infinity : 0;
    for (const p of poses) {
      const rest = Math.min(onSeat(p, 'pelvis'), ...thighs.map((t) => onSeat(p, t, undefined, 0.1)));
      up = Math.max(up, Math.min(height - SINK - rest, most - p.at[p.id('thigh_L')].y));
    }
    for (const p of poses) {
      if (Math.abs(up) > 0.001) {
        p.pelvis.y += up;
        p.solve();
      }
      raise(p);
    }
  }
}

/** Seated, with a foot off the floor: the shin comes down as far as it can, then the toes; `sure`: how much of that way it goes. */
function footDown(p: Posed, foot: PartName, floor: number, sure: number): void {
  const want = floor + Math.max(0, p.low(foot) - floor) * (1 - sure);
  const i = p.id(foot);
  const axis = p.body.ankle[foot]!;
  const shin = V1.copy(p.at[i]).sub(p.at[i - 1]);
  const over = p.low(foot) - want;
  if (!(over > 0.001) || shin.y >= 0) return;
  const long = Math.hypot(shin.y, shin.z);
  const now = Math.atan2(shin.z, -shin.y);
  const then = Math.sign(now) * Math.acos(THREE.MathUtils.clamp((over - shin.y) / long, -1, 1));
  p.bend(i - 1, BY.setFromAxisAngle(AXIS.set(-1, 0, 0), then - now), 1);
  AXIS.copy(axis).applyQuaternion(p.turn[i]);
  let [lo, hi] = [0, 0.8];
  if (!(p.low(foot) > want)) return;
  for (let n = 0; n < 9; n++) {
    const mid = (lo + hi) / 2;
    if (p.low(foot, BY.setFromAxisAngle(AXIS, mid)) > want) lo = mid;
    else hi = mid;
  }
  p.face(i, T1.multiplyQuaternions(BY.setFromAxisAngle(AXIS, hi), p.turn[i]));
  p.solve(i, i + 1);
}

/** The narrowest seat with arms: they begin this far from its middle, and their tops are this high (m). */
const ARMREST = { from: 0.262, top: 0.86 };

/** How far an arm is out over the armrest and below its top (m), its upper arm turned a little further if asked; `down`: how far below the shoulder that is. */
function overArmrest(p: Posed, side: 'L' | 'R', further?: Q): { over: number; down: number } {
  const upper = p.id(`upperarm_${side}`);
  const out = side === 'L' ? 1 : -1;
  const found = { over: 0, down: 1 };
  for (const part of [`forearm_${side}`, `hand_${side}`] as const) {
    const i = p.id(part);
    const turn = further ? T2.multiplyQuaternions(further, p.turn[i]) : p.turn[i];
    const from = V2.copy(p.at[i]);
    if (further) from.sub(p.at[upper]).applyQuaternion(further).add(p.at[upper]);
    for (const h of p.body.hull[part] ?? []) {
      const at = V1.copy(h).applyQuaternion(turn).add(from);
      const wide = at.x * out - ARMREST.from;
      if (at.y < ARMREST.top && wide > found.over) {
        found.over = wide;
        found.down = Math.max(0.1, p.at[upper].y - at.y);
      }
    }
  }
  return found;
}

/** The line from the shoulder to the wrist: turning the arm about it moves the elbow and leaves the hand where it is. */
const armLine = (p: Posed, upper: number): V => new Vector3().subVectors(p.at[upper + 2], p.at[upper]).normalize();
/** Furthest an elbow turns to get inside the armrest (rad). */
const ELBOW = 1.4;

/** Turn the elbow, the hand stays. */
function swivel(p: Posed, upper: number, by: number): void {
  const held = p.turn[upper + 2].clone();
  p.bend(upper, BY.setFromAxisAngle(armLine(p, upper), by), 0);
  p.solve(upper, upper + 3);
  p.face(upper + 2, held);
  p.solve(upper + 2, upper + 3);
}

/**
 * Seated: an elbow that would be inside the seat's armrest turns in or up while the hand stays; what that does not solve
 * moves the arm in. One turn for the whole clip: a sitting body holds its elbows, and nothing jumps.
 */
function tuck(poses: readonly Posed[], side: 'L' | 'R'): void {
  const upper = poses[0].id(`upperarm_${side}`);
  if (upper < 0) return;
  const over = poses.filter((p, k) => k % 3 === 0 && overArmrest(p, side).over > 0.002);
  if (!over.length) return;
  const lines = over.map((p) => armLine(p, upper));
  const worst = (by: number): number => Math.max(...over.map((p, k) => overArmrest(p, side, BY.setFromAxisAngle(lines[k], by)).over));
  let [best, turn] = [worst(0), 0];
  for (let a = 0.1; a <= ELBOW && best > 0.002; a += 0.1) for (const by of [a, -a]) {
    const w = Math.max(0.002, worst(by)) + 0.01 * a; // a small turn is better than a big one that gains little
    if (w < best) [best, turn] = [w, by];
  }
  if (turn !== 0) for (const p of poses) swivel(p, upper, turn);
  const out = side === 'L' ? 1 : -1;
  for (let n = 0; n < 4; n++) {
    const inward = Math.min(0.25, Math.max(...poses.map((p) => overArmrest(p, side)).map((o) => (o.over > 0.002 ? o.over / o.down : 0))));
    if (!(inward > 0)) return;
    for (const p of poses) {
      p.bend(upper, BY.setFromAxisAngle(AXIS.set(0, 0, 1), -out * inward), 0);
      p.solve(upper, upper + 3);
    }
  }
}

/** An arm this close to the animator's trunk (m) belongs to it and keeps its distance on a wider one; from the second number on it is about something else. */
const CLOSE = [0.05, 0.24] as const;

/**
 * An arm goes round a belly, not through it: a wrist the animator had close to the trunk stays as far from this body's
 * trunk (`hands`), and the elbow turns out about the line from shoulder to wrist until the arm has room.
 */
function roundBelly(poses: readonly Posed[], theirs: readonly Posed[], side: 'L' | 'R', loops: boolean, hands: boolean, by: number): void {
  const g = poses[0].body.girth;
  const [upper, their] = [poses[0], theirs[0]].map((p) => p.id(`upperarm_${side}`));
  if (!g || !theirs[0].body.girth || upper < 0 || their < 0) return;
  if (hands) {
    const off = poses.map((p, k) => {
      const [t, m] = [roundTrunk(theirs[k], theirs[k].at[their + 2]), roundTrunk(p, p.at[upper + 2])];
      const room = (t.far - t.skin) * by;
      const sure = (1 - smooth(CLOSE[0], CLOSE[1], room)) * (1 - smooth(0.6, 0.85, m.h)) * smooth(-0.4, -0.1, m.h);
      return m.out.multiplyScalar(sure * Math.max(0, m.skin + room - m.far));
    });
    const [x, y, z] = (['x', 'y', 'z'] as const).map((c) => blur(off.map((v) => v[c]), 6, loops));
    if (Math.max(...x.map((_, k) => Math.hypot(x[k], y[k], z[k]))) > 0.003) poses.forEach((p, k) => p.reach(upper, GOAL.set(x[k], y[k], z[k]).add(p.at[upper + 2]).clone(), SOFT));
  }
  // the elbow: out to one side for the whole clip, so that it never crosses the arm's own line
  /** How much room the arm round the elbow has, less than it needs: below 0 (m). */
  const slack = (p: Posed, by: number): number => {
    BY.setFromAxisAngle(armLine(p, upper), by);
    const from = p.at[upper];
    const elbow = V5.subVectors(p.at[upper + 1], from).applyQuaternion(BY).add(from);
    let least = 1;
    for (const [a, b, part, need] of [[elbow, elbow, 0, 0.75], [from, elbow, 0.7, 0.6], [elbow, p.at[upper + 2], 0.35, 0.65]] as const) least = Math.min(least, besideTrunk(p, V6.copy(a).lerp(b, part)) - need * g.elbow);
    return least;
  };
  let turns: number[] | null = null;
  let least = Infinity;
  for (const way of [1, -1]) {
    let cost = 0;
    const row = poses.map((p) => {
      let [best, at] = [Infinity, 0];
      for (let a = 0; a <= 1.7; a += 0.1) {
        const c = 0.1 * a + 5 * Math.max(0, -slack(p, way * a));
        if (c < best - 1e-6) [best, at] = [c, way * a];
      }
      cost += best;
      return at;
    });
    if (cost < least - 1e-6) [least, turns] = [cost, row];
  }
  if (!turns || !turns.some((a) => a !== 0)) return;
  blur(turns, 8, loops).forEach((a, k) => void (Math.abs(a) > 1e-3 && swivel(poses[k], upper, a)));
}
const [V5, V6] = [new Vector3(), new Vector3()];

/** Moments of a movement at which a carrying arm must have room. */
const MOMENTS = [0, 0.25, 0.5, 0.75] as const;

/** What is carried on a palm: its middle is this far from the wrist, and it is this wide to every side (m). */
const [CARRIED, WIDE] = [0.13, 0.13];

/**
 * The pose in which an arm carries something before the body, with room for this body: the arm turns outward from the
 * shoulder until the forearm and what lies on the palm are clear of the trunk, as the body stands and moves in `during`.
 * The palm stays as level as it was. A pose that has room comes back as it was.
 */
export function roomToCarry(pose: Map<string, Q>, body: FitBody, during: readonly (THREE.AnimationClip | null)[]): Map<string, Q> {
  const g = body.girth;
  if (!g) return pose;
  const out = new Map(pose);
  for (const side of ['L', 'R'] as const) {
    const names = [`upperarm_${side}`, `forearm_${side}`, `hand_${side}`];
    if (!names.every((n) => pose.has(n))) continue;
    const moments = during.flatMap((clip) => (clip ? MOMENTS.map((t) => [clip, t] as const) : []));
    const stands = moments.map(([clip, t]) => {
      const p = new Posed(body);
      reader(clip, body)(clip.duration * t, p);
      return p;
    });
    if (!stands.length) stands.push(new Posed(body));
    const upper = stands[0].id(`upperarm_${side}`);
    if (upper < 0) continue;
    for (const p of stands) {
      names.forEach((n, k) => p.q[upper + k].copy(pose.get(n)!));
      p.solve();
    }
    const slack = (p: Posed): number => {
      const [elbow, wrist] = [p.at[upper + 1], p.at[upper + 2]];
      const thing = V5.set(0, CARRIED, 0).applyQuaternion(p.turn[upper + 2]).add(wrist);
      return Math.min(...([[V6.copy(elbow).lerp(wrist, 0.5), 0.8 * g.elbow], [wrist, 0.05], [thing, WIDE]] as const).map(([at, need]) => besideTrunk(p, at) - need));
    };
    if (stands.every((p) => slack(p) >= 0)) continue;
    const p = stands[0];
    const [q0, level] = [p.q[upper].clone(), p.turn[upper + 2].clone()];
    const way = side === 'L' ? 1 : -1;
    /** The arm turned outward by this much, against the body as it stands at each moment. */
    const swing = (at: Posed, turn: Q): void => {
      at.q[upper].copy(q0);
      at.solve(upper, upper + 3);
      at.bend(upper, turn, 0);
      at.solve(upper, upper + 3);
    };
    let best = { cost: Infinity, turn: new Quaternion() };
    for (let yaw = 0; yaw <= 1.25; yaw += 0.1) for (let lift = 0; lift <= 0.7; lift += 0.1) {
      const turn = new Quaternion().setFromAxisAngle(AXIS.set(0, 1, 0), way * yaw).multiply(BY.setFromAxisAngle(V3.set(0, 0, 1), way * lift));
      swing(p, turn);
      const kept = p.q[upper].clone();
      let least = slack(p);
      for (const at of stands.slice(1)) {
        at.q[upper].copy(kept);
        at.solve(upper, upper + 3);
        least = Math.min(least, slack(at));
      }
      const cost = yaw + 1.2 * lift + 40 * Math.max(0, -least);
      if (cost < best.cost) best = { cost, turn };
    }
    swing(p, best.turn);
    // level as before, and turned with the arm, so that the wrist does not have to make up for it
    p.face(upper + 2, new Quaternion().setFromAxisAngle(AXIS.set(0, 1, 0), 2 * Math.atan2(best.turn.y, best.turn.w)).multiply(level));
    names.forEach((n, k) => out.set(n, p.q[upper + k].clone()));
  }
  return out;
}

/** An elbow that moves this part of the upper arm's length from one key to the next has flipped: nobody's arm does that. */
const FLIP = 0.6;
/** A flip is spread over this many keys more on either side. */
const AROUND = 5;

/** One of the animator's clips flips an elbow from behind the head to the front in two frames. Take it there on the outer side, over a third of a second; the hand stays where it was. */
function unflip(poses: readonly Posed[], side: 'L' | 'R'): void {
  const upper = poses[0].id(`upperarm_${side}`);
  if (upper < 0) return;
  const last = poses.length - 1;
  const lines = poses.map((p) => armLine(p, upper));
  // where the elbow is round the arm: 0 on the outer side, half a turn on the inner one
  const round = poses.map((p, k) => {
    const flat = (v: V): V => v.addScaledVector(lines[k], -v.dot(lines[k]));
    const out = flat(V1.set(side === 'L' ? 1 : -1, 0, 0));
    const elbow = flat(V2.subVectors(p.at[upper + 1], p.at[upper]));
    return Math.atan2(V3.crossVectors(out, elbow).dot(lines[k]), out.dot(elbow));
  });
  const long = poses[0].at[upper + 1].distanceTo(poses[0].at[upper]);
  const flips = poses.flatMap((p, k) => {
    if (k === 0) return [];
    const [now, then] = [p, poses[k - 1]].map((q) => new Vector3().subVectors(q.at[upper + 1], q.at[upper]));
    return now.distanceTo(then) > FLIP * long ? [k] : [];
  });
  for (let n = 0; n < flips.length; ) {
    let m = n;
    while (m + 1 < flips.length && flips[m + 1] - flips[m] <= 2 * AROUND) m++;
    const [from, to] = [Math.max(0, flips[n] - 1 - AROUND), Math.min(last, flips[m] + AROUND)];
    for (let k = from + 1; k < to; k++) swivel(poses[k], upper, THREE.MathUtils.lerp(round[from], round[to], smooth(from, to, k)) - round[k]);
    n = m + 1;
  }
}

/** Even out a row of numbers, `times` over: each becomes the mean of itself, twice, and its neighbours. The ends of a row that does not loop stay. */
function blur(row: readonly number[], times: number, loops: boolean): number[] {
  let a = [...row];
  const last = a.length - 1;
  if (last < 2) return a;
  for (let n = 0; n < times; n++) {
    const b = a.map((v, k) => (k > 0 && k < last ? (a[k - 1] + 2 * v + a[k + 1]) / 4 : loops ? (a[last - 1] + 2 * v + a[1]) / 4 : v));
    a = b;
  }
  return a;
}

// ───────────────────────────── the hands ─────────────────────────────

/** Clips whose hands work on something that stands in the world, a counter, a desk or an easel: its height does not change with the body's. */
export const WORK_CLIPS: ReadonlySet<string> = new Set(['cook', 'washHands', 'stitch', 'embalm', 'paint', 'sitComputer', 'sitChess', 'sitEat']);

/**
 * Put the working hands where the animator's were. A hand at the head is not at work: it stays with the body's own head.
 * `up`: the body stands this much higher than the animator did; `ahead`: it may come this much closer to its work (m).
 */
function work(poses: readonly Posed[], theirs: readonly Posed[], loops: boolean, up: number, ahead: number): void {
  const p0 = poses[0];
  const face = theirs[0].body.box.head;
  if (!face) return;
  const hands = (['hand_L', 'hand_R'] as const).filter((part) => p0.id(part) >= 0 && theirs[0].id(part) >= 0 && p0.body.box[part] && theirs[0].body.box[part]);
  const seen = hands.map((part) => {
    const middle = theirs.map((t) => new Vector3().copy(t.body.box[part]!.middle).applyQuaternion(t.turn[t.id(part)]).add(t.at[t.id(part)]));
    const near = theirs.map((t, k) => V2.copy(face.middle).applyQuaternion(t.turn[t.id('head')]).add(t.at[t.id('head')]).distanceTo(middle[k]) - face.half.y);
    for (const m of middle) m.y -= up;
    return { middle, sure: blur(near.map((d) => smooth(0.02, 0.14, d)), 12, loops) };
  });
  const jobs = poses.map((p, k) => hands.map((part, h) => ({ part, i: p.id(part), middle: seen[h].middle[k], sure: seen[h].sure[k], low: theirs[k].low(part) - up })).filter((j) => j.sure > 0.001));
  type Job = (typeof jobs)[number][number];
  /** Where a wrist has to be: the hand's middle where the animator's was, its lowest skin at the same height (a bigger hand lies on the counter too, not in it). */
  const goal = (p: Posed, { part, i, middle, sure, low }: Job): V => {
    const to = V3.copy(p.body.box[part]!.middle).applyQuaternion(p.turn[i]).negate().add(middle);
    to.y = p.at[i].y + low - p.low(part);
    return to.lerp(p.at[i], 1 - sure);
  };
  const short = (p: Posed, h: Job): boolean => {
    const u = h.i - 2;
    const to = goal(p, h);
    return to.y < p.at[u].y && to.distanceTo(p.at[u]) > 0.97 * (p.at[u + 1].distanceTo(p.at[u]) + p.at[h.i].distanceTo(p.at[u + 1]));
  };
  // out of the arms' reach: first closer to it, where there is room
  for (let d = 0; d < ahead - 1e-6 && poses.some((p, k) => jobs[k].some((h) => short(p, h))); d += STEP) for (const p of poses) {
    p.pelvis.z += STEP;
    p.solve();
  }
  // then bend forward from the hips, as far as the furthest place needs, for the whole clip
  const [spine, neck] = [poses[0].id('spine'), poses[0].id('neck')];
  let lean = 0;
  for (; lean < LEAN && spine >= 0 && poses.some((p, k) => jobs[k].some((h) => short(p, h))); lean += 0.05) {
    for (const p of poses) {
      p.bend(spine, BY.setFromAxisAngle(AXIS.set(1, 0, 0), 0.05), 0);
      p.solve(spine);
    }
  }
  if (lean > 0 && neck >= 0) for (const p of poses) {
    p.bend(neck, BY.setFromAxisAngle(AXIS.set(-1, 0, 0), HEAD_UP * lean), 0);
    p.solve(neck);
  }
  poses.forEach((p, k) => {
    for (const h of jobs[k]) p.reach(h.i - 2, goal(p, h).clone(), SOFT);
  });
}

/** A body comes closer to its work in steps of this (m). */
const STEP = 0.02;
/** A body with short arms leans this far over its work at most (rad); what is still out of reach then is worked at a little nearer. */
const LEAN = 0.3;
/** This part of the lean the neck takes back: a body looks at its work, it does not put its face into it. */
const HEAD_UP = 0.8;
/** Arms stop this part of their length short of straight. */
const SOFT = 0.06;

/** A hand is left this far off the skin it would have gone into (m). */
const CLEAR = 0.004;

/** The deepest an arm part is in the body: how far (m), in what, and where (from the arm part's joint, rig space). */
function deepest(p: Posed, arm: PartName): { deep: number; into: PartName | null; at: V } {
  const i = p.id(arm);
  const skin = p.body.arms[arm];
  const found = { deep: 0, into: null as PartName | null, at: new Vector3() };
  if (i < 0 || !skin) return found;
  let place: V | null = null;
  const half = p.body.long[arm]! / 2;
  // the middle of the arm part: a ball round it, half its length wide, holds all of it
  const ball = V2.set(0, half, 0).applyQuaternion(p.turn[i]).add(p.at[i]);
  for (const name of HAS_ROOM as readonly PartName[]) {
    const j = p.id(name);
    const solid = p.body.solid[name];
    if (j < 0 || !solid) continue;
    // too far away to touch
    if (V1.copy(solid.middle).applyQuaternion(p.turn[j]).add(p.at[j]).distanceTo(ball) > solid.reach + half + 0.05) continue;
    // the arm part in the other bone's space
    INV.copy(p.turn[j]).invert();
    T1.multiplyQuaternions(INV, p.turn[i]);
    V3.copy(p.at[i]).sub(p.at[j]).applyQuaternion(INV);
    for (const h of skin) {
      const at = V1.copy(h).applyQuaternion(T1).add(V3);
      if (at.distanceToSquared(solid.middle) > solid.reach * solid.reach) continue;
      const deep = solid.depth(at.x, at.y, at.z);
      if (deep > found.deep) {
        found.deep = deep;
        found.into = name;
        place = h;
      }
    }
  }
  if (place) found.at.copy(place).applyQuaternion(p.turn[i]);
  return found;
}

/** From the middle of a body part to the middle of an arm part, in the body part's own space. */
function across(p: Posed, arm: PartName, part: PartName, out: V): V {
  const [i, j] = [p.id(arm), p.id(part)];
  out.copy(p.body.box[arm]!.middle).applyQuaternion(p.turn[i]).add(p.at[i]).sub(p.at[j]);
  return out.applyQuaternion(INV.copy(p.turn[j]).invert()).sub(p.body.box[part]!.middle);
}

/**
 * The way an arm part leaves a body part, in the rig's space: straight out from the part's own axis, on the side where the
 * animator had the arm. A head is round and has no axis: there it is straight out from its middle.
 */
function wayOut(theirs: Posed, p: Posed, arm: PartName, part: PartName, out: V): V {
  if (theirs.body.box[arm] && theirs.body.box[part]) {
    // counted in halves of the part's size, so that a wide body's side is still its side
    across(theirs, arm, part, out).divide(theirs.body.box[part]!.half).multiply(p.body.box[part]!.half);
  } else out.set(0, 0, 0);
  if (part !== 'head') out.y = 0;
  if (out.length() < 0.02) across(p, arm, part, out).setY(part === 'head' ? out.y : 0);
  return out.normalize().applyQuaternion(p.turn[p.id(part)]);
}

/** How often an arm's path is pushed out and evened, the furthest a wrist is moved by it (m) and turned (rad). */
const [ROUNDS, FURTHEST, WRIST] = [8, 0.16, 0.55];
/** How much of the way out a hand does by turning, as long as its wrist still can: a hand on a hip lies flat, it does not hover beside it. */
const FLAT = 0.7;
/** An arm still this deep after that (m) cannot get out the way it is pushed, for example over the top of a tall hat: another way is looked for. */
const STUCK = 0.012;
/** Ways to try: to all sides, up and down, and between them. */
const WAYS: V[] = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => new Vector3(x, y, z)))).filter((v) => v.lengthSq() > 0).map((v) => v.normalize());

/** Move a wrist by `by` and turn the hand by `turn` (an axis times an angle). */
function moveHand(p: Posed, upper: number, by: V, turn: V): void {
  if (by.lengthSq() > 1e-8) p.reach(upper, GOAL.copy(p.at[upper + 2]).add(by), SOFT);
  const angle = turn.length();
  if (angle < 1e-4) return;
  p.face(upper + 2, T1.multiplyQuaternions(BY.setFromAxisAngle(AXIS.copy(turn).divideScalar(angle), angle), p.turn[upper + 2]));
  p.solve(upper + 2, upper + 3);
}

/** Movements in which a plate lies on this palm. */
const PLATE: Readonly<Record<string, 'L' | 'R'>> = { sitEat: 'L', standEat: 'L' };

/** A hand that holds a plate stays as level as the animator had it (`held`), whichever way its arm has turned meanwhile. */
function level(poses: readonly Posed[], held: readonly Q[], hand: number): void {
  poses.forEach((p, k) => {
    T1.copy(p.turn[hand]).multiply(INV.copy(held[k]).invert());
    p.face(hand, T2.setFromAxisAngle(AXIS.set(0, 1, 0), 2 * Math.atan2(T1.y, T1.w)).multiply(held[k]));
    p.solve(hand, hand + 1);
  });
}

/** Move an arm out of the body over a whole clip. A slow movement is looked at every second or fourth key only, and what it needs is drawn between them. `flat`: the hand may turn flat to what it touches. */
function clear(poses: readonly Posed[], theirs: readonly Posed[], side: 'L' | 'R', loops: boolean, flat: boolean): void {
  const upper = poses[0].id(`upperarm_${side}`);
  if (upper < 0) return;
  const last = poses.length - 1;
  let fastest = 0;
  for (let k = 1; k <= last; k++) for (const i of [upper, upper + 1, poses[0].id('head')]) fastest = Math.max(fastest, poses[k].turn[i].angleTo(poses[k - 1].turn[i]));
  const stride = fastest < 0.02 ? 4 : fastest < 0.05 ? 2 : 1;
  const keys = poses.flatMap((_, k) => (k % stride === 0 || k === last ? [k] : []));
  const found = pushOut(keys.map((k) => poses[k]), keys.map((k) => theirs[k]), side, loops, flat);
  if (!found || stride === 1) return;
  const [by, turn] = [new Vector3(), new Vector3()];
  for (let n = 1; n < keys.length; n++) for (let k = keys[n - 1] + 1; k < keys[n]; k++) {
    const w = (k - keys[n - 1]) / (keys[n] - keys[n - 1]);
    moveHand(poses[k], upper, by.lerpVectors(found.off[n - 1], found.off[n], w), turn.lerpVectors(found.tilt[n - 1], found.tilt[n], w));
  }
}

/**
 * Move an arm out of the head, the trunk and the thighs, over the whole clip together. Each round turns the hand flat to
 * what it is inside of and pushes the wrist's path out, and then evens both, so that the arm goes round a body part and
 * never jumps.
 * `loops`: the last key is the first one again. Gives back what was done at every key, or null when nothing touched.
 */
function pushOut(poses: readonly Posed[], theirs: readonly Posed[], side: 'L' | 'R', loops: boolean, flat: boolean): { off: V[]; tilt: V[] } | null {
  const upper = poses[0].id(`upperarm_${side}`);
  const parts = [`hand_${side}`, `forearm_${side}`] as const;
  const [upperQ, midQ, endQ] = [0, 1, 2].map((n) => poses.map((p) => p.q[upper + n].clone()));
  // how far each wrist is moved, and turned (an axis times an angle), at every key
  const [off, tilt] = [poses.map(() => new Vector3()), poses.map(() => new Vector3())];
  const [next, lean] = [poses.map(() => new Vector3()), poses.map(() => new Vector3())];
  const last = poses.length - 1;
  const out = new Vector3();
  const place = (k: number, by: V, turn = tilt[k]): void => {
    const p = poses[k];
    p.q[upper].copy(upperQ[k]);
    p.q[upper + 1].copy(midQ[k]);
    p.q[upper + 2].copy(endQ[k]);
    p.solve(upper, upper + 3);
    moveHand(p, upper, by, turn);
  };
  const inside = (p: Posed): { deep: number; into: PartName | null; at: V; hand: boolean } => {
    const h = deepest(p, parts[0]);
    const found = h.deep > 0.001 ? { ...h, hand: true } : { ...deepest(p, parts[1]), hand: false };
    const below = -Math.min(p.low(parts[0]), p.low(parts[1]));
    return below > found.deep ? { deep: below, into: null, at: found.at, hand: false } : found;
  };
  const touched = poses.map((p) => (inside(p).deep > 0.001 ? 1 : 0));
  if (!touched.includes(1)) return null;
  /** Keys at or near a touch: nothing changes at the others. */
  const live = touched.flatMap((_, k) => (touched.slice(Math.max(0, k - 2 * ROUNDS), k + 2 * ROUNDS + 1).includes(1) || (loops && (touched.slice(0, Math.max(0, k + 2 * ROUNDS - last)).includes(1) || touched.slice(Math.min(last, last + k - 2 * ROUNDS)).includes(1))) ? [k] : []));
  const push = (rounds: number): number => {
    for (let n = 0; ; n++) {
      let worst = 0;
      for (const k of live) {
        next[k].copy(off[k]);
        lean[k].copy(tilt[k]);
        const f = inside(poses[k]);
        if (!(f.deep > 0.001)) continue;
        worst = Math.max(worst, f.deep);
        if (f.into) wayOut(theirs[k], poses[k], parts[f.hand ? 0 : 1], f.into, out);
        else out.set(0, 1, 0); // the floor
        let move = (f.hand ? 1 : 1.5) * f.deep + CLEAR;
        if (f.hand && flat) {
          // turning about the wrist takes the deepest place out by as much of its distance as lies across the way out
          const lever = V1.crossVectors(f.at, out);
          const long = lever.length();
          if (long > 0.03) {
            const by = Math.min((FLAT * f.deep) / long, 0.4);
            lean[k].addScaledVector(lever.divideScalar(long), by).clampLength(0, WRIST);
            move -= V2.subVectors(lean[k], tilt[k]).length() * long;
          }
        }
        next[k].addScaledVector(out, Math.max(0, move)).clampLength(0, FURTHEST);
      }
      if (worst === 0 || n === rounds) return worst;
      for (const k of live) {
        const a = next[k > 0 ? k - 1 : loops ? last - 1 : 0];
        const b = next[k < last ? k + 1 : loops ? 1 : last];
        off[k].copy(next[k]).multiplyScalar(2).add(a).add(b).multiplyScalar(0.25);
        const c = lean[k > 0 ? k - 1 : loops ? last - 1 : 0];
        const d = lean[k < last ? k + 1 : loops ? 1 : last];
        tilt[k].copy(lean[k]).multiplyScalar(2).add(c).add(d).multiplyScalar(0.25);
        place(k, off[k]);
      }
    }
  };
  const left = push(ROUNDS);
  if (left <= STUCK) return { off, tilt };
  // stuck: try one way for all the keys that touch, and go on from the best
  const sure = blur(touched.map((_, k) => Math.max(...touched.slice(Math.max(0, k - 4), k + 5))), 8, loops);
  const keys = touched.flatMap((t, k) => (t ? [k] : [])).filter((_, n, all) => n % Math.max(1, Math.ceil(all.length / 10)) === 0);
  const bad = (by: V): number => {
    let sum = 0;
    for (const k of keys) {
      place(k, out.copy(by).multiplyScalar(sure[k]));
      sum += inside(poses[k]).deep;
    }
    return sum / keys.length;
  };
  let [best, way] = [Infinity, new Vector3()];
  for (const dir of WAYS) for (const far of [0.04, 0.08, 0.12, FURTHEST]) {
    const by = dir.clone().multiplyScalar(far);
    const cost = 3 * Math.max(0, bad(by) - STUCK / 2) + 0.4 * far; // the nearest place that is good enough: a hand that touched the face still does
    if (cost < best) [best, way] = [cost, by];
  }
  const kept = off.map((o, k) => ({ off: o.clone(), tilt: tilt[k].clone() }));
  for (const k of live) {
    off[k].copy(way).multiplyScalar(sure[k]);
    place(k, off[k]);
  }
  if (push(ROUNDS) < left) return { off, tilt };
  kept.forEach((o, k) => place(k, off[k].copy(o.off), tilt[k].copy(o.tilt))); // no better: as it was
  return { off, tilt };
}

// ───────────────────────────── another size ─────────────────────────────

/** A body of another size in a world that stays as it is. */
export interface Size {
  /** So many times as tall as the body was measured. */
  by: number;
  /** What it stands on at its work, or sits on in a bath, is this high (m); the rig lifts the body by as much. */
  up: number;
}

/** Lying on something of a fixed length, or in it. */
export const IN_BED: ReadonlySet<string> = new Set(['sleep', 'beEmbalmed', 'bath']);
/** Beds, slabs and tubs leave this much room beyond the animator's feet (m). */
const FOOT_ROOM = 0.03;
/** What of a standing body comes up against its work first. */
const FRONT = ['pelvis', 'spine', 'chest', 'thigh_L', 'thigh_R', 'shin_L', 'shin_R', 'foot_L', 'foot_R'] as const;
/** A standing worker's root is this far from the edge of what it works at, less a finger's breadth; a sitter may come this much closer (m). */
const [TO_EDGE, SCOOT] = [0.2, 0.1];

/** The furthest skin of these parts along the rig's z, on `side` 1 the front, -1 the back. */
function furthest(p: Posed, parts: readonly PartName[], side: 1 | -1): number {
  let far = -Infinity;
  for (const part of parts) {
    const i = p.id(part);
    if (i >= 0) for (const h of p.body.hull[part] ?? []) far = Math.max(far, side * V1.copy(h).applyQuaternion(p.turn[i]).add(p.at[i]).z);
  }
  return side * far;
}

/** In a bed the head lies where the animator's did, on the pillow; in a tub the back leans where it did. Legs too long for it are drawn up. */
function settle(poses: readonly Posed[], theirs: readonly Posed[], name: string): void {
  const [part, feet] = [name === 'bath' ? 'chest' : 'head', ['foot_L', 'foot_R']] as [PartName, PartName[]];
  const by = furthest(theirs[0], [part], -1) - furthest(poses[0], [part], -1);
  const end = Math.max(...theirs.map((p) => furthest(p, feet, 1))) + FOOT_ROOM;
  for (const p of poses) {
    p.pelvis.z += by;
    p.solve();
    for (const foot of feet) for (let n = 0; n < 4; n++) {
      const [i, over] = [p.id(foot), furthest(p, [foot], 1) - end];
      if (i < 0 || !(over > 0.002)) break;
      const shin = p.turn[i - 1].clone();
      p.hinges[i - 2] = new Vector3(1, 0, 0).applyQuaternion(INV.copy(p.turn[i - 2]).invert()); // a straight leg does not tell which way its knee bends
      p.reach(i - 2, GOAL.copy(p.at[i]).setZ(p.at[i].z - over).clone());
      p.hinges[i - 2] = null;
      // the sole goes down with the shin
      p.face(i, T1.multiplyQuaternions(BY.copy(p.turn[i - 1]).multiply(shin.invert()), p.turn[i]));
      p.solve(i, i + 1);
    }
  }
}

// ───────────────────────────── the walk ─────────────────────────────

/** How fast the game moves a zombie that walks, limps or crawls, at normal speed (m/s: src/sim, tests/unit/render/interp.test.ts). */
export const GAITS: Readonly<Record<string, number>> = { walk: 1.3, limp: 0.78, crawl: 0.39 };
/** Legs that would have to go this much faster than the animator's take longer steps first: by this power of it, up to so much. */
const STRIDE = { power: 0.45, most: 1.4 };
/** A leg is never straighter than this part of its length at the end of a step. */
const STRAIGHT = 0.985;

/** Walks whose steps are made longer. */
export const STRIDES: ReadonlySet<string> = new Set(['walk', 'limp']);

/** How fast the ground goes by under a body in these poses, `rate` of them a second (m/s): the speed of the foot, or crawling the hand, that is on it. */
function ground(poses: Iterable<Posed>, rate: number, gait: string): number {
  // the left leg of the limp is the one that is missing
  const parts = (gait === 'crawl' ? ['hand_L', 'hand_R'] : gait === 'limp' ? ['foot_R'] : ['foot_L', 'foot_R']) as PartName[];
  const speeds: number[] = [];
  let before: { z: number; y: number }[] | null = null;
  for (const p of poses) {
    const now = parts.map((f) => (p.id(f) < 0 ? { z: 0, y: Infinity } : { z: p.at[p.id(f)].z, y: p.low(f) }));
    const n = now.length > 1 && now[1].y < now[0].y ? 1 : 0;
    if (before && now[n].y < 0.03 && before[n].y < 0.03) speeds.push((before[n].z - now[n].z) * rate);
    before = now;
  }
  speeds.sort((a, b) => a - b);
  const pace = speeds[speeds.length >> 1];
  return pace > 0.05 ? pace : GAITS[gait] ?? GAITS.walk;
}

/** How fast a body walks when it plays this clip as it is (m/s), at the size it was measured. */
export function paceOf(clip: THREE.AnimationClip, body: FitBody): number {
  const [p, read] = [new Posed(body), reader(clip, body)];
  const steps = Math.max(4, Math.round(clip.duration * RATE * 2));
  function* poses(): Generator<Posed> {
    for (let k = 0; k <= steps; k++) {
      read((clip.duration * k) / steps, p);
      yield p;
    }
  }
  return ground(poses(), steps / clip.duration, clip.name);
}

/** Longer steps: every ankle swings `by` times as far from under its hip, and the hips come down as far as the legs need. */
function stride(poses: readonly Posed[], by: number, loops: boolean, sides: readonly ('L' | 'R')[]): void {
  const legs = sides.map((s) => poses[0].id(`foot_${s}`)).filter((i) => i >= 0);
  const goals = poses.map((p) => legs.map((i) => new Vector3().copy(p.at[i]).setZ(p.at[i - 2].z + (p.at[i].z - p.at[i - 2].z) * by)));
  const down = blur(poses.map((p, k) => Math.max(0, ...legs.map((i, n) => {
    const [hip, to] = [p.at[i - 2], goals[k][n]];
    const long = STRAIGHT * (p.at[i - 1].distanceTo(hip) + p.at[i].distanceTo(p.at[i - 1]));
    const flat = Math.hypot(to.x - hip.x, to.z - hip.z);
    return hip.y - to.y - Math.sqrt(Math.max(0, long * long - flat * flat));
  }))), 4, loops);
  poses.forEach((p, k) => {
    p.pelvis.y -= down[k];
    p.solve();
    legs.forEach((i, n) => p.reach(i - 2, goals[k][n]));
  });
}

// ───────────────────────────── a whole clip ─────────────────────────────

const RATE = 30;

/** Even out what has been changed so far, not the movement itself: a correction that begins or ends within a frame would be seen as a jerk. */
function even(poses: readonly Posed[], was: readonly { q: Q[]; y: number }[], loops: boolean): void {
  const count = poses[0].q.length;
  const up = blur(poses.map((p, k) => p.pelvis.y - was[k].y), 3, loops);
  poses.forEach((p, k) => (p.pelvis.y = was[k].y + up[k]));
  for (let i = 0; i < count; i++) {
    // the change as a turn, written as its axis times its half angle: small enough to be averaged number by number
    const change = poses.map((p, k) => {
      const d = T1.copy(was[k].q[i]).invert().multiply(p.q[i]);
      return d.w < 0 ? [-d.x, -d.y, -d.z] : [d.x, d.y, d.z];
    });
    if (change.every(([x, y, z]) => Math.abs(x) + Math.abs(y) + Math.abs(z) < 1e-5)) continue;
    const [x, y, z] = [0, 1, 2].map((n) => blur(change.map((c) => c[n]), 3, loops));
    poses.forEach((p, k) => p.q[i].copy(was[k].q[i]).multiply(T1.set(x[k], y[k], z[k], Math.sqrt(Math.max(0, 1 - x[k] ** 2 - y[k] ** 2 - z[k] ** 2)))).normalize());
  }
  for (const p of poses) p.solve();
}

/** Half a tile less half a wall (m): a body that stands or kneels in the middle of a tile has this much room behind it, and what it kneels at begins this far ahead. */
const [BEHIND, AHEAD] = [0.44, 0.46];

/** Long legs reach far back when a body kneels, into whatever is behind it. It comes closer to what it kneels at, as far as its knees have room. */
function comeCloser(poses: readonly Posed[], kneeling: readonly number[], loops: boolean): void {
  if (!kneeling.some((w) => w > 0.5)) return;
  let [back, front] = [0, 0];
  poses.forEach((p, k) => {
    if (kneeling[k] <= 0.5) return;
    for (const part of ['shin_L', 'shin_R', 'foot_L', 'foot_R'] as const) {
      const i = p.id(part);
      for (const h of p.body.hull[part] ?? []) {
        const { z } = V1.copy(h).applyQuaternion(p.turn[i]).add(p.at[i]);
        back = Math.min(back, z);
        front = Math.max(front, z);
      }
    }
  });
  const step = Math.min(-BEHIND - back, AHEAD - front);
  if (!(step > 0.005)) return;
  const sure = blur(kneeling, 12, loops);
  poses.forEach((p, k) => {
    p.pelvis.z += step * sure[k];
    p.solve();
  });
}

/**
 * Tell every pose the axis its elbows bend about: the one the clip bends them about, evened over time and counted by how
 * far they are bent. A straight arm has no such axis of its own, and an elbow that had to choose one would flip.
 */
function learnBends(poses: readonly Posed[], loops: boolean): void {
  for (const side of ['L', 'R'] as const) {
    const upper = poses[0].id(`upperarm_${side}`);
    if (upper < 0) continue;
    const axis = poses.map((p) => {
      const [a, b] = [V1.subVectors(p.at[upper + 1], p.at[upper]).normalize(), V2.subVectors(p.at[upper + 2], p.at[upper + 1]).normalize()];
      return new Vector3().crossVectors(a, b).applyQuaternion(INV.copy(p.turn[upper]).invert());
    });
    const [x, y, z] = (['x', 'y', 'z'] as const).map((c) => blur(axis.map((v) => v[c]), 10, loops));
    poses.forEach((p, k) => {
      const v = new Vector3(x[k], y[k], z[k]);
      p.hinges[upper] = v.length() > 0.02 ? v.normalize() : null;
    });
  }
}

/** Bodies to put in a pose, one per key, kept for the next clip. `which` 0: the animator's, 1: the one that is fitted (both may be the same body). */
const pools = new WeakMap<FitBody, [Posed[], Posed[]]>();
function posesOf(body: FitBody, count: number, which: 0 | 1): Posed[] {
  const pool = pools.get(body) ?? [[], []];
  pools.set(body, pool);
  while (pool[which].length < count) pool[which].push(new Posed(body));
  return pool[which].slice(0, count);
}

/**
 * `clip` as `body` should play it. `from` is the same clip as the animator made it, on the body it was made for.
 * `seat`: how high the seat is that the body sits on, 0 when it does not sit. `size`: the body is another size than
 * `clip` was made for (`body` is measured at that size, atSize); the clip that comes back is for the model as it is, which
 * the rig scales.
 */
export function fitClip(clip: THREE.AnimationClip, body: FitBody, from: { clip: THREE.AnimationClip; body: FitBody }, seat = 0, size: Size | null = null): THREE.AnimationClip {
  const seated = seat > 0;
  const steps = Math.max(1, Math.round(clip.duration * RATE));
  const [readTheirs, readMine] = [reader(from.clip, from.body), reader(clip, body)];
  const at = (k: number): number => (clip.duration * k) / steps;
  const [their, my] = [posesOf(from.body, steps + 1, 0), posesOf(body, steps + 1, 1)];
  for (let k = 0; k <= steps; k++) {
    readTheirs(at(k), their[k]);
    readMine(at(k), my[k]);
  }
  const s = body.skeleton;
  const pose = (p: Posed): { q: Q[]; y: number; z: number } => ({ q: p.q.map((q) => q.clone()), y: p.pelvis.y, z: p.pelvis.z });
  const given = my.map(pose);
  const loops = steps > 2 && my[0].q.every((q, i) => Math.abs(q.dot(my[steps].q[i])) > 1 - 1e-5);
  const by = size?.by ?? 1;
  // a seat is as high for everybody, all else grows with the body
  if (size && !seated) for (const p of my) {
    p.pelvis.multiplyScalar(by);
    p.solve();
  }
  if (STRIDES.has(clip.name)) {
    const longer = Math.min(STRIDE.most, Math.max(1, GAITS[clip.name] / ground(my, steps / clip.duration, clip.name)) ** STRIDE.power);
    if (longer > 1.01) stride(my, longer, loops, clip.name === 'limp' ? ['R'] : ['L', 'R']); // the left leg of the limp is missing
  }
  const was = my.map(pose);
  learnBends(my, loops);
  const plate = PLATE[clip.name];
  const palm = my[0].id(`hand_${plate}`);
  const held = plate && palm >= 0 ? my.map((p) => p.turn[palm].clone().multiply(body.plates?.[clip.name] ?? INV.identity())) : [];
  const ways = new Map<PartName, number>();
  for (const f of ['foot_L', 'foot_R'] as const) ways.set(f, waysOut(steps, (k) => my[k], f));
  if (seated) sit(my, seat, size !== null);
  /** How much the body kneels, at every key. */
  const kneeling = my.map(() => 0);
  for (let k = 0; k <= steps; k++) {
    const [theirs, mine] = [their[k], my[k]];
    // 1: the hips lie on the floor (or a bed, or the bottom of a bath), and the feet do not carry
    const lies = seated ? 0 : 1 - smooth(0.02, 0.1, seatOf(theirs));
    const stand = (['foot_L', 'foot_R'] as const).map((f) => ({ f, their: theirs.low(f), sure: onFloor(theirs.low(f)) * (1 - lies) }));
    if (!seated) {
      // the hips go up or down until what the body rests on is where the animator's was
      const rests = stand.map(({ f, their: y, sure }) => [sure, Math.max(0, y) - mine.low(f)]);
      rests.push([lies, Math.max(-PRESS, seatOf(theirs)) - seatOf(mine)]);
      for (const shin of ['shin_L', 'shin_R'] as const) {
        // kneeling: a flat shin near the floor carries when no foot does
        const i = theirs.id(shin);
        const flat = 1 - smooth(0.35, 0.55, Math.abs(V1.copy(theirs.at[i + 1]).sub(theirs.at[i]).normalize().y));
        const kneels = flat * (1 - smooth(0.06, 0.1, theirs.low(shin))) * (1 - lies) * (1 - Math.max(...stand.map((f) => f.sure)));
        rests.push([kneels, -mine.low(shin)]);
        kneeling[k] = Math.max(kneeling[k], kneels);
      }
      const all = rests.reduce((sum, [w]) => sum + w, 0);
      let up = (rests.reduce((sum, [w, e]) => sum + w * e, 0) / Math.max(1e-6, all)) * Math.min(1, all);
      up = Math.max(up, ...BACK.map((t) => -PRESS - mine.lowest(mine.body.soft[t])));
      if (Math.abs(up) > 0.0005) {
        mine.pelvis.y += up;
        mine.solve();
      }
      pillow(mine);
    }
    for (const { f, their: y, sure } of stand) {
      if (seated) footDown(mine, f, Math.max(0, y), sure);
      const leg = f.slice(-1);
      lift(mine, `thigh_${leg}` as PartName, 2);
      lift(mine, `shin_${leg}` as PartName, 1);
      const flat = [`thigh_${leg}`, `shin_${leg}`].map((n) => theirs.id(n)).reduce((w, i) => w * (1 - smooth(0.25, 0.55, Math.abs(V1.copy(theirs.at[i + 1]).sub(theirs.at[i]).normalize().y))), lies);
      if (flat > 0) layDown(mine, leg as 'L' | 'R', Math.max(0, Math.min(theirs.low(`shin_${leg}` as PartName), y)), flat);
      const free = Math.max(0, mine.low(f));
      plant(mine, f, seated ? free : free + (Math.max(0, y) - free) * sure, ways.get(f)!);
    }
  }
  if (size && IN_BED.has(clip.name)) settle(my, their, clip.name);
  // even the corrections out; what that puts back into the floor is lifted out again, the last time only a little, so that nothing jumps
  for (let n = 0; n < 3; n++) {
    even(my, was, loops);
    for (const p of my) for (const f of ['foot_L', 'foot_R'] as const) {
      const i = p.id(f);
      const below = Math.min(n < 2 ? 1 : 0.015, -p.low(f));
      if (below > 0.0005) p.reach(i - 2, GOAL.copy(p.at[i]).setY(p.at[i].y + below).clone());
    }
  }
  comeCloser(my, kneeling, loops);
  for (const side of ['L', 'R'] as const) unflip(my, side);
  const works = WORK_CLIPS.has(clip.name) || (size !== null && clip.name === 'bath'); // the hands lie on the rim of the tub
  if (works) {
    const room = !(by < 1) || clip.name === 'bath' ? 0 : seated ? SCOOT : TO_EDGE - Math.max(...my.map((p) => furthest(p, FRONT, 1)));
    work(my, their, loops, size?.up ?? 0, Math.max(0, room));
  }
  const wide = body.girth ? body.girth.side[Math.round(0.3 * (LEVELS - 1))] + body.girth.elbow > ARMREST.from : false;
  for (const side of ['L', 'R'] as const) {
    roundBelly(my, their, side, loops, !works, by);
    if (seated && !wide) tuck(my, side); // a body as wide as its seat has its arms where the armrests are
    for (let k = 0; k <= steps; k++) {
      const [theirs, mine] = [their[k], my[k]];
      lift(mine, `upperarm_${side}`, 2);
      lift(mine, `forearm_${side}`, 1);
      const hand = mine.id(`hand_${side}`);
      if (hand < 0) continue;
      // a hand the animator put on the floor goes to the floor
      const [y, now] = [theirs.low(`hand_${side}`), mine.low(`hand_${side}`)];
      const free = Math.max(0, now);
      const up = free + (Math.max(0, y) - free) * (seated ? 0 : 1 - smooth(0.02, 0.25, y)) - now;
      if (Math.abs(up) > 0.0005) mine.reach(hand - 2, GOAL.copy(mine.at[hand]).setY(mine.at[hand].y + up).clone(), SOFT);
    }
    if (plate === side && held.length) level(my, held, palm);
    clear(my, their, side, loops, plate !== side);
  }
  const turns = s.names.map(() => new Float32Array((steps + 1) * 4));
  const hips = new Float32Array((steps + 1) * 3);
  const moved = s.names.map(() => false);
  const shifted = my.some((p, k) => Math.abs(p.pelvis.y / by - given[k].y) > 1e-7 || Math.abs(p.pelvis.z / by - given[k].z) > 1e-7);
  for (let k = 0; k <= steps; k++) {
    const mine = my[k];
    V1.copy(mine.pelvis).divideScalar(by).toArray(hips, k * 3);
    for (let i = 0; i < s.names.length; i++) {
      // two ways to write one turn: stay on the side of the key before
      const q = mine.q[i];
      const t = turns[i];
      if (k > 0 && q.x * t[k * 4 - 4] + q.y * t[k * 4 - 3] + q.z * t[k * 4 - 2] + q.w * t[k * 4 - 1] < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      q.toArray(t, k * 4);
      if (!moved[i] && Math.abs(q.dot(given[k].q[i])) < 1 - 1e-6) moved[i] = true;
    }
  }
  if (!shifted && !moved.includes(true)) return clip;
  const times = Float32Array.from({ length: steps + 1 }, (_, k) => at(k));
  const own = new Set(s.names.filter((_, i) => moved[i]).map((n) => `${n}.quaternion`));
  if (shifted) own.add('pelvis.position');
  const tracks = clip.tracks.filter((t) => !own.has(t.name));
  for (let i = 0; i < s.names.length; i++) if (moved[i]) tracks.push(new THREE.QuaternionKeyframeTrack(`${s.names[i]}.quaternion`, times, turns[i]).optimize());
  if (shifted) tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', times, hips).optimize());
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}
