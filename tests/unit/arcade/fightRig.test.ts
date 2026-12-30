/**
 * Fight poses on the REAL character files. Proves: every body the game ships takes the poses, arms and legs reach where
 * the pose says, nothing is left behind in the skeleton afterwards, and a knocked-out body lies on the floor.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { createFight, step } from '../../../src/arcade/engine';
import { BTN, BTN_MASK } from '../../../src/arcade/moves';
import { createArcadeStage, sizeFor } from '../../../src/render/arcade/arcadeStage';
import { Gore, impact, woundGeometry, woundMaterial, Wounds } from '../../../src/render/arcade/gore';
import { FightRig, reach } from '../../../src/render/arcade/fightRig';
import { fighterPose, mirrorPose, mix, POSE_SIZE, STANCE } from '../../../src/render/arcade/poses';

const DIR = path.resolve(__dirname, '../../../public/assets/models/characters');
const FILES = ['zombie.glb', ...['cast', 'premium'].flatMap((d) => readdirSync(path.join(DIR, d)).filter((f) => f.endsWith('.glb')).map((f) => `${d}/${f}`))];

/** The skeleton only: pictures cannot be decoded in Node and do not matter here. */
async function load(file: string): Promise<THREE.Object3D> {
  const raw = readFileSync(path.join(DIR, file));
  const len = raw.readUInt32LE(12);
  const json = JSON.parse(raw.subarray(20, 20 + len).toString('utf8'));
  for (const k of ['textures', 'images', 'samplers', 'materials']) delete json[k];
  for (const m of json.meshes ?? []) for (const p of m.primitives) delete p.material;
  for (const k of ['extensionsUsed', 'extensionsRequired']) json[k] = (json[k] ?? []).filter((x: string) => !/texture|webp|materials/i.test(x));
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4) text += ' ';
  const head = Buffer.alloc(20);
  const body = raw.subarray(20 + len);
  raw.copy(head, 0, 0, 20);
  head.writeUInt32LE(20 + Buffer.byteLength(text) + body.length, 8);
  head.writeUInt32LE(Buffer.byteLength(text), 12);
  const all = Buffer.concat([head, Buffer.from(text), body]);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer, '');
  gltf.scene.updateWorldMatrix(true, true);
  return gltf.scene;
}
const bodies = new Map<string, THREE.Object3D>();
beforeAll(async () => {
  for (const [f, o] of await Promise.all(FILES.map(async (f) => [f, await load(f)] as const))) bodies.set(f, o);
}, 60_000);

const at = (o: THREE.Object3D, n: string) => {
  o.updateWorldMatrix(true, true);
  return o.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
};
const snapshot = (o: THREE.Object3D) => {
  const out: number[] = [];
  o.traverse((n) => out.push(...n.position.toArray(), ...n.quaternion.toArray(), ...n.scale.toArray()));
  return out;
};

describe('two-bone reach', () => {
  it('ends on the target when it can, at full stretch when it cannot, with exact bone lengths', () => {
    const [mid, end] = [new THREE.Vector3(), new THREE.Vector3()];
    const from = new THREE.Vector3(0.1, 1, 0);
    const pole = new THREE.Vector3(0, -1, 0);
    for (const to of [[0.4, 1.1, 0.2], [0.1, 1, 0], [5, 5, 5], [0.1, 0.5, 0], [0.1, 1.5, 0]].map((v) => new THREE.Vector3(...(v as [number, number, number])))) {
      reach(from, to, 0.3, 0.25, pole, mid, end);
      expect(from.distanceTo(mid)).toBeCloseTo(0.3, 5);
      expect(mid.distanceTo(end)).toBeCloseTo(0.25, 5);
      const d = from.distanceTo(to);
      if (d < 0.548 && d > 0.052) expect(end.distanceTo(to)).toBeLessThan(1e-5);
    }
  });
});

describe('fight poses on every shipped body', () => {
  it('finds the skeleton in all of them, and in nothing else', () => {
    expect(FILES.length).toBeGreaterThan(30);
    for (const f of FILES) {
      const r = FightRig.on(bodies.get(f)!);
      expect(r, f).not.toBeNull();
      expect(r!.legLength, f).toBeGreaterThan(0.2);
      const k = sizeFor(r!.stature);
      expect(k, f).toBeGreaterThan(0.69);
      expect(k, f).toBeLessThan(1.46);
    }
    expect(FightRig.on(new THREE.Group())).toBeNull();
    for (const v of [NaN, 0, -1, Infinity]) expect(sizeFor(v)).toBe(1);
  });

  it('stance: feet on the floor and apart, hands up in front', () => {
    for (const f of FILES) {
      const o = bodies.get(f)!;
      const r = FightRig.on(o)!;
      r.apply(STANCE);
      const [l, rt, hand, chest] = ['foot_L', 'foot_R', 'hand_L', 'chest'].map((n) => at(o, n));
      expect(l.y, `${f} left foot`).toBeLessThan(0.3);
      expect(rt.y, `${f} right foot`).toBeLessThan(0.35);
      expect(l.z - rt.z, f).toBeGreaterThan(0.12);
      expect(hand.z - chest.z, f).toBeGreaterThan(0.1);
      r.restore();
    }
  });

  it('restore leaves the skeleton exactly as it was, however often poses are applied', () => {
    for (const f of FILES) {
      const o = bodies.get(f)!;
      // as a clip would leave them: somewhere no fight pose puts them
      for (const n of ['pelvis', 'root']) o.getObjectByName(n)!.position.addScalar(0.0371);
      const before = snapshot(o);
      const r = FightRig.on(o)!;
      for (const w of [1, 0.4, 1]) r.apply(STANCE, w);
      expect(snapshot(o), f).not.toEqual(before);
      r.restore();
      r.restore();
      expect(snapshot(o), f).toEqual(before);
      r.apply(new Float32Array(POSE_SIZE).fill(NaN));
      r.apply(new Float32Array(3));
      expect(snapshot(o), f).toEqual(before);
    }
  });

  it('a whole fight of random buttons gives only finite poses, and a beaten fighter ends lying on the floor', () => {
    const s = createFight();
    const o = bodies.get('cast/crimson.glb')!;
    const r = FightRig.on(o)!;
    const drawn = Float32Array.from(STANCE);
    const target = new Float32Array(POSE_SIZE);
    const acts = new Set<string>();
    let x = 7;
    let b = [0, 0];
    for (let i = 0; i < 12_000 && s.phase !== 'matchEnd'; i++) {
      if (i % 9 === 0) b = [0, 1].map(() => ((x = (x * 48271) % 2147483647), x & (x >> 11) & BTN_MASK));
      step(s, b[0], b[1] | (s.frame % 50 < 3 ? BTN.heavy : 0));
      for (const m of s.fighters) {
        acts.add(m.act);
        const { blend } = fighterPose(m, { time: i / 60, hurt: 'head', life: 1 }, target);
        expect(target.every(Number.isFinite), m.act).toBe(true);
        expect(blend).toBeGreaterThan(0);
        if (m.facing === -1) mirrorPose(target);
        for (let j = 0; j < POSE_SIZE; j++) drawn[j] += (target[j] - drawn[j]) * 0.5;
      }
    }
    for (const a of ['free', 'attack', 'hitstun', 'blockstun', 'down', 'getUp', 'ko', 'win']) expect(acts, a).toContain(a);
    const f = { ...s.fighters[0], act: 'ko' as const, y: 0, vy: 0, t: 90, facing: 1 as const };
    fighterPose(f, { time: 1, hurt: 'head', life: 1 }, target);
    r.apply(target);
    expect(at(o, 'head').y).toBeLessThan(0.6);
    expect(at(o, 'pelvis').y).toBeLessThan(0.45);
    expect(at(o, 'pelvis').y).toBeGreaterThan(0.05);
    r.restore();
  });

  it('mirroring twice is the same pose, and mixing ends where it should', () => {
    const p = Float32Array.from(STANCE);
    mirrorPose(p);
    expect(Array.from(p)).not.toEqual(Array.from(STANCE));
    mirrorPose(p);
    expect(Array.from(p)).toEqual(Array.from(STANCE));
    const out = new Float32Array(POSE_SIZE);
    mix(STANCE, p, 1, out);
    expect(Array.from(out)).toEqual(Array.from(p));
  });
});

describe('blood', () => {
  it('marks every shipped body more the more it is hurt, on its skin, and leaves nothing behind', () => {
    const [g, m] = [woundGeometry(), woundMaterial()];
    for (const f of FILES) {
      const o = bodies.get(f)!;
      const r = FightRig.on(o)!;
      const nodes = (): number => { let n = 0; o.traverse(() => n++); return n; };
      const before = nodes();
      const shown = (): number => { let n = 0; o.traverse((x) => { if ((x as THREE.Mesh).geometry === g && x.visible) n++; }); return n; };
      const w = new Wounds(o, (n) => r.joint(n), r.armLength, g, m);
      w.set(1);
      expect(w.count, f).toBe(0);
      w.set(0.5);
      const half = w.count;
      w.set(0.05);
      expect(half, f).toBeGreaterThan(0);
      expect(w.count, f).toBeGreaterThan(half);
      expect(shown(), f).toBe(w.count);
      w.remove();
      expect(nodes(), f).toBe(before);
    }
  });

  it('drops and stains stay inside their fixed pools, land only on the ring, and a new match starts clean', () => {
    const gore = new Gore(1, true);
    for (let i = 0; i < 300; i++) {
      if (i % 25 === 0) gore.spray(i % 75 === 0 ? 0 : i % 2 ? 4.3 : -4.3, 1.2, i % 2 ? 1 : -1, 1); // hits: some over the edge, some in the middle
      if (i % 60 === 0) gore.burst(0, 1);
      if (i % 50 === 0) gore.pool(9, 0.6);
      gore.update(1 / 60, 1.7);
      const { drops, stains } = gore.count();
      expect(drops).toBeLessThanOrEqual(520);
      expect(stains).toBeLessThan(170);
    }
    const stains = gore.group.children[1] as THREE.InstancedMesh;
    const at = new THREE.Matrix4();
    let seen = 0;
    for (let i = 0; i < stains.count; i++) {
      stains.getMatrixAt(i, at);
      if (at.getMaxScaleOnAxis() < 1e-6) continue;
      seen++;
      expect(Math.abs(at.elements[12])).toBeLessThan(4.46);
      expect(Number.isFinite(at.elements[14])).toBe(true);
    }
    expect(seen).toBeGreaterThan(50);
    gore.clear();
    gore.update(1 / 60, 1.7);
    expect(gore.count()).toEqual({ drops: 0, stains: 0 });
    gore.dispose();
  });

  it('extreme violence hits harder and bleeds more on every kind of blow, and off is exactly the normal look', () => {
    for (const kind of ['light', 'heavy', 'super'] as const) {
      const [a, b] = [impact(kind, 3, false), impact(kind, 3, true)];
      for (const k of ['shake', 'jolt', 'spray'] as const) expect(b[k], `${kind} ${k}`).toBeGreaterThan(a[k] * 1.5);
      expect(b.punch).toBeGreaterThanOrEqual(a.punch);
      expect(b.punch).toBeLessThanOrEqual(1);
      expect(a.lens).toBe(0);
    }
    const most = (extreme: boolean): number => {
      const gore = new Gore(1, true);
      gore.setExtreme(extreme);
      gore.burst(0, 1);
      gore.update(1 / 60, 1.7);
      const n = gore.count().drops;
      gore.dispose();
      return n;
    };
    expect(most(false)).toBe(260);
    expect(most(true)).toBe(620);
  });

  it('turning extreme violence off in a fight takes the extra blood away for good', () => {
    const gore = new Gore(1, true);
    const [drops, stains] = gore.group.children as THREE.InstancedMesh[];
    gore.setExtreme(true);
    let floor = 0;
    for (let i = 0; i <= 480; i++) {
      if (i % 80 === 0) gore.burst(0, 1); // time to land in between: the floor fills up
      gore.update(1 / 60, 1.7);
      floor = Math.max(floor, gore.count().stains);
    }
    gore.burst(0, 1); // and the air is full when the switch goes off
    gore.update(1 / 60, 1.7);
    expect(floor).toBeGreaterThan(300);
    expect(gore.count().drops).toBeGreaterThan(1000);
    gore.setExtreme(false);
    expect([drops.count, stains.count]).toEqual([520, 170]);
    gore.update(1 / 60, 1.7);
    expect(gore.count().drops).toBeLessThanOrEqual(520);
    expect(gore.count().stains).toBeLessThan(170);
    gore.setExtreme(true); // on again: nothing old comes back in the places only the larger pools have
    gore.update(1 / 60, 1.7);
    expect(gore.count().drops).toBeLessThanOrEqual(520);
    const at = new THREE.Matrix4();
    for (const [mesh, from] of [[drops, 520], [stains, 170]] as const) {
      for (let i = from; i < mesh.count; i++) {
        mesh.getMatrixAt(i, at);
        expect(Math.hypot(at.elements[0], at.elements[1], at.elements[2])).toBe(0);
      }
    }
    gore.dispose();
  });

  it('in the ring the two choices stand alone: extreme violence without blood shows none, and neither touches the fight', () => {
    const look = (blood: boolean, extreme: boolean): { drops: number; fight: string } => {
      const never = { create: () => { throw new Error('no bodies here'); }, ready: new Promise(() => undefined) };
      const stage = createArcadeStage({} as HTMLCanvasElement, { characters: never as never, models: null, warn: { warn: () => undefined } as never, quality: { level: 'medium', shadows: false, environment: false } as never, pixelRatio: 1, reduceMotion: false });
      stage.setBlood(blood);
      stage.setExtreme(extreme);
      const s = createFight();
      const before = s.fighters.map(({ x, y }) => ({ x, y })) as [{ x: number; y: number }, { x: number; y: number }];
      let drops = 0;
      for (let i = 0; i < 260; i++) {
        if (i === 185) [s.fighters[0].x, s.fighters[1].x] = [-350, 350];
        const events = step(s, i > 190 && i % 9 < 2 ? BTN.punch : 0, 0);
        stage.frame({ state: s, before, alpha: 1, events }, 1 / 60);
        drops = Math.max(drops, stage.stats().drops);
      }
      stage.dispose();
      return { drops, fight: JSON.stringify(s) };
    };
    const [none, only, blood, both] = [look(false, false), look(false, true), look(true, false), look(true, true)];
    expect([none.drops, only.drops]).toEqual([0, 0]);
    expect(blood.drops).toBeGreaterThan(20);
    expect(both.drops).toBeGreaterThan(blood.drops * 1.5);
    expect(new Set([none, only, blood, both].map((x) => x.fight)).size).toBe(1);
    expect(JSON.parse(none.fight).fighters[1].health).toBeLessThan(1000);
  });

  it('no lens splash under Reduce motion', () => {
    const splashes = (lens: boolean): number => {
      const gore = new Gore(1, lens);
      gore.burst(0, 1);
      gore.splash(4);
      gore.update(1 / 60, 1.7);
      const at = new THREE.Matrix4();
      let n = 0;
      for (let i = 0; i < gore.lens.count; i++) {
        gore.lens.getMatrixAt(i, at);
        if (Math.hypot(at.elements[0], at.elements[1]) > 1e-6) n++; // width on the glass; depth is always 1
      }
      gore.dispose();
      return n;
    };
    expect(splashes(true)).toBe(26);
    expect(splashes(false)).toBe(0);
  });
});
