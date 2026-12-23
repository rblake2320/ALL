/**
 * Hair under a hat. Hair is sculpted with volume, so a thick style stands out through any hat that sits on the skull.
 * Whatever the hat covers is not drawn: the triangles above the hat's rim are left out, the rest (sides, fringe,
 * ponytails) hangs out below it. A band (a bandage) covers no hair: it is let out until it lies on top of the hair.
 *
 * Nothing here knows one hat: the rim is read off the hat's own mesh, per direction around the head, so a new hat works
 * without tuning. Positions are taken in the head bone's bind space, so the result does not depend on the pose.
 */
import * as THREE from 'three';

const SECTORS = 24;
/** The cut runs this far (rad of elevation) above the hat's rim, so its edge is always behind the hat. */
const TUCK = 0.09;
const EDGE_STEPS = 8;
/** Clearance (m, at scale 1) of a band over the hair it is wound round. */
const BAND_GAP = 0.008;
/** Hair this much (m) above the typical height under a band is a tail or a spike: it sticks out through the band. */
const TAIL = 0.03;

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

/** Lowest elevation of the hat per sector around `centre` (head-bone space); Infinity where the hat is open. */
export function hatRim(hat: THREE.SkinnedMesh, centre: THREE.Vector3, bone = 'head'): number[] | null {
  const pts = bindPoints(hat, bone);
  const idx = hat.geometry.getIndex();
  if (!pts || !idx) return null;
  for (const p of pts) p.sub(centre);
  const rim = new Array<number>(SECTORS).fill(Infinity);
  // along the edges, not only at the corners: a coarse hat has sectors without a vertex of its rim
  const p = new THREE.Vector3();
  for (let t = 0; t < idx.count; t++) {
    const a = pts[idx.getX(t)];
    const b = pts[idx.getX(t % 3 === 2 ? t - 2 : t + 1)];
    for (let k = 0; k <= EDGE_STEPS; k++) {
      p.lerpVectors(a, b, k / EDGE_STEPS);
      const n = sector(p);
      rim[n] = Math.min(rim[n], elevation(p));
    }
  }
  return rim;
}

/**
 * The hair without what the hat covers: shares every attribute with `hair`, only the index is new. Hair farther out than
 * the hat reaches is a tail beside it and stays whole.
 */
export function trimUnderHat(hair: THREE.SkinnedMesh, hat: THREE.SkinnedMesh, centre: THREE.Vector3, bone = 'head'): THREE.BufferGeometry {
  const g = hair.geometry;
  const pts = bindPoints(hair, bone);
  const rim = hatRim(hat, centre, bone);
  const idx = g.getIndex();
  if (!pts || !rim || !idx) return g;
  let reach = 0;
  for (const p of bindPoints(hat, bone) ?? []) reach = Math.max(reach, Math.hypot(p.x - centre.x, p.z - centre.z));
  for (const p of pts) p.sub(centre);
  const q = new THREE.Vector3();
  const keep: number[] = [];
  for (let t = 0; t + 2 < idx.count; t += 3) {
    const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    // judged by its middle, so the edge of the cut stays behind the rim
    q.copy(pts[a]).add(pts[b]).add(pts[c]).divideScalar(3);
    if (elevation(q) <= rim[sector(q)] + TUCK || Math.hypot(q.x, q.z) > reach) keep.push(a, b, c);
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(g.attributes)) out.setAttribute(name, attr);
  out.setIndex(keep);
  out.boundingSphere = g.boundingSphere?.clone() ?? null;
  out.boundingBox = g.boundingBox?.clone() ?? null;
  return out;
}

/** The band let out, per direction around the head, until it lies on the hair. Only its positions are new. */
export function wrapOverHair(band: THREE.SkinnedMesh, hair: THREE.SkinnedMesh, centre: THREE.Vector3, bone = 'head'): THREE.BufferGeometry {
  const g = band.geometry;
  const pts = bindPoints(band, bone);
  const hp = bindPoints(hair, bone);
  const idx = hair.geometry.getIndex();
  if (!pts || !hp || !idx) return g;
  // how far the hair stands out past the outer face of the band (its edges are folded in), per direction
  const face = new Array<number>(SECTORS).fill(0);
  const top = new Array<number>(SECTORS).fill(0);
  const dir = new THREE.Vector3();
  const hit = new THREE.Vector3();
  const ray = new THREE.Ray(centre.clone());
  for (const p of pts) {
    dir.copy(p).sub(centre);
    const own = dir.length();
    ray.direction.copy(dir.divideScalar(own));
    let far = 0;
    for (let t = 0; t + 2 < idx.count; t += 3) {
      if (ray.intersectTriangle(hp[idx.getX(t)], hp[idx.getX(t + 1)], hp[idx.getX(t + 2)], false, hit)) far = Math.max(far, hit.distanceTo(centre));
    }
    const n = sector(dir);
    face[n] = Math.max(face[n], own);
    top[n] = Math.max(top[n], far);
  }
  const lift = top.map((far, n) => (far > 0 && face[n] > 0 ? Math.max(0, far + BAND_GAP - face[n]) : 0));
  const typical = [...lift].sort((a, b) => a - b)[SECTORS >> 1];
  // a wound band is taut: it spans the dips between two high places instead of following them
  const near = (k: number, d: number): number => lift[(k + d + SECTORS) % SECTORS];
  const high = lift.map((_, k) => Math.min(typical + TAIL, Math.max(near(k, -1), near(k, 0), near(k, 1))));
  const at = (v: THREE.Vector3): number => {
    const u = (Math.atan2(v.x, v.z) / (Math.PI * 2) + 0.5) * SECTORS - 0.5 + SECTORS;
    const k = Math.floor(u);
    return THREE.MathUtils.lerp(high[k % SECTORS], high[(k + 1) % SECTORS], u - k);
  };
  const k = band.skeleton.bones.findIndex((b) => b.name === bone);
  const back = band.skeleton.boneInverses[k].clone().multiply(band.bindMatrix).invert();
  const pos = new THREE.BufferAttribute(new Float32Array(pts.length * 3), 3);
  pts.forEach((p, i) => {
    dir.copy(p).sub(centre).normalize();
    hit.copy(p).addScaledVector(dir, at(dir)).applyMatrix4(back);
    pos.setXYZ(i, hit.x, hit.y, hit.z);
  });
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(g.attributes)) out.setAttribute(name, name === 'position' ? pos : attr);
  out.setIndex(g.getIndex());
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}
