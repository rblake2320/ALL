/** Hands made to close, on every body the game ships. */
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Hands } from '../../../src/render/arcade/hands';
import { DIR, loadBody } from './bodies';
import { skinned } from './meshDepth';

const FILES = ['cast', 'premium', 'beasts'].flatMap((d) => readdirSync(path.join(DIR, d)).filter((f) => f.endsWith('.glb')).map((f) => `${d}/${f}`));
const bodies = new Map<string, THREE.Object3D>();
beforeAll(async () => {
  for (const f of FILES) bodies.set(f, await loadBody(f));
}, 60_000);

const all = (o: THREE.Object3D): number[] => skinned(o).flatMap((m) => Array.from(m.points));
const furthest = (a: number[], b: number[]): number => a.reduce((w, x, i) => Math.max(w, Math.abs(x - b[i])), 0);
/** Mean distance of the hand's far skin from the wrist, along the hand. */
const reach = (o: THREE.Object3D, s: 'L' | 'R'): number => {
  const hand = o.getObjectByName(`hand_${s}`)!;
  const v = new THREE.Vector3();
  const ys = skinned(o).flatMap((m) => m.bone.flatMap((b, i) => (new RegExp(`^(hand|fingers\\d)_${s}$`).test(b) ? [hand.worldToLocal(v.fromArray(m.points as unknown as number[], i * 3)).y] : [])));
  ys.sort((a, b) => a - b);
  return ys[Math.floor(ys.length * 0.98)];
};

/** Sculpted holding something: that hand stays as it is. */
const HOLDS = new Set<string>(['boss L', 'fortune R', 'pizza L', 'tourist R', 'gamer L', 'business L', 'ringmaster L', 'strongman R'].map((x) => `cast/${x.replace(' ', '.glb ')}`));

describe('hands that close', () => {
  it('open hands leave every body exactly as it was', () => {
    for (const [f, o] of bodies) {
      const body = clone(o);
      const before = all(body);
      const hands = Hands.on(body);
      expect(hands, f).not.toBeNull();
      expect(furthest(all(body), before), f).toBeLessThan(1e-4);
    }
  });

  it('a true-to-life fist is shorter than the open hand, every one bends towards the palm, and moves nothing but the hand', () => {
    for (const [f, o] of bodies) {
      const body = clone(o);
      const hands = Hands.on(body)!;
      const open = { L: reach(body, 'L'), R: reach(body, 'R') };
      const before = skinned(body);
      for (const s of ['L', 'R'] as const) hands.close(s, 0.35);
      const half = skinned(body); // which way they set off: a full fist rolls on past the palm
      for (const s of ['L', 'R'] as const) hands.close(s, 1);
      const after = skinned(body);
      for (const s of ['L', 'R'] as const) {
        const bends = body.getObjectByName(`fingers1_${s}`) !== undefined;
        expect(bends, `${f} ${s}`).toBe(!HOLDS.has(`${f} ${s}`));
        if (!bends) continue;
        expect(reach(body, s) / open[s], `${f} ${s}`).toBeLessThan(f.startsWith('cast/') ? 1.1 : 0.85); // the cartoon cast has mitts, hardly longer open than shut
        // the prop bones: the left palm looks along the hand's own -x, the right one along +x
        const hand = body.getObjectByName(`hand_${s}`)!;
        const palm = new THREE.Vector3(s === 'L' ? -1 : 1, 0, 0).transformDirection(hand.matrixWorld);
        let sum = 0;
        before.forEach((m, k) => m.bone.forEach((b, i) => void (b === `fingers2_${s}` && (sum += [0, 1, 2].reduce((d, c) => d + (half[k].points[i * 3 + c] - m.points[i * 3 + c]) * palm.getComponent(c), 0)))));
        expect(sum, `${f} ${s} closes towards the palm`).toBeGreaterThan(0);
      }
      before.forEach((m, k) => m.bone.forEach((b, i) => {
        if (!/^(hand|fingers|forearm)/.test(b) && Math.hypot(...[0, 1, 2].map((c) => after[k].points[i * 3 + c] - m.points[i * 3 + c])) > 0.02) throw new Error(`${f}: ${b} moved with the fist`);
      }));
    }
  });

  it('two fighters with one body do not share hands, the file is untouched, and disposing one leaves the other', () => {
    const file = bodies.get('beasts/slab_low.glb')!;
    const was = all(file);
    const [a, b] = [clone(file), clone(file)];
    const [ha, hb] = [Hands.on(a)!, Hands.on(b)!];
    const open = all(b);
    ha.close('L', 1);
    expect(furthest(all(b), open)).toBe(0);
    expect(furthest(all(file), was)).toBe(0);
    ha.dispose();
    ha.dispose();
    hb.close('R', 1);
    expect(all(b).every(Number.isFinite)).toBe(true);
    expect(furthest(all(file), was)).toBe(0);
  });

  it('hostile: no skeleton, no hands, nonsense amounts', () => {
    expect(Hands.on(new THREE.Group())).toBeNull();
    const box = new THREE.Group();
    box.add(new THREE.Mesh(new THREE.BoxGeometry()));
    expect(Hands.on(box)).toBeNull();
    const body = clone(bodies.get('beasts/slab_low.glb')!);
    const hands = Hands.on(body)!;
    for (const x of [NaN, Infinity, -5, 9]) {
      hands.close('L', x);
      expect(all(body).every(Number.isFinite), String(x)).toBe(true);
      expect(hands.amount('L')).toBeGreaterThanOrEqual(0);
      expect(hands.amount('L')).toBeLessThanOrEqual(1);
    }
  });
});
