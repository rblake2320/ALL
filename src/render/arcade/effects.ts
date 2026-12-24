/**
 * Arcade Fight effects: comic stars, stuffing puffs, dust and guard sparks (docs/ART_DIRECTION.md: comic, never
 * graphic). One instanced mesh per kind, fixed size, nothing allocated while fighting.
 */
import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { puffPicture } from './surfaces';

type Kind = 'star' | 'puff' | 'spark' | 'flash';
interface Bit {
  life: number;
  max: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  spin: number;
  gravity: number;
}

const CAPACITY = 72;

function starGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const r = i % 2 === 0 ? 1 : 0.46;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ExtrudeGeometry(s, { depth: 0.25, bevelEnabled: false });
}

class Pool {
  readonly mesh: THREE.InstancedMesh;
  private readonly bits: Bit[] = Array.from({ length: CAPACITY }, () => ({ life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, spin: 0, gravity: 0 }));
  private next = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();

  constructor(readonly geometry: THREE.BufferGeometry, readonly material: THREE.Material) {
    this.mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    for (let i = 0; i < CAPACITY; i++) {
      this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, this.c.set('#ffffff'));
    }
  }

  emit(set: Partial<Bit>, color: string): void {
    const i = this.next;
    this.next = (i + 1) % CAPACITY;
    Object.assign(this.bits[i], { vx: 0, vy: 0, vz: 0, spin: 0, gravity: 0 }, set);
    this.bits[i].life = this.bits[i].max;
    this.mesh.setColorAt(i, this.c.set(color));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number, grow: boolean): void {
    for (let i = 0; i < CAPACITY; i++) {
      const b = this.bits[i];
      if (b.life <= 0) continue;
      b.life = Math.max(0, b.life - dt);
      b.vy -= b.gravity * dt;
      b.x += b.vx * dt;
      b.y = Math.max(0.03, b.y + b.vy * dt);
      b.z += b.vz * dt;
      const u = 1 - b.life / b.max;
      const k = b.life <= 0 ? 0 : grow ? (0.5 + u) * (1 - u * u * u) : 1 - u * u;
      this.e.set(0, 0, b.spin * u * b.max);
      this.m.compose(this.p.set(b.x, b.y, b.z), this.q.setFromEuler(this.e), this.s.setScalar(b.size * k));
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}

export class ArcadeEffects {
  readonly group = new THREE.Group();
  private readonly pools: Record<Kind, Pool>;
  private readonly rnd = mulberry32(0xb0e5);
  private readonly cloud = puffPicture();

  constructor(
    /** 0..1 share of the pieces to show (graphics level). */
    private readonly amount: number,
  ) {
    this.pools = {
      star: new Pool(starGeometry(), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })),
      puff: new Pool(new THREE.PlaneGeometry(3.4, 3.4), new THREE.MeshLambertMaterial({ color: '#ffffff', map: this.cloud, transparent: true, opacity: 0.4, depthWrite: false })),
      // a soft burst of light, for blows with blood on
      flash: new Pool(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ color: '#ffffff', map: this.cloud, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })),
      spark: new Pool(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })),
    };
    for (const p of Object.values(this.pools)) this.group.add(p.mesh);
  }

  private many(n: number, fn: (i: number, n: number) => void): void {
    const k = Math.max(1, Math.round(n * this.amount));
    for (let i = 0; i < k; i++) fn(i, k);
  }

  /** `messy`: blood flies as well, so hot sparks and a flash of light in place of comic stars and stuffing. */
  hit(x: number, y: number, dir: number, heavy: boolean, messy = false): void {
    const r = this.rnd;
    if (messy) {
      // no comic stars over the blood: hot sparks and a small flash
      this.many(heavy ? 14 : 6, () => {
        const a = (r() - 0.5) * 2.4;
        const v = (heavy ? 6 : 4) * (0.4 + r());
        this.pools.spark.emit({ x, y, z: 0.35, vx: dir * Math.cos(a) * v, vy: Math.sin(a) * v + 0.4, vz: r(), size: 0.012 + r() * 0.02, spin: 14, max: 0.16 + r() * 0.16, gravity: 6 }, r() < 0.5 ? '#ffd9a0' : '#ff9a4a');
      });
      this.pools.flash.emit({ x, y, z: 0.42, size: heavy ? 0.24 : 0.13, spin: 3, max: 0.1 }, '#ffcf94');
      return;
    }
    this.many(heavy ? 9 : 5, (i, n) => {
      const a = (i / n) * Math.PI * 2 + r() * 0.6;
      const v = (heavy ? 3.4 : 2.3) * (0.6 + r() * 0.7);
      this.pools.star.emit({ x, y, z: 0.35, vx: Math.cos(a) * v + dir * 0.9, vy: Math.sin(a) * v + 0.6, vz: r() * 0.6, size: (heavy ? 0.12 : 0.08) * (0.7 + r() * 0.7), spin: (r() - 0.5) * 18, max: 0.42 + r() * 0.2, gravity: 5 }, r() < 0.5 ? '#ffd75e' : '#fff3c4');
    });
    // the comic burst itself: one big star that pops and is gone
    this.pools.star.emit({ x, y, z: 0.42, size: heavy ? 0.46 : 0.26, spin: 3, max: 0.13 }, heavy ? '#ffb347' : '#fff3c4');
    this.many(heavy ? 9 : 4, () => {
      this.pools.puff.emit({ x, y, z: 0.12 + r() * 0.2, vx: dir * (0.6 + r() * 2.2), vy: 0.4 + r() * 1.8, vz: (r() - 0.3) * 1.2, size: 0.05 + r() * 0.055, spin: 4, max: 0.5 + r() * 0.35, gravity: 3.4 }, '#f3ead6');
    });
  }

  guard(x: number, y: number): void {
    const r = this.rnd;
    this.many(6, (i, n) => {
      const a = (i / n) * Math.PI * 2 + r();
      this.pools.spark.emit({ x, y, z: 0.4, vx: Math.cos(a) * 2, vy: Math.sin(a) * 2, size: 0.045 + r() * 0.03, spin: 9, max: 0.24 }, '#8fe3ff');
    });
  }

  dust(x: number, big: boolean): void {
    const r = this.rnd;
    this.many(big ? 9 : 4, () => {
      const side = r() < 0.5 ? -1 : 1;
      this.pools.puff.emit({ x: x + side * r() * 0.3, y: 0.05, z: (r() - 0.3) * 0.7, vx: side * (0.5 + r() * 1.4), vy: 0.2 + r() * 0.6, size: (big ? 0.1 : 0.06) * (0.6 + r() * 0.7), spin: 1, max: 0.45 + r() * 0.3, gravity: 0.5 }, '#9c8f86');
    });
  }

  /** Wisps drawn in while a power winds up. */
  charge(x: number, y: number, color = '#a6ff6e'): void {
    const r = this.rnd;
    if (r() > this.amount) return;
    const a = r() * Math.PI * 2;
    this.pools.spark.emit({ x: x + Math.cos(a) * 0.6, y: y + Math.sin(a) * 0.6, z: 0.25, vx: -Math.cos(a) * 2.4, vy: -Math.sin(a) * 2.4 + 0.6, size: 0.02 + r() * 0.028, spin: 6, max: 0.24 }, color);
  }

  /** A power going off on somebody, in its own colours. */
  burst(x: number, y: number, color: string, big: boolean): void {
    const r = this.rnd;
    this.many(big ? 30 : 14, () => {
      const a = r() * Math.PI * 2;
      const v = (big ? 4.6 : 3) * (0.35 + r() * 0.8);
      this.pools.spark.emit({ x, y, z: 0.3, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 0.8, vz: r() * 1.2, size: 0.018 + r() * (big ? 0.05 : 0.032), spin: 12, max: 0.3 + r() * 0.35, gravity: 4 }, color);
    });
  }

  update(dt: number): void {
    this.pools.star.update(dt, false);
    this.pools.puff.update(dt, true);
    this.pools.spark.update(dt, false);
    this.pools.flash.update(dt, false);
  }

  dispose(): void {
    for (const p of Object.values(this.pools)) p.dispose();
    this.cloud.dispose();
  }
}
