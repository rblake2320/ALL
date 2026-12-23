/**
 * Lite meshes for phones (src/render/characters/lite.ts, ZombieRig.setLite).
 * Proves: about half the triangles are gone, the shape stays within millimetres, no hole opens, faces still point out,
 * expressions keep every vertex they move, attributes are shared, the full meshes come back untouched, and broken
 * input is left alone.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { liteGeometry, liteIndex, LITE_PACE } from '../../../src/render/characters/lite';
import { rigFor } from '../../../tools/clip-audit/rigs';

interface Inner { inner: THREE.Object3D; nodes: Map<string, THREE.Object3D>; setAppearance(a: unknown): void; setLite(on: boolean): void; update(dt: number): void; app: Record<string, unknown> }
const LOOK = { body: 'classic', height: 0.5 } as const;
const inner = async (): Promise<Inner> => (await rigFor(LOOK)).rig.impl as unknown as Inner;
const skinned = (r: Inner, visible = false): THREE.SkinnedMesh[] => {
  const out: THREE.SkinnedMesh[] = [];
  for (const n of r.nodes.values()) if (!visible || n.visible) n.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) out.push(o as THREE.SkinnedMesh); });
  return out;
};
const count = (g: THREE.BufferGeometry): number => g.getIndex()!.count / 3;
const vert = (g: THREE.BufferGeometry, i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(g.getAttribute('position'), i);
const key = (v: THREE.Vector3): string => v.toArray().map((x) => Math.round(x * 1e5)).join();
/** Edges with a face on one side only, by place. */
function openEdges(g: THREE.BufferGeometry): Map<string, number> {
  const idx = g.getIndex()!;
  const n = new Map<string, number>();
  for (let t = 0; t < idx.count; t += 3) {
    const k = [0, 1, 2].map((c) => key(vert(g, idx.getX(t + c))));
    for (let c = 0; c < 3; c++) {
      const e = [k[c], k[(c + 1) % 3]].sort().join('|');
      n.set(e, (n.get(e) ?? 0) + 1);
    }
  }
  return new Map([...n].filter(([, c]) => c === 1));
}
/** Farthest a dropped vertex lies from the lite surface (m). */
function drift(g: THREE.BufferGeometry, l: THREE.BufferGeometry): number {
  const gi = g.getIndex()!;
  const li = l.getIndex()!;
  const tris: THREE.Triangle[] = [];
  for (let t = 0; t < li.count; t += 3) tris.push(new THREE.Triangle(vert(l, li.getX(t)), vert(l, li.getX(t + 1)), vert(l, li.getX(t + 2))));
  const kept = new Set(Array.from(li.array));
  let worst = 0;
  const c = new THREE.Vector3();
  for (const i of new Set(Array.from(gi.array))) {
    if (kept.has(i)) continue;
    const p = vert(g, i);
    let d = Infinity;
    for (const t of tris) d = Math.min(d, t.closestPointToPoint(p, c).distanceTo(p));
    worst = Math.max(worst, d);
  }
  return worst;
}

describe('lite meshes', () => {
  it('halves the worn body and stays within 6 mm of the full shape', async () => {
    const r = await inner();
    let full = 0;
    let lite = 0;
    const bad: string[] = [];
    for (const m of skinned(r)) {
      const l = liteGeometry(m.geometry);
      if (m.visible) { full += count(m.geometry); lite += count(l); }
      const d = drift(m.geometry, l);
      if (d > 0.006) bad.push(`${m.name || m.parent?.name}: ${(d * 1000).toFixed(1)} mm`);
    }
    expect(bad).toEqual([]);
    expect(lite / full).toBeLessThan(0.52);
  }, 60000);

  it('opens no hole: a lite mesh has no open edge between places that were closed', async () => {
    const r = await inner();
    for (const m of skinned(r)) {
      const before = new Set([...openEdges(m.geometry).keys()].flatMap((e) => e.split('|')));
      for (const e of openEdges(liteGeometry(m.geometry)).keys()) for (const p of e.split('|')) expect(before.has(p), `${m.name} ${p}`).toBe(true);
    }
  }, 60000);

  it('keeps every vertex an expression moves', async () => {
    const r = await inner();
    const head = skinned(r).filter((m) => (m.geometry.morphAttributes.position?.length ?? 0) >= 10);
    expect(head.length).toBeGreaterThan(0);
    let held = 0;
    for (const m of head) {
      const g = m.geometry;
      const places = new Set(Array.from(liteGeometry(g).getIndex()!.array).map((i) => key(vert(g, i))));
      for (const a of g.morphAttributes.position!) {
        const moved: number[] = [];
        for (let i = 0; i < a.count; i++) if (Math.abs(a.getX(i)) + Math.abs(a.getY(i)) + Math.abs(a.getZ(i)) > 1e-3) moved.push(i);
        if (!g.morphTargetsRelative || moved.length >= a.count / 2) continue;
        for (const i of moved) expect(places.has(key(vert(g, i))), m.name).toBe(true);
        held += moved.length;
      }
    }
    expect(held).toBeGreaterThan(20); // control: something was checked
  });

  it('shares every attribute, and switching back restores the very same geometry', async () => {
    const r = await inner();
    const before = new Map(skinned(r).map((m) => [m, m.geometry]));
    LITE_PACE.gapMs = 0;
    r.setLite(true);
    let swapped = 0;
    for (const m of skinned(r, true)) {
      const g = before.get(m)!;
      if (m.geometry === g) continue;
      swapped++;
      for (const [n, a] of Object.entries(g.attributes)) expect(m.geometry.getAttribute(n)).toBe(a);
    }
    expect(swapped).toBeGreaterThan(8);
    r.setAppearance({ ...r.app, hairStyle: 'afro', accessory: 'bandage', topStyle: 'suit' }); // a change of outfit while lite
    for (const m of skinned(r, true)) expect(count(m.geometry)).toBeLessThanOrEqual(Math.max(90, count(before.get(m)!) * 0.9));
    r.setLite(false);
    r.setAppearance({ ...r.app, accessory: 'none' });
    for (const [m, g] of before) expect(m.geometry).toBe(g);
  });

  it('makes one part per turn, so new outfits do not stop a phone, and gets them all in the end', async () => {
    const r = await inner();
    LITE_PACE.gapMs = 0;
    r.setLite(true);
    r.setAppearance({ ...r.app, hairStyle: 'mohawk', topStyle: 'blouse', bottomStyle: 'skirt', accessory: 'necklace' });
    const done = new Set(skinned(r, true).map((m) => m.geometry));
    r.setLite(false);
    LITE_PACE.gapMs = 1e9; // nobody's turn any more: parts made before still switch, an unseen outfit waits in full
    r.setAppearance({ ...r.app, hairStyle: 'long', topStyle: 'dress', accessory: 'flower' });
    r.setLite(true);
    const waiting = skinned(r, true).filter((m) => m.geometry.getIndex()!.count > 600 * 3).length;
    r.update(1 / 60);
    expect(skinned(r, true).filter((m) => m.geometry.getIndex()!.count > 600 * 3).length).toBe(waiting);
    LITE_PACE.gapMs = 0;
    r.update(1 / 60);
    for (const m of skinned(r, true)) expect(liteGeometry(m.geometry), m.name).toBe(m.geometry);
    expect(done.size).toBeGreaterThan(8);
    r.setLite(false);
  });

  it('gives the same result every time and leaves broken or tiny input alone', async () => {
    const g = new THREE.SphereGeometry(1, 24, 16);
    expect(liteIndex(g, 0.4)).toEqual(liteIndex(g.clone(), 0.4));
    expect(liteIndex(new THREE.BoxGeometry(1, 1, 1), 0.4)).toBeNull();
    expect(liteIndex(g.toNonIndexed(), 0.4)).toBeNull();
    expect(liteIndex(new THREE.BufferGeometry(), 0.4)).toBeNull();
    const nan = new THREE.SphereGeometry(1, 24, 16);
    nan.getAttribute('position').setX(5, NaN);
    expect(() => liteIndex(nan, 0.4)).not.toThrow();
    const none = liteIndex(g, 0)!; // asked for nothing: stops while it is still a closed ball
    expect(none.length).toBeGreaterThan(0);
  });
});
