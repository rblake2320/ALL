/**
 * Hands that close. The bodies come with one bone per hand, so a hand is a paddle: it cannot make a fist or take hold of
 * anything. This adds two knuckle bones to each hand of a fighter in the ring and shares the hand's skin out over them.
 * Made on the player's device from whatever body is there, a player's own included; the character files stay as they are.
 */
import * as THREE from 'three';

export type HandSide = 'L' | 'R';
/** Where the knuckles are, as shares of the hand's length, and how far they bend in a fist (radians). */
const KNUCKLES = [0.46, 0.7] as const;
const FIST = [1.35, 1.6] as const;
const SOFT = 0.07;
export const FINGER = /^fingers[12]_/;

export class Hands {
  private readonly bones: Record<HandSide, THREE.Bone[]> = { L: [], R: [] };
  private readonly made: THREE.BufferGeometry[] = [];
  private readonly skeletons: THREE.Skeleton[] = [];
  private readonly closed: Record<HandSide, number> = { L: 0, R: 0 };

  /** Null when the body has no hands that can be told apart from the arm. */
  static on(root: THREE.Object3D): Hands | null {
    const hands = new Hands();
    const meshes: THREE.SkinnedMesh[] = [];
    root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh && m.skeleton && m.geometry.attributes.skinIndex && m.geometry.attributes.skinWeight) meshes.push(m);
    });
    const length = { L: 0, R: 0 };
    const count = { L: 0, R: 0 };
    const v = new THREE.Vector3();
    const each = (m: THREE.SkinnedMesh, name: string, visit: (vertex: number, slot: number, along: number) => void): void => {
      const h = m.skeleton.bones.findIndex((b) => b?.name === name);
      if (h < 0) return;
      const { position, skinIndex, skinWeight } = m.geometry.attributes;
      const toHand = new THREE.Matrix4().multiplyMatrices(m.skeleton.boneInverses[h], m.bindMatrix);
      for (let i = 0; i < position.count; i++)
        for (let k = 0; k < 4; k++)
          if (skinIndex.getComponent(i, k) === h && skinWeight.getComponent(i, k) > 0) visit(i, k, v.fromBufferAttribute(position as THREE.BufferAttribute, i).applyMatrix4(toHand).y);
    };
    for (const s of ['L', 'R'] as const) {
      const ys: number[] = [];
      for (const m of meshes) each(m, `hand_${s}`, (i, k, y) => void (m.geometry.attributes.skinWeight.getComponent(i, k) > 0.5 && ys.push(y)));
      if (ys.length < 12) continue;
      ys.sort((a, b) => a - b);
      count[s] = ys.length;
      length[s] = ys[Math.floor(ys.length * 0.97)];
    }
    for (const s of ['L', 'R'] as const) {
      // a hand far longer than the other one, or with far more skin to it, is sculpted holding something: bending it
      // would bend that too
      const other = s === 'L' ? 'R' : 'L';
      if (length[other] && (length[s] > 1.5 * length[other] || count[s] > 2 * count[other])) continue;
      const hand = root.getObjectByName(`hand_${s}`);
      if (!hand || !(length[s] > 0.02)) continue;
      const [one, two] = [new THREE.Bone(), new THREE.Bone()];
      one.name = `fingers1_${s}`;
      two.name = `fingers2_${s}`;
      one.position.y = KNUCKLES[0] * length[s];
      two.position.y = (KNUCKLES[1] - KNUCKLES[0]) * length[s];
      hand.add(one.add(two));
      hands.bones[s] = [one, two];
    }
    if (!hands.bones.L.length && !hands.bones.R.length) return null;
    const grown = new Map<THREE.Skeleton, THREE.Skeleton>();
    for (const m of meshes) {
      const old = m.skeleton;
      const { skinIndex, skinWeight } = m.geometry.attributes;
      const n = skinIndex.count;
      const index = new Uint16Array(n * 4);
      const weight = new Float32Array(n * 4);
      for (let i = 0; i < n; i++)
        for (let k = 0; k < 4; k++) {
          index[i * 4 + k] = skinIndex.getComponent(i, k);
          weight[i * 4 + k] = skinWeight.getComponent(i, k);
        }
      let next = grown.get(old);
      if (!next) {
        const bones = [...old.bones];
        const inverses = old.boneInverses.map((x) => x.clone());
        for (const s of ['L', 'R'] as const) {
          const h = old.bones.findIndex((b) => b?.name === `hand_${s}`);
          if (h < 0 || !hands.bones[s].length) continue;
          hands.bones[s].forEach((b, k) => {
            bones.push(b);
            inverses.push(new THREE.Matrix4().makeTranslation(0, -KNUCKLES[k] * length[s], 0).multiply(old.boneInverses[h]));
          });
        }
        next = new THREE.Skeleton(bones, inverses);
        grown.set(old, next);
        hands.skeletons.push(next);
      }
      for (const s of ['L', 'R'] as const) {
        if (!hands.bones[s].length) continue;
        const at = hands.bones[s].map((b) => next.bones.indexOf(b));
        if (at[0] < 0) continue;
        each(m, `hand_${s}`, (i, k, y) => {
          const [a, b] = KNUCKLES.map((c) => THREE.MathUtils.smoothstep(y / length[s], c - SOFT, c + SOFT));
          if (a <= 0) return;
          const w = weight[i * 4 + k];
          // two bones carry a finger vertex at most: its own joint and the one before
          const [first, second, share] = b > 0 ? [at[0], at[1], b] : [index[i * 4 + k], at[0], a];
          index[i * 4 + k] = first;
          weight[i * 4 + k] = w * (1 - share);
          let slot = 0;
          for (let q = 1; q < 4; q++) if (q !== k && (slot === k || weight[i * 4 + q] < weight[i * 4 + slot])) slot = q;
          if (slot === k) slot = k === 0 ? 1 : 0;
          index[i * 4 + slot] = second;
          weight[i * 4 + slot] = w * share;
          let sum = 0;
          for (let q = 0; q < 4; q++) sum += weight[i * 4 + q];
          for (let q = 0; q < 4; q++) weight[i * 4 + q] /= sum || 1;
        });
      }
      // everything but the weights is shared with the file's geometry
      const own = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(m.geometry.attributes)) own.setAttribute(k, a);
      own.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
      own.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
      own.setIndex(m.geometry.index);
      own.morphAttributes = m.geometry.morphAttributes;
      own.morphTargetsRelative = m.geometry.morphTargetsRelative;
      for (const g of m.geometry.groups) own.addGroup(g.start, g.count, g.materialIndex);
      own.boundingBox = m.geometry.boundingBox;
      own.boundingSphere = m.geometry.boundingSphere;
      hands.made.push(own);
      m.geometry = own;
      m.bind(next, m.bindMatrix);
    }
    root.updateMatrixWorld(true);
    return hands;
  }

  /** 0 open, 1 a fist. */
  close(side: HandSide, amount: number): void {
    const a = amount > 0 ? Math.min(1, amount) : 0; // also for NaN
    this.closed[side] = a;
    // the palm looks along -x on the left hand and +x on the right
    const way = side === 'L' ? 1 : -1;
    this.bones[side].forEach((b, k) => {
      b.rotation.set(0, 0, way * FIST[k] * a);
      if (k === 0) b.updateWorldMatrix(false, true);
    });
  }

  amount(side: HandSide): number {
    return this.closed[side];
  }

  /** The weights and skeletons made here; the shared parts belong to the file. */
  dispose(): void {
    for (const g of this.made) {
      for (const k of Object.keys(g.attributes)) if (k !== 'skinIndex' && k !== 'skinWeight') g.deleteAttribute(k);
      g.setIndex(null);
      g.dispose();
    }
    for (const s of this.skeletons) s.dispose();
  }
}
