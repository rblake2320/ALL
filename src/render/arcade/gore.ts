/**
 * Arcade Fight blood (docs/ARCADE_FIGHT.md): drops that fly and leave stains on the ring, and
 * splashes on the lens. Wounds are in wounds.ts. Only in the ring, only for profiles that may fight, and off with one switch. A
 * second switch, extreme violence, makes blows land harder and, with blood on, far bloodier. Fixed-size pools, nothing allocated while fighting, no picture files.
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { beadPicture, puffPicture } from './surfaces';

/** Pool sizes, normal and with extreme violence. */
const DROPS = [520, 1300] as const;
const STAINS = [170, 420] as const;
const LENS = 26;
/** Edges of the ring floor (arena.ts): drops past them fall to the grass and leave nothing. */
const EDGE = { x: 4.45, back: -1.7, front: 1.4 };
const REDS = ['#3d0104', '#4c0206', '#2e0103', '#580307'];
/** Puffs of red mist where a blow lands. */
const PUFFS = 40;

export interface Impact {
  /** Camera shake, and how far it jumps in (0..1). */
  shake: number;
  punch: number;
  /** How hard the body is thrown about. */
  jolt: number;
  /** Blood: how much sprays, and drops that reach the lens. */
  spray: number;
  lens: number;
}
/** What one landed blow looks like. Picture only: the damage is the same either way. */
export function impact(kind: 'light' | 'heavy' | 'super', combo: number, extreme: boolean): Impact {
  const i: Impact =
    kind === 'super' ? { shake: 0.15, punch: 1, jolt: 1, spray: 1, lens: 0 } : kind === 'heavy' ? { shake: 0.095, punch: 0.5, jolt: 0.7, spray: 0.7, lens: 0 } : { shake: 0.03, punch: 0, jolt: 0.25, spray: 0.34 + 0.06 * Math.min(5, combo), lens: 0 };
  if (!extreme) return i;
  return { shake: i.shake * 1.7, punch: Math.min(1, i.punch + 0.35), jolt: i.jolt * 1.7 + 0.15, spray: i.spray * 2.2, lens: kind === 'super' ? 12 : kind === 'heavy' ? 6 : 0 };
}

/** An uneven round blot, one mesh for every stain. `rough` 0..1: how far its edge strays from a circle. */
function blot(seed: number, rough = 1): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const s = new THREE.Shape();
  // a round body with soft lobes and a few longer runs, never points
  const waves = [2, 3, 5].map((f) => [f, r() * 6.28, ((0.16 + r() * 0.1) * rough) / Math.sqrt(f)]);
  const runs = Array.from({ length: 4 }, () => [r() * 6.28, (0.25 + r() * 0.4) * rough]);
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const a = ((i % n) / n) * Math.PI * 2;
    let k = 0.72;
    for (const [f, at, size] of waves) k += Math.sin(a * f + at) * size;
    for (const [at, size] of runs) k += size * Math.exp(-(((Math.cos(a - at) - 1) * 14) ** 2));
    if (i === 0) s.moveTo(Math.cos(a) * k, Math.sin(a) * k);
    else s.lineTo(Math.cos(a) * k, Math.sin(a) * k);
  }
  return new THREE.ShapeGeometry(s);
}

export class Gore {
  readonly group = new THREE.Group();
  /** Put on the camera: splashes on the lens. */
  readonly lens: THREE.InstancedMesh;
  private readonly drops: THREE.InstancedMesh;
  private readonly stains: THREE.InstancedMesh;
  private readonly puffs: THREE.InstancedMesh;
  private readonly mist: THREE.DataTexture;
  private readonly bead: THREE.DataTexture;
  private readonly f = new Float32Array(PUFFS * 7); // x y vx vy size life turn
  private nextPuff = 0;
  private readonly d = new Float32Array(DROPS[1] * 8); // x y z vx vy vz size life
  private readonly lensLife = new Float32Array(LENS);
  private readonly lensAt = new Float32Array(LENS * 3);
  private nextDrop = 0;
  private nextStain = 0;
  private nextLens = 0;
  private readonly rnd = mulberry32(0xb100d);
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly ahead = new THREE.Vector3(0, 0, 1);
  private live = 0;
  private extreme = false;
  private maxDrops: number = DROPS[0];
  private maxStains: number = STAINS[0];

  constructor(
    private readonly amount: number,
    private readonly lensOn: boolean,
  ) {
    const zero = this.m.makeScale(0, 0, 0);
    const make = (g: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh => {
      const o = new THREE.InstancedMesh(g, mat, n);
      o.frustumCulled = false;
      for (let i = 0; i < n; i++) {
        o.setMatrixAt(i, zero);
        o.setColorAt(i, this.c.set(REDS[i % REDS.length]));
      }
      return o;
    };
    this.drops = make(new THREE.SphereGeometry(1, 7, 5), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.18, metalness: 0 }), DROPS[1]);
    this.stains = make(blot(5), new THREE.MeshPhysicalMaterial({ color: '#8a8a8a', roughness: 0.3, specularIntensity: 0.25, transparent: true, opacity: 0.93, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), STAINS[1]);
    this.stains.receiveShadow = true;
    this.stains.renderOrder = 1;
    this.bead = beadPicture();
    this.lens = make(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ color: '#ffffff', map: this.bead, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false, fog: false }), LENS);
    this.lens.renderOrder = 10;
    this.mist = puffPicture();
    this.puffs = make(new THREE.PlaneGeometry(1, 1), new THREE.MeshLambertMaterial({ color: '#707070', map: this.mist, transparent: true, opacity: 0.3, depthWrite: false }), PUFFS);
    this.puffs.renderOrder = 5;
    this.group.add(this.drops, this.stains, this.puffs);
    this.setExtreme(false);
  }

  /** Extreme violence: larger pools, bigger bursts. Turning it off takes away what the smaller pools cannot hold. */
  setExtreme(on: boolean): void {
    this.extreme = on;
    this.maxDrops = this.drops.count = DROPS[on ? 1 : 0];
    this.maxStains = this.stains.count = STAINS[on ? 1 : 0];
    if (on) return;
    this.d.fill(0, this.maxDrops * 8);
    this.m.makeScale(0, 0, 0);
    for (let i = this.maxDrops; i < DROPS[1]; i++) this.drops.setMatrixAt(i, this.m);
    for (let i = this.maxStains; i < STAINS[1]; i++) this.stains.setMatrixAt(i, this.m);
    this.nextDrop %= this.maxDrops;
    this.nextStain %= this.maxStains;
  }

  private drop(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    const o = this.nextDrop * 8;
    this.nextDrop = (this.nextDrop + 1) % this.maxDrops;
    this.d.set([x, y, z, vx, vy, vz, size, 1.6], o);
  }

  /** A spray from a hit: `dir` = the way the blow went, `power` 0..1, past 1 with extreme violence. */
  spray(x: number, y: number, dir: number, power: number): void {
    const r = this.rnd;
    const n = Math.round((16 + 120 * power) * this.amount);
    for (let i = 0; i < n; i++) {
      const v = (1.2 + r() * 4.6) * (0.55 + Math.min(1.2, power) * 0.75);
      const a = (r() - 0.32) * 1.7;
      this.drop(x + (r() - 0.5) * 0.12, y + (r() - 0.5) * 0.16, (r() - 0.4) * 0.3, dir * Math.cos(a) * v + (r() - 0.5), Math.sin(a) * v + 1.1, (r() - 0.45) * 2.4, 0.004 + r() * r() * r() * (0.015 + Math.min(1.5, power) * 0.013));
    }
    // fine mist that hangs for a moment, drifting the way the blow went
    const puffs = Math.round((2 + 4 * Math.min(1.5, power)) * this.amount);
    for (let i = 0; i < puffs; i++) {
      this.f.set([x + (r() - 0.5) * 0.1, y + (r() - 0.5) * 0.12, dir * (0.5 + r() * 1.5) * (0.6 + power), (r() - 0.3) * 0.9, 0.1 + r() * 0.14 * (0.7 + Math.min(1.5, power)), 1, r() * 6.28], this.nextPuff * 7);
      this.nextPuff = (this.nextPuff + 1) % PUFFS;
    }
    // a thicker jet in the middle of a heavy one
    if (power > 0.55) for (let i = 0; i < 16 * this.amount; i++) this.drop(x, y, 0.1, dir * (2.6 + i * 0.22), 2.4 + r() * 0.8, (r() - 0.5) * 0.5, 0.008 + r() * 0.012);
  }

  /** The burst of a finishing blow: up and all around. */
  burst(x: number, y: number): void {
    const r = this.rnd;
    for (let i = 0; i < (this.extreme ? 620 : 260) * this.amount; i++) {
      const a = r() * Math.PI * 2;
      const v = 0.6 + r() * 3.4;
      this.drop(x, y, 0, Math.cos(a) * v, 2 + r() * 5, Math.sin(a) * v * 0.6, 0.005 + r() * r() * r() * 0.026);
    }
    this.splash(22);
  }

  /** Drops on the lens. */
  splash(n: number): void {
    if (!this.lensOn) return;
    const r = this.rnd;
    for (let i = 0; i < n; i++) {
      const k = this.nextLens;
      this.nextLens = (k + 1) % LENS;
      this.lensLife[k] = 1;
      // near the edges: the fight itself stays clear
      const a = r() * Math.PI * 2;
      this.lensAt.set([Math.cos(a) * (0.62 + r() * 0.3), Math.sin(a) * (0.5 + r() * 0.35), 0.004 + r() * r() * 0.03], k * 3);
    }
  }

  /** Blood dripping from a badly hurt fighter. */
  drip(x: number, y: number): void {
    const r = this.rnd;
    this.drop(x + (r() - 0.5) * 0.3, y, (r() - 0.3) * 0.25, (r() - 0.5) * 0.4, 0, 0, 0.012 + r() * 0.014);
  }

  private stain(x: number, z: number, size: number, stretch: number, turn: number): void {
    const i = this.nextStain;
    this.nextStain = (i + 1) % this.maxStains;
    this.q.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, turn, 'XYZ'));
    this.stains.setMatrixAt(i, this.m.compose(this.p.set(x, 0.004 + (i % 24) * 0.0004, z), this.q, this.s.set(size * stretch, size, 1)));
    this.stains.instanceMatrix.needsUpdate = true;
  }

  /** A pool that stays under a fighter who went down. */
  pool(x: number, size: number): void {
    this.stain(Math.max(-EDGE.x + size, Math.min(EDGE.x - size, x)), -0.05 + this.rnd() * 0.2, size, 1.5, this.rnd() * 6);
  }

  update(dt: number, aspect: number): void {
    this.live = 0;
    for (let i = 0; i < this.maxDrops; i++) {
      const o = i * 8;
      const d = this.d;
      if (d[o + 7] <= 0) continue;
      d[o + 7] -= dt;
      d[o + 4] -= 11 * dt;
      for (let k = 0; k < 3; k++) d[o + k] += d[o + 3 + k] * dt;
      const inside = Math.abs(d[o]) < EDGE.x && d[o + 2] > EDGE.back && d[o + 2] < EDGE.front;
      if (d[o + 1] <= 0.01 && inside && d[o + 1] > -0.4) {
        const v = Math.hypot(d[o + 3], d[o + 5]);
        if (d[o + 6] > 0.0075) this.stain(d[o], d[o + 2], d[o + 6] * (4 + this.rnd() * 4.5), 1 + Math.min(1.6, v * 0.35), -Math.atan2(d[o + 5], d[o + 3]));
        d[o + 7] = 0;
      }
      if (d[o + 1] < -0.6) d[o + 7] = 0;
      const on = d[o + 7] > 0;
      if (on) this.live++;
      this.v.set(d[o + 3], d[o + 4], d[o + 5]);
      const speed = this.v.length();
      this.q.setFromUnitVectors(this.up, speed > 0.01 ? this.v.divideScalar(speed) : this.up);
      const s = on ? d[o + 6] : 0;
      this.drops.setMatrixAt(i, this.m.compose(this.p.set(d[o], d[o + 1], d[o + 2]), this.q, this.s.set(s * 0.62, s * (1 + Math.min(2.6, speed * 0.4)), s * 0.62)));
    }
    this.drops.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < PUFFS; i++) {
      const o = i * 7;
      const f = this.f;
      f[o + 5] = Math.max(0, f[o + 5] - dt * 2.6);
      f[o] += f[o + 2] * dt;
      f[o + 1] += f[o + 3] * dt;
      f[o + 2] *= 1 - Math.min(1, dt * 4);
      // grows as it thins: the size carries the fade, so one material serves every puff
      const life = f[o + 5];
      const size = life <= 0 ? 0 : f[o + 4] * (1.7 - life) * Math.min(1, life * 3);
      this.puffs.setMatrixAt(i, this.m.compose(this.p.set(f[o], f[o + 1], 0.35), this.q.setFromAxisAngle(this.ahead, f[o + 6]), this.s.set(size, size, 1)));
    }
    this.puffs.instanceMatrix.needsUpdate = true;
    for (let k = 0; k < LENS; k++) {
      this.lensLife[k] = Math.max(0, this.lensLife[k] - dt * 0.42);
      const l = this.lensLife[k];
      const size = l <= 0 ? 0 : this.lensAt[k * 3 + 2] * Math.min(1, l * 4);
      // slides down the glass as it fades
      this.lens.setMatrixAt(k, this.m.compose(this.p.set(this.lensAt[k * 3] * aspect * 0.287, (this.lensAt[k * 3 + 1] - (1 - l) * 0.12) * 0.287, -1), this.q.setFromAxisAngle(this.ahead, Math.sin(k * 2.4) * 0.5), this.s.set(size, size * (1.2 + (1 - l)), 1)));
    }
    this.lens.instanceMatrix.needsUpdate = true;
  }

  /** What is on screen (tests). */
  count(): { drops: number; stains: number } {
    return { drops: this.live, stains: this.nextStain };
  }

  /** A clean ring for a new match. */
  clear(): void {
    this.d.fill(0);
    this.f.fill(0);
    this.lensLife.fill(0);
    this.nextStain = 0;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < STAINS[1]; i++) this.stains.setMatrixAt(i, this.m);
    this.stains.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mist.dispose();
    this.bead.dispose();
    for (const o of [this.drops, this.stains, this.puffs, this.lens]) {
      o.removeFromParent();
      o.dispose();
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}
