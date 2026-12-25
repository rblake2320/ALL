/**
 * Hands made by code, for testing what looks for fingers in a shape (src/render/characters/fingers.ts): where every joint
 * is, and how far it is bent, is known. A hand is one closed skin round a palm, a wrist and some pills, skinned to a
 * forearm and a hand bone only, the way a sculpted body arrives.
 */
import * as THREE from 'three';

export interface HandOptions {
  side?: 'L' | 'R';
  /** Times a person's size. */
  size?: number;
  /** The palm is turned this far round the forearm (rad): 0 looks inward, as at rest in the game. */
  turn?: number;
  /** Bend of the three joints of every finger (rad). */
  bend?: readonly [number, number, number];
  /** Fingers beside the thumb. */
  fingers?: 0 | 3 | 4;
  thumb?: boolean;
  /** Something grown into the hand: a bar across it, a ball in it, or fingers that are one piece. */
  grown?: 'bar' | 'ball' | 'mitten';
  /** Grid of the skin (m at size 1): coarse for a light model. */
  cell?: number;
}
export interface MadeHand {
  root: THREE.Object3D;
  mesh: THREE.SkinnedMesh;
  /** In the space of the hand bone: per finger the knuckle, the two joints after it and the tip, thumb first. */
  truth: { name: string; joints: THREE.Vector3[] }[];
  palm: THREE.Vector3;
}

const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

export function makeHand(o: HandOptions = {}): MadeHand {
  const { side = 'L', size = 1, turn = 0, bend = [0.2, 0.3, 0.2], fingers = 4, thumb = true, grown, cell = 0.0035 } = o;
  const flip = side === 'L' ? 1 : -1;
  // a left hand along +y whose palm looks along -x and whose thumb is at -z
  const truth: { name: string; joints: THREE.Vector3[] }[] = [];
  if (thumb) truth.push({ name: 'thumb', joints: chain(V(-0.004, 0.03, -0.034), V(-0.3, 0.72, -0.62).normalize(), V(0.75, 0.6, 0.35).normalize(), [0.036, 0.027, 0.022], [0, 0.12, 0.1]) });
  const row = fingers === 4 ? [['index', -0.033, 0.082], ['middle', -0.011, 0.09], ['ring', 0.011, 0.084], ['pinky', 0.033, 0.066]] as const
    : fingers === 3 ? [['index', -0.03, 0.08], ['middle', 0, 0.088], ['pinky', 0.03, 0.07]] as const : [];
  for (const [name, z, long] of row) {
    const fan = -z * 2.6; // spread a little, as in a sculptor's pose
    const dir = V(0, Math.cos(fan), -Math.sin(fan));
    truth.push({ name, joints: chain(V(0, 0.094 - z * z * 6, z), dir, V(0, 0, 1), [0.44 * long, 0.28 * long, 0.28 * long], bend) });
  }
  const pills: [THREE.Vector3, THREE.Vector3, number][] = truth.flatMap(({ name, joints }) => [0, 1, 2].map((k) => [joints[k], joints[k + 1], name === 'thumb' ? 0.0105 : 0.0088 - 0.0006 * k] as [THREE.Vector3, THREE.Vector3, number]));
  pills.push([V(0, -0.09, 0), V(0, 0.01, 0), 0.024]);
  if (grown === 'bar') pills.push([V(-0.034, 0.1, -0.2), V(-0.034, 0.1, 0.2), 0.024]);
  if (grown === 'ball') pills.push([V(-0.05, 0.13, 0), V(-0.05, 0.131, 0), 0.062]);
  if (grown === 'mitten') for (let z = -0.034; z <= 0.035; z += 0.0085) pills.push([V(0, 0.09, z), V(-0.012, 0.17, z), 0.011]);
  const p = V(0, 0, 0);
  const seg = new THREE.Line3();
  const c = V(0, 0, 0);
  const inside = (x: number, y: number, z: number): number => {
    p.set(x, y, z);
    // the palm: a box with round edges, thinner than it is wide. As on a person it ends well past the knuckles: the webs are half-way up the first bone of a finger
    const q = V(Math.abs(x) - 0.006, Math.abs(y - 0.0575) - 0.0455, Math.abs(z) - 0.032);
    let d = V(Math.max(q.x, 0), Math.max(q.y, 0), Math.max(q.z, 0)).length() + Math.min(0, Math.max(q.x, q.y, q.z)) - 0.0095;
    for (const [a, b, r] of pills) {
      seg.set(a, b).closestPointToPoint(p, true, c);
      const e = c.distanceTo(p) - r;
      const h = Math.max(0, 0.004 - Math.abs(d - e)) / 0.004; // a soft crease where two parts meet
      d = Math.min(d, e) - (h * h * 0.004) / 4;
    }
    return d;
  };
  const { places, faces } = surface(inside, V(-0.13, -0.1, grown === 'bar' ? -0.21 : -0.11), V(0.04, 0.215, grown === 'bar' ? 0.21 : 0.085), cell);
  // mirrored for the right hand, turned round the forearm, and as big as wanted
  const place = (v: THREE.Vector3): THREE.Vector3 => {
    v.x *= flip;
    return v.applyAxisAngle(V(0, 1, 0), turn * flip).multiplyScalar(size);
  };
  places.forEach(place);
  truth.forEach((t) => t.joints.forEach(place));
  const fore = 0.26 * size;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(places.flatMap((v) => [v.x, v.y + fore, v.z]), 3));
  g.setIndex(flip > 0 ? faces : faces.map((_, k) => faces[k % 3 === 1 ? k + 1 : k % 3 === 2 ? k - 1 : k]));
  const hand = places.map((v) => THREE.MathUtils.smoothstep(v.y / size, -0.006, 0.006));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(places.flatMap(() => [0, 1, 0, 0]), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(hand.flatMap((w) => [1 - w, w, 0, 0]), 4));
  g.computeVertexNormals();
  const [forearm, bone] = [new THREE.Bone(), new THREE.Bone()];
  forearm.name = `forearm_${side}`;
  bone.name = `hand_${side}`;
  bone.position.y = fore;
  forearm.add(bone);
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial());
  const root = new THREE.Group().add(forearm, mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([forearm, bone]));
  return { root, mesh, truth, palm: V(-flip, 0, 0).applyAxisAngle(V(0, 1, 0), turn * flip) };
}

/** Joints of a finger from its knuckle on: each piece is bent about `axis` against the one before. */
function chain(from: THREE.Vector3, dir: THREE.Vector3, axis: THREE.Vector3, long: readonly number[], bend: readonly number[]): THREE.Vector3[] {
  const out = [from.clone()];
  const d = dir.clone();
  long.forEach((l, k) => {
    d.applyAxisAngle(axis, bend[k]);
    out.push(out[k].clone().addScaledVector(d, l));
  });
  return out;
}

/** The skin of a solid given by how far every place is outside it: one place per grid cell the skin passes through. */
function surface(f: (x: number, y: number, z: number) => number, min: THREE.Vector3, max: THREE.Vector3, cell: number): { places: THREE.Vector3[]; faces: number[] } {
  const n = [0, 1, 2].map((k) => Math.ceil((max.getComponent(k) - min.getComponent(k)) / cell) + 1);
  const id = (i: number, j: number, k: number): number => i + n[0] * (j + n[1] * k);
  const at = (i: number, j: number, k: number): THREE.Vector3 => V(min.x + i * cell, min.y + j * cell, min.z + k * cell);
  const value = new Float32Array(n[0] * n[1] * n[2]);
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) value[id(i, j, k)] = f(min.x + i * cell, min.y + j * cell, min.z + k * cell);
  const places: THREE.Vector3[] = [];
  const own = new Int32Array(value.length).fill(-1);
  const corners = [0, 1].flatMap((c) => [0, 1].flatMap((b) => [0, 1].map((a) => [a, b, c] as const)));
  const edges = corners.flatMap((a) => corners.filter((b) => b[0] + b[1] + b[2] === a[0] + a[1] + a[2] + 1 && b.every((x, q) => x >= a[q])).map((b) => [a, b] as const));
  for (let k = 0; k + 1 < n[2]; k++) for (let j = 0; j + 1 < n[1]; j++) for (let i = 0; i + 1 < n[0]; i++) {
    const sum = V(0, 0, 0);
    let count = 0;
    for (const [a, b] of edges) {
      const [u, v] = [value[id(i + a[0], j + a[1], k + a[2])], value[id(i + b[0], j + b[1], k + b[2])]];
      if (u < 0 === v < 0) continue;
      sum.add(at(i + a[0], j + a[1], k + a[2]).lerp(at(i + b[0], j + b[1], k + b[2]), u / (u - v)));
      count++;
    }
    if (!count) continue;
    own[id(i, j, k)] = places.length;
    places.push(sum.divideScalar(count));
  }
  const faces: number[] = [];
  const step = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let k = 1; k + 1 < n[2]; k++) for (let j = 1; j + 1 < n[1]; j++) for (let i = 1; i + 1 < n[0]; i++) for (let q = 0; q < 3; q++) {
    const [u, v] = [value[id(i, j, k)], value[id(i + step[q][0], j + step[q][1], k + step[q][2])]];
    if (u < 0 === v < 0) continue;
    const [a, b] = [step[(q + 1) % 3], step[(q + 2) % 3]];
    const four = [id(i, j, k), id(i - a[0], j - a[1], k - a[2]), id(i - a[0] - b[0], j - a[1] - b[1], k - a[2] - b[2]), id(i - b[0], j - b[1], k - b[2])].map((x) => own[x]);
    if (four.includes(-1)) continue;
    const [w, x, y, z] = u < 0 ? four : [...four].reverse();
    faces.push(w, x, y, w, y, z);
  }
  return { places, faces };
}
