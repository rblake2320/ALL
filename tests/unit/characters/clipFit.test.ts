/**
 * Movements fitted to the body that performs them (src/render/characters/clipFit.ts), measured on the real skin of the
 * real models: every vertex is moved by the bones a clip poses, by three.js, not by the fitter's own arithmetic. Each
 * rule has its control: the same movement without the fitter breaks it.
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { filterTriangles, type ClosestHit } from '../../../tools/clip-audit/geometry';
import { assetPath, extractMeshes, loadGlb, parseGlb, readJson } from '../../../tools/clip-audit/assets';
import { insideDepth, makeSolid, penetration } from '../../../tools/clip-audit/detect';
import { boneOf, SEL } from '../../../tools/clip-audit/audit';
import { prepareTemplate } from '../../../src/render/characters';
import { CarryLibrary } from '../../../src/render/characters/carry';
import { fitAhead, parseCastManifest, parsePremiumManifest, prepareCastTemplate, type CastTemplate } from '../../../src/render/characters/cast';
import { fitClip, measureFitBody, Posed, reader, roomToCarry, WORK_CLIPS } from '../../../src/render/characters/clipFit';
import { mirrorClip } from '../../../src/render/characters/clips';
import { BODY_NODES } from '../../../src/render/characters/names';
import { ONE_SHOT_ANIMS, seatContactHeight } from '../../../src/render/characters/plan';
import { ownClip, type RigTemplate } from '../../../src/render/characters/rig';
import type { AnyAnimState } from '../../../src/shared/appearance';
import type { CastBodyId } from '../../../src/shared/cast';
import { ownBodyId } from '../../../src/shared/ownBodies';
import { isPremiumBodyId } from '../../../src/shared/premiumBodies';
import { makeCharacter } from '../../lib/makeCharacter.mjs';
import { convert } from '../own-characters/support';
import { loadGltf } from './helpers';

type Clip = THREE.AnimationClip;
interface Body {
  scene: THREE.Object3D;
  /** The clip as the game plays it, and as it would without the fitter. */
  fitted(name: AnyAnimState): Clip;
  plain(name: AnyAnimState): Clip;
}
let classic: RigTemplate;
let names: AnyAnimState[];
const bodies = new Map<string, Body>();

/** Uploads are the hard cases: a head as wide as the shoulders, arms half as long. */
const OWN: Record<string, object> = { 'own: big head, short arms': { head: 2, arms: 0.55 }, 'own: long arms': { arms: 1.25 } };
const BODIES = ['classic', 'walker', 'granny', 'sexton', 'lowside', ...Object.keys(OWN)];

async function body(name: string): Promise<Body> {
  const have = bodies.get(name);
  if (have) return have;
  let made: Body;
  if (name === 'classic') made = { scene: bare(), fitted: (n) => ownClip(classic, n)!, plain: (n) => classic.clips.get(n)! };
  else {
    const own = OWN[name];
    const id = (own ? ownBodyId('cd'.repeat(32)) : name) as CastBodyId;
    const entry = own ? parseCastManifest({}).get('walker')! : (isPremiumBodyId(id) ? parsePremiumManifest(readJson('manifest.premium.json'), 'low') : parseCastManifest(readJson('manifest.cast.json'))).get(id)!;
    const gltf = own ? await parseGlb((await convert(makeCharacter({ picture: false, ...own }))).glb) : await loadGlb(entry.file);
    const with_ = (c: RigTemplate): CastTemplate => prepareCastTemplate(id, gltf, own ? { ...entry, id } : entry, c);
    // an animator's body that cannot be measured: every movement is copied joint for joint, as it was before the fitter
    const [tpl, old] = [with_(classic), with_({ ...classic, scene: new THREE.Group() })];
    made = { scene: tpl.scene, fitted: (n) => tpl.clip(n)!, plain: (n) => old.clip(n)! };
  }
  bodies.set(name, made);
  return made;
}

/** The starter zombie without its wardrobe: the file holds every outfit and hat at once. */
function bare(): THREE.Object3D {
  const scene = clone(classic.scene);
  const others: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !(BODY_NODES as readonly string[]).includes(o.name)) others.push(o);
  });
  for (const o of others) o.removeFromParent();
  return scene;
}

/** The skin of a body at a moment of a clip. */
function skin(scene: THREE.Object3D, clip: Clip, t: number): ReturnType<typeof extractMeshes> {
  const mixer = new THREE.AnimationMixer(scene);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  mixer.setTime(t);
  scene.updateMatrixWorld(true);
  const m = extractMeshes(scene);
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  return m;
}
/** Height of the lowest skin of every bone's part (mm). */
function lows(m: ReturnType<typeof extractMeshes>): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < m.pos.length / 3; i++) {
    const l = boneOf(m.labels[m.vLabel[i]] ?? '');
    out[l] = Math.min(out[l] ?? Infinity, m.pos[i * 3 + 1] * 1000);
  }
  return out;
}
const at = (clip: Clip, n: number): number[] => Array.from({ length: n }, (_, k) => (clip.duration * k) / (n - 1));
const seated = (n: AnyAnimState): boolean => seatContactHeight(n) > 0;

beforeAll(async () => {
  classic = prepareTemplate(await loadGltf(true), new CarryLibrary());
  names = [...classic.clips.keys()] as AnyAnimState[];
  expect(names.length).toBeGreaterThan(40);
});
afterAll(() => bodies.clear());

describe.each(BODIES)('%s', (name) => {
  it('never goes through the floor, in any movement', async () => {
    const b = await body(name);
    const deep = (clip: (n: AnyAnimState) => Clip): [AnyAnimState, string, number][] =>
      names.map((n) => {
        const worst = Object.entries(at(clip(n), 9).map((t) => lows(skin(b.scene, clip(n), t))).reduce((a, x) => Object.fromEntries(Object.keys({ ...a, ...x }).map((k) => [k, Math.min(a[k] ?? Infinity, x[k] ?? Infinity)])))).sort((p, q) => p[1] - q[1])[0];
        return [n, worst[0], Math.round(worst[1])];
      });
    // a body lying down may press a centimetre into the mattress, a falling one is a blur for a tenth of a second, and a gown spreads on the bottom of the bath
    const most: Partial<Record<AnyAnimState, number>> = { collapse: -30, bath: -35 };
    // a head as wide as the shoulders is lifted as far as a pillow lifts one; the rest of it sinks in (8 cm of a head twice as big)
    const pillow = (n: AnyAnimState, part: string): boolean => part === 'head' && ['sleep', 'beEmbalmed', 'collapse'].includes(n);
    expect(deep(b.fitted).filter(([n, part, mm]) => mm < (pillow(n, part) && name.includes('big head') ? -90 : most[n] ?? -15))).toEqual([]);
    const without = deep(b.plain).filter(([, , mm]) => mm < -15);
    expect(without.length, JSON.stringify(without)).toBeGreaterThan(4);
  });

  it('has no joint that jumps from one key to the next', async () => {
    const b = await body(name);
    // in the shower the animator's own elbow flips, and steam hides the whole body there
    expect(names.filter((n) => n !== 'shower').flatMap((n) => jumps(classic.scene, classic.clips.get(n)!, b.scene, b.fitted(n)).map((j) => `${n} ${j}`))).toEqual([]);
  });

  it('sits on the seat, not in it and not above it, with its feet on the floor when they reach', async () => {
    const b = await body(name);
    for (const n of names.filter((x) => seated(x))) {
      const seat = seatContactHeight(n) * 1000;
      const over = (clip: Clip): number => {
        const m = skin(b.scene, clip, clip.duration / 2);
        let low = Infinity;
        for (let i = 0; i < m.pos.length / 3; i++) {
          if (!/^(pelvis|thigh_[LR])$/.test(boneOf(m.labels[m.vLabel[i]] ?? '')) || m.pos[i * 3 + 2] > 0.17 || m.pos[i * 3 + 2] < -0.05) continue;
          low = Math.min(low, m.pos[i * 3 + 1] * 1000);
        }
        return low - seat;
      };
      // coats and skirts hang lower than the body that sits: the light files of dressed bodies are only held to not hovering
      const got = over(b.fitted(n));
      expect(got, n).toBeLessThan(45);
      if (!/granny|sexton/.test(name)) expect(got, n).toBeGreaterThan(-30);
    }
  });

  it('keeps its hands and forearms out of its own head and trunk', async () => {
    const b = await body(name);
    const deep = (clip: Clip): number => Math.max(...at(clip, 7).map((t) => {
      const m = makeSolid(skin(b.scene, clip, t));
      const torso = makeSolid(filterTriangles(m.mesh, SEL.torsoHead));
      return penetration(m, torso, { aFilter: (l) => SEL.armL(l) || SEL.armR(l), oneWay: true }).maxDepthMm;
    }));
    const watched: AnyAnimState[] = ['cry', 'groan', 'cheer', 'laugh', 'flirt', 'angry', 'idle'];
    const [now, before] = [watched.map((n) => deep(b.fitted(n))), watched.map((n) => deep(b.plain(n)))];
    const sum = (v: number[]): number => v.reduce((x, y) => x + y, 0);
    expect(sum(now), `${watched.map((n, k) => `${n} ${before[k].toFixed(0)} -> ${now[k].toFixed(0)}`).join(', ')}`).toBeLessThan(0.45 * sum(before) + 20);
    // arms half as long as the head is wide cannot get round it
    expect(Math.max(...now)).toBeLessThan(name.includes('big head') ? 100 : 45);
  });

  it('ends a loop where it began, keeps its length, and has no broken number', async () => {
    const b = await body(name);
    for (const n of names) {
      const [a, c] = [classic.clips.get(n)!, b.fitted(n)];
      expect(c.duration, n).toBe(a.duration);
      expect(c.name, n).toBe(a.name);
      for (const t of c.tracks) {
        expect(b.scene.getObjectByName(t.name.slice(0, t.name.lastIndexOf('.'))), t.name).toBeTruthy();
        expect(t.values.every(Number.isFinite), `${n} ${t.name}`).toBe(true);
      }
      const loops = (clip: Clip): number => Math.max(...clip.tracks.map((t) => {
        const s = t.getValueSize();
        const [f, l] = [[...t.values.slice(0, s)], [...t.values.slice(-s)]];
        return s === 4 ? 1 - Math.abs(f.reduce((x, v, k) => x + v * l[k], 0)) : Math.max(...f.map((v, k) => Math.abs(v - l[k])));
      }));
      if (!ONE_SHOT_ANIMS.has(n) && loops(a) < 1e-6) expect(loops(c), n).toBeLessThan(1e-4);
    }
  });
});

/** Every place where a joint turns or moves unevenly, much more than in the animator's clip: a change of its step within one key (1/30 s). */
function jumps(sceneA: THREE.Object3D, a: Clip, sceneB: THREE.Object3D, b: Clip): string[] {
  const bones = ['pelvis', 'spine', 'chest', 'head', 'forearm_L', 'hand_L', 'forearm_R', 'hand_R', 'shin_L', 'foot_L', 'shin_R', 'foot_R'];
  const keys = Math.round(a.duration * 30);
  const path = (scene: THREE.Object3D, clip: Clip): { q: THREE.Quaternion; p: THREE.Vector3 }[][] => {
    const mixer = new THREE.AnimationMixer(scene);
    mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play().clampWhenFinished = true;
    const at_ = bones.map((n) => scene.getObjectByName(n)!);
    const out = Array.from({ length: keys + 1 }, (_, k) => {
      mixer.setTime(Math.min((a.duration * k) / keys, a.duration - 1e-6));
      scene.updateMatrixWorld(true);
      return at_.map((o) => ({ q: o.getWorldQuaternion(new THREE.Quaternion()), p: o.getWorldPosition(new THREE.Vector3()) }));
    });
    mixer.stopAllAction();
    mixer.uncacheRoot(scene);
    return out;
  };
  const uneven = (s: ReturnType<typeof path>, i: number, k: number): [number, number] => {
    const step = (n: number): THREE.Quaternion => s[n][i].q.clone().invert().multiply(s[n + 1][i].q);
    const move = (n: number): THREE.Vector3 => s[n + 1][i].p.clone().sub(s[n][i].p);
    return [(step(k - 1).angleTo(step(k)) * 180) / Math.PI, move(k).sub(move(k - 1)).length() * 1000];
  };
  const [pa, pb] = [path(sceneA, a), path(sceneB, b)];
  const out: string[] = [];
  for (let i = 0; i < bones.length; i++) for (let k = 1; k < keys; k++) {
    // a quick movement of the animator's may come a few keys earlier or later on another body
    const near = Array.from({ length: 13 }, (_, d) => k - 6 + d).filter((x) => x > 0 && x < keys).map((x) => uneven(pa, i, x));
    const [turnA, moveA] = [Math.max(...near.map((n) => n[0])), Math.max(...near.map((n) => n[1]))];
    const [turn, move] = uneven(pb, i, k);
    if (turn > 1.5 * turnA + 36) out.push(`${bones[i]} key ${k}: turn ${turnA.toFixed(0)} -> ${turn.toFixed(0)} deg`);
    if (move > 1.5 * moveA + 70) out.push(`${bones[i]} key ${k}: place ${moveA.toFixed(0)} -> ${move.toFixed(0)} mm`);
  }
  return out;
}

describe('the measure of jumps', () => {
  it('sees one key that is wrong by 40 degrees', () => {
    const clip = classic.clips.get('talk')!.clone();
    const t = clip.tracks.find((x) => x.name === 'upperarm_R.quaternion')!;
    const k = Math.floor(t.times.length / 2) * 4;
    new THREE.Quaternion().fromArray(t.values, k).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.7)).toArray(t.values, k);
    expect(jumps(classic.scene, classic.clips.get('talk')!, classic.scene, clip).length).toBeGreaterThan(0);
    expect(jumps(classic.scene, classic.clips.get('talk')!, classic.scene, classic.clips.get('talk')!)).toEqual([]);
  });
});

describe('working hands', () => {
  it('meet the counter, the desk and the plate where the animator put them, whatever the size of the body', async () => {
    // the hand that stays away from the head; its lowest skin is what lies on the counter
    const jobs: [AnyAnimState, 'hand_L' | 'hand_R'][] = [['washHands', 'hand_L'], ['washHands', 'hand_R'], ['stitch', 'hand_L'], ['embalm', 'hand_L'], ['sitComputer', 'hand_L'], ['sitComputer', 'hand_R'], ['sitEat', 'hand_L']];
    for (const name of ['walker', 'sexton', 'own: long arms']) {
      const b = await body(name);
      const off = (clip: (n: AnyAnimState) => Clip): number[] => jobs.map(([n, hand]) => lows(skin(b.scene, clip(n), 1))[hand] - lows(skin(classic.scene, classic.clips.get(n)!, 1))[hand]);
      const [now, before] = [off(b.fitted), off(b.plain)];
      // sitting at a plate, a long arm has its own lap in the way of the elbow
      for (const [k, mm] of now.entries()) if (!(name.includes('long arms') && jobs[k][0] === 'sitEat')) expect(Math.abs(mm), `${name} ${jobs[k]}: ${before[k].toFixed(0)} -> ${mm.toFixed(0)}`).toBeLessThan(jobs[k][0] === 'sitEat' ? 60 : 40); // under a plate the hand turns its palm up
      expect(Math.max(...before.map(Math.abs)), name).toBeGreaterThan(60);
    }
    for (const n of WORK_CLIPS) expect(classic.clips.has(n), n).toBe(true);
  });
});

describe('a wide body', () => {
  /** How deep joints are in the trunk (mm, 0 outside), the worst of a movement: both elbows. */
  const elbows = (b: Body, clip: Clip, joints = ['forearm_L', 'forearm_R']): number => Math.max(...at(clip, 5).map((t) => {
    const m = skin(b.scene, clip, t); // leaves the body as it is at that moment
    const trunk = makeSolid(filterTriangles(m, (l) => !/^(shoulder|upperarm|forearm|hand)_/.test(boneOf(l)))); // all but the arms, or it is too open to have an inside
    const mixer = new THREE.AnimationMixer(b.scene);
    mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play().clampWhenFinished = true;
    mixer.setTime(t);
    b.scene.updateMatrixWorld(true);
    const tips = joints.map((n) => {
      const { x, y, z } = b.scene.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
      const hit: ClosestHit = { d: 0, tri: -1, x: 0, y: 0, z: 0 };
      return insideDepth(trunk, x, y, z, hit) ? hit.d * 1000 : 0;
    });
    mixer.stopAllAction();
    mixer.uncacheRoot(b.scene);
    return Math.max(...tips);
  }));
  it('has its elbows beside its belly when it sits and stands, not in it', async () => {
    for (const name of ['lowside', 'boss', 'fisherman']) {
      const b = await body(name);
      for (const n of ['sit', 'sitTV', 'sitRead', 'sitTalk', 'idle', 'listen'] as AnyAnimState[]) expect(elbows(b, b.fitted(n)), `${name} ${n}`).toBeLessThan(12);
      expect(elbows(b, b.fitted('sit'), ['spine', 'chest']), 'the measure sees a joint that is inside').toBeGreaterThan(40);
    }
  });

  it('carries a plate beside its belly, not through it, and a slim one carries it as it always did', async () => {
    // the cast has the classic's own bone turns at rest: its carrying pose is theirs, before it is given room
    const raw = classic.carryPose;
    const deep = (b: Body, pose: Map<string, THREE.Quaternion>): number => {
      const clip = b.fitted('idle').clone();
      for (const n of ['upperarm_R', 'forearm_R', 'hand_R']) {
        clip.tracks = clip.tracks.filter((t) => t.name !== `${n}.quaternion`);
        clip.tracks.push(new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, [0], pose.get(n)!.toArray()));
      }
      const s = makeSolid(skin(b.scene, clip, 1));
      return penetration(s, makeSolid(filterTriangles(s.mesh, (l) => /^(pelvis|spine|chest)$/.test(boneOf(l)))), { aFilter: (l) => /^(forearm|hand)_R$/.test(boneOf(l)), oneWay: true }).maxDepthMm;
    };
    for (const name of ['boss', 'fisherman']) {
      const b = await body(name);
      const now = roomToCarry(raw, measureFitBody(b.scene)!, [b.fitted('idle'), b.fitted('walk')]);
      const [before, after] = [deep(b, raw), deep(b, now)];
      expect(after, `${name}: ${before.toFixed(0)} -> ${after.toFixed(0)}`).toBeLessThan(Math.max(8, 0.75 * before));
      // the palm is as level as it was
      const level = (m: Map<string, THREE.Quaternion>): number => new THREE.Vector3(0, 1, 0).applyQuaternion(['shoulder_R', 'upperarm_R', 'forearm_R', 'hand_R'].reduce((q, n) => q.multiply(n === 'shoulder_R' ? b.scene.getObjectByName(n)!.quaternion : m.get(n)!), b.scene.getObjectByName('chest')!.getWorldQuaternion(new THREE.Quaternion()))).y;
      expect(Math.abs(level(now) - level(raw)), name).toBeLessThan(0.05);
    }
    const slim = await body('granny');
    for (const [n, q] of roomToCarry(raw, measureFitBody(slim.scene)!, [slim.fitted('idle'), slim.fitted('walk')])) expect(q.angleTo(raw.get(n)!), n).toBeLessThan(1e-6);
  });
});

describe('a head bigger than the animator\'s', () => {
  it('lies on the same floor as the back: the neck lifts it, and the back stays down', async () => {
    for (const name of ['runner', 'clown', 'nurse']) {
      const b = await body(name);
      for (const n of ['sleep', 'beEmbalmed'] as AnyAnimState[]) {
        const [now, before] = [b.fitted(n), b.plain(n)].map((c) => lows(skin(b.scene, c, c.duration / 2)));
        const back = Math.min(now.spine, now.chest);
        expect(back, `${name} ${n}: the back`).toBeLessThan(20);
        expect(back, `${name} ${n}: the back`).toBeGreaterThan(-15);
        expect(now.head, `${name} ${n}: head ${before.head.toFixed(0)} -> ${now.head.toFixed(0)}`).toBeGreaterThan(-15);
        expect(now.head).toBeLessThan(15);
        expect(before.head, `${name} ${n}, without`).toBeLessThan(-40);
      }
    }
  });
  it('is lifted no further than a pillow lifts one, about 30 degrees: a veil or a ponytail sinks in, it does not make its owner sit up', async () => {
    for (const name of ['bride', 'jogger', 'own: big head, short arms']) {
      const b = await body(name);
      const fit = measureFitBody(b.scene)!;
      for (const n of ['sleep', 'beEmbalmed'] as AnyAnimState[]) {
        const [now, before] = [b.fitted(n), b.plain(n)].map((c) => {
          const p = new Posed(fit);
          reader(c, fit)(c.duration / 2, p);
          return { turn: p.turn[p.id('head')].clone(), low: lows(skin(b.scene, c, c.duration / 2)) };
        });
        const lifted = THREE.MathUtils.radToDeg(now.turn.angleTo(before.turn));
        expect(lifted, `${name} ${n}: degrees`).toBeGreaterThan(20);
        expect(lifted, `${name} ${n}: degrees`).toBeLessThan(32);
        expect(now.low.head, `${name} ${n}: how deep`).toBeGreaterThan(before.low.head + 80);
      }
    }
  });
  it('a head that was high enough is not moved', async () => {
    const b = await body('classic');
    const turn = (c: Clip): number[] => [...c.tracks.find((t) => t.name === 'head.quaternion')!.values.slice(0, 4)];
    expect(turn(b.fitted('sleep')).map((v) => v.toFixed(4))).toEqual(turn(b.plain('sleep')).map((v) => v.toFixed(4)));
  });
});

describe('what it leaves alone', () => {
  it('a movement that fits comes back as it was, the same clip', async () => {
    const same = names.filter((n) => ownClip(classic, n) === classic.clips.get(n));
    expect(same, same.join()).toEqual(expect.arrayContaining(['talk', 'phone', 'read', 'paint', 'stitch']));
    for (const n of ['crawl', 'mourn', 'limp', 'sit'] as AnyAnimState[]) expect(same).not.toContain(n);
  });
  it('the body itself: measuring and fitting move nothing in it', async () => {
    const g = await loadGlb('models/characters/cast/walker.glb');
    const state = (): string => {
      const out: number[] = [];
      g.scene.traverse((o) => out.push(...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray()));
      return JSON.stringify(out);
    };
    const was = state();
    const [mine, theirs] = [measureFitBody(g.scene)!, measureFitBody(classic.scene)!];
    const clip = classic.clips.get('limp')!;
    const [one, two] = [1, 2].map(() => fitClip(clip, mine, { clip, body: theirs }));
    expect(state()).toBe(was);
    expect(one.tracks.map((t) => [t.name, [...t.values]])).toEqual(two.tracks.map((t) => [t.name, [...t.values]]));
  });
  it('a body without the bones or without skin on its feet: nothing is fitted, the movement still plays', async () => {
    expect(measureFitBody(new THREE.Group())).toBeNull();
    const g = await loadGlb('models/characters/cast/walker.glb');
    const scene = clone(g.scene);
    scene.traverse((o) => {
      if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
      const m = o as THREE.SkinnedMesh;
      const feet = new Set(m.skeleton.bones.flatMap((b, i) => (/^foot_/.test(b.name) ? [i] : [])));
      m.geometry = m.geometry.clone();
      const si = m.geometry.attributes.skinIndex;
      const pelvis = m.skeleton.bones.findIndex((b) => b.name === 'pelvis');
      for (let i = 0; i < si.count; i++) for (let k = 0; k < 4; k++) if (feet.has(si.getComponent(i, k))) si.setComponent(i, k, pelvis);
    });
    expect(measureFitBody(scene)).toBeNull();
    const entry = parseCastManifest(readJson('manifest.cast.json')).get('walker')!;
    const tpl = prepareCastTemplate('walker', { ...g, scene } as never, entry, classic);
    expect(tpl.clip('crawl')!.tracks.length).toBeGreaterThan(20);
  });
  it('a missing right arm: the mirrored movement has the same fit on the other side', async () => {
    const b = await body('walker');
    const [clip, other] = [b.fitted('limp'), mirrorClip(b.fitted('limp'))];
    for (const t of [0.2, 0.8]) {
      const [a, m] = [lows(skin(b.scene, clip, t)), lows(skin(b.scene, other, t))];
      expect(Math.abs(a.foot_L - m.foot_R)).toBeLessThan(12);
      expect(m.foot_R).toBeGreaterThan(-15);
    }
  });
});

describe('ahead of time', () => {
  const run = (w: object | undefined, wanted: () => boolean = () => true): string[] => {
    const done: string[] = [];
    if (w) vi.stubGlobal('window', w);
    try {
      fitAhead({ clip: (n: AnyAnimState) => done.push(n) }, ['wave', 'idle', 'yawn'], wanted);
    } finally {
      vi.unstubAllGlobals();
    }
    return done;
  };
  it('does nothing outside a browser, so a test or a server fits only what it plays', () => {
    expect(run(undefined)).toEqual([]);
  });
  it('fits one movement per idle moment, the most used first and each once, and stops when the body is gone', () => {
    const queue: ((d: { timeRemaining(): number }) => void)[] = [];
    const w = { requestIdleCallback: (f: (typeof queue)[number]) => queue.push(f) };
    let there = true;
    const done: string[] = [];
    vi.stubGlobal('window', w);
    try {
      fitAhead({ clip: (n: AnyAnimState) => done.push(n) }, ['wave', 'idle', 'yawn'], () => there);
      expect(done).toEqual([]);
      queue.shift()!({ timeRemaining: () => 3 });
      expect(done).toEqual(['idle']);
      queue.shift()!({ timeRemaining: () => 3 });
      expect(done).toEqual(['idle', 'walk']);
      while (queue.length) queue.shift()!({ timeRemaining: () => 3 });
      expect(new Set(done).size).toBe(done.length);
      expect(done).toEqual(expect.arrayContaining(['wave', 'yawn']));
      fitAhead({ clip: (n: AnyAnimState) => done.push(n) }, ['wave'], () => there);
      const before = done.length;
      there = false;
      queue.shift()!({ timeRemaining: () => 50 });
      expect(done.length).toBe(before);
      expect(queue).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('a browser without idle callbacks gets a pause between them', () => {
    vi.useFakeTimers();
    const done: string[] = [];
    vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) });
    try {
      fitAhead({ clip: (n: AnyAnimState) => done.push(n) }, ['wave'], () => true);
      vi.advanceTimersByTime(121);
      expect(done).toEqual(['idle']);
      vi.runAllTimers();
      expect(done).toContain('wave');
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
  it('asking whether a body has a movement does not fit it', async () => {
    const entry = parseCastManifest(readJson('manifest.cast.json')).get('walker')!;
    const tpl = prepareCastTemplate('walker', await loadGlb(entry.file), entry, classic);
    expect([tpl.has('walk'), tpl.has('no such clip' as AnyAnimState)]).toEqual([true, false]);
    expect(tpl.clips.size).toBe(0);
    expect(tpl.clip('walk')).toBe(tpl.clip('walk'));
    expect(tpl.clips.size).toBe(1);
  });
});

describe('eyelids', () => {
  it('are no skin: a body moves the same with its living face and with the lids cut off', async () => {
    const entry = parseCastManifest(readJson('manifest.cast.json')).get('boss')!;
    const file = readFileSync(assetPath(entry.file));
    const moves = async (cut: boolean): Promise<Clip[]> => {
      const gltf = await parseGlb(file);
      let lids = 0;
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.SkinnedMesh;
        if (!mesh.isSkinnedMesh) return;
        const own = (mesh.userData.face as { vertices: number; indices: number });
        lids += mesh.geometry.attributes.position.count - own.vertices;
        if (!cut) return;
        const g = new THREE.BufferGeometry();
        for (const [n, x] of Object.entries(mesh.geometry.attributes)) g.setAttribute(n, new THREE.BufferAttribute((x as THREE.BufferAttribute).array.slice(0, own.vertices * x.itemSize), x.itemSize, x.normalized));
        g.setIndex(Array.from(mesh.geometry.getIndex()!.array).slice(0, own.indices));
        mesh.geometry = g;
        mesh.userData = {};
        mesh.updateMorphTargets();
      });
      expect(lids).toBeGreaterThan(50);
      const tpl = prepareCastTemplate('boss', gltf, entry, classic);
      return (['shower', 'sitChess', 'admire'] as const).map((n) => tpl.clip(n)!);
    };
    const [whole, bare] = [await moves(false), await moves(true)];
    for (const [k, clip] of whole.entries()) expect(clip.tracks.map((t) => [t.name, Array.from(t.values)])).toEqual(bare[k].tracks.map((t) => [t.name, Array.from(t.values)]));
  });
});

describe('where the seams of the texture run', () => {
  it('does not change how a body moves: every triangle on vertices of its own, in reverse order', async () => {
    const entry = parseCastManifest(readJson('manifest.cast.json')).get('boss')!;
    const file = readFileSync(assetPath(entry.file));
    const moves = async (cut: boolean): Promise<Clip[]> => {
      const gltf = await parseGlb(file);
      let vertices = 0;
      if (cut) gltf.scene.traverse((o) => {
        const mesh = o as THREE.SkinnedMesh;
        if (!mesh.isSkinnedMesh) return;
        const before = mesh.geometry.attributes.position.count;
        const index = mesh.geometry.getIndex()!;
        const face = mesh.userData.face as { indices: number } | undefined; // the lids come last in a file; shuffled they would not, and they are no skin
        const corners = Array.from(index.array).slice(0, face?.indices);
        mesh.userData = {};
        mesh.geometry.setIndex(corners.flatMap((_, i) => (i % 3 ? [] : [corners.slice(i, i + 3)])).reverse().flat());
        mesh.geometry = mesh.geometry.toNonIndexed();
        vertices += mesh.geometry.attributes.position.count - before;
      });
      expect(vertices > 10_000, 'the cut one has many more vertices').toBe(cut);
      const tpl = prepareCastTemplate('boss', gltf, entry, classic);
      return (['admire', 'shower', 'stitch'] as const).map((n) => tpl.clip(n)!);
    };
    const [whole, pieces] = [await moves(false), await moves(true)];
    let most = 0;
    let where = '';
    for (const [k, clip] of whole.entries()) {
      const other = new Map(pieces[k].tracks.map((t) => [t.name, t]));
      for (const t of clip.tracks) {
        const [a, b] = [t, other.get(t.name)!].map((x) => (x as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant());
        for (let i = 0; i <= 40; i++) {
          const at = (clip.duration * i) / 40;
          const [u, v] = [Array.from(a.evaluate(at) as ArrayLike<number>), Array.from(b.evaluate(at) as ArrayLike<number>)];
          const flip = t.name.endsWith('.quaternion') && u.reduce((d, x, j) => d + x * v[j], 0) < 0 ? -1 : 1;
          const off = Math.max(...u.map((x, j) => Math.abs(x - flip * v[j])));
          if (off > most) [most, where] = [off, `${clip.name} ${t.name} at ${at.toFixed(2)} s`];
        }
      }
    }
    expect(most, where).toBeLessThan(0.005);
  });
});
