/**
 * Bodies with a face that moves (tools/blender/cast/premium/add_face.py; W-206), on the published files and the shipped rig.
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import { FACE_MORPHS, LID_ARC_MORPH } from '../../../src/render/characters/names';
import type { AnimState, Expression } from '../../../src/shared/appearance';
import type { BodyId } from '../../../src/shared/cast';
import { disposeRigs, rigFor } from '../../../tools/clip-audit/rigs';

const FACED: BodyId[] = ['walker', 'boss', 'ringmaster', 'tourist', 'gamer', 'streamer'];
const SHAPES = [...FACE_MORPHS, LID_ARC_MORPH];
const CASES = FACED.flatMap((body) => (['high', 'low'] as const).map((detail) => ({ body, detail })));

async function open(body: BodyId, detail: 'high' | 'low') {
  const { rig } = await rigFor({ body, height: 0.5, detail });
  let mesh: THREE.SkinnedMesh | null = null;
  rig.root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh ??= o as THREE.SkinnedMesh; });
  const m = mesh! as THREE.SkinnedMesh;
  const w = (n: string): number => m.morphTargetInfluences?.[m.morphTargetDictionary?.[n] ?? -1] ?? 0;
  const run = (s: number, dt = 1 / 30, each?: () => void): void => { for (let t = 0; t < s; t += dt) { rig.update(dt); each?.(); } };
  const show = (anim: AnimState, expr: Expression = 'neutral', talk = false): void => { rig.setAnim(anim); rig.setExpression(expr); rig.setTalking(talk); };
  return { rig, m, w, run, show };
}

/** Vertices the lids added: everything after the body's own. */
const own = (m: THREE.Mesh): number => (m.userData.face as { vertices: number }).vertices;
const morph = (m: THREE.Mesh, n: string): THREE.BufferAttribute => m.geometry.morphAttributes.position![m.morphTargetDictionary![n]] as THREE.BufferAttribute;
const at = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(a, i);

afterAll(disposeRigs);

describe.each(CASES)('living face: $body, $detail', ({ body, detail }) => {
  it('has every face the game asks for, drawn in one go, and only the head moves', async () => {
    const { m, rig } = await open(body, detail);
    expect(Object.keys(m.morphTargetDictionary!)).toEqual(SHAPES);
    const pos = m.geometry.attributes.position;
    rig.root.updateMatrixWorld(true);
    // the head's joint sits at the top of the neck, some 6 to 16 cm above the lowest place of a jaw
    const head = m.skeleton.bones.findIndex((b) => b.name === 'head');
    const chin = new THREE.Vector3().setFromMatrixPosition(m.skeleton.boneInverses[head].clone().invert()).y - 0.17;
    for (const n of FACE_MORPHS) {
      const d = morph(m, n);
      let far = 0, moved = 0, low = Infinity;
      for (let i = 0; i < own(m); i++) {
        const l = at(d, i).length();
        far = Math.max(far, l);
        if (l > 5e-4) { moved++; low = Math.min(low, pos.getY(i)); }
      }
      if (n !== 'blink') expect(far, `${n} is to be seen`).toBeGreaterThan(n === 'sleepy' ? 0.003 : 0.004); // a sleepy face is mostly its lids
      expect(far, `${n} tears nothing`).toBeLessThan(0.05);
      expect(low, `${n} stays on the head`).toBeGreaterThan(chin);
      expect(moved / own(m), n).toBeLessThan(0.3);
    }
  });

  it('points that share a place move together: no shape opens a seam', async () => {
    const { m } = await open(body, detail);
    const pos = m.geometry.attributes.position;
    const first = new Map<string, number>();
    let worst = 0;
    for (let i = 0; i < own(m); i++) {
      const k = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => v.toFixed(6)).join();
      const j = first.get(k);
      if (j === undefined) { first.set(k, i); continue; }
      for (const n of FACE_MORPHS) worst = Math.max(worst, at(morph(m, n), i).distanceTo(at(morph(m, n), j)));
    }
    expect(first.size).toBeLessThan(own(m)); // there are seams
    expect(worst).toBeLessThan(1e-4);
  });

  it('a lid follows the eyeball all the way; without the bulge it would cut through it', async () => {
    const { m } = await open(body, detail);
    const pos = m.geometry.attributes.position, n0 = own(m), count = pos.count - n0;
    expect(count % 4).toBe(0);
    const shut = morph(m, 'blink'), arc = morph(m, LID_ARC_MORPH);
    let worst = 0, bare = 0;
    for (let e = 0; e < 2; e++) { // two shells per eye share one centre: found from the shut lids
      const ids = Array.from({ length: count / 2 }, (_, k) => n0 + e * (count / 2) + k);
      const shape = (i: number, c: number, bulge: number): THREE.Vector3 => at(pos, i).addScaledVector(at(shut, i), c).addScaledVector(at(arc, i), bulge * 4 * c * (1 - c));
      const mid = ids.filter((i) => Math.abs(at(morph(m, 'blink'), i).length()) > 0.01);
      expect(mid.length).toBeGreaterThan(ids.length / 2);
      // the turn is about the left-right axis, so each vertex keeps its distance from that axis
      const hub = new THREE.Vector3();
      const A = new THREE.Matrix3(), b = new THREE.Vector3(), M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (const i of mid) for (const [p, q] of [[shape(i, 0, 1), shape(i, 1, 1)], [shape(i, 0, 1), shape(i, 0.5, 1)]] as const) {
        const d = q.clone().sub(p), k = (q.lengthSq() - p.lengthSq()) / 2;
        d.x = 0; const kk = k - (q.x ** 2 - p.x ** 2) / 2;
        const v = [0, d.y, d.z];
        for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) M[r * 3 + s] += v[r] * v[s];
        b.add(new THREE.Vector3(0, d.y * kk, d.z * kk));
      }
      M[0] = 1; A.set(M[0], M[1], M[2], M[3], M[4], M[5], M[6], M[7], M[8]);
      hub.copy(b.applyMatrix3(A.invert()));
      const off = (v: THREE.Vector3): number => Math.hypot(v.y - hub.y, v.z - hub.z);
      for (const i of mid) for (const c of [0.25, 0.5, 0.75]) {
        const r = off(shape(i, 0, 1));
        worst = Math.max(worst, Math.abs(off(shape(i, c, 1)) - r) / r);
        bare = Math.max(bare, Math.abs(off(shape(i, c, 0)) - r) / r);
      }
    }
    expect(worst).toBeLessThan(0.02);
    expect(bare).toBeGreaterThan(0.05); // control
  });

  it('an eye and its lids hang on the same bones in the same shares: a tilted head does not pull the ball from under them', async () => {
    const { m } = await open(body, detail);
    const g = m.geometry.attributes, n0 = own(m), count = g.position.count - n0;
    const eyes = Object.values((JSON.parse(readFileSync(`tools/blender/cast/premium/faces/${body}.json`, 'utf8')) as { eyes: Record<string, { at: [number, number] }> }).eyes);
    const shares = (i: number): string => {
      const of = new Map<string, number>();
      for (let k = 0; k < 4; k++) if (g.skinWeight.getComponent(i, k) > 0) of.set(m.skeleton.bones[g.skinIndex.getComponent(i, k)].name, g.skinWeight.getComponent(i, k));
      return [...of].sort().map(([b, w]) => `${b} ${w.toFixed(3)}`).join();
    };
    for (let e = 0; e < 2; e++) {
      const ids = Array.from({ length: count / 2 }, (_, k) => n0 + e * (count / 2) + k);
      expect(new Set(ids.map(shares)).size).toBe(1);
      // the eye itself: the point of the body's skin in front that is nearest to where the settings say the eye is
      const [x, y] = eyes[e].at;
      let [best, eye] = [Infinity, 0];
      for (let i = 0; i < n0; i++) { const d = Math.hypot(g.position.getX(i) - x, g.position.getY(i) - y); if (g.position.getZ(i) > 0.03 && d < best) [best, eye] = [d, i]; }
      const head = (i: number): number => Number(/head ([\d.]+)/.exec(shares(i))?.[1] ?? 0);
      expect(Math.abs(head(eye) - head(ids[0])), `${shares(eye)} | ${shares(ids[0])}`).toBeLessThan(0.02);
    }
  });

  it('blinks by itself, sleeps with shut eyes, and opens them again', async () => {
    const { w, run, show } = await open(body, detail);
    show('idle'); run(3);
    let peak = 0, openFrames = 0, frames = 0;
    run(8, 1 / 60, () => { const c = w('blink'); peak = Math.max(peak, c); frames++; if (c < 0.05) openFrames++; expect(w(LID_ARC_MORPH)).toBeCloseTo(4 * c * (1 - c), 5); });
    expect(peak).toBeGreaterThan(0.8);
    expect(openFrames / frames).toBeGreaterThan(0.85);
    show('sleep'); run(3);
    expect(w('blink')).toBeGreaterThan(0.97);
    show('idle'); run(3);
    let least = 1; run(0.5, 1 / 60, () => { least = Math.min(least, w('blink')); });
    expect(least).toBeLessThan(0.05);
  });

  it('shows the mood it is told, and moves its mouth only while it talks', async () => {
    const { w, run, show } = await open(body, detail);
    for (const e of ['happy', 'sad', 'angry', 'shocked'] as const) {
      show('idle', e); run(2);
      expect(w(e), e).toBeGreaterThan(0.95);
      for (const other of FACE_MORPHS) if (other !== e && other !== 'blink') expect(w(other), `${other} while ${e}`).toBeLessThan(0.05);
    }
    show('idle', 'neutral', true);
    const mouth: number[] = [];
    run(2, 1 / 30, () => mouth.push(w('talk')));
    expect(Math.max(...mouth) - Math.min(...mouth.slice(20))).toBeGreaterThan(0.3);
    show('idle'); run(1);
    expect(w('talk')).toBeLessThan(0.02);
  });
});

it('a body without face shapes is as it was: nothing to move, and it nods when it talks', async () => {
  const { rig, m, run, show } = await open('granny', 'low');
  expect(m.morphTargetInfluences ?? []).toHaveLength(0);
  show('idle', 'happy', true);
  expect(() => run(1)).not.toThrow();
  expect((rig.impl as unknown as { talkAngle: number }).talkAngle).toBe(0.06);
});

// The Tourist and the Streamer are sculpted with a broad grin. A reviewer saw it in every mood: the corners of the mouth have to come down.
describe.each(CASES.filter((c) => c.body === 'tourist' || c.body === 'streamer'))('a grin gives way: $body, $detail', ({ body, detail }) => {
  it('sad and angry bring the corners of the mouth down; before, angry pulled the grin up', async () => {
    const { m } = await open(body, detail);
    const cfg = JSON.parse(readFileSync(`tools/blender/cast/premium/faces/${body}.json`, 'utf8')) as { landmarks: number[][] };
    const pos = m.geometry.attributes.position;
    // around both corners (48 and 54 of the usual 68 face points): the light body has about one vertex a centimetre
    const near: number[] = [];
    for (let i = 0; i < own(m); i++) {
      const p = at(pos, i);
      if (p.z > 0.03 && [48, 54].some((k) => Math.hypot(p.x - cfg.landmarks[k][0], p.y - cfg.landmarks[k][1]) < 0.012)) near.push(i);
    }
    expect(near.length).toBeGreaterThan(1);
    const drop = (n: string): number => -near.reduce((sum, i) => sum + at(morph(m, n), i).y, 0) / near.length;
    expect(drop('sad'), 'sad').toBeGreaterThan(0.004);
    expect(drop('angry'), 'angry').toBeGreaterThan(0.0005);
  });
});
