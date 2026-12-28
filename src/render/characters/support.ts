/** The stool a small zombie stands on at the counter, and the cushion it sits on at a table (moves.ts). Made in code. */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DIM } from '../../shared/dimensions';
import type { AnyAnimState } from '../../shared/appearance';
import type { Moves, Support } from './moves';

/** From the front edge, which stands against the counter, to the back, and from side to side (m). */
const [FRONT, DEEP, WIDE] = [0.2, 0.36, 0.38];
const BOARD = 0.028;
/** Highest step a small zombie takes (m). */
const STEP = 0.23;

const box = (w: number, h: number, d: number, x: number, y: number, z: number, r = 0.006): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, h / 2.01, w / 2.01, d / 2.01)).translate(x, y, z);

/** A wooden step stool `height` high, open at the back, with as many steps as it needs. */
function stool(height: number): THREE.BufferGeometry {
  const steps = Math.max(1, Math.ceil(height / STEP));
  const parts: THREE.BufferGeometry[] = [];
  for (let n = 0; n < steps; n++) {
    // the top step is at the counter, the lower ones behind it
    const y = (height * (steps - n)) / steps;
    const z = FRONT - DEEP / 2 - (n === 0 ? 0 : DEEP / 2 + (n - 0.5) * 0.2);
    const deep = n === 0 ? DEEP : 0.22;
    parts.push(box(WIDE, BOARD, deep, 0, y - BOARD / 2, z));
    for (const side of [-1, 1]) parts.push(box(BOARD, y - BOARD, deep * 0.9, side * (WIDE / 2 - 0.035), (y - BOARD) / 2, z));
    if (y > 0.12) parts.push(box(WIDE - 0.09, 0.05, 0.02, 0, y - BOARD - 0.04, z + deep / 2 - 0.04));
  }
  return mergeGeometries(parts);
}

/** One or two flat cushions, `height` high together, on a seat. */
function cushion(height: number): THREE.BufferGeometry {
  const layers = Math.max(1, Math.round(height / 0.075));
  const h = height / layers;
  return mergeGeometries(Array.from({ length: layers }, (_, n) => {
    const w = 0.4 - 0.03 * n;
    return new RoundedBoxGeometry(w, h * 1.06, w * 0.92, 4, h * 0.45).rotateY(0.07 * (n % 2 ? -1 : 1)).translate(0, h * (n + 0.5), 0.02);
  }));
}

/** Shows what a body stands or sits on while a movement needs it. */
export class SupportRig {
  private readonly made: { support: Support; mesh: THREE.Mesh; weight: number }[] = [];

  constructor(private readonly root: THREE.Object3D) {}

  /**
   * `playing`: the movements that play now, each with its share of the pose (all together 1). Returns how high the body
   * stands. A stool comes up under the feet and goes down again with them.
   */
  update(playing: readonly { clip: AnyAnimState; action: { getEffectiveWeight(): number } }[], moves: Moves): number {
    let lift = 0;
    for (const m of this.made) m.weight = 0;
    for (const p of playing) {
      const support = moves.support(p.clip);
      const weight = p.action.getEffectiveWeight();
      if (!support || !(weight > 0)) continue;
      if (support.kind !== 'cushion') lift += weight * support.height;
      if (support.kind === 'none') continue;
      let made = this.made.find((m) => m.support.kind === support.kind && m.support.height === support.height);
      if (!made) this.made.push((made = { support, mesh: this.build(support), weight: 0 }));
      made.weight += weight;
    }
    for (const { mesh, weight } of this.made) {
      mesh.visible = weight > 0.02;
      if (mesh.visible) mesh.scale.y = weight;
    }
    return lift;
  }

  private build(s: Support): THREE.Mesh {
    const wood = s.kind === 'stool';
    const material = new THREE.MeshStandardMaterial(wood ? { color: '#7a5638', roughness: 0.78 } : { color: '#6c4a86', roughness: 0.95 });
    const mesh = new THREE.Mesh(wood ? stool(s.height) : cushion(s.height), material);
    mesh.name = wood ? 'Support_stool' : 'Support_cushion';
    mesh.castShadow = mesh.receiveShadow = true;
    if (!wood) mesh.position.y = DIM.SEAT_HEIGHT;
    this.root.add(mesh);
    return mesh;
  }

  dispose(): void {
    for (const { mesh } of this.made) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.made.length = 0;
  }
}
