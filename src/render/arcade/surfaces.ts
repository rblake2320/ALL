/**
 * Pictures for the ring, drawn in code when the arena is built: night sky, worn planks, drifting mist, and the lens grade.
 * No picture files (docs/ART_DIRECTION.md).
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/math';

const smooth = (a: number, b: number, v: number): number => {
  const u = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** Layered smooth noise, about 0..1, that repeats every `wrap` cells in x. */
export function clouds(seed: number, wrap: number, layers = 5): (x: number, y: number) => number {
  const r = mulberry32(seed);
  const g = Float32Array.from({ length: 4096 }, () => r());
  const at = (x: number, y: number): number => g[(x & 63) + (y & 63) * 64];
  return (x, y) => {
    let sum = 0;
    let size = 0.5;
    let k = 1;
    for (let o = 0; o < layers; o++) {
      const w = wrap * k;
      const px = (((x * k) % w) + w) % w;
      const py = y * k + o * 17;
      const [ix, iy] = [Math.floor(px), Math.floor(py)];
      const [u, v] = [smooth(0, 1, px - ix), smooth(0, 1, py - iy)];
      const x1 = (ix + 1) % w;
      const a = at(ix, iy) * (1 - u) + at(x1, iy) * u;
      const b = at(ix, iy + 1) * (1 - u) + at(x1, iy + 1) * u;
      sum += (a * (1 - v) + b * v) * size;
      size *= 0.5;
      k *= 2;
    }
    return sum;
  };
}

function picture(w: number, h: number, dot: (x: number, y: number, out: number[]) => void, srgb: boolean): THREE.DataTexture {
  const px = new Uint8Array(w * h * 4);
  const out = [0, 0, 0, 255];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out[3] = 255;
      dot(x, y, out);
      const o = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) px[o + c] = Math.min(255, Math.max(0, out[c]));
    }
  }
  const t = new THREE.DataTexture(px, w, h);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** The whole sky around the ring: torn clouds with the moon behind them at (`mu`, `mv`), dark above, mist at the horizon. */
export function skyPicture(w: number, mu: number, mv: number): THREE.DataTexture {
  const h = w / 2;
  const n = clouds(4021, 8);
  return picture(w, h, (x, y, out) => {
    const [u, v] = [x / w, y / h];
    const up = smooth(0.48, 0.85, v);
    const cloud = smooth(0.42, 0.72, n(u * 8, v * 9));
    const d = Math.hypot((u - mu) * 2, v - mv);
    const glow = Math.exp(-d * 9) + Math.exp(-d * 34) * 1.4;
    const disc = 1 - smooth(0.02, 0.0225, d);
    const face = 0.8 + 0.3 * n(u * 90, v * 90);
    const haze = 1 - smooth(0.5, 0.63, v);
    const lit = (0.05 + glow * 0.75) * (0.35 + cloud);
    out[0] = 9 + haze * 26 + lit * 118 * (1 - up * 0.3) + disc * 150 * face * (1 - cloud * 0.75);
    out[1] = 12 + haze * 32 + lit * 132 * (1 - up * 0.3) + disc * 146 * face * (1 - cloud * 0.75);
    out[2] = 21 + haze * 40 + lit * 158 * (1 - up * 0.2) + disc * 128 * face * (1 - cloud * 0.75);
  }, true);
}

/** Worn ring planks: grain along each board, dark gaps, nails, scuffs and old stains. */
export function plankPictures(boards: number, w = 1024, h = 512): { map: THREE.DataTexture; rough: THREE.DataTexture; bump: THREE.DataTexture } {
  const n = clouds(771, 64);
  const r = mulberry32(90);
  const tone = Array.from({ length: boards }, () => 0.72 + r() * 0.5);
  const shift = Array.from({ length: boards }, () => r() * 40);
  const read = (x: number, y: number): { v: number; gap: number; nail: number; stain: number; scuff: number } => {
    const b = Math.min(boards - 1, Math.floor((x / w) * boards));
    const inX = (x / w) * boards - b;
    const grain = n((inX * 9 + shift[b]) % 64, (y / h) * 3 + b * 5) * 0.65 + n((inX * 30 + shift[b]) % 64, (y / h) * 7 + b) * 0.35;
    const gap = 1 - smooth(0.015, 0.06, Math.min(inX, 1 - inX));
    const ny = Math.min(Math.abs(y / h - 0.05), Math.abs(y / h - 0.95)) * h;
    const nail = 1 - smooth(2, 3.4, Math.hypot(Math.min(Math.abs(inX - 0.25), Math.abs(inX - 0.75)) * (w / boards), ny));
    const stain = smooth(0.53, 0.68, n((x / w) * 7 + 11, (y / h) * 4 + 3));
    const scuff = smooth(0.6, 0.72, n((x / w) * 40 + 3, (y / h) * 9));
    return { v: tone[b] * (0.5 + grain), gap, nail, stain, scuff };
  };
  const map = picture(w, h, (x, y, o) => {
    const p = read(x, y);
    const k = p.v * (1 - p.gap * 0.85) * (1 - p.stain * 0.55) * (1 - p.nail * 0.7) + p.scuff * 0.1;
    o[0] = 62 * k + p.stain * 7;
    o[1] = 46 * k;
    o[2] = 36 * k;
  }, true);
  const rough = picture(w / 2, h / 2, (x, y, o) => {
    const p = read(x * 2, y * 2);
    o[0] = o[1] = o[2] = 255 * (0.86 - p.stain * 0.34 - p.nail * 0.4 + p.gap * 0.1);
  }, false);
  const bump = picture(w, h, (x, y, o) => {
    const p = read(x, y);
    o[0] = o[1] = o[2] = 255 * (0.3 + p.v * 0.45) * (1 - p.gap);
  }, false);
  return { map, rough, bump };
}

/** The soft light around a lamp, on black (it is added to the picture). */
export function glowPicture(size = 64): THREE.DataTexture {
  return picture(size, size, (x, y, o) => {
    const d = Math.min(1, Math.hypot(x / size - 0.5, y / size - 0.5) * 2);
    o[0] = o[1] = o[2] = 255 * (0.55 * Math.exp(-d * 9) + 0.3 * Math.exp(-d * 3.4)) * (1 - smooth(0.6, 1, d));
  }, false);
}

/** A bead of blood on glass: dark where it gathers at the rim, thin in the middle, with one glint. */
export function beadPicture(size = 64): THREE.DataTexture {
  const n = clouds(31, 4, 3);
  return picture(size, size, (x, y, o) => {
    const [u, v] = [x / size - 0.5, y / size - 0.5];
    const d = Math.hypot(u, v) * 2 + (n(u * 5 + 3, v * 5 + 3) - 0.45) * 0.4;
    const glint = 1 - smooth(0.03, 0.09, Math.hypot(u + 0.13, v - 0.16));
    o[0] = o[1] = o[2] = 120 + 135 * (1 - smooth(0.2, 0.75, d)) + glint * 135;
    o[3] = 255 * (1 - smooth(0.76, 0.84, d)) * (0.5 + 0.45 * smooth(0.3, 0.75, d));
  }, false);
}

/** One torn puff, for the red mist of a hit. */
export function puffPicture(size = 64): THREE.DataTexture {
  const n = clouds(9, 4, 4);
  return picture(size, size, (x, y, o) => {
    const [u, v] = [x / size, y / size];
    const d = Math.hypot(u - 0.5, v - 0.5) * 2;
    o[0] = o[1] = o[2] = 255;
    o[3] = 255 * (1 - smooth(0.1, 0.95, d + (n(u * 4, v * 4) - 0.45) * 0.9)) * (1 - smooth(0.8, 1, d));
  }, false);
}

/** A soft bank of mist, clear at all four edges. */
export function mistPicture(size = 256): THREE.DataTexture {
  const n = clouds(55, 6);
  return picture(size, size / 2, (x, y, o) => {
    const [u, v] = [x / size, y / (size / 2)];
    const edge = smooth(0, 0.22, u) * smooth(0, 0.22, 1 - u) * smooth(0, 0.12, v) * smooth(0, 0.75, 1 - v);
    o[0] = o[1] = o[2] = 255;
    o[3] = 255 * edge * smooth(0.3, 0.85, n(u * 6, v * 3)) * 0.9;
  }, false);
}

/** What the fighters' skin and wet blood mirror: a dark yard with lamps over the ring and moonlight behind it. */
export function nightRoom(): { scene: THREE.Scene; dispose(): void } {
  const scene = new THREE.Scene();
  const own: { dispose(): void }[] = [];
  const add = (g: THREE.BufferGeometry, color: string, power: number, side: THREE.Side = THREE.DoubleSide): THREE.Mesh => {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side });
    const o = new THREE.Mesh(g, m);
    scene.add(o);
    own.push(g, m);
    return o;
  };
  add(new THREE.SphereGeometry(20, 24, 12), '#2a3346', 1);
  const floor = add(new THREE.CircleGeometry(12, 24), '#3a2a20', 1);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -2;
  for (const [x, z, p] of [[-4, 4, 16], [4.5, 3.5, 7]]) {
    const lamp = add(new THREE.PlaneGeometry(2.6, 1.6), '#ffdcb0', p);
    lamp.position.set(x, 6, z);
    lamp.lookAt(0, 0, 0);
  }
  const moon = add(new THREE.PlaneGeometry(7, 3), '#a9c0ff', 3.2);
  moon.position.set(0, 5, -9);
  moon.lookAt(0, 0, 0);
  return { scene, dispose: () => own.forEach((o) => o.dispose()) };
}

/** Last pass: a little more contrast, cool shadows against warm lights, darker corners. Works on the finished picture. */
export const GRADE = {
  name: 'ArcadeGrade',
  uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.45);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.16);
      c += mix(vec3(-0.012, 0.0, 0.018), vec3(0.014, 0.004, -0.012), smoothstep(0.08, 0.7, l));
      vec2 q = vUv - 0.5;
      c *= 1.0 - 0.55 * smoothstep(0.28, 0.85, length(q * vec2(1.05, 1.0)));
      // half a step of noise, so dark gradients do not show bands
      c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 160.0;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};
