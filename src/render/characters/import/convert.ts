/**
 * Turns a player's own GLB into a body the game can play: the game's skeleton (zombie.glb's rest rotations, this
 * character's bone lengths), one skinned mesh `Body`, few enough triangles for a phone, base-colour pictures only, and
 * the pelvis values the shared clips need. Everything happens in the page; nothing is uploaded or downloaded.
 *
 * Steps: read and check (glb.ts) -> find the bones (skeleton.ts) -> pose the mesh on the CPU as the file shows it -> stand it
 * up facing +Z -> turn arms and legs to the game's rest pose -> scale, feet on the floor -> simplify -> fit -> write.
 */
import * as THREE from 'three';
import { DIM } from '../../../shared/dimensions';
import { ImportError } from './errors';
import { readGlb, writeGlb } from './glb';
import type { GlbFile, OutBone, OutPart } from './glb';
import { fitBody, scaledAnchors } from './fit';
import type { FitBody, FitSource } from './fit';
import { REST_BONES } from './restPose';
import { SIDES, boneOfNode, mapBones } from './skeleton';
import type { BoneMap } from './skeleton';
import { simplify } from './simplify';

/** Triangles an imported character is brought down to (the game's own detailed bodies: 8 800 to 30 000). */
export const TARGET_TRIANGLES = 12_000;
/** A shape that cannot be brought below this is refused. */
export const MAX_OUT_TRIANGLES = 30_000;
export const MAX_PARTS = 12;
/** Heights (m) a character may have; a model outside this range gets DEFAULT_HEIGHT. */
export const MIN_HEIGHT = 1.3;
export const MAX_HEIGHT = DIM.DOOR_HEIGHT - 0.04;
export const DEFAULT_HEIGHT = 1.75;
export const PICTURE_SIDE = 1024;
const PICTURE_SIDE_MANY = 512;

/** Decodes a picture and gives back a smaller, clean copy (own-characters/picture.ts in the browser). */
export type PictureCodec = (picture: { bytes: Uint8Array; mime: string; width: number; height: number }, maxSide: number, alpha: boolean) => Promise<{ bytes: Uint8Array; mime: string }>;

export interface ConvertOptions {
  source: FitSource;
  picture: PictureCodec;
  /** Standing height (m); left out = as the model was made. */
  height?: number;
  /** Progress 0..1. */
  progress?: (f: number) => void;
  /** Lets the page draw between steps. */
  pause?: () => Promise<void>;
  cancelled?: () => boolean;
}

export interface Converted {
  glb: Uint8Array;
  height: number;
  /** Height of the model as made (m), when it is a sensible one. */
  madeHeight: number | null;
  sourceTriangles: number;
  triangles: number;
  parts: number;
  /** Head, in rest pose: where a portrait should look. */
  face: { y: number; size: number };
}

const INDEX = new Map(REST_BONES.map((b, i) => [b[0], i]));
const V = (a: ArrayLike<number>, o = 0): THREE.Vector3 => new THREE.Vector3(a[o], a[o + 1], a[o + 2]);

/** World rest matrices of the game's skeleton. */
function gameRest(): THREE.Matrix4[] {
  const out: THREE.Matrix4[] = [];
  for (const [, parent, p, q] of REST_BONES) {
    const m = new THREE.Matrix4().compose(V(p), new THREE.Quaternion(...q).normalize(), new THREE.Vector3(1, 1, 1));
    out.push(parent === null ? m : m.premultiply(out[INDEX.get(parent)!]));
  }
  return out;
}
const REST = gameRest();
const REST_POS = REST.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
const REST_ROT = REST.map((m) => new THREE.Quaternion().setFromRotationMatrix(m));
const at = (n: string): number => INDEX.get(n)!;

interface Soup {
  positions: Float32Array;
  normals: Float32Array;
  hasNormals: boolean;
  uvs: Float32Array | null;
  colors: Float32Array | null;
  bones: Uint8Array;
  weights: Float32Array;
  material: Uint16Array;
  indices: Uint32Array;
}

function worldMatrices(file: GlbFile): THREE.Matrix4[] {
  const out = file.nodes.map(() => new THREE.Matrix4());
  for (const i of file.order) {
    out[i].fromArray(Array.from(file.nodes[i].matrix));
    const p = file.nodes[i].parent;
    if (p >= 0) out[i].premultiply(out[p]);
  }
  return out;
}

/** Every visible part as the file shows it, in one list, with the game's bones. */
function gather(file: GlbFile, map: BoneMap, world: THREE.Matrix4[]): Soup {
  const boneName = boneOfNode(file, map);
  const mapped = new Set(map.nodes.values());
  const underBone = (i: number): boolean => {
    for (let k = i; k >= 0; k = file.nodes[k].parent) if (mapped.has(k)) return true;
    return false;
  };
  let vertices = 0;
  let corners = 0;
  const jobs: { node: number; prim: GlbFile['meshes'][number][number]; rigid: boolean }[] = [];
  for (const node of file.order) {
    const n = file.nodes[node];
    if (n.mesh === null) continue;
    for (const prim of file.meshes[n.mesh]) {
      const rigid = n.skin === null || !prim.joints || !prim.weights;
      // a loose object that is not held by the skeleton (a floor, a backdrop) is not part of the character
      if (rigid && !underBone(node)) continue;
      const m = file.materials[prim.material];
      if (m.alpha !== 'OPAQUE' && m.color[3] < 0.1) continue; // invisible
      jobs.push({ node, prim, rigid });
      vertices += prim.positions.length / 3;
      corners += prim.indices.length;
    }
  }
  if (!corners) throw new ImportError('noMesh', 'nothing hangs on the skeleton');
  const s: Soup = {
    positions: new Float32Array(vertices * 3), normals: new Float32Array(vertices * 3), hasNormals: jobs.every((j) => j.prim.normals !== null),
    uvs: jobs.some((j) => j.prim.uvs) ? new Float32Array(vertices * 2) : null,
    colors: jobs.some((j) => j.prim.colors || !file.materials[j.prim.material].color.slice(0, 3).every((c) => c === 1)) ? new Float32Array(vertices * 3).fill(1) : null,
    bones: new Uint8Array(vertices * 4), weights: new Float32Array(vertices * 4), material: new Uint16Array(vertices), indices: new Uint32Array(corners),
  };
  let v0 = 0;
  let i0 = 0;
  const p = new THREE.Vector3();
  const acc = new Float64Array(REST_BONES.length);
  for (const { node, prim, rigid } of jobs) {
    const n = prim.positions.length / 3;
    const skin = rigid ? null : file.skins[file.nodes[node].skin!];
    const mats: THREE.Matrix4[] = skin
      ? skin.joints.map((j, k) => (skin.inverseBind ? new THREE.Matrix4().multiplyMatrices(world[j], new THREE.Matrix4().fromArray(Array.from(skin.inverseBind.subarray(k * 16, k * 16 + 16)))) : world[j].clone()))
      : [world[node]];
    const jointBone = skin ? skin.joints.map((j) => at(boneName[j])) : [at(boneName[node])];
    const per = prim.joints ? prim.joints.length / n : 0;
    const mat = file.materials[prim.material];
    const flip = mats[0].determinant() < 0;
    const [cos, sin] = [Math.cos(mat.uv.rotation), Math.sin(mat.uv.rotation)];
    const m = new Float64Array(12);
    for (let i = 0; i < n; i++) {
      m.fill(0);
      acc.fill(0);
      let sum = 0;
      if (!rigid) {
        for (let k = 0; k < per; k++) {
          const w = prim.weights![i * per + k];
          if (!(w > 0)) continue;
          sum += w;
          const j = prim.joints![i * per + k];
          const e = mats[j].elements;
          for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[c * 3 + r] += w * e[c * 4 + r];
          acc[jointBone[j]] += w;
        }
      }
      if (!(sum > 1e-6)) {
        const e = mats[0].elements;
        for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) m[c * 3 + r] = e[c * 4 + r];
        acc.fill(0);
        acc[jointBone[0]] = 1;
        sum = 1;
      }
      const o = v0 + i;
      const [x, y, z] = [prim.positions[i * 3], prim.positions[i * 3 + 1], prim.positions[i * 3 + 2]];
      for (let r = 0; r < 3; r++) s.positions[o * 3 + r] = (m[r] * x + m[3 + r] * y + m[6 + r] * z + m[9 + r]) / sum;
      if (prim.normals) {
        const [a, b, c] = [prim.normals[i * 3], prim.normals[i * 3 + 1], prim.normals[i * 3 + 2]];
        p.set(m[0] * a + m[3] * b + m[6] * c, m[1] * a + m[4] * b + m[7] * c, m[2] * a + m[5] * b + m[8] * c).normalize();
        s.normals.set([p.x, p.y, p.z], o * 3);
      }
      // the four strongest bones
      let kept = 0;
      for (let k = 0; k < 4; k++) {
        let best = -1;
        for (let b = 0; b < acc.length; b++) if (acc[b] > 0 && (best < 0 || acc[b] > acc[best])) best = b;
        if (best < 0) break;
        s.bones[o * 4 + k] = best;
        s.weights[o * 4 + k] = acc[best];
        kept += acc[best];
        acc[best] = 0;
      }
      for (let k = 0; k < 4; k++) s.weights[o * 4 + k] /= kept;
      if (prim.uvs && s.uvs) {
        const [u, v] = [prim.uvs[i * 2] * mat.uv.scale[0], prim.uvs[i * 2 + 1] * mat.uv.scale[1]];
        s.uvs[o * 2] = cos * u + sin * v + mat.uv.offset[0];
        s.uvs[o * 2 + 1] = -sin * u + cos * v + mat.uv.offset[1];
      }
      if (s.colors) for (let k = 0; k < 3; k++) s.colors[o * 3 + k] = mat.color[k] * (prim.colors ? prim.colors[i * 3 + k] : 1);
      s.material[o] = prim.material;
    }
    for (let i = 0; i < prim.indices.length; i += 3) {
      s.indices[i0 + i] = v0 + prim.indices[i];
      s.indices[i0 + i + 1] = v0 + prim.indices[i + (flip ? 2 : 1)];
      s.indices[i0 + i + 2] = v0 + prim.indices[i + (flip ? 1 : 2)];
    }
    v0 += n;
    i0 += prim.indices.length;
  }
  for (let i = 0; i < s.positions.length; i++) if (!Number.isFinite(s.positions[i]) || Math.abs(s.positions[i]) > 1e6) throw new ImportError('damaged', 'a vertex has no usable place');
  return s;
}

function transform(s: Soup, rot: THREE.Quaternion, scale: number, move: THREE.Vector3): void {
  const p = new THREE.Vector3();
  for (let i = 0; i < s.positions.length; i += 3) {
    p.fromArray(s.positions, i).applyQuaternion(rot).multiplyScalar(scale).add(move).toArray(s.positions, i);
    p.fromArray(s.normals, i).applyQuaternion(rot).toArray(s.normals, i);
  }
}

/** Rotation that stands the model up (head above hips), facing +Z. Swaps the sides when the names were mirrored. */
function upright(s: Soup, map: BoneMap, joint: Map<string, THREE.Vector3>): THREE.Quaternion {
  const g = (n: string): THREE.Vector3 => joint.get(n)!;
  const up = g('head').clone().sub(g('pelvis'));
  if (!(up.length() > 1e-6)) throw new ImportError('notHuman', 'head and hips are in one place');
  up.normalize();
  // the nearest axis: a lean is part of the pose, a model lying on its back is not
  const axis = new THREE.Vector3();
  const k = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)];
  const big = up.y > 0.7 ? 1 : k.indexOf(Math.max(...k));
  axis.setComponent(big, Math.sign(up.getComponent(big)) || 1);
  const stand = new THREE.Quaternion().setFromUnitVectors(axis, new THREE.Vector3(0, 1, 0));
  const left = new THREE.Vector3();
  for (const b of ['thigh', 'upperarm']) left.add(g(`${b}_L`).clone().sub(g(`${b}_R`)).normalize());
  left.applyQuaternion(stand).setY(0);
  if (!(left.length() > 0.2)) throw new ImportError('notHuman', 'left and right are in one place');
  left.normalize();
  // where the feet point, as a check on the names
  const toes = new THREE.Vector3();
  for (const side of SIDES) {
    const f = joint.get(`foot_${side}`);
    if (!f) continue;
    const c = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < s.positions.length / 3; i++) {
      if (REST_BONES[s.bones[i * 4]][0] !== `foot_${side}` || s.weights[i * 4] < 0.5) continue;
      c.add(V(s.positions, i * 3));
      n++;
    }
    if (n) toes.add(c.divideScalar(n).sub(f).applyQuaternion(stand).setY(0));
  }
  const front = new THREE.Vector3().crossVectors(left, new THREE.Vector3(0, 1, 0));
  const legs = g('thigh_L').distanceTo(g('foot_L') ?? g('shin_L'));
  if (toes.length() > legs * 0.03 && toes.normalize().dot(front) < -0.5) {
    // left and right were named from the viewer's side
    const swap = (n: string): string => n.replace(/_([LR])$/, (_, x: string) => (x === 'L' ? '_R' : '_L'));
    const j = new Map([...joint].map(([n, v]) => [swap(n), v]));
    joint.clear();
    for (const [n, v] of j) joint.set(n, v);
    [map.finger.L, map.finger.R] = [map.finger.R, map.finger.L];
    const to = REST_BONES.map((b) => at(swap(b[0])));
    for (let i = 0; i < s.bones.length; i++) s.bones[i] = to[s.bones[i]];
    front.negate();
  }
  const turn = Math.atan2(front.x, front.z);
  const quarter = Math.round(turn / (Math.PI / 2)) * (Math.PI / 2);
  const exact = Math.abs(turn - quarter) < 0.15 ? quarter : turn; // a small difference is the pose, not the model
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -exact).multiply(stand);
}

const lerp = (a: THREE.Vector3, b: THREE.Vector3, t: number): THREE.Vector3 => a.clone().lerp(b, t);

/** Places for the bones a model does not have, from the ones it has. */
function complete(j: Map<string, THREE.Vector3>): void {
  const g = (n: string): THREE.Vector3 => j.get(n)!;
  const hips = lerp(g('thigh_L'), g('thigh_R'), 0.5);
  const arms = lerp(g('upperarm_L'), g('upperarm_R'), 0.5);
  if (!j.has('chest')) j.set('chest', lerp(hips, arms, 0.6));
  if (!j.has('spine')) j.set('spine', lerp(hips, g('chest'), 0.4));
  if (!j.has('neck')) j.set('neck', lerp(g('chest'), g('head'), 0.645));
  for (const s of SIDES) {
    if (!j.has(`shoulder_${s}`)) {
      const u = g(`upperarm_${s}`);
      j.set(`shoulder_${s}`, new THREE.Vector3(lerp(g('neck'), u, 0.2).x, u.y, u.z));
    }
    if (!j.has(`hand_${s}`)) {
      const [u, f] = [g(`upperarm_${s}`), g(`forearm_${s}`)];
      j.set(`hand_${s}`, f.clone().add(f.clone().sub(u).multiplyScalar(0.95)));
    }
    if (!j.has(`foot_${s}`)) {
      const [t, k] = [g(`thigh_${s}`), g(`shin_${s}`)];
      j.set(`foot_${s}`, k.clone().add(k.clone().sub(t)));
    }
  }
}

/** Turn arms and legs to the game's rest pose (lengths kept); moves the mesh and the joints. */
function repose(s: Soup, map: BoneMap, joint: Map<string, THREE.Vector3>, fingers: Partial<Record<'L' | 'R', THREE.Vector3>>): void {
  const old = REST_BONES.map(([n]) => joint.get(n)?.clone() ?? new THREE.Vector3());
  const rot = REST_BONES.map(() => new THREE.Quaternion());
  const now = old.map((v) => v.clone());
  const parentOf = REST_BONES.map((b) => (b[1] === null ? -1 : at(b[1])));
  const aim: Record<string, string> = { upperarm: 'forearm', forearm: 'hand', thigh: 'shin', shin: 'foot' };
  REST_BONES.forEach(([name], i) => {
    const p = parentOf[i];
    if (p < 0 || name.startsWith('prop')) return;
    now[i] = now[p].clone().add(old[i].clone().sub(old[p]).applyQuaternion(rot[p]));
    rot[i].copy(rot[p]);
    const [kind, side] = [name.slice(0, -2), name.slice(-1) as 'L' | 'R'];
    let from: THREE.Vector3 | null = null;
    let to: THREE.Vector3 | null = null;
    if (Object.prototype.hasOwnProperty.call(aim, kind)) {
      const c = at(`${aim[kind]}_${side}`);
      from = old[c].clone().sub(old[i]);
      to = REST_POS[c].clone().sub(REST_POS[i]);
    } else if (kind === 'hand' && fingers[side]) {
      from = fingers[side]!.clone().sub(old[i]);
      to = new THREE.Vector3(0, 1, 0).applyQuaternion(REST_ROT[i]);
    } else if (kind === 'foot') {
      // a foot that stood flat stays flat; under a leg that was bent it turns with the leg
      const leg = old[i].clone().sub(old[at(`shin_${side}`)]).normalize();
      if (leg.y < -0.85) rot[i].identity();
    }
    if (from && to && from.length() > 1e-6) {
      from.applyQuaternion(rot[i]).normalize();
      rot[i].premultiply(new THREE.Quaternion().setFromUnitVectors(from, to.normalize()));
    }
  });
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const nn = new THREE.Vector3();
  const nq = new THREE.Vector3();
  for (let i = 0; i < s.positions.length / 3; i++) {
    p.set(0, 0, 0);
    nn.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = s.weights[i * 4 + k];
      if (!w) continue;
      const b = s.bones[i * 4 + k];
      q.fromArray(s.positions, i * 3).sub(old[b]).applyQuaternion(rot[b]).add(now[b]);
      p.addScaledVector(q, w);
      nn.addScaledVector(nq.fromArray(s.normals, i * 3).applyQuaternion(rot[b]), w);
    }
    p.toArray(s.positions, i * 3);
    if (nn.lengthSq() > 1e-12) nn.normalize();
    nn.toArray(s.normals, i * 3);
  }
  REST_BONES.forEach(([n], i) => {
    if (joint.has(n)) joint.get(n)!.copy(now[i]);
  });
}

function bounds(s: Soup): THREE.Box3 {
  const b = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < s.indices.length; i++) b.expandByPoint(p.fromArray(s.positions, s.indices[i] * 3));
  return b;
}

/** Smooth normals from the faces that are left (used when the file has none). */
function makeNormals(s: Soup): void {
  const by = new Map<string, THREE.Vector3>();
  const key = (i: number): string => `${Math.round(s.positions[i * 3] * 2e4)},${Math.round(s.positions[i * 3 + 1] * 2e4)},${Math.round(s.positions[i * 3 + 2] * 2e4)}`;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < s.indices.length; t += 3) {
    const i = [s.indices[t], s.indices[t + 1], s.indices[t + 2]];
    a.fromArray(s.positions, i[0] * 3);
    b.fromArray(s.positions, i[1] * 3).sub(a);
    c.fromArray(s.positions, i[2] * 3).sub(a);
    b.cross(c);
    for (const v of i) {
      const k = key(v);
      const n = by.get(k);
      if (n) n.add(b);
      else by.set(k, b.clone());
    }
  }
  for (const v of by.values()) if (v.lengthSq() > 0) v.normalize();
  for (const i of s.indices) by.get(key(i))!.toArray(s.normals, i * 3);
}

export async function convertCharacter(bytes: Uint8Array, o: ConvertOptions): Promise<Converted> {
  const step = async (f: number): Promise<void> => {
    if (o.cancelled?.()) throw new ImportError('cancelled');
    o.progress?.(f);
    await o.pause?.();
  };
  await step(0.02);
  const file = readGlb(bytes);
  await step(0.15);
  const map = mapBones(file);
  const world = worldMatrices(file);
  const s = gather(file, map, world);
  await step(0.3);

  const joint = new Map<string, THREE.Vector3>();
  for (const [n, i] of map.nodes) joint.set(n, new THREE.Vector3().setFromMatrixPosition(world[i]));
  const turn = upright(s, map, joint);
  const zero = new THREE.Vector3();
  transform(s, turn, 1, zero);
  for (const v of joint.values()) v.applyQuaternion(turn);
  const fingers: Partial<Record<'L' | 'R', THREE.Vector3>> = {};
  for (const side of SIDES) {
    const f = map.finger[side];
    if (f !== undefined) fingers[side] = new THREE.Vector3().setFromMatrixPosition(world[f]).applyQuaternion(turn);
  }
  complete(joint);
  repose(s, map, joint, fingers);
  await step(0.4);

  // ── size: feet on the floor, hips over the middle
  const box = bounds(s);
  let tall = box.max.y - box.min.y;
  if (!(tall > 1e-6)) throw new ImportError('notHuman', 'flat');
  // centimetres and millimetres are common
  let unit = 1;
  while (tall * unit > 20 && unit > 1e-4) unit /= 10;
  if (unit < 1 && tall * unit < 0.5) unit *= 10;
  if (unit === 0.1) unit = tall * 0.01 >= 0.5 ? 0.01 : 0.1;
  tall *= unit;
  const madeHeight = tall >= MIN_HEIGHT && tall <= MAX_HEIGHT ? Math.round(tall * 1000) / 1000 : null;
  const want = o.height ?? madeHeight ?? DEFAULT_HEIGHT;
  const height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Number.isFinite(want) ? want : DEFAULT_HEIGHT));
  const scale = height / (box.max.y - box.min.y);
  const hips = lerp(joint.get('thigh_L')!, joint.get('thigh_R')!, 0.5);
  const move = new THREE.Vector3(-hips.x * scale, -box.min.y * scale, -hips.z * scale);
  transform(s, new THREE.Quaternion(), scale, move);
  for (const v of joint.values()) v.multiplyScalar(scale).add(move);

  // ── is it a person? (a horse with the right bone names would fold up)
  const g = (n: string): THREE.Vector3 => joint.get(n)!;
  const leg = g('thigh_L').distanceTo(g('shin_L')) + g('shin_L').distanceTo(g('foot_L'));
  const arm = g('upperarm_L').distanceTo(g('forearm_L')) + g('forearm_L').distanceTo(g('hand_L'));
  const hipY = (g('thigh_L').y + g('thigh_R').y) / 2;
  const width = box.max.x * scale + move.x - (box.min.x * scale + move.x);
  if (!(leg > height * 0.08) || !(arm > height * 0.06) || !(g('head').y > hipY + height * 0.08) || !(hipY > height * 0.08) || width > height * 2.5) {
    throw new ImportError('notHuman', `leg ${leg.toFixed(2)} arm ${arm.toFixed(2)} hips ${hipY.toFixed(2)} head ${g('head').y.toFixed(2)} width ${width.toFixed(2)}`);
  }

  // ── the game's skeleton with this body's lengths
  const k = Math.max(0.3, Math.min(2, leg / 0.6505));
  joint.set('root', zero.clone());
  joint.set('pelvis', new THREE.Vector3(0, Math.max(0.05, hipY - 0.075 * k), 0));
  const handScale = Math.max(0.5, Math.min(1.6, arm / 0.5744));
  const worldPos = REST_BONES.map(([n, parent, p]) => {
    if (!n.startsWith('prop')) return joint.get(n)!.clone();
    const h = at(parent!);
    return V(p).multiplyScalar(handScale).applyQuaternion(REST_ROT[h]).add(joint.get(parent!)!);
  });
  const local = REST_BONES.map(([, parent], i): [number, number, number] => {
    if (parent === null) return [0, 0, 0];
    const h = at(parent);
    const v = worldPos[i].clone().sub(worldPos[h]).applyQuaternion(REST_ROT[h].clone().invert());
    return [v.x, v.y, v.z];
  });
  await step(0.45);

  // ── fewer triangles
  const before = s.indices.length / 3;
  let pass = 0;
  const pause = async (): Promise<void> => {
    pass++;
    await step(Math.min(0.8, 0.45 + pass * 0.015));
  };
  const shape = { positions: s.positions, indices: s.indices, uvs: s.uvs, material: s.material, bones: s.bones, weights: s.weights, colors: s.colors };
  s.indices = await simplify({ ...shape, normals: s.hasNormals ? s.normals : null }, TARGET_TRIANGLES, pause);
  if (s.hasNormals && s.indices.length / 3 > TARGET_TRIANGLES * 1.25) {
    // hard edges all over (every face shaded flat) hold the surface: a heavy model gives them up
    s.indices = await simplify({ ...shape, normals: null }, TARGET_TRIANGLES, pause);
    s.hasNormals = false;
  }
  const triangles = s.indices.length / 3;
  if (!triangles) throw new ImportError('noMesh', 'no surface left');
  if (triangles > MAX_OUT_TRIANGLES) throw new ImportError('tooDetailed', `${before} triangles, ${triangles} after simplifying`);
  if (!s.hasNormals) makeNormals(s);
  await step(0.82);

  // ── one part per look: untextured surfaces share one (their colour is in the vertices)
  const looks = new Map<string, { material: number; tris: number[] }>();
  for (let t = 0; t < s.indices.length; t += 3) {
    const m = file.materials[s.material[s.indices[t]]];
    const metal = Math.round(m.metalness * 4) / 4;
    const rough = Math.round(m.roughness * 4) / 4;
    const key = m.picture === null || !s.uvs ? `plain|${m.doubleSided}|${metal}|${rough}` : `${m.picture}|${m.alpha === 'OPAQUE'}|${m.doubleSided}|${m.wrap.join()}`;
    const l = looks.get(key);
    if (l) l.tris.push(t);
    else looks.set(key, { material: s.material[s.indices[t]], tris: [t] });
  }
  if (looks.size > MAX_PARTS) throw new ImportError('tooManyMaterials', `${looks.size}`);
  const picturesUsed: number[] = [];
  for (const l of looks.values()) {
    const p = file.materials[l.material].picture;
    if (p !== null && s.uvs && !picturesUsed.includes(p)) picturesUsed.push(p);
  }
  const side = picturesUsed.length > 3 ? PICTURE_SIDE_MANY : PICTURE_SIDE;
  const pictures: { bytes: Uint8Array; mime: string }[] = [];
  for (const p of picturesUsed) {
    const alpha = [...looks.values()].some((l) => file.materials[l.material].picture === p && file.materials[l.material].alpha !== 'OPAQUE');
    pictures.push(await o.picture(file.pictures[p]!, side, alpha));
    await step(0.85);
  }
  const compact = { p: [] as number[], b: [] as number[], w: [] as number[] };
  const parts: OutPart[] = [...looks.values()].map(({ material, tris }, n) => {
    const m = file.materials[material];
    const ids = new Map<number, number>();
    const idx = new Uint32Array(tris.length * 3);
    tris.forEach((t, i) => {
      for (let c = 0; c < 3; c++) {
        const v = s.indices[t + c];
        let id = ids.get(v);
        if (id === undefined) ids.set(v, (id = ids.size));
        idx[i * 3 + c] = id;
      }
    });
    const count = ids.size;
    const textured = m.picture !== null && s.uvs !== null;
    const part: OutPart = {
      name: `Own${n}`, positions: new Float32Array(count * 3), normals: new Float32Array(count * 3), uvs: textured ? new Float32Array(count * 2) : null,
      colors: s.colors ? new Float32Array(count * 3) : null, joints: new Uint8Array(count * 4), weights: new Uint16Array(count * 4), indices: idx,
      picture: textured ? picturesUsed.indexOf(m.picture!) : null, color: [1, 1, 1, 1], wrap: m.wrap, masked: textured && m.alpha !== 'OPAQUE', cutoff: m.alpha === 'MASK' ? m.cutoff : 0.4,
      doubleSided: m.doubleSided, roughness: Math.max(0.3, m.roughness), metalness: Math.min(0.6, m.metalness),
    };
    for (const [v, i] of ids) {
      for (let c = 0; c < 3; c++) {
        part.positions[i * 3 + c] = s.positions[v * 3 + c];
        part.normals[i * 3 + c] = s.normals[v * 3 + c];
        if (part.colors) part.colors[i * 3 + c] = s.colors![v * 3 + c];
      }
      const nl = Math.hypot(part.normals[i * 3], part.normals[i * 3 + 1], part.normals[i * 3 + 2]);
      if (!(nl > 0.5)) part.normals.set([0, 1, 0], i * 3);
      if (part.uvs) part.uvs.set([s.uvs![v * 2], s.uvs![v * 2 + 1]], i * 2);
      let sum = 0;
      for (let c = 0; c < 4; c++) {
        part.joints[i * 4 + c] = s.weights[v * 4 + c] > 0 ? s.bones[v * 4 + c] : 0;
        sum += part.weights[i * 4 + c] = Math.round(s.weights[v * 4 + c] * 65535);
      }
      part.weights[i * 4] += 65535 - sum; // the weights of a vertex add up to one exactly
      for (let c = 0; c < 4; c++) {
        if (c < 3) compact.p.push(part.positions[i * 3 + c]);
        compact.b.push(part.joints[i * 4 + c]);
        compact.w.push(part.weights[i * 4 + c] / 65535);
      }
    }
    return part;
  });
  const body: FitBody = { positions: Float32Array.from(compact.p), bones: Uint8Array.from(compact.b), weights: Float32Array.from(compact.w), local };
  await step(0.9);

  const fit = fitBody(body, o.source);
  const anchors = scaledAnchors(o.source, handScale);
  await step(0.97);
  const bones: OutBone[] = REST_BONES.map(([name, parent, , rotation], i) => ({
    name, parent: parent === null ? -1 : at(parent), position: local[i], rotation,
    world: new THREE.Matrix4().compose(worldPos[i], REST_ROT[i], new THREE.Vector3(1, 1, 1)).elements,
  }));
  const glb = writeGlb(parts, bones, { castBody: 'own', headTop: Math.min(height, DIM.DOOR_HEIGHT - 0.001), ...fit, ...(anchors ? { carryAnchors: anchors } : {}) }, pictures);
  o.progress?.(1);
  const neckY = worldPos[at('neck')].y;
  return { glb, height, madeHeight, sourceTriangles: file.triangles, triangles, parts: parts.length, face: { y: (neckY + height) / 2, size: Math.max(0.25, height - neckY) } };
}
