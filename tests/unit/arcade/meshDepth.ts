/** Test ruler: how deep one drawn body really is inside another, from their triangles (not from the game's own shapes). */
import * as THREE from 'three';

export interface Skinned {
  points: Float32Array;
  index: ArrayLike<number>;
  bone: string[];
}
export function skinned(root: THREE.Object3D): Skinned[] {
  root.updateWorldMatrix(true, false);
  root.updateMatrixWorld(true); // not updateWorldMatrix(…, true): only this one refreshes what skinning reads
  const out: Skinned[] = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh || !m.geometry.index) return; // wounds have no index and are not the body
    m.skeleton.update();
    const { position, skinIndex, skinWeight } = m.geometry.attributes;
    const points = new Float32Array(position.count * 3);
    const bone: string[] = [];
    for (let i = 0; i < position.count; i++) {
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).toArray(points, i * 3);
      let best = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
      bone.push(m.skeleton.bones[skinIndex.getComponent(i, best)].name);
    }
    out.push({ points, index: m.geometry.index!.array, bone });
  });
  return out;
}

/** How many times the surface goes round a point: 1 inside a closed body, 0 outside, in between near an open edge. */
export function winding(b: Skinned, p: THREE.Vector3): number {
  const { points: P, index } = b;
  let sum = 0;
  for (let t = 0; t < index.length; t += 3) {
    const [i, j, k] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3];
    const [ax, ay, az] = [P[i] - p.x, P[i + 1] - p.y, P[i + 2] - p.z];
    const [bx, by, bz] = [P[j] - p.x, P[j + 1] - p.y, P[j + 2] - p.z];
    const [cx, cy, cz] = [P[k] - p.x, P[k + 1] - p.y, P[k + 2] - p.z];
    const [a, b2, c] = [Math.hypot(ax, ay, az), Math.hypot(bx, by, bz), Math.hypot(cx, cy, cz)];
    const det = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    sum += 2 * Math.atan2(det, a * b2 * c + (ax * bx + ay * by + az * bz) * c + (bx * cx + by * cy + bz * cz) * a + (cx * ax + cy * ay + cz * az) * b2);
  }
  return sum / (4 * Math.PI);
}

const CELL = 0.04;
/** Deepest point of `a` inside `b` if deeper than `least`: metres to the nearest way out, and the bones involved. */
export function deepest(a: Skinned[], b: Skinned[], least = 0): { depth: number; from: string; into: string } {
  const worst = { depth: least, from: '', into: '' };
  const tri = new THREE.Triangle();
  const [p, q] = [new THREE.Vector3(), new THREE.Vector3()];
  for (const B of b) {
    const box = new THREE.Box3().setFromArray(B.points as unknown as number[]);
    // triangles by the lines along x (0) and along z (2) that they can cross
    const bins = [0, 2].map((axis) => {
      const u = axis === 0 ? 2 : 0;
      const map = new Map<string, number[]>();
      for (let t = 0; t < B.index.length; t += 3) {
        const ys = [0, 1, 2].map((k) => B.points[B.index[t + k] * 3 + 1]);
        const us = [0, 1, 2].map((k) => B.points[B.index[t + k] * 3 + u]);
        for (let y = Math.floor(Math.min(...ys) / CELL); y <= Math.floor(Math.max(...ys) / CELL); y++)
          for (let z = Math.floor(Math.min(...us) / CELL); z <= Math.floor(Math.max(...us) / CELL); z++) {
            const key = `${y},${z}`;
            let l = map.get(key);
            if (!l) map.set(key, (l = []));
            l.push(t);
          }
      }
      return { map, axis, u };
    });
    const P = B.points;
    const load = (t: number): void => {
      tri.a.fromArray(P as unknown as number[], B.index[t] * 3);
      tri.b.fromArray(P as unknown as number[], B.index[t + 1] * 3);
      tri.c.fromArray(P as unknown as number[], B.index[t + 2] * 3);
    };
    for (const A of a) {
      for (let i = 0; i < A.points.length; i += 3) {
        p.fromArray(A.points as unknown as number[], i);
        if (!box.containsPoint(p)) continue;
        // inside: skin faces outwards on both sides, along x or along z (a scrap of loose skin inside a body can spoil one)
        const inside = bins.some(({ map, axis, u }) => {
          const [pt, pu] = [p.toArray()[axis], p.toArray()[u]];
          let [ahead, behind] = [0, 0];
          for (const t of map.get(`${Math.floor(p.y / CELL)},${Math.floor(pu / CELL)}`) ?? []) {
            const at = (k: number, c: number): number => P[B.index[t + k] * 3 + c];
            const d = (at(1, 1) - at(0, 1)) * (at(2, u) - at(0, u)) - (at(2, 1) - at(0, 1)) * (at(1, u) - at(0, u));
            if (Math.abs(d) < 1e-14) continue;
            const v = ((p.y - at(0, 1)) * (at(2, u) - at(0, u)) - (at(2, 1) - at(0, 1)) * (pu - at(0, u))) / d;
            const w = ((at(1, 1) - at(0, 1)) * (pu - at(0, u)) - (p.y - at(0, 1)) * (at(1, u) - at(0, u))) / d;
            if (v < 0 || w < 0 || v + w >= 1) continue;
            // signed: a coat over a body counts twice, not zero times
            const out = axis === 0 ? Math.sign(d) : -Math.sign(d);
            if (at(0, axis) + v * (at(1, axis) - at(0, axis)) + w * (at(2, axis) - at(0, axis)) > pt) ahead += out;
            else behind -= out;
          }
          return ahead > 0 && behind > 0;
        });
        if (!inside) continue;
        let best = Infinity;
        let into = '';
        for (let t = 0; t < B.index.length; t += 3) {
          if (best <= worst.depth) break; // not the deepest: no need to know how deep
          if (Math.abs(P[B.index[t] * 3] - p.x) > best + 0.2 || Math.abs(P[B.index[t] * 3 + 1] - p.y) > best + 0.2) continue;
          load(t);
          const d = tri.closestPointToPoint(p, q).distanceTo(p);
          if (d < best) {
            best = d;
            into = B.bone[B.index[t]];
          }
        }
        // the exact test last, for it looks at every triangle: open cloth and loose scraps do not fool it
        if (best > worst.depth && best < Infinity && winding(B, p) > 0.5) Object.assign(worst, { depth: best, from: A.bone[i / 3], into });
      }
    }
  }
  return worst;
}

/** Shortest way from the skin of `a` that `mine` picks to the skin of `b` that `its` picks (metres). */
export function gapBetween(a: Skinned[], b: Skinned[], mine: RegExp, its: RegExp): number {
  let best = Infinity;
  const [p, q] = [new THREE.Vector3(), new THREE.Vector3()];
  const tri = new THREE.Triangle();
  for (const A of a)
    for (let i = 0; i < A.bone.length; i++) {
      if (!mine.test(A.bone[i])) continue;
      p.fromArray(A.points as unknown as number[], i * 3);
      for (const B of b)
        for (let t = 0; t < B.index.length; t += 3) {
          if (!its.test(B.bone[B.index[t]]) || Math.abs(B.points[B.index[t] * 3] - p.x) > best + 0.15) continue;
          tri.a.fromArray(B.points as unknown as number[], B.index[t] * 3);
          tri.b.fromArray(B.points as unknown as number[], B.index[t + 1] * 3);
          tri.c.fromArray(B.points as unknown as number[], B.index[t + 2] * 3);
          best = Math.min(best, tri.closestPointToPoint(p, q).distanceTo(p));
        }
    }
  return best;
}
