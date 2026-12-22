/**
 * Real blades on the home lawn (high/ultra): one instanced mesh of small grass tufts over every open-ground tile of the
 * lot, one draw call. Tiles with a floor (rooms, paths) and the sidewalk row stay clear, and the lawn thins out toward
 * the lot edge so it melts into the painted grass around it. Placement is a pure function of the lot, never saved, and
 * read by nothing but the renderer.
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/math';

export interface LawnLot {
  width: number;
  depth: number;
  sidewalkZ: number;
  floors: readonly (string | null)[];
  floorVersion: number;
}

/** Tufts lose density over this many metres at the lot edge. */
export const LAWN_EDGE = 2.5;
const STRIDE = 5;

/** Tuft placements: x, z, turn, scale, shade per tuft. Pure and repeatable. */
export function lawnTufts(lot: LawnLot, perTile: number): Float32Array {
  const w = Math.floor(lot.width);
  const d = Math.floor(Math.min(lot.depth, lot.sidewalkZ));
  const n = Math.floor(perTile);
  if (!(w > 0) || !(d > 0) || !(n > 0) || w * d > 40_000) return new Float32Array(0);
  const out: number[] = [];
  for (let z = 0; z < d; z++) {
    for (let x = 0; x < w; x++) {
      if (lot.floors[z * w + x]) continue;
      // seeded per tile, so painting one floor never moves the grass anywhere else
      const r = mulberry32(((x + 1) * 73856093) ^ ((z + 1) * 19349663));
      for (let i = 0; i < n; i++) {
        const px = x + 0.06 + r() * 0.88;
        const pz = z + 0.06 + r() * 0.88;
        const turn = r() * Math.PI * 2;
        const size = r();
        const shade = r();
        const edge = Math.min(px, w - px, pz) / LAWN_EDGE;
        if (r() > Math.min(1, Math.max(0, edge))) continue;
        // clumps: soft waves of taller and shorter grass
        const clump = 0.5 + 0.5 * Math.sin(px * 1.3 + Math.sin(pz * 0.9) * 1.7) * Math.cos(pz * 1.1 - px * 0.4);
        out.push(px, pz, turn, 0.55 + 0.45 * size + 0.45 * clump, shade);
      }
    }
  }
  return new Float32Array(out);
}

/** One tuft: nine bent blades (every third one has a second joint). `position.y` 0..~0.13 m; vertex colour runs from dark root to light tip. */
function tuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const r = mulberry32(4242);
  for (let b = 0; b < 9; b++) {
    const a = (b / 9) * Math.PI * 2 + r() * 0.8;
    const lean = 0.02 + r() * 0.05;
    const h = 0.07 + r() * 0.06;
    const hw = 0.009 + r() * 0.006;
    const ox = Math.cos(a) * (0.02 + r() * 0.13);
    const oz = Math.sin(a) * (0.02 + r() * 0.13);
    const sx = -Math.sin(a) * hw;
    const sz = Math.cos(a) * hw;
    const base = pos.length / 3;
    const mx = ox + Math.cos(a) * lean * 0.35;
    const mz = oz + Math.sin(a) * lean * 0.35;
    const jointed = b % 3 === 0;
    pos.push(ox - sx, 0, oz - sz, ox + sx, 0, oz + sz);
    col.push(0.85, 0.85, 0.85, 0.85, 0.85, 0.85);
    if (jointed) {
      pos.push(mx - sx * 0.75, h * 0.55, mz - sz * 0.75, mx + sx * 0.75, h * 0.55, mz + sz * 0.75);
      col.push(1.2, 1.2, 1.15, 1.2, 1.2, 1.15);
    }
    pos.push(ox + Math.cos(a) * lean, h, oz + Math.sin(a) * lean);
    col.push(1.65, 1.65, 1.45);
    // lit like the ground it grows from: near-vertical normals, no dark backs
    for (let k = 0; k < (jointed ? 5 : 3); k++) nor.push(Math.cos(a) * 0.2, 0.96, Math.sin(a) * 0.2);
    if (jointed) idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
    else idx.push(base, base + 1, base + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

const SHADES = ['#566b47', '#62774e', '#6d7f56', '#4c5f40', '#7c8259'];

export class LawnLayer {
  readonly group = new THREE.Group();
  private readonly uTime = { value: 0 };
  private geo: THREE.BufferGeometry | null = null;
  private mat: THREE.MeshStandardMaterial | null = null;
  private mesh: THREE.InstancedMesh | null = null;
  private key = '';

  constructor() {
    this.group.name = 'lawn';
  }

  get tufts(): number {
    return this.mesh ? this.mesh.count : 0;
  }

  /**
   * Rebuild when the floors, the lot size or the density change; otherwise a no-op. `perTile` 0 removes the lawn;
   * `force` rebuilds after a floor edit that did not bump the version.
   */
  sync(lot: LawnLot, perTile: number, force = false): void {
    const key = `${lot.width},${lot.depth},${lot.sidewalkZ},${lot.floorVersion},${perTile}`;
    if (key === this.key && !force) return;
    this.key = key;
    this.dropMesh();
    const t = lawnTufts(lot, perTile);
    const n = t.length / STRIDE;
    if (n === 0) return;
    const geo = (this.geo ??= tuftGeometry());
    const mat = (this.mat ??= this.material());
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.name = 'lawn-tufts';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.raycast = () => {};
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const palette = SHADES.map((h) => new THREE.Color(h));
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE;
      const k = t[o + 3];
      m.compose(p.set(t[o], 0, t[o + 1]), q.setFromAxisAngle(up, t[o + 2]), s.set(k * 1.15, k, k * 1.15));
      mesh.setMatrixAt(i, m);
      const f = t[o + 4] * (palette.length - 1);
      const a = Math.floor(f);
      mesh.setColorAt(i, c.copy(palette[a]).lerp(palette[Math.min(palette.length - 1, a + 1)], f - a));
    }
    mesh.computeBoundingSphere();
    this.mesh = mesh;
    this.group.add(mesh);
  }

  /** Slow breeze. `still` (reduced motion) holds the blades where they are. */
  update(timeSec: number, still: boolean): void {
    if (!still && Number.isFinite(timeSec)) this.uTime.value = timeSec;
  }

  private material(): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide, name: 'lawn' });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
  #ifdef USE_INSTANCING
  {
    vec2 at = instanceMatrix[3].xz;
    float gust = sin(uTime * 0.9 + at.x * 0.55 + at.y * 0.35) * 0.6 + sin(uTime * 2.3 + at.x * 1.7) * 0.4;
    float bend = position.y * position.y * 1.6 * gust;
    transformed.x += bend;
    transformed.z += bend * 0.5;
  }
  #endif`,
        );
      // both faces of a blade are lit like the ground (three.js flips the normal on back faces)
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    };
    mat.customProgramCacheKey = () => 'lawn-v1';
    return mat;
  }

  private dropMesh(): void {
    if (!this.mesh) return;
    this.group.remove(this.mesh);
    this.mesh.dispose();
    this.mesh = null;
  }

  dispose(): void {
    this.dropMesh();
    this.geo?.dispose();
    this.mat?.dispose();
    this.geo = null;
    this.mat = null;
    this.key = '';
  }
}
