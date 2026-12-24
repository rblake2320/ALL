/**
 * What powers, power-ups and the show around the ring look like (docs/ARCADE_FIGHT.md). Everything is placed anew each
 * frame from the engine state, so a picture can never disagree with what hits. Simple shapes, no picture files.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FightState, Fighter } from '../../arcade/engine';
import { ITEMS, moveOf, type FightPower, type ItemKind } from '../../arcade/powers';

/** Main colour, bright colour and shape of the pieces each power is made of. */
const LOOK: Readonly<Record<FightPower, { main: string; glow: string; shape: 'shard' | 'blob' | 'bone' }>> = {
  pestilence: { main: '#4d6b1e', glow: '#b7ff3c', shape: 'shard' },
  bone: { main: '#efe4c8', glow: '#fff6d8', shape: 'bone' },
  bog: { main: '#5a3f22', glow: '#8a6a3a', shape: 'blob' },
  fungal: { main: '#c9577a', glow: '#ffb0d0', shape: 'blob' },
  graveCall: { main: '#2fb7a5', glow: '#8dfff0', shape: 'shard' },
  voltage: { main: '#ffd83c', glow: '#ffe14a', shape: 'shard' },
};
export const powerGlow = (p: FightPower): string => LOOK[p].glow;
const ITEM_COLOR: Readonly<Record<ItemKind, string>> = { snack: '#ff8fb4', fury: '#ff5a3c', lid: '#8fd0ff', jolt: '#ffe45c' };

export const itemGlow = (k: ItemKind): string => ITEM_COLOR[k];

const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

class Pieces {
  readonly mesh: THREE.InstancedMesh;
  private used = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();
  constructor(g: THREE.BufferGeometry, mat: THREE.Material, private readonly cap: number, private readonly gain = 1) {
    this.mesh = new THREE.InstancedMesh(g, mat, cap);
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, this.c.set('#ffffff'));
    this.mesh.count = 0;
  }
  begin(): void {
    this.used = 0;
  }
  put(x: number, y: number, z: number, sx: number, sy: number, sz: number, rx: number, ry: number, rz: number, color: string, bright = 1): void {
    if (this.used >= this.cap) return;
    const i = this.used++;
    this.mesh.setMatrixAt(i, this.m.compose(this.p.set(x, y, z), this.q.setFromEuler(this.e.set(rx, ry, rz)), this.s.set(sx, sy, sz)));
    this.mesh.setColorAt(i, this.c.set(color).multiplyScalar(bright * this.gain));
  }
  end(): void {
    this.mesh.count = this.used;
    this.mesh.visible = this.used > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  dispose(): void {
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

function boneGeometry(): THREE.BufferGeometry {
  const parts = [new THREE.CylinderGeometry(0.16, 0.16, 1.5, 7), ...[[-0.16, 0.8], [0.16, 0.8], [-0.16, -0.8], [0.16, -0.8]].map(([x, y]) => new THREE.SphereGeometry(0.24, 8, 6).translate(x, y, 0))];
  const out = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return out;
}

export class ArcadeShow {
  readonly group = new THREE.Group();
  private readonly glow: Pieces;
  private readonly blob: Pieces;
  private readonly bone: Pieces;
  private readonly ring: Pieces;
  /** Seconds left of each post's fire jet. */
  private pyro = 0;
  private confetti = 0;

  constructor(
    /** 0..1 share of the pieces to show (graphics level). */
    private readonly amount: number,
    private readonly calm: boolean,
    /** Below 1 where a glow pass follows: brighter than that and every power turns white. */
    gain = 1,
  ) {
    this.glow = new Pieces(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), 420, gain);
    this.blob = new Pieces(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35 }), 160);
    this.bone = new Pieces(boneGeometry(), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 }), 60);
    this.ring = new Pieces(new THREE.RingGeometry(0.86, 1, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -6 }), 24);
    for (const p of [this.glow, this.blob, this.bone, this.ring]) this.group.add(p.mesh);
  }

  /** Fire from the corner posts (round start, knock-out). */
  fire(seconds: number): void {
    this.pyro = Math.max(this.pyro, seconds);
  }
  /** Paper and roses from the crowd. */
  celebrate(seconds: number): void {
    this.confetti = Math.max(this.confetti, seconds);
  }

  private shot(s: FightState['shots'][number], alpha: number, time: number): void {
    const m = moveOf(s.power, s.move, s.signature);
    const d = m.shot;
    if (!d) return;
    const look = LOOK[s.power];
    const x = (s.x + s.dir * d.speed * (alpha - 1)) / 1000;
    const R = d.radius / 1000;
    const t = s.t + alpha;
    const waiting = t <= d.arm;
    const fade = Math.min(1, (d.arm + d.life - t) / 10 + 0.15);
    const big = s.move === 'super' ? 1.35 : s.move === 'signature' ? 1.2 : 1;
    const flying = d.speed > 0;
    if (!flying) {
      // the floor shows exactly how far it reaches, before it can hit
      const k = waiting ? 0.25 + 0.75 * (t / d.arm) : 1;
      this.ring.put(x, 0.02, 0, R * k, R * k, 1, -Math.PI / 2, 0, 0, look.glow, waiting ? 0.7 : 1);
    }
    const n = Math.round((flying ? 26 : 34) * big * Math.max(0.5, this.amount));
    const midY = flying ? (m.low + m.high) / 2000 : 0;
    for (let i = 0; i < n; i++) {
      const h = hash(s.id * 57 + i);
      const g = hash(s.id * 91 + i * 3 + 1);
      const a = h * Math.PI * 2 + time * (3 + g * 6) * (i % 2 ? 1 : -1);
      if (flying) {
        const back = g * g * 0.9 * big;
        const r = R * (0.25 + h * 0.75) * (1 - back * 0.4);
        const px = x - s.dir * back;
        const py = midY + Math.sin(a) * r * 0.8;
        const pz = Math.cos(a) * r * 0.6;
        const size = (0.03 + g * 0.05) * big * fade;
        if (look.shape === 'bone') this.bone.put(px, py, pz, size * 1.5, size * 1.5, size * 1.5, a * 2, h * 6, a, look.main);
        else if (look.shape === 'blob') this.blob.put(px, py, pz, size * 1.7, size * 1.7, size * 1.7, 0, 0, 0, i % 3 ? look.main : look.glow);
        if (look.shape === 'shard' || i % 3 === 0) this.glow.put(px, py, pz, size * (s.power === 'voltage' ? 2.6 : 1), size * 0.7, size * 0.7, 0, 0, a, i % 2 ? look.glow : look.main, 1.5);
      } else if (waiting) {
        this.glow.put(x + Math.cos(a) * R * h, 0.04 + g * 0.12, Math.sin(a) * 0.5 * h, 0.022, 0.03, 0.022, 0, a, 0, look.glow, 1.2);
      } else {
        const life = (t * (0.02 + g * 0.03) + h) % 1;
        const top = Math.min(2.4, m.high / 1000 + 0.25) * (0.4 + g * 0.6);
        const px = x + (h * 2 - 1) * R;
        const y = life * top;
        const w = (1 - life) * fade * big;
        if (s.power === 'graveCall') {
          // hands out of the floor: a forearm and three fingers
          if (i % 4 !== 0) continue;
          const up = Math.min(1, (t - d.arm) / 5) * fade * 0.62;
          this.blob.put(px, up * 0.4, (g - 0.5) * 0.8, 0.055, up * 0.5, 0.055, 0, 0, Math.sin(a) * 0.25, '#7fb59a');
          for (let f = -1; f <= 1; f++) this.blob.put(px + f * 0.05, up * 0.92, (g - 0.5) * 0.8, 0.02, 0.1, 0.02, 0.5, 0, f * -0.35 + Math.sin(a) * 0.25, '#7fb59a');
          this.glow.put(px, y, (g - 0.5) * 0.9, 0.03 * w, 0.06 * w, 0.03 * w, 0, a, 0, look.glow, 1.4);
        } else if (s.power === 'voltage') {
          // bolts from the sky, broken into short pieces
          const j = i % 9;
          const bx = x + (hash(s.id + (i - j)) * 2 - 1) * R * 0.8;
          const wob = (k: number): number => (hash(s.id * 13 + i - j + k + (this.calm ? 0 : Math.floor(time * 10)) * 7) - 0.5) * 0.3;
          const [y0, dx] = [j * 0.42, wob(j + 1) - wob(j)];
          this.glow.put(bx + (wob(j) + wob(j + 1)) / 2, y0 + 0.21, 0.1, 0.035 * big, 0.24, 0.035, 0, 0, -Math.atan2(dx, 0.42), look.glow, 2);
        } else {
          this.blob.put(px, y, (g - 0.5) * 1.1, 0.12 * w, 0.12 * w, 0.12 * w, 0, 0, 0, i % 3 ? look.main : look.glow);
          if (i % 2) this.glow.put(px * 0.98, y * 1.1, (h - 0.5) * 1.1, 0.03 * w, 0.03 * w, 0.03 * w, 0, a, 0, look.glow, 1.3);
        }
      }
    }
  }

  private item(kind: ItemKind, x: number, t: number, time: number): void {
    const fall = Math.min(1, t / ITEMS.fall);
    const y = 0.42 + (1 - fall * fall) * 4 + (fall >= 1 && !this.calm ? Math.sin(time * 3) * 0.05 : 0);
    // about to go: it blinks slowly
    if (t > ITEMS.fall + ITEMS.stay - 90 && Math.floor(t / 15) % 2 === 0) return;
    const c = ITEM_COLOR[kind];
    const px = x / 1000;
    const turn = this.calm ? 0.5 : time * 1.8;
    this.ring.put(px, 0.03, 0, 0.36, 0.36, 1, -Math.PI / 2, 0, 0, c, 1);
    if (kind === 'snack') {
      for (const [dx, dy, r] of [[-0.09, 0, 0.13], [0.09, 0, 0.13], [0, 0.08, 0.13], [0, -0.07, 0.11]]) this.blob.put(px + dx * Math.cos(turn), y + dy, dx * Math.sin(turn), r, r * 0.9, r, 0, 0, 0, c);
    } else if (kind === 'lid') {
      this.blob.put(px, y, 0, 0.17, 0.26, 0.05, 0, turn, 0, c);
      this.bone.put(px, y, 0.05, 0.06, 0.13, 0.06, 0, turn, 0, '#ffffff');
    } else if (kind === 'fury') {
      for (let i = 0; i < 8; i++) this.glow.put(px + Math.sin(time * 5 + i) * 0.05, y - 0.12 + i * 0.05, 0, 0.14 - i * 0.015, 0.14 - i * 0.01, 0.1, 0, turn + i, 0, i < 4 ? c : '#ffd05c', 1.4);
    } else {
      this.glow.put(px + 0.05, y + 0.13, 0, 0.05, 0.2, 0.05, 0, turn, -0.4, c, 1.7);
      this.glow.put(px - 0.05, y - 0.13, 0, 0.05, 0.2, 0.05, 0, turn, -0.4, c, 1.7);
    }
  }

  private status(f: Fighter, x: number, y: number, time: number): void {
    const ring = (n: number, r: number, h: number, size: number, color: string, speed: number, bright: number): void => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + time * speed;
        this.glow.put(x + Math.cos(a) * r, y + h + Math.sin(a * 3 + i) * 0.06, Math.sin(a) * r, size, size * 1.4, size, 0, a, 0, color, bright);
      }
    };
    if (f.shield > 0) ring(14, 0.62, 0.85, 0.035 + 0.03 * Math.min(1, f.shield / 130), '#8fd0ff', 1.6, 1.4);
    if (f.poison > 0) for (let i = 0; i < 6; i++) {
      const u = (time * 0.7 + i / 6) % 1;
      this.blob.put(x + Math.sin(i * 9 + time) * 0.28, y + 0.5 + u, 0.2, 0.05 * (1 - u), 0.05 * (1 - u), 0.05 * (1 - u), 0, 0, 0, '#9be03a');
    }
    if (f.slow > 0) for (let i = 0; i < 7; i++) this.blob.put(x + Math.cos(i * 0.9) * 0.34, 0.05, Math.sin(i * 0.9) * 0.24, 0.13, 0.05, 0.13, 0, 0, 0, '#5a3f22');
    if (f.fury > 0) for (let i = 0; i < 16; i++) {
      const u = (time * 1.4 + hash(i)) % 1;
      this.glow.put(x + (hash(i + 40) - 0.5) * 0.75, y + 0.1 + u * 1.6, (hash(i + 80) - 0.5) * 0.4, 0.05 * (1 - u), 0.09 * (1 - u), 0.05 * (1 - u), 0, u * 5, 0, i % 2 ? '#ff5a3c' : '#ffb13c', 1.6);
    }
    if (f.meter >= 1000) ring(8, 0.5, 0.12, 0.028, LOOK[f.power].glow, -2.4, 1.6);
  }

  update(state: FightState, at: readonly [{ x: number; y: number }, { x: number; y: number }], alpha: number, dt: number, time: number): void {
    const all = [this.glow, this.blob, this.bone, this.ring];
    for (const p of all) p.begin();
    for (const s of state.shots) this.shot(s, alpha, time);
    for (const it of state.items) this.item(it.kind, it.x, it.t + alpha, time);
    state.fighters.forEach((f, i) => {
      if (f.act !== 'ko') this.status(f, at[i].x, at[i].y, time);
    });
    this.pyro = Math.max(0, this.pyro - dt);
    this.confetti = Math.max(0, this.confetti - dt);
    if (this.pyro > 0) {
      const n = Math.round(22 * this.amount);
      for (const px of [-4.4, 4.4]) for (let i = 0; i < n; i++) {
        const u = (time * 1.9 + hash(i + px)) % 1;
        const s = 0.16 * (1 - u) * Math.min(1, this.pyro * 2);
        this.glow.put(px + (hash(i * 7) - 0.5) * 0.5 * u, 1.4 + u * 2.3, -1.65, s, s * 1.7, s, 0, u * 6, 0, u < 0.3 ? '#fff0a8' : u < 0.65 ? '#ff9a3c' : '#e8432a', 1.6);
      }
    }
    if (!this.calm) {
      // embers drift through all the time; paper comes down when the crowd goes wild
      const embers = Math.round(26 * this.amount);
      for (let i = 0; i < embers; i++) {
        const u = (time * (0.05 + hash(i) * 0.05) + hash(i + 9)) % 1;
        this.glow.put(-5 + hash(i + 21) * 10 + Math.sin(time * 0.6 + i) * 0.4, u * 4, -2.4 + hash(i + 33) * 2.2, 0.012, 0.018, 0.012, 0, time + i, 0, i % 3 ? '#ff9a4a' : '#b7ff6e', Math.sin(u * Math.PI) * 1.6);
      }
      if (this.confetti > 0) {
        const colors = ['#ffcf70', '#b6ff8a', '#ff9a6b', '#c9a4ff', '#e23c3c'];
        for (let i = 0; i < 70 * this.amount; i++) {
          const u = (time * (0.24 + hash(i) * 0.16) + hash(i + 5)) % 1;
          this.glow.put(-4.2 + hash(i + 61) * 8.4 + Math.sin(time * 2 + i) * 0.2, 4.2 * (1 - u), -1.5 + hash(i + 73) * 2.6, 0.04, 0.022, 0.006, time * 3 + i, i, time * 2, colors[i % 5], 0.9 * Math.min(1, this.confetti));
        }
      }
    }
    for (const p of all) p.end();
  }

  /** Pieces drawn now (tests). */
  count(): number {
    return this.glow.mesh.count + this.blob.mesh.count + this.bone.mesh.count + this.ring.mesh.count;
  }

  dispose(): void {
    for (const p of [this.glow, this.blob, this.bone, this.ring]) p.dispose();
  }
}
