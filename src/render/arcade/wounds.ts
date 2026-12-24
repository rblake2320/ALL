/**
 * Arcade Fight wounds (docs/ARCADE_FIGHT.md): every blow marks the body where it landed. A mark is a patch cut out of
 * the body's own skin and drawn just above it on the same skeleton, so it bends with the arm or belly it is on and
 * works on any body, imported ones included. The pictures (bruise, gash, bite, torn patch) are computed here once: no
 * files. Surface flesh only: no bone, no organs, nothing comes off (D-091).
 *
 * Buffers have a fixed size and are made with the first mark on a body; later marks reuse the oldest place.
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/math';

export const WOUND_KINDS = ['bruise', 'gash', 'bite', 'torn'] as const;
export type WoundKind = (typeof WOUND_KINDS)[number];

/** Marks one fighter can carry, and the most triangles in one. */
export const MARKS = 18;
const TRIS = 640;
/** Atlas: a row per kind, two variants side by side. The drawing fills INNER of a tile; the rest is clear. */
const TILE = 192;
const VARIANTS = 2;
const INNER = 0.62;
/** Half width in arm lengths. */
const SIZE: Readonly<Record<WoundKind, number>> = { bruise: 0.17, gash: 0.2, bite: 0.2, torn: 0.25 };

const clamp = (v: number, a = 0, b = 1): number => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, v: number): number => {
  const u = clamp((v - a) / (b - a));
  return u * u * (3 - 2 * u);
};

/** What a blow leaves: light ones bruise until the skin gives, heavy ones split it, special ones tear a patch off. */
export function woundKind(blow: 'light' | 'heavy' | 'power' | 'throw', share: number): WoundKind {
  if (blow === 'throw') return 'bite';
  if (blow === 'power') return 'torn';
  if (blow === 'heavy') return 'gash';
  return share > 0.6 ? 'bruise' : 'gash';
}

/** Smooth noise, -1..1. */
function noise(seed: number): (x: number, y: number) => number {
  const r = mulberry32(seed);
  const g = Float32Array.from({ length: 1024 }, () => r() * 2 - 1);
  const at = (x: number, y: number): number => g[((x & 31) + (y & 31) * 32) & 1023];
  const one = (x: number, y: number): number => {
    const [ix, iy] = [Math.floor(x), Math.floor(y)];
    const [u, v] = [smooth(0, 1, x - ix), smooth(0, 1, y - iy)];
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * u;
    const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * u;
    return a + (b - a) * v;
  };
  return (x, y) => one(x, y) * 0.62 + one(x * 2.1 + 7, y * 2.1 + 3) * 0.38;
}

interface Dot {
  rgb: [number, number, number];
  a: number;
  /** Height of the skin here: raised rim, sunk flesh. */
  h: number;
}
const RAW: [number, number, number] = [112, 14, 15];
const DEEP: [number, number, number] = [38, 2, 5];
const FAT: [number, number, number] = [128, 44, 40];
const RIM: [number, number, number] = [44, 10, 14];
const BLOOD: [number, number, number] = [104, 6, 10];
const lerp3 = (a: readonly number[], b: readonly number[], k: number): [number, number, number] => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** One point of a drawing; x to the right, y up, both -1..1. */
function draw(kind: WoundKind, x: number, y: number, n: (x: number, y: number) => number, r: readonly number[]): Dot {
  const d = Math.hypot(x, y);
  const fine = n(x * 14, y * 14);
  const wide = n(x * 3.2 + 9, y * 3.2);
  if (kind === 'bruise') {
    const k = 1 - smooth(0.2, 0.95, d + wide * 0.3);
    const burst = smooth(0.35, 0.75, n(x * 9, y * 9 + 5)) * k;
    return { rgb: lerp3(lerp3([88, 74, 34], [58, 14, 44], smooth(0.1, 0.7, k)), [112, 12, 18], burst), a: k * 0.72, h: 0.5 };
  }
  /** 1 well inside the open flesh, 0 at its edge, below 0 outside. */
  let open: number;
  if (kind === 'gash') {
    const [c, s] = [Math.cos(r[0]), Math.sin(r[0])];
    const along = x * c + y * s;
    const across = -x * s + y * c + 0.13 * Math.sin(along * 3 + r[1] * 6) + 0.05 * n(along * 6, 2);
    const half = 0.2 * Math.sqrt(Math.max(0, 1 - (along / 0.86) ** 2)) + 0.025 * fine;
    open = half <= 0.01 ? -Math.max(Math.abs(across), Math.abs(along) - 0.8) * 4 : 1 - Math.abs(across) / half;
  } else if (kind === 'torn') {
    open = (0.58 + 0.2 * wide + 0.07 * n(x * 8, y * 8) - d) * 2.6;
  } else {
    // two rows of teeth around a pulled-up patch
    const e = Math.hypot(x / 0.72, y / 0.56);
    const at = Math.atan2(y / 0.56, x / 0.72);
    const gap = Math.abs(Math.sin(at)); // the corners of the mouth leave nothing
    const tooth = Math.abs(((at / Math.PI) * 8 + r[1] + 64) % 1 - 0.5) * 2;
    const hole = (1 - Math.abs(e - 1 - 0.05 * wide) / 0.19 - tooth * 0.55) * smooth(0.2, 0.5, gap);
    const pulled = (0.5 + 0.34 * wide - e) * 1.5;
    open = Math.max(hole * 1.7, pulled);
  }
  // blood around it and running down from it
  const smear = (1 - smooth(0.25, 1, d + wide * 0.35)) * (0.5 + 0.35 * fine);
  let run = 0;
  for (let i = 0; i < 4; i++) {
    const cx = (r[2 + i] - 0.5) * 0.95;
    const end = -0.35 - 0.62 * r[6 + i];
    if (y < 0.05 && y > end) run = Math.max(run, 1 - smooth(0.028, 0.062, Math.abs(x - cx - 0.03 * n(y * 4, i * 3)) * (1 + 0.4 * (y - end))));
  }
  const wet = Math.max(smear * 0.75, run * 0.94) * (1 - smooth(0.9, 1, d));
  if (open <= 0) {
    // the torn edge: a dark, slightly raised lip
    const lip = smooth(-0.42, -0.02, open);
    return { rgb: lerp3(BLOOD, RIM, lip * 0.8), a: Math.max(wet, lip * 0.92), h: 0.5 + 0.4 * lip + 0.06 * run };
  }
  const depth = smooth(0, 0.7, open);
  const strand = n(x * 5 + 3, y * 26) * 0.5 + 0.5;
  const flesh = lerp3(lerp3(FAT, RAW, smooth(0.02, 0.3, open)), DEEP, depth * (0.35 + 0.5 * (1 - strand)));
  return { rgb: flesh, a: 0.985, h: 0.42 - 0.34 * depth + 0.16 * strand * depth };
}

export interface WoundArt {
  map: THREE.DataTexture;
  bump: THREE.DataTexture;
  material: THREE.MeshStandardMaterial;
  dispose(): void;
}
/** The pictures and the wet material, shared by both fighters. */
export function woundArt(): WoundArt {
  const w = TILE * VARIANTS;
  const h = TILE * WOUND_KINDS.length;
  const px = new Uint8Array(w * h * 4);
  const up = new Uint8Array(w * h * 4);
  WOUND_KINDS.forEach((kind, row) => {
    for (let v = 0; v < VARIANTS; v++) {
      const seed = 0x3b17e + row * 31 + v * 7;
      const n = noise(seed);
      const rnd = mulberry32(seed + 1);
      const r = Array.from({ length: 10 }, () => rnd());
      r[0] = (v ? 0.55 : -0.7) + (r[0] - 0.5) * 0.4;
      for (let j = 0; j < TILE; j++) {
        for (let i = 0; i < TILE; i++) {
          const x = ((i + 0.5) / TILE - 0.5) * (2 / INNER);
          const y = ((j + 0.5) / TILE - 0.5) * (2 / INNER);
          const o = ((row * TILE + j) * w + v * TILE + i) * 4;
          const p: Dot = Math.max(Math.abs(x), Math.abs(y)) > 1.25 ? { rgb: BLOOD, a: 0, h: 0.5 } : draw(kind, x, y, n, r);
          for (let c = 0; c < 3; c++) px[o + c] = clamp(p.rgb[c], 0, 255);
          px[o + 3] = clamp(p.a) * 255;
          up[o] = up[o + 1] = up[o + 2] = clamp(p.h) * 255;
          up[o + 3] = 255;
        }
      }
    }
  });
  const texture = (data: Uint8Array): THREE.DataTexture => {
    const t = new THREE.DataTexture(data, w, h);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  const map = texture(px);
  map.colorSpace = THREE.SRGBColorSpace;
  const bump = texture(up);
  const material = new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 4, roughness: 0.42, vertexColors: true, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  return {
    map,
    bump,
    material,
    dispose() {
      material.dispose();
      map.dispose();
      bump.dispose();
    },
  };
}

/** A body's skin as plain numbers, read once. */
interface Skin {
  mesh: THREE.SkinnedMesh;
  position: Float32Array;
  normal: Float32Array;
  index: ArrayLike<number>;
  /** Strongest bone of each vertex. */
  bone: Uint16Array;
  /** Vertices tried when a blow lands. */
  tries: number[];
  patch: THREE.SkinnedMesh | null;
}
/** Marks on fingers and toes are too small to read, and hide the ones that matter. */
const SKIP = /^(hand|foot)_/;

function readSkin(mesh: THREE.SkinnedMesh): Skin | null {
  const g = mesh.geometry;
  const [p, n, si, sw] = [g.attributes.position, g.attributes.normal, g.attributes.skinIndex, g.attributes.skinWeight];
  if (!p || !n || !si || !sw || !mesh.skeleton) return null;
  const count = p.count;
  const s: Skin = { mesh, position: new Float32Array(count * 3), normal: new Float32Array(count * 3), index: g.index ? g.index.array : Uint32Array.from({ length: count }, (_, i) => i), bone: new Uint16Array(count), tries: [], patch: null };
  for (let i = 0; i < count; i++) {
    s.position.set([p.getX(i), p.getY(i), p.getZ(i)], i * 3);
    s.normal.set([n.getX(i), n.getY(i), n.getZ(i)], i * 3);
    let best = 0;
    for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
    s.bone[i] = si.getComponent(i, best);
  }
  const step = Math.max(1, Math.floor(count / 700));
  for (let i = 0; i < count; i += step) if (!SKIP.test(mesh.skeleton.bones[s.bone[i]]?.name ?? '')) s.tries.push(i);
  return s;
}

const shownWithin = (o: THREE.Object3D, top: THREE.Object3D): boolean => {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) {
    if (!n.visible) return false;
    if (n === top) return true;
  }
  return false;
};

export class Wounds {
  private readonly skins: Skin[] = [];
  /** Which skin holds place `i`, and where the mark is on it (in the skin's own space). */
  private readonly held: (Skin | null)[] = Array.from({ length: MARKS }, () => null);
  private readonly at = new Float32Array(MARKS * 3);
  private readonly kinds: WoundKind[] = [];
  private next = 0;
  private readonly rnd: () => number;
  private readonly m = new THREE.Matrix4();
  private readonly inv = new THREE.Matrix4();
  private readonly v = Array.from({ length: 7 }, () => new THREE.Vector3());

  constructor(body: THREE.Object3D, private readonly armLength: number, private readonly material: THREE.Material, seed = 1) {
    this.rnd = mulberry32(seed);
    body.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh || mesh.userData.woundPatch || !shownWithin(mesh, body)) return;
      const s = readSkin(mesh);
      if (s) this.skins.push(s);
    });
    this.scale = body.getWorldScale(new THREE.Vector3()).y || 1;
  }
  private readonly scale: number;

  /** Skin space to the world as the body stands now, for the part that hangs on `bone`. */
  private toWorld(s: Skin, bone: number, out: THREE.Matrix4): THREE.Matrix4 {
    const { mesh } = s;
    const k = mesh.skeleton;
    return out.copy(mesh.matrixWorld).multiply(mesh.bindMatrixInverse).multiply(k.bones[bone].matrixWorld).multiply(k.boneInverses[bone]).multiply(mesh.bindMatrix);
  }

  /**
   * A blow landed at `hit` (world), coming from `from` (-1 left, 1 right): open a mark on the nearest skin that faces
   * the blow and the camera. False when there is no skin to mark.
   */
  add(kind: WoundKind, hit: THREE.Vector3, from: number, size = 1): boolean {
    const [target, p, n, face, up, right, centre] = this.v;
    const arm = this.armLength * this.scale;
    target.set(hit.x + from * arm * 0.2, hit.y + (this.rnd() - 0.5) * arm * 0.45, hit.z + (this.rnd() - 0.2) * arm * 0.4);
    face.set(from * 0.62, 0.05, 0.78).normalize();
    let best: Skin | null = null;
    let vertex = 0;
    let least = Infinity;
    for (const s of this.skins) {
      s.mesh.updateWorldMatrix(true, false);
      let bone = -1;
      for (const i of s.tries) {
        if (s.bone[i] !== bone) this.toWorld(s, (bone = s.bone[i]), this.m);
        n.fromArray(s.normal, i * 3).transformDirection(this.m);
        const seen = n.dot(face);
        if (seen < 0.35) continue;
        p.fromArray(s.position, i * 3).applyMatrix4(this.m);
        let cost = p.distanceTo(target) + (1 - seen) * arm * 0.3;
        // fresh skin first: marks spread over the body instead of piling up
        const own = this.m.getMaxScaleOnAxis() || 1;
        for (let k = 0; k < MARKS; k++) {
          if (this.held[k] !== s) continue;
          const d = Math.hypot(s.position[i * 3] - this.at[k * 3], s.position[i * 3 + 1] - this.at[k * 3 + 1], s.position[i * 3 + 2] - this.at[k * 3 + 2]) * own;
          if (d < arm * 0.34) cost += (arm * 0.34 - d) * 1.3;
        }
        if (cost < least) [least, best, vertex] = [cost, s, i];
      }
    }
    if (!best) return false;
    const s = best;
    this.toWorld(s, s.bone[vertex], this.m);
    const unit = this.m.getMaxScaleOnAxis() || 1;
    const half = (SIZE[kind] * size * (0.88 + this.rnd() * 0.28) * arm) / unit;
    centre.fromArray(s.position, vertex * 3);
    n.fromArray(s.normal, vertex * 3).normalize();
    // blood runs down: the drawing's up is the world's
    up.set(0, 1, 0).transformDirection(this.inv.copy(this.m).invert());
    up.addScaledVector(n, -up.dot(n));
    if (up.lengthSq() < 0.02) up.set(n.y, n.z, n.x).addScaledVector(n, -(n.y * n.x + n.z * n.y + n.x * n.z));
    up.normalize();
    right.crossVectors(up, n);
    this.cut(s, kind, centre, n, up, right, half, 0.0025 / unit);
    return true;
  }

  /** Copy the skin around `c` into the next place. */
  private cut(s: Skin, kind: WoundKind, c: THREE.Vector3, n: THREE.Vector3, up: THREE.Vector3, right: THREE.Vector3, half: number, off: number): void {
    const slot = this.next;
    this.next = (this.next + 1) % MARKS;
    const was = this.held[slot];
    if (was && was !== s) this.wipe(was, slot, 0);
    s.patch ??= this.patchOn(s);
    const g = s.patch.geometry;
    const src = s.mesh.geometry.attributes;
    const [pos, nor, uv, tint, si, sw] = [g.attributes.position, g.attributes.normal, g.attributes.uv, g.attributes.color, g.attributes.skinIndex, g.attributes.skinWeight] as THREE.BufferAttribute[];
    const [P, N, I] = [s.position, s.normal, s.index];
    const row = WOUND_KINDS.indexOf(kind);
    const col = this.rnd() < 0.5 ? 0 : 1;
    const base = slot * TRIS * 3;
    const far = (half * 1.5) ** 2;
    let used = 0;
    const near = (i: number): number => (P[i * 3] - c.x) ** 2 + (P[i * 3 + 1] - c.y) ** 2 + (P[i * 3 + 2] - c.z) ** 2;
    for (let t = 0; t + 2 < I.length && used < TRIS; t += 3) {
      const tri = [I[t], I[t + 1], I[t + 2]];
      if (Math.min(near(tri[0]), near(tri[1]), near(tri[2])) > far) continue;
      // the skin that faces the same way: not the other side of a thin arm, nor the inside of a fold
      if (tri.some((i) => N[i * 3] * n.x + N[i * 3 + 1] * n.y + N[i * 3 + 2] * n.z < 0.05)) continue;
      for (let k = 0; k < 3; k++) {
        const i = tri[k];
        const o = base + used * 3 + k;
        const [dx, dy, dz] = [P[i * 3] - c.x, P[i * 3 + 1] - c.y, P[i * 3 + 2] - c.z];
        const u = 0.5 + ((dx * right.x + dy * right.y + dz * right.z) / half) * 0.5 * INNER;
        const v = 0.5 + ((dx * up.x + dy * up.y + dz * up.z) / half) * 0.5 * INNER;
        pos.setXYZ(o, P[i * 3] + N[i * 3] * off, P[i * 3 + 1] + N[i * 3 + 1] * off, P[i * 3 + 2] + N[i * 3 + 2] * off);
        nor.setXYZ(o, N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
        uv.setXY(o, (col + clamp(u, 0.01, 0.99)) / VARIANTS, (row + clamp(v, 0.01, 0.99)) / WOUND_KINDS.length);
        // where the skin turns away the mark thins out, so it never ends in a straight cut
        tint.setXYZW(o, 1, 1, 1, smooth(0.05, 0.5, N[i * 3] * n.x + N[i * 3 + 1] * n.y + N[i * 3 + 2] * n.z));
        for (let b = 0; b < 4; b++) {
          si.setComponent(o, b, src.skinIndex.getComponent(i, b));
          sw.setComponent(o, b, src.skinWeight.getComponent(i, b));
        }
      }
      used++;
    }
    this.held[slot] = s;
    this.at.set([c.x, c.y, c.z], slot * 3);
    this.kinds[slot] = kind;
    this.wipe(s, slot, used);
  }

  /** Empty the rest of a place after `used` triangles, and send that place to the graphics card. */
  private wipe(s: Skin, slot: number, used: number): void {
    const g = s.patch!.geometry;
    const base = slot * TRIS * 3;
    const pos = g.attributes.position as THREE.BufferAttribute;
    (pos.array as Float32Array).fill(0, (base + used * 3) * 3, (base + TRIS * 3) * 3);
    for (const a of Object.values(g.attributes) as THREE.BufferAttribute[]) {
      a.addUpdateRange(base * a.itemSize, TRIS * 3 * a.itemSize);
      a.needsUpdate = true;
    }
    let last = 0;
    for (let k = 0; k < MARKS; k++) if (this.held[k] === s && !(k === slot && used === 0)) last = k + 1;
    g.setDrawRange(0, last * TRIS * 3);
  }

  private patchOn(s: Skin): THREE.SkinnedMesh {
    const g = new THREE.BufferGeometry();
    const n = MARKS * TRIS * 3;
    const make = (name: string, a: THREE.BufferAttribute): void => {
      a.setUsage(THREE.DynamicDrawUsage);
      // only the places written are sent; the ranges are dropped once they have been
      a.onUpload(() => a.clearUpdateRanges());
      g.setAttribute(name, a);
    };
    make('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    make('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    make('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    make('color', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    make('skinIndex', new THREE.BufferAttribute(new Uint16Array(n * 4), 4));
    make('skinWeight', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    g.setDrawRange(0, 0);
    const o = new THREE.SkinnedMesh(g, this.material);
    o.name = 'wounds';
    o.userData.woundPatch = true;
    o.frustumCulled = false; // its box is not kept up to date
    o.raycast = () => undefined;
    o.bindMode = s.mesh.bindMode;
    o.bind(s.mesh.skeleton, s.mesh.bindMatrix);
    s.mesh.add(o);
    return o;
  }

  /**
   * Hang an empty mark on the biggest skin, so its shader and memory are made while the fight loads and not in the middle of
   * the first blow (all marks share one shader; a small second skin makes its own memory when it is first hit).
   */
  warm(): void {
    const big = this.skins.reduce<Skin | null>((b, s) => (!b || s.index.length > b.index.length ? s : b), null);
    if (big) big.patch ??= this.patchOn(big);
  }

  /** Marks on the body now, by kind. */
  list(): WoundKind[] {
    return this.kinds.filter((_, i) => this.held[i] !== null);
  }
  get count(): number {
    return this.held.reduce((n, h) => n + (h ? 1 : 0), 0);
  }
  /** Take every mark off and give the memory back. */
  remove(): void {
    for (const s of this.skins) {
      s.patch?.removeFromParent();
      s.patch?.geometry.dispose();
      s.patch = null;
    }
    this.held.fill(null);
    this.kinds.length = 0;
    this.next = 0;
  }
}
