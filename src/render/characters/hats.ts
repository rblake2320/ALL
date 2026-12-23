/**
 * Hair under a hat. Hair is sculpted with volume, so a thick style stands out through any hat that sits on the skull.
 * Whatever the hat covers is not drawn: the triangles above the hat's rim are left out, the rest (sides, fringe,
 * ponytails) hangs out below it.
 *
 * Nothing here knows one hat: the rim is read off the hat's own mesh, per direction around the head, so a new hat works
 * without tuning. Positions are taken in the head bone's bind space, so the result does not depend on the pose.
 */
import * as THREE from 'three';

const SECTORS = 24;
/** The cut runs this far (rad of elevation) above the hat's rim, so its edge is always behind the hat. */
const TUCK = 0.09;
const EDGE_STEPS = 8;

/** Vertices of a skinned mesh in the bind space of `bone`; null when the mesh is not skinned to it. */
function bindPoints(mesh: THREE.SkinnedMesh, bone: string): THREE.Vector3[] | null {
  const k = mesh.skeleton.bones.findIndex((b) => b.name === bone);
  if (k < 0) return null;
  const m = mesh.skeleton.boneInverses[k].clone().multiply(mesh.bindMatrix);
  const pos = mesh.geometry.getAttribute('position');
  return Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m));
}

const sector = (v: THREE.Vector3): number => ((Math.floor((Math.atan2(v.x, v.z) / (Math.PI * 2) + 0.5) * SECTORS) % SECTORS) + SECTORS) % SECTORS;
const elevation = (v: THREE.Vector3): number => Math.atan2(v.y, Math.hypot(v.x, v.z));

/** Lowest elevation of the hat per sector around `centre` (head-bone space); a sector it leaves open is +Infinity. */
export function hatRim(hat: THREE.SkinnedMesh, centre: THREE.Vector3, bone = 'head'): number[] | null {
  const pts = bindPoints(hat, bone);
  if (!pts) return null;
  const idx = hat.geometry.getIndex();
  if (!idx) return null;
  for (const p of pts) p.sub(centre);
  const rim = new Array<number>(SECTORS).fill(Infinity);
  // along the edges, not only at the corners: a coarse hat has sectors without a vertex of its rim
  const p = new THREE.Vector3();
  for (let t = 0; t < idx.count; t++) {
    const a = pts[idx.getX(t)];
    const b = pts[idx.getX(t % 3 === 2 ? t - 2 : t + 1)];
    for (let k = 0; k <= EDGE_STEPS; k++) {
      p.lerpVectors(a, b, k / EDGE_STEPS);
      const s = sector(p);
      rim[s] = Math.min(rim[s], elevation(p));
    }
  }
  return rim;
}

/** The hair without what the hat covers: shares every attribute with `hair`, only the index is new. */
export function trimUnderHat(hair: THREE.SkinnedMesh, hat: THREE.SkinnedMesh, centre: THREE.Vector3, bone = 'head'): THREE.BufferGeometry {
  const g = hair.geometry;
  const pts = bindPoints(hair, bone);
  const rim = hatRim(hat, centre, bone);
  const idx = g.getIndex();
  if (!pts || !rim || !idx) return g;
  const under = pts.map((p) => {
    p.sub(centre);
    return elevation(p) > rim[sector(p)] + TUCK;
  });
  const keep: number[] = [];
  for (let t = 0; t + 2 < idx.count; t += 3) {
    const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    if (!under[a] && !under[b] && !under[c]) keep.push(a, b, c);
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(g.attributes)) out.setAttribute(name, attr);
  out.setIndex(keep);
  out.boundingSphere = g.boundingSphere?.clone() ?? null;
  out.boundingBox = g.boundingBox?.clone() ?? null;
  return out;
}
