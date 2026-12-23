/**
 * Fewer triangles for a body that is small on screen or shown on a phone: the same vertices, a shorter index list.
 * Edges are collapsed onto one of their own ends in order of the least visible change (quadric error), so every
 * attribute - skin weights, colours, morph targets - is shared with the full mesh and nothing extra is downloaded.
 *
 * Kept: vertices of an expression (mouth, lids), open borders (hems, cuffs), and the way every face points. A morph
 * target that moves most of the mesh (body build) only stops a collapse between places it moves apart. The surface never
 * moves by more than MAX_DRIFT, so the share that is kept follows from the shape: LITE_RATIO is only the goal.
 */
import * as THREE from 'three';

/** Share of the triangles the lite version keeps, where the shape allows it. */
export const LITE_RATIO = 0.45;
/** Farthest the surface may move (m). */
export const MAX_DRIFT = 0.006;
/** Meshes this small are left alone. */
const MIN_TRIANGLES = 90;
/** A face may turn at most this far (cosine) in one collapse. */
const MIN_TURN = 0.35;
/** Weight of a colour change against a change of shape (m of error per unit of colour and metre of edge). */
const COLOUR = 0.05;
const BORDER = 4;

const cache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

/** The lite version of `g` (made once); `g` itself when there is nothing to gain. */
export function liteGeometry(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = cache.get(g);
  if (out) return out;
  const index = liteIndex(g, LITE_RATIO);
  if (!index) out = g;
  else {
    out = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) out.setAttribute(name, attr);
    out.setIndex(index);
    out.morphAttributes = g.morphAttributes;
    out.morphTargetsRelative = g.morphTargetsRelative;
    out.boundingSphere = g.boundingSphere?.clone() ?? null;
    out.boundingBox = g.boundingBox?.clone() ?? null;
  }
  cache.set(g, out);
  cache.set(out, out); // already lite
  return out;
}

/** The lite version of `g` if one was made. */
export const madeLite = (g: THREE.BufferGeometry): THREE.BufferGeometry | undefined => cache.get(g);

/** Making one takes about 10 ms on a desktop: at most one per `gapMs`, so a street of new outfits does not stop a phone. */
export const LITE_PACE = { gapMs: 60 };
let last = -Infinity;

/** `liteGeometry` in its turn: null = not made yet, ask again in a later frame. */
export function liteInTurn(g: THREE.BufferGeometry): THREE.BufferGeometry | null {
  const have = cache.get(g);
  if (have) return have;
  if (performance.now() - last < LITE_PACE.gapMs) return null;
  const out = liteGeometry(g);
  last = performance.now();
  return out;
}

/** Index list with about `ratio` of the triangles of `g`; null when it cannot be reduced. */
export function liteIndex(g: THREE.BufferGeometry, ratio: number): number[] | null {
  const src = g.getIndex();
  const pos = g.getAttribute('position');
  if (!src || !pos || src.count / 3 < MIN_TRIANGLES || g.groups.length > 1) return null;
  const nor = g.getAttribute('normal');
  const col = g.getAttribute('color');

  // one id per place: a crease has several vertices there
  const ids = new Map<string, number>();
  const at: THREE.Vector3[] = [];
  const place = new Int32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
    let id = ids.get(key);
    if (id === undefined) {
      ids.set(key, (id = at.length));
      at.push(new THREE.Vector3().fromBufferAttribute(pos, i));
    }
    place[i] = id;
  }
  const n = at.length;
  const fixed = new Uint8Array(n);
  const sized: Float32Array[] = [];
  for (const m of g.morphAttributes.position ?? []) {
    const moved: number[] = [];
    for (let i = 0; i < m.count; i++) {
      const [x, y, z] = g.morphTargetsRelative ? [0, 0, 0] : [pos.getX(i), pos.getY(i), pos.getZ(i)];
      if (Math.abs(m.getX(i) - x) + Math.abs(m.getY(i) - y) + Math.abs(m.getZ(i) - z) > 1e-4) moved.push(i);
    }
    if (moved.length < m.count / 2) for (const i of moved) fixed[place[i]] = 1;
    else {
      const by = new Float32Array(n * 3);
      for (const i of moved) {
        const [x, y, z] = g.morphTargetsRelative ? [0, 0, 0] : [pos.getX(i), pos.getY(i), pos.getZ(i)];
        by.set([m.getX(i) - x, m.getY(i) - y, m.getZ(i) - z], place[i] * 3);
      }
      sized.push(by);
    }
  }

  let tris: [number, number, number][] = [];
  for (let t = 0; t + 2 < src.count; t += 3) tris.push([src.getX(t), src.getX(t + 1), src.getX(t + 2)]);
  const goal = Math.ceil(tris.length * ratio);
  const start = tris.length;

  const q = Array.from({ length: n }, () => new Float64Array(10));
  const plane = (v: number, a: THREE.Vector3, d: number, w: number): void => {
    const m = q[v];
    m[0] += w * a.x * a.x; m[1] += w * a.x * a.y; m[2] += w * a.x * a.z; m[3] += w * a.x * d;
    m[4] += w * a.y * a.y; m[5] += w * a.y * a.z; m[6] += w * a.y * d;
    m[7] += w * a.z * a.z; m[8] += w * a.z * d; m[9] += w * d * d;
  };
  const err = (m: Float64Array, p: THREE.Vector3): number =>
    m[0] * p.x * p.x + 2 * m[1] * p.x * p.y + 2 * m[2] * p.x * p.z + 2 * m[3] * p.x + m[4] * p.y * p.y + 2 * m[5] * p.y * p.z +
    2 * m[6] * p.y + m[7] * p.z * p.z + 2 * m[8] * p.z + m[9];
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => out.subVectors(b, a).cross(v.subVectors(c, a));

  const edgesOf = (): Map<number, number> => {
    const e = new Map<number, number>();
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const [a, b] = [place[t[k]], place[t[(k + 1) % 3]]];
        const key = Math.min(a, b) * n + Math.max(a, b);
        e.set(key, (e.get(key) ?? 0) + 1);
      }
    }
    return e;
  };
  const border = new Uint8Array(n);
  const edges0 = edgesOf();
  for (const t of tris) {
    const p = t.map((i) => at[place[i]]);
    const area = face(p[0], p[1], p[2], u).length();
    if (area < 1e-12) continue;
    u.divideScalar(area);
    for (const i of t) plane(place[i], u, -u.dot(p[0]), area);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [place[t[k]], place[t[(k + 1) % 3]]];
      if (edges0.get(Math.min(a, b) * n + Math.max(a, b)) !== 1) continue;
      border[a] = border[b] = 1;
      w.subVectors(at[b], at[a]);
      const len = w.length();
      w.cross(u).normalize(); // the wall standing on an open border keeps it in line
      plane(a, w, -w.dot(at[a]), BORDER * len * len);
      plane(b, w, -w.dot(at[a]), BORDER * len * len);
    }
  }
  const colour = (i: number, j: number): number => (col ? Math.abs(col.getX(i) - col.getX(j)) + Math.abs(col.getY(i) - col.getY(j)) + Math.abs(col.getZ(i) - col.getZ(j)) : 0);

  /** The vertex at place `to` that continues the surface of vertex `i`. */
  const wedges: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < pos.count; i++) wedges[place[i]].push(i);
  const match = (i: number, to: number): number => {
    let best = wedges[to][0];
    let score = Infinity;
    for (const j of wedges[to]) {
      const s = (nor ? 1 - (nor.getX(i) * nor.getX(j) + nor.getY(i) * nor.getY(j) + nor.getZ(i) * nor.getZ(j)) : 0) + colour(i, j);
      if (s < score - 1e-9) {
        score = s;
        best = j;
      }
    }
    return best;
  };

  /** Places already removed, kept with the place whose faces cover them now. */
  const covered: number[][] = Array.from({ length: n }, () => []);
  const owned = new Int32Array(n).fill(-1);
  const active = [-1, -1];
  const tri = new THREE.Triangle();

  while (tris.length > goal) {
    const around: number[][] = Array.from({ length: n }, () => []);
    tris.forEach((t, i) => t.forEach((c) => around[place[c]].push(i)));
    const edges = edgesOf();
    const list: { from: number; to: number; cost: number }[] = [];
    for (const [key, count] of edges) {
      const a = Math.floor(key / n);
      const b = key % n;
      for (const [from, to] of [[a, b], [b, a]]) {
        if (fixed[from] || (border[from] && !(border[to] && count === 1))) continue;
        const e = err(q[from], at[to]) + err(q[to], at[to]);
        const len = at[from].distanceTo(at[to]);
        if (sized.some((m) => Math.hypot(m[from * 3] - m[to * 3], m[from * 3 + 1] - m[to * 3 + 1], m[from * 3 + 2] - m[to * 3 + 2]) > len * 0.3)) continue;
        const c = COLOUR * colour(wedges[from][0], match(wedges[from][0], to)) * len;
        list.push({ from, to, cost: Math.max(0, e) + c * c + len * len * 1e-6 });
      }
    }
    list.sort((a, b) => a.cost - b.cost || a.from - b.from || a.to - b.to);
    const touched = new Uint8Array(n);
    const drop = new Set<number>();
    let left = tris.length;
    let done = 0;
    // the cheapest part of the list only, then the costs are taken anew
    const batch = Math.max(8, Math.ceil(tris.length * 0.08));
    /** Is `p` close to a face around its owner that this collapse does not touch? */
    const elsewhere = (x: number, p: THREE.Vector3): boolean => {
      const o = owned[x];
      return o >= 0 && around[o].some((t) => {
        if (drop.has(t) || tris[t].some((c) => place[c] === active[0] || place[c] === active[1])) return false;
        const [a, b, c] = tris[t].map((i) => at[place[i]]);
        return tri.set(a, b, c).closestPointToPoint(p, w).distanceTo(p) <= MAX_DRIFT;
      });
    };
    for (let k = 0; k < list.length && done < batch && left > goal; k++) {
      const { from, to } = list[k];
      if (touched[from] || touched[to]) continue;
      const shared = around[from].filter((t) => tris[t].some((c) => place[c] === to));
      const ring = (x: number): Set<number> => new Set(around[x].flatMap((t) => tris[t].map((c) => place[c])));
      const near = ring(to);
      let common = 0;
      for (const x of ring(from)) if (x !== from && x !== to && near.has(x)) common++;
      if (common !== shared.length) continue; // would pinch the surface
      const moved = around[from].filter((t) => !shared.includes(t));
      const flips = moved.some((t) => {
        const p = tris[t].map((c) => at[place[c]]);
        const r = tris[t].map((c) => at[place[c] === from ? to : place[c]]);
        const before = face(p[0], p[1], p[2], u).length();
        const after = face(r[0], r[1], r[2], w).length();
        return after < 1e-10 || (before > 1e-10 && u.dot(w) < MIN_TURN * before * after);
      });
      if (flips) continue;
      if (!moved.length) continue; // the last faces of a piece
      active[0] = from;
      active[1] = to;
      // every removed place near here must stay within MAX_DRIFT of the faces that are left
      const area = [...new Set([...around[from], ...around[to]])].filter((t) => !shared.includes(t));
      const faces = area.map((t) => tris[t].map((c) => at[place[c] === from ? to : place[c]]));
      const places = [from, ...covered[from], ...covered[to]];
      for (const x of ring(from)) if (x !== from && x !== to) places.push(...covered[x]);
      const far = places.some((x) => {
        const p = at[x];
        for (const [a, b, c] of faces) if (tri.set(a, b, c).closestPointToPoint(p, w).distanceTo(p) <= MAX_DRIFT) return false;
        return !elsewhere(x, p);
      });
      if (far) continue;
      covered[to].push(from, ...covered[from]);
      for (const x of covered[to]) owned[x] = to;
      covered[from] = [];
      for (const x of near) touched[x] = 1;
      for (const t of around[from]) for (const c of tris[t]) touched[place[c]] = 1;
      for (const t of shared) drop.add(t);
      for (const t of moved) tris[t] = tris[t].map((c) => (place[c] === from ? match(c, to) : c)) as [number, number, number];
      for (let i = 0; i < 10; i++) q[to][i] += q[from][i];
      left -= shared.length;
      done++;
    }
    if (!done) break;
    tris = tris.filter((_, i) => !drop.has(i));
  }
  return tris.length < start * 0.9 ? tris.flat() : null;
}
