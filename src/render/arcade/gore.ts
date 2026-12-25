/**
 * Arcade Fight blood (docs/ARCADE_FIGHT.md): drops that fly and leave stains on the ring, wounds that build up on a
 * fighter, and splashes on the lens. Only in the ring, only for profiles that may fight, and off with one switch. A
 * second switch, extreme violence, makes blows land harder and, with blood on, far bloodier. Fixed-size pools, nothing allocated while fighting, no picture files.
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/math';

/** Pool sizes, normal and with extreme violence. */
const DROPS = [520, 1300] as const;
const STAINS = [170, 420] as const;
const LENS = 26;
/** Edges of the ring floor (arena.ts): drops past them fall to the grass and leave nothing. */
const EDGE = { x: 4.45, back: -1.7, front: 1.4 };
const REDS = ['#5e0308', '#6f050a', '#4a0206', '#7d070b'];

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
    this.stains = make(blot(5), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.28, transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), STAINS[1]);
    this.stains.receiveShadow = true;
    this.stains.renderOrder = 1;
    this.lens = make(blot(9, 0.22), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.62, depthTest: false, depthWrite: false, fog: false }), LENS);
    this.lens.renderOrder = 10;
    this.group.add(this.drops, this.stains);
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
      this.drop(x + (r() - 0.5) * 0.12, y + (r() - 0.5) * 0.16, (r() - 0.4) * 0.3, dir * Math.cos(a) * v + (r() - 0.5), Math.sin(a) * v + 1.1, (r() - 0.45) * 2.4, 0.006 + r() * r() * r() * (0.024 + Math.min(1.5, power) * 0.022));
    }
    // a thicker jet in the middle of a heavy one
    if (power > 0.55) for (let i = 0; i < 16 * this.amount; i++) this.drop(x, y, 0.1, dir * (2.6 + i * 0.22), 2.4 + r() * 0.8, (r() - 0.5) * 0.5, 0.012 + r() * 0.018);
  }

  /** The burst of a finishing blow: up and all around. */
  burst(x: number, y: number): void {
    const r = this.rnd;
    for (let i = 0; i < (this.extreme ? 620 : 260) * this.amount; i++) {
      const a = r() * Math.PI * 2;
      const v = 0.6 + r() * 3.4;
      this.drop(x, y, 0, Math.cos(a) * v, 2 + r() * 5, Math.sin(a) * v * 0.6, 0.008 + r() * r() * r() * 0.04);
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
        if (d[o + 6] > 0.012) this.stain(d[o], d[o + 2], d[o + 6] * (2.8 + this.rnd() * 2.6), 1 + Math.min(1.6, v * 0.35), -Math.atan2(d[o + 5], d[o + 3]));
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
    this.lensLife.fill(0);
    this.nextStain = 0;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < STAINS[1]; i++) this.stains.setMatrixAt(i, this.m);
    this.stains.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const o of [this.drops, this.stains, this.lens]) {
      o.removeFromParent();
      o.dispose();
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}

/** Where wounds go: a bone to ride on, and where on the front of the body around it (in arm lengths from the bone). */
const WOUNDS: readonly [bone: string, x: number, y: number, size: number][] = [
  ['head', 0.12, 0.3, 0.05], ['chest', -0.18, 0.12, 0.09], ['head', -0.14, 0.14, 0.045], ['chest', 0.2, 0.02, 0.1],
  ['pelvis', 0.1, 0.14, 0.08], ['chest', 0.02, 0.26, 0.1], ['pelvis', -0.12, 0.04, 0.07], ['head', 0.02, 0.06, 0.05],
];
export const woundGeometry = (): THREE.BufferGeometry => blot(23);
export const woundMaterial = (): THREE.Material => new THREE.MeshStandardMaterial({ color: '#5e0308', roughness: 0.2, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6 });

/** Wounds on one fighter, more of them the lower its health. They lie on the skin of any body: each spot is found once by
 * looking at the body from the front. */
export class Wounds {
  private readonly marks: THREE.Mesh[] = [];
  private shown = 0;

  constructor(body: THREE.Object3D, joint: (name: string) => THREE.Object3D | null, armLength: number, geometry: THREE.BufferGeometry, material: THREE.Material) {
    body.updateWorldMatrix(true, true);
    const skins: THREE.Object3D[] = [];
    body.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh && o.visible) skins.push(o);
    });
    const front = new THREE.Vector3(0, 0, 1).transformDirection(body.matrixWorld);
    const side = new THREE.Vector3(1, 0, 0).transformDirection(body.matrixWorld);
    const ray = new THREE.Raycaster();
    const at = new THREE.Vector3();
    const scale = body.getWorldScale(new THREE.Vector3()).y || 1;
    for (const [bone, x, y, size] of WOUNDS) {
      const j = joint(bone);
      if (!j) continue;
      const arm = armLength * scale;
      j.getWorldPosition(at).addScaledVector(side, x * arm).addScaledVector(front, 3);
      at.y += y * arm;
      ray.set(at, front.clone().negate());
      const hit = ray.intersectObjects(skins, false)[0];
      if (!hit) continue; // nothing there on this body: one wound less
      const o = new THREE.Mesh(geometry, material);
      o.position.copy(hit.point).addScaledVector(front, 0.006);
      o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), front);
      o.scale.set(size * arm * 1.5, size * arm * 2.1, 1);
      o.visible = false;
      j.attach(o);
      this.marks.push(o);
    }
  }
  /** `share` = health left, 0..1. */
  set(share: number): void {
    const n = Math.round(Math.max(0, Math.min(1, (0.95 - share) / 0.8)) * this.marks.length);
    if (n === this.shown) return;
    this.shown = n;
    this.marks.forEach((o, i) => (o.visible = i < n));
  }
  get count(): number {
    return this.shown;
  }
  remove(): void {
    for (const o of this.marks.splice(0)) o.removeFromParent();
    this.shown = 0;
  }
}
