/**
 * Fewer triangles for an imported character. Edges are collapsed onto one of their own ends, cheapest first (quadric
 * error), so every vertex that is left keeps its exact place, picture coordinates and skin weights. Vertices that share
 * a place but not their look or bones (seams: material, picture coordinates, colour, bone weights, hard edges) only move
 * along the seam, open borders only along the border, and no face may turn over. Pure and deterministic; gives way to the page between passes.
 */

export interface SimplifyInput {
  positions: Float32Array;
  indices: Uint32Array;
  /** Vertices with the same place and different ids lie on a seam (material and picture coordinates). */
  uvs: Float32Array | null;
  /** Material of each vertex. */
  material: Uint16Array;
  /** Strongest four bones per vertex and their weights: bends keep their rings. */
  bones: Uint8Array;
  weights: Float32Array;
  /** Hard edges: vertices of one place with different directions stay apart. Null = the model has none. */
  normals: Float32Array | null;
  /** Colour of each vertex (three numbers); null = none. */
  colors: Float32Array | null;
}

/** Directions closer than this (cosine) are one smooth surface. */
const SMOOTH = 0.9;

/** A face may turn at most this far (cosine) in one collapse. */
const MIN_TURN = 0.2;
const BORDER = 10;
/** Cost of a change of bone weights, against a change of shape. */
const BEND = 0.0012;

/** Index list with at most about `goal` triangles (more when the shape does not allow it). */
export async function simplify(m: SimplifyInput, goal: number, pause: () => Promise<void> = async () => undefined): Promise<Uint32Array> {
  const count = m.positions.length / 3;
  // ── places: one id per position
  const place = new Int32Array(count);
  const table = new Map<string, number>();
  const first: number[] = [];
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(m.positions[i * 3] * 2e4)},${Math.round(m.positions[i * 3 + 1] * 2e4)},${Math.round(m.positions[i * 3 + 2] * 2e4)}`;
    let id = table.get(key);
    if (id === undefined) {
      id = first.length;
      table.set(key, id);
      first.push(i);
    }
    place[i] = id;
  }
  table.clear();
  const n = first.length;
  const px = new Float64Array(n * 3);
  for (let p = 0; p < n; p++) for (let k = 0; k < 3; k++) px[p * 3 + k] = m.positions[first[p] * 3 + k];
  /** How differently two vertices follow the bones: 0 = the same, 1 = no bone in common. */
  const bend = (a: number, b: number): number => {
    let same = 0;
    for (let i = 0; i < 4; i++) {
      for (let k = 0; k < 4; k++) if (m.bones[a * 4 + i] === m.bones[b * 4 + k] && m.weights[a * 4 + i] > 0) same += Math.min(m.weights[a * 4 + i], m.weights[b * 4 + k]);
    }
    return Math.max(0, 1 - same);
  };
  const alike = (a: number, b: number): boolean => {
    if (bend(a, b) > 0.02) return false;
    if (m.colors) for (let k = 0; k < 3; k++) if (Math.abs(m.colors[a * 3 + k] - m.colors[b * 3 + k]) > 0.02) return false;
    if (!m.normals) return true;
    const [x, y, z] = [m.normals[a * 3], m.normals[a * 3 + 1], m.normals[a * 3 + 2]];
    const [u, v, w] = [m.normals[b * 3], m.normals[b * 3 + 1], m.normals[b * 3 + 2]];
    return x * u + y * v + z * w >= SMOOTH * Math.hypot(x, y, z) * Math.hypot(u, v, w);
  };
  // ── wedges: vertices of one place that look and move the same are one
  const wedge = new Int32Array(count);
  const wedgeTable = new Map<string, number[]>();
  for (let i = 0; i < count; i++) {
    const uv = m.uvs ? `${Math.round(m.uvs[i * 2] * 8192)},${Math.round(m.uvs[i * 2 + 1] * 8192)}` : '';
    const key = `${place[i]}|${m.material[i]}|${uv}`;
    const have = wedgeTable.get(key);
    const same = have?.find((w) => alike(w, i));
    if (!have) wedgeTable.set(key, [i]);
    else if (same === undefined) have.push(i);
    wedge[i] = same ?? i;
  }
  wedgeTable.clear();

  let tris = new Uint32Array(m.indices.length);
  let len = 0;
  for (let t = 0; t + 2 < m.indices.length; t += 3) {
    const [a, b, c] = [wedge[m.indices[t]], wedge[m.indices[t + 1]], wedge[m.indices[t + 2]]];
    if (place[a] === place[b] || place[b] === place[c] || place[a] === place[c]) continue;
    tris[len++] = a;
    tris[len++] = b;
    tris[len++] = c;
  }
  tris = tris.slice(0, len);
  if (len / 3 <= goal) return tris;

  // ── quadrics
  const q = new Float64Array(n * 10);
  const plane = (p: number, x: number, y: number, z: number, d: number, w: number): void => {
    const o = p * 10;
    q[o] += w * x * x; q[o + 1] += w * x * y; q[o + 2] += w * x * z; q[o + 3] += w * x * d;
    q[o + 4] += w * y * y; q[o + 5] += w * y * z; q[o + 6] += w * y * d;
    q[o + 7] += w * z * z; q[o + 8] += w * z * d; q[o + 9] += w * d * d;
  };
  const err = (p: number, at: number): number => {
    const o = p * 10;
    const x = px[at * 3], y = px[at * 3 + 1], z = px[at * 3 + 2];
    return q[o] * x * x + 2 * q[o + 1] * x * y + 2 * q[o + 2] * x * z + 2 * q[o + 3] * x + q[o + 4] * y * y + 2 * q[o + 5] * y * z +
      2 * q[o + 6] * y + q[o + 7] * z * z + 2 * q[o + 8] * z + q[o + 9];
  };
  const nrm = (a: number, b: number, c: number, out: Float64Array): number => {
    const ax = px[a * 3], ay = px[a * 3 + 1], az = px[a * 3 + 2];
    const ux = px[b * 3] - ax, uy = px[b * 3 + 1] - ay, uz = px[b * 3 + 2] - az;
    const vx = px[c * 3] - ax, vy = px[c * 3 + 1] - ay, vz = px[c * 3 + 2] - az;
    out[0] = uy * vz - uz * vy;
    out[1] = uz * vx - ux * vz;
    out[2] = ux * vy - uy * vx;
    return Math.hypot(out[0], out[1], out[2]);
  };
  const N = new Float64Array(3);
  const M = new Float64Array(3);
  const pairKey = (a: number, b: number): number => (a < b ? a * n + b : b * n + a);
  const edgeUse = (): Map<number, number> => {
    const e = new Map<number, number>();
    for (let t = 0; t < tris.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const key = pairKey(place[tris[t + k]], place[tris[t + ((k + 1) % 3)]]);
        e.set(key, (e.get(key) ?? 0) + 1);
      }
    }
    return e;
  };
  const start = edgeUse();
  const border = new Uint8Array(n);
  for (let t = 0; t < tris.length; t += 3) {
    const p = [place[tris[t]], place[tris[t + 1]], place[tris[t + 2]]];
    const area = nrm(p[0], p[1], p[2], N);
    if (area < 1e-14) continue;
    const [x, y, z] = [N[0] / area, N[1] / area, N[2] / area];
    const d = -(x * px[p[0] * 3] + y * px[p[0] * 3 + 1] + z * px[p[0] * 3 + 2]);
    for (const v of p) plane(v, x, y, z, d, area);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [p[k], p[(k + 1) % 3]];
      if (start.get(pairKey(a, b)) !== 1) continue;
      border[a] = border[b] = 1;
      const ex = px[b * 3] - px[a * 3], ey = px[b * 3 + 1] - px[a * 3 + 1], ez = px[b * 3 + 2] - px[a * 3 + 2];
      const wx = ey * z - ez * y, wy = ez * x - ex * z, wz = ex * y - ey * x;
      const l = Math.hypot(wx, wy, wz);
      if (l < 1e-12) continue;
      const wd = -(wx * px[a * 3] + wy * px[a * 3 + 1] + wz * px[a * 3 + 2]) / l;
      plane(a, wx / l, wy / l, wz / l, wd, BORDER * l * l);
      plane(b, wx / l, wy / l, wz / l, wd, BORDER * l * l);
    }
  }

  while (tris.length / 3 > goal) {
    await pause();
    const T = tris.length / 3;
    // faces around each place
    const head = new Int32Array(n + 1);
    for (let i = 0; i < tris.length; i++) head[place[tris[i]] + 1]++;
    for (let p = 0; p < n; p++) head[p + 1] += head[p];
    const fill = head.slice(0, n);
    const around = new Int32Array(tris.length);
    for (let i = 0; i < tris.length; i++) around[fill[place[tris[i]]]++] = (i / 3) | 0;
    const uses = edgeUse();
    const E = uses.size;
    const from = new Int32Array(E);
    const to = new Int32Array(E);
    const cost = new Float64Array(E);
    let e = 0;
    for (const [key, use] of uses) {
      const a = Math.floor(key / n);
      const b = key % n;
      let best = Infinity;
      const l = Math.hypot(px[a * 3] - px[b * 3], px[a * 3 + 1] - px[b * 3 + 1], px[a * 3 + 2] - px[b * 3 + 2]);
      const extra = l * l * (1e-7 + BEND * l * bend(first[a], first[b]));
      for (const [u, v] of [[a, b], [b, a]]) {
        if (use > 2 || (border[u] && !(border[v] && use === 1))) continue;
        const c = Math.max(0, err(u, v) + err(v, v)) + extra;
        if (c < best) {
          best = c;
          from[e] = u;
          to[e] = v;
        }
      }
      if (best < Infinity) cost[e++] = best;
    }
    const orderBy = Array.from({ length: e }, (_, i) => i).sort((a, b) => cost[a] - cost[b] || from[a] - from[b] || to[a] - to[b]);
    const touched = new Uint8Array(n);
    const dead = new Uint8Array(T);
    const mark = new Int32Array(n).fill(-1);
    let left = T;
    let done = 0;
    const batch = Math.max(16, Math.ceil(e * 0.12));
    for (let r = 0; r < e && done < batch && left > goal; r++) {
      const u = from[orderBy[r]];
      const v = to[orderBy[r]];
      if (touched[u] || touched[v]) continue;
      // where each wedge of u goes: across the faces that disappear
      const goes = new Map<number, number>();
      let shared = 0;
      let ok = true;
      for (let k = head[u]; k < head[u + 1]; k++) {
        const t = around[k] * 3;
        let wu = -1;
        let wv = -1;
        for (let c = 0; c < 3; c++) {
          if (place[tris[t + c]] === u) wu = tris[t + c];
          if (place[tris[t + c]] === v) wv = tris[t + c];
        }
        if (wv < 0) continue;
        shared++;
        const have = goes.get(wu);
        if (have !== undefined && have !== wv) ok = false;
        goes.set(wu, wv);
      }
      if (!ok || !shared || head[u + 1] - head[u] === shared) continue;
      // the ring of v, and how many neighbours both have (more than the shared faces = it would pinch)
      for (let k = head[v]; k < head[v + 1]; k++) for (let c = 0; c < 3; c++) mark[place[tris[around[k] * 3 + c]]] = r;
      let common = 0;
      const seen = new Set<number>();
      for (let k = head[u]; k < head[u + 1] && ok; k++) {
        const t = around[k] * 3;
        const p = [place[tris[t]], place[tris[t + 1]], place[tris[t + 2]]];
        for (const x of p) {
          if (x !== u && x !== v && !seen.has(x)) {
            seen.add(x);
            if (mark[x] === r) common++;
          }
        }
        if (p.includes(v)) continue;
        for (let c = 0; c < 3; c++) if (p[c] === u && !goes.has(tris[t + c])) ok = false;
        const before = nrm(p[0], p[1], p[2], N);
        const after = nrm(p[0] === u ? v : p[0], p[1] === u ? v : p[1], p[2] === u ? v : p[2], M);
        if (after < 1e-12 || (before > 1e-12 && N[0] * M[0] + N[1] * M[1] + N[2] * M[2] < MIN_TURN * before * after)) ok = false;
      }
      if (!ok || common !== shared) continue;
      for (let k = head[u]; k < head[u + 1]; k++) {
        const t = around[k];
        let gone = false;
        for (let c = 0; c < 3; c++) {
          touched[place[tris[t * 3 + c]]] = 1;
          if (place[tris[t * 3 + c]] === v) gone = true;
        }
        if (gone) {
          dead[t] = 1;
          left--;
        } else for (let c = 0; c < 3; c++) if (place[tris[t * 3 + c]] === u) tris[t * 3 + c] = goes.get(tris[t * 3 + c])!;
      }
      for (let k = head[v]; k < head[v + 1]; k++) for (let c = 0; c < 3; c++) touched[place[tris[around[k] * 3 + c]]] = 1;
      for (let i = 0; i < 10; i++) q[v * 10 + i] += q[u * 10 + i];
      done++;
    }
    if (!done) break;
    let w = 0;
    for (let t = 0; t < T; t++) {
      if (dead[t]) continue;
      for (let c = 0; c < 3; c++) tris[w++] = tris[t * 3 + c];
    }
    tris = tris.slice(0, w);
  }
  return tris;
}
