/**
 * Hair under a hat (src/render/characters/hats.ts) on the real Classic: no hair comes through the beanie, what hangs
 * below it stays, and the shared geometry is never edited. The control is the same hair without the trim.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { hasAsset } from '../../../tools/clip-audit/assets';
import { poseRig, rigFor, type LiveRig } from '../../../tools/clip-audit/rigs';
import { hatRim } from '../../../src/render/characters/hats';
import { accessoryNode, hairNode } from '../../../src/render/characters/names';
import { BEANIE_HIDES } from '../../../src/render/characters/plan';
import { HAIR_STYLES, defaultAppearance, type Accessory, type HairStyle } from '../../../src/shared/appearance';

const LOOK = { body: 'classic', height: 0.5 } as const;
type Inner = { nodes: Map<string, THREE.Object3D>; tpl: { clearance: { centre: THREE.Vector3 } }; setAppearance(a: unknown): void };
const inner = (lr: LiveRig): Inner => lr.rig.impl as unknown as Inner;
const mesh = (r: Inner, node: string): THREE.SkinnedMesh => {
  let m: THREE.SkinnedMesh | null = null;
  r.nodes.get(node)!.traverse((o) => { if (!m && (o as THREE.SkinnedMesh).isSkinnedMesh) m = o as THREE.SkinnedMesh; });
  return m!;
};
const wear = (r: Inner, hairStyle: HairStyle, accessory: Accessory): void => r.setAppearance({ ...defaultAppearance(), hairStyle, accessory });
const WORN = HAIR_STYLES.filter((h) => hairNode(h) && !BEANIE_HIDES.has(h));

function bind(m: THREE.SkinnedMesh, centre: THREE.Vector3): THREE.Vector3[] {
  const k = m.skeleton.bones.findIndex((b) => b.name === 'head');
  const M = m.skeleton.boneInverses[k].clone().multiply(m.bindMatrix);
  const pos = m.geometry.getAttribute('position');
  return Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(M).sub(centre));
}

/** Hair triangles of the crown that lie outside the hat (ray from the head centre against the hat's own surface). */
function through(r: Inner, hair: string, hat: string): number {
  const c = r.tpl.clearance.centre;
  const hm = mesh(r, hat);
  const hp = bind(hm, c);
  const hi = hm.geometry.getIndex()!;
  const reach = Math.max(...hp.map((v) => Math.hypot(v.x, v.z)));
  const h = mesh(r, hair);
  const p = bind(h, c);
  const idx = h.geometry.getIndex()!;
  const ray = new THREE.Ray(new THREE.Vector3());
  const at = new THREE.Vector3();
  let n = 0;
  for (let t = 0; t < idx.count; t += 3) {
    const q = new THREE.Vector3().add(p[idx.getX(t)]).add(p[idx.getX(t + 1)]).add(p[idx.getX(t + 2)]).divideScalar(3);
    if (Math.atan2(q.y, Math.hypot(q.x, q.z)) < 0.62) continue; // below the top of the cuff hair may hang out
    if (Math.hypot(q.x, q.z) > reach) continue; // a pigtail standing beside the hat
    ray.direction.copy(q).normalize();
    let far = 0;
    for (let k = 0; k < hi.count; k += 3) {
      if (ray.intersectTriangle(hp[hi.getX(k)], hp[hi.getX(k + 1)], hp[hi.getX(k + 2)], false, at)) far = Math.max(far, at.length());
    }
    if (far > 0 && q.length() > far) n++;
  }
  return n;
}

describe.skipIf(!hasAsset('models/characters/zombie.glb'))('hair under a hat', () => {
  const HAT = accessoryNode('beanie')!;

  it('no hair comes through the beanie in any style; untrimmed, the thick styles do', async () => {
    const r = inner(await rigFor(LOOK));
    let bare = 0;
    for (const s of WORN) {
      wear(r, s, 'none');
      bare = Math.max(bare, through(r, hairNode(s)!, HAT));
      wear(r, s, 'beanie');
      expect(through(r, hairNode(s)!, HAT), s).toBe(0);
    }
    expect(bare).toBeGreaterThan(50); // control
    wear(r, 'messy', 'none');
  }, 60000);

  it('what hangs below the hat stays: long hair and bobs keep their length', async () => {
    const r = inner(await rigFor(LOOK));
    for (const s of ['long', 'bob', 'pigtails'] as const) {
      const lowest = (): number => {
        const m = mesh(r, hairNode(s)!);
        const p = bind(m, r.tpl.clearance.centre);
        return Math.min(...Array.from(m.geometry.getIndex()!.array, (i) => p[i].y));
      };
      wear(r, s, 'none');
      const full = lowest();
      wear(r, s, 'beanie');
      expect(lowest(), s).toBe(full);
    }
    wear(r, 'messy', 'none');
  });

  it('the shared hair is never edited: hat off restores it, a second zombie is untouched, the trim is made once', async () => {
    const a = inner(await rigFor(LOOK, 'A'));
    const b = inner(await rigFor(LOOK, 'B'));
    wear(a, 'messy', 'none');
    wear(b, 'messy', 'none');
    const name = hairNode('messy')!;
    const full = mesh(a, name).geometry;
    const before = Array.from(full.getIndex()!.array);
    wear(a, 'messy', 'beanie');
    const cut = mesh(a, name).geometry;
    expect(cut).not.toBe(full);
    expect(cut.getIndex()!.count).toBeLessThan(full.getIndex()!.count);
    expect(cut.getAttribute('position')).toBe(full.getAttribute('position'));
    expect(mesh(b, name).geometry).toBe(full);
    wear(b, 'messy', 'beanie');
    expect(mesh(b, name).geometry).toBe(cut);
    for (const r of [a, b]) wear(r, 'messy', 'none');
    expect(mesh(a, name).geometry).toBe(full);
    expect(Array.from(full.getIndex()!.array)).toEqual(before);
  });

  it('a bandage lies on every style (tails and spikes stick out through it), and the hair keeps its shape', async () => {
    const r = inner(await rigFor(LOOK));
    const c = r.tpl.clearance.centre;
    /** Vertices on the band's outer face (its edges are folded in) with hair farther out in the same direction. */
    const buried = (style: string): number => {
      const hair = mesh(r, hairNode(style as never)!);
      const h = bind(hair, c);
      const idx = hair.geometry.getIndex()!;
      const ray = new THREE.Ray();
      const hit = new THREE.Vector3();
      const pts = bind(mesh(r, accessoryNode('bandage')!), c);
      const face = pts.filter((p) => !pts.some((o) => o.length() > p.length() + 0.006 && o.angleTo(p) < 0.17));
      expect(face.length).toBeGreaterThan(30);
      return face.filter((p) => {
        ray.direction.copy(p).normalize();
        for (let t = 0; t < idx.count; t += 3) {
          if (ray.intersectTriangle(h[idx.getX(t)], h[idx.getX(t + 1)], h[idx.getX(t + 2)], false, hit) && hit.length() > p.length() + 0.004) return true;
        }
        return false;
      }).length;
    };
    const band = mesh(r, accessoryNode('bandage')!);
    wear(r, 'messy', 'none');
    const plain = band.geometry;
    let bare = 0;
    for (const s of WORN) {
      wear(r, s, 'none');
      const full = mesh(r, hairNode(s)!).geometry;
      expect(band.geometry, s).toBe(plain); // taken off: its own shape again
      bare = Math.max(bare, buried(s));
      wear(r, s, 'bandage');
      // pigtails and spikes stick out through it, on a few points; elsewhere at most one point, on the knot
      expect(buried(s), s).toBeLessThanOrEqual(s === 'pigtails' || s === 'mohawk' ? 12 : 1);
      expect(mesh(r, hairNode(s)!).geometry, s).toBe(full);
      // and it does not float: a taut ring close to the hair, not flung out to a tail
      const rad = bind(band, c).map((p) => p.length());
      expect(Math.max(...rad), s).toBeLessThan(s === 'afro' ? 0.36 : 0.3);
    }
    expect(bare).toBeGreaterThan(10); // control: as modelled, thick hair buries it
    wear(r, 'messy', 'none');
  });

  it('is measured in the bind pose: a zombie that is mid-animation gets the same rim', async () => {
    const lr = await rigFor(LOOK);
    const r = inner(lr);
    const rim = hatRim(mesh(r, HAT), r.tpl.clearance.centre)!;
    expect(rim.every((v) => Number.isFinite(v) && v < 0.6)).toBe(true);
    poseRig(lr, { anim: 'dance', carry: null, expression: 'neutral' }, { x: 3, y: 0, z: -2, facing: 2 }, 0.7);
    expect(hatRim(mesh(r, HAT), r.tpl.clearance.centre)).toEqual(rim);
  });
});
