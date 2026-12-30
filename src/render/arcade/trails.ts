/** The arc a fist or foot leaves in the air during a blow. One fixed ribbon per fighter, nothing allocated in a fight. */
import * as THREE from 'three';

const N = 14;
const LIFE = 0.16;

export class Trail {
  readonly mesh: THREE.Mesh;
  private readonly xyz = new Float32Array(N * 9);
  private readonly rgb = new Float32Array(N * 9);
  private readonly pts: { x: number; y: number; z: number; age: number }[] = Array.from({ length: N }, () => ({ x: 0, y: 0, z: 0, age: 9 }));
  private readonly color = new THREE.Color('#ffffff');
  private on = false;

  constructor(private readonly strength: number) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.xyz, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.rgb, 3));
    const idx: number[] = [];
    // three points across: bright in the middle, nothing at the edges
    for (let i = 0; i < N - 1; i++) for (const c of [0, 1]) idx.push(i * 3 + c, i * 3 + c + 1, i * 3 + c + 3, i * 3 + c + 1, i * 3 + c + 4, i * 3 + c + 3);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** `at` = where the limb is now, or null when no blow is being struck. */
  update(at: THREE.Vector3 | null, color: string, width: number, dt: number): void {
    for (const p of this.pts) p.age += dt;
    if (at) {
      if (!this.on) for (const p of this.pts) p.age = 9; // a new blow does not join up with the last
      const last = this.pts.pop()!;
      last.x = at.x;
      last.y = at.y;
      last.z = at.z;
      last.age = 0;
      this.pts.unshift(last);
      this.color.set(color);
    }
    this.on = at !== null;
    const live = this.pts.filter((p) => p.age < LIFE).length;
    this.mesh.visible = live > 1;
    if (live < 2) return;
    for (let i = 0; i < N; i++) {
      const p = this.pts[Math.min(i, live - 1)];
      const a = this.pts[Math.max(0, Math.min(i, live - 1) - 1)];
      const b = this.pts[Math.min(live - 1, i + 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l = Math.hypot(dx, dy) || 1;
      const k = i >= live ? 0 : Math.max(0, 1 - p.age / LIFE);
      const w = width * k;
      const [nx, ny] = [(-dy / l) * w, (dx / l) * w];
      this.xyz.set([p.x + nx, p.y + ny, p.z, p.x, p.y, p.z, p.x - nx, p.y - ny, p.z], i * 9);
      const c = k * k * this.strength;
      this.rgb.set([0, 0, 0, this.color.r * c, this.color.g * c, this.color.b * c, 0, 0, 0], i * 9);
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.color.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
