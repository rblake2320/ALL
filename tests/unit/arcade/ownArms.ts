/** Test ruler: where a drawn body's own arms are, against its own trunk. */
import * as THREE from 'three';
import { deepest, skinned, type Skinned } from './meshDepth';

const TRUNK = /^(pelvis|spine|chest)$/;
const ARM = /^(forearm|hand|fingers\d*)_[LR]/;

/** Only the triangles whose three corners are on these bones. */
function only(b: Skinned, bones: RegExp): Skinned {
  const index: number[] = [];
  for (let t = 0; t < b.index.length; t += 3) {
    const tri = [b.index[t], b.index[t + 1], b.index[t + 2]];
    if (tri.every((i) => bones.test(b.bone[i]))) index.push(...tri);
  }
  return { ...b, index };
}
/** Only these bones' points (used as the thing that is measured, so without triangles). */
function points(b: Skinned, bones: RegExp): Skinned {
  const keep = b.bone.flatMap((n, i) => (bones.test(n) ? [i] : []));
  return { points: Float32Array.from(keep.flatMap((i) => [b.points[i * 3], b.points[i * 3 + 1], b.points[i * 3 + 2]])), index: [], bone: keep.map((i) => b.bone[i]) };
}

/**
 * behind: how far a hand is behind the line of the shoulders while it is between them and below them (metres, negative = in
 * front, or -Infinity when it is out at the side). inside: how deep a forearm or hand is in the own trunk, if deeper than `least`.
 */
export function armsOf(body: THREE.Object3D, least = 0): { behind: number; inside: number; from: string; into: string } {
  body.updateMatrixWorld(true);
  const at = (n: string): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(body.getObjectByName(n)!.matrixWorld);
  const [l, r] = [at('upperarm_L'), at('upperarm_R')];
  const middle = l.clone().add(r).multiplyScalar(0.5);
  const across = l.clone().sub(r);
  const half = across.length() / 2;
  across.normalize();
  const up = middle.clone().sub(at('pelvis')).normalize();
  const front = across.clone().cross(up).normalize();
  let behind = -Infinity;
  for (const h of ['hand_L', 'hand_R']) {
    const d = at(h).sub(middle);
    if (Math.abs(d.dot(across)) < half && d.dot(up) < 0) behind = Math.max(behind, -d.dot(front));
  }
  const all = skinned(body);
  const { depth: inside, ...where } = deepest(all.map((b) => points(b, ARM)), all.map((b) => only(b, TRUNK)), least);
  return { behind, inside, ...where };
}
