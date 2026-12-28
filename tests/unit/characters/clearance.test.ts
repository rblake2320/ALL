/**
 * Clearance layer (src/render/characters/clearance.ts): a body's own hands stay out of its head and its hands / soles
 * out of the floor. Depths come from the clip audit's own detector (exact CPU-skinned surfaces), never from the layer's
 * own head map. Every claim has a control with the layer switched off.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { evaluate, SEL } from '../../../tools/clip-audit/audit';
import { makeSolid, penetration } from '../../../tools/clip-audit/detect';
import { buildMatrix } from '../../../tools/clip-audit/scenarios';
import { poseRig, rigFor, sampleRig, withAlteredRigs, type LiveRig } from '../../../tools/clip-audit/rigs';
import { hasAsset } from '../../../tools/clip-audit/assets';
import { ClearanceLayer, headRadius, measureClearance, spread } from '../../../src/render/characters/clearance';
import { intactLimbs } from '../../../src/shared/appearance';
import type { AnimState } from '../../../src/shared/appearance';

/** Cropped hair: the claims are about the skin, a hand may brush a fringe. */
const LOOK = { body: 'classic', height: 0.5, app: { hairStyle: 'buzz' } } as const;
const FACE = ['floor:sitChess', 'floor:standEat+plate', 'floor:sitEat', 'floor:phone+phone', 'floor:cook', 'floor:cry'];
const SOLE = ['floor:flirt', 'floor:cheer', 'floor:stretch'];
type Inner = { clearance: ClearanceLayer | null; bones: Map<string, THREE.Object3D>; inner: THREE.Object3D };
const inner = (lr: LiveRig): Inner => lr.rig.impl as unknown as Inner;
const HOME = { x: 0, y: 0, z: 0, facing: 0 };

async function worst(key: string, check: RegExp): Promise<number> {
  const sc = buildMatrix().find((s) => s.key === key);
  if (!sc) throw new Error(`no scenario ${key}`);
  const e = await evaluate(sc, LOOK, { times: 5, rot: 0, oneWay: true });
  return Math.max(0, ...e.checks.filter((c) => check.test(c.name)).map((c) => c.value));
}

/** The layer off on every body a scene is measured on. */
const bareScene = <T>(fn: () => Promise<T>): Promise<T> => withAlteredRigs((rig) => { (rig.impl as unknown as Inner).clearance = null; }, fn);

/** The layer off on the shared body a test poses itself. */
async function off<T>(fn: () => Promise<T>): Promise<T> {
  const r = inner(await rigFor(LOOK));
  const layer = r.clearance;
  layer?.restore();
  r.clearance = null;
  try { return await fn(); } finally { r.clearance = layer; }
}

const quats = (lr: LiveRig): number[] => [...inner(lr).bones.values()].flatMap((b) => b.quaternion.toArray());

describe.skipIf(!hasAsset('models/characters/zombie.glb'))('clearance layer on the real Classic', () => {
  it('hands, forearms and the phone stay out of the head; without the layer they sink in', async () => {
    let bare = 0;
    for (const k of FACE) {
      expect(await worst(k, /^pen:(self-arm|item-body)$/), k).toBeLessThanOrEqual(15);
      bare = Math.max(bare, await bareScene(() => worst(k, /^pen:(self-arm|item-body)$/)));
    }
    expect(bare).toBeGreaterThan(50); // control
  }, 120000);

  it('soles stay out of the floor in standing gestures, with the layer and without it: the clips are fitted to the body now (clipFit.test.ts has the control)', async () => {
    for (const k of SOLE) {
      expect(await worst(k, /^pen:floor$/), k).toBeLessThanOrEqual(10);
      expect(await bareScene(() => worst(k, /^pen:floor$/)), `${k} without the layer`).toBeLessThanOrEqual(10);
    }
  }, 60000);

  it('an item lifted off the ground is not dragged through a leg or the chin (it starts below the floor)', async () => {
    const lr = await rigFor(LOOK);
    for (const carry of ['ingredients', 'pizza'] as const) {
      for (const t of [0.65, 0.6667, 0.6833, 0.7]) {
        poseRig(lr, { anim: 'pickup', carry }, HOME, t);
        const s = sampleRig(lr);
        const p = penetration(makeSolid(s.body), makeSolid(s.item!), { aFilter: (label) => !SEL.holding(label) });
        expect(p.maxDepthMm, `${carry} at ${t}: ${p.worstPart}`).toBeLessThanOrEqual(15);
      }
    }
    poseRig(lr, { anim: 'idle' }, HOME, 0);
  }, 60000);

  it('never makes a floor contact worse (pickup: toe up drives the heel down)', async () => {
    const on = await worst('floor:pickup', /^pen:floor$/);
    expect(on).toBeLessThanOrEqual((await bareScene(() => worst('floor:pickup', /^pen:floor$/))) + 1);
  }, 60000);

  it('a hug goes round the partner: hands rest on them at both spacings the sim uses', async () => {
    let bare = 0;
    for (const k of ['pair:hug~hug@0.55', 'pair:hug~hug@1']) {
      expect(await worst(k, /^pen:partner$/), k).toBeLessThanOrEqual(44); // the clip-audit limit of the old Classic
      bare = Math.max(bare, await bareScene(() => worst(k, /^pen:partner$/)));
    }
    expect(bare).toBeGreaterThan(55); // control
  }, 90000);

  it('a hug without a partner leaves the arms to the clip, also right after a partner is gone', async () => {
    const lr = await rigFor(LOOK);
    const arms = (): number[] => ['upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R'].flatMap((n) => inner(lr).bones.get(n)!.quaternion.toArray());
    const far = (a: number[], b: number[]): number => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
    const clip = await off(async () => { poseRig(lr, { anim: 'hug' }, HOME, 1.2); return arms(); });
    poseRig(lr, { anim: 'hug' }, { ...HOME, apart: 1.25 }, 1.2);
    expect(far(arms(), clip)).toBeGreaterThan(0.02); // control: with a partner the arms are corrected
    poseRig(lr, { anim: 'hug' }, HOME, 1.2);
    expect(far(arms(), clip)).toBeLessThan(1e-9);
  });

  it('leaves a clear pose exactly as the clip has it', async () => {
    const lr = await rigFor(LOOK);
    for (const anim of ['walk', 'talk', 'listen'] as AnimState[]) {
      poseRig(lr, { anim }, HOME, 0.4);
      const on = quats(lr);
      expect(inner(lr).clearance!.active, anim).toBe(false);
      expect(await off(async () => { poseRig(lr, { anim }, HOME, 0.4); return quats(lr); })).toEqual(on);
    }
  });

  it('does not build up over a frozen clip', async () => {
    const lr = await rigFor(LOOK);
    poseRig(lr, { anim: 'sitChess' }, HOME, 2.8);
    expect(inner(lr).clearance!.active).toBe(true);
    lr.rig.update(0);
    const a = quats(lr);
    for (let i = 0; i < 200; i++) lr.rig.update(0);
    const b = quats(lr);
    for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(1e-9);
  });

  it('adds no arm pops of its own at 60 fps, clip changes included', async () => {
    const lr = await rigFor(LOOK);
    const arms = ['upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R'];
    const ANIMS = ['sitChess', 'standEat', 'sitEat', 'phone', 'cry', 'cook'] as AnimState[];
    const play = (): THREE.Quaternion[][] => {
      poseRig(lr, { anim: 'idle' }, HOME, 0);
      const out: THREE.Quaternion[][] = [];
      for (const anim of ANIMS) {
        lr.rig.setAnim(anim);
        for (let i = 0; i < 240; i++) {
          lr.rig.update(1 / 60);
          out.push(arms.map((n) => inner(lr).bones.get(n)!.quaternion.clone()));
        }
      }
      return out;
    };
    const on = play();
    const clip = await off(async () => play());
    const step = (f: THREE.Quaternion[][], i: number, k: number): number => THREE.MathUtils.radToDeg(f[i][k].angleTo(f[i - 1][k]));
    let extra = 0;
    let where = '';
    for (let i = 1; i < on.length; i++) for (let k = 0; k < arms.length; k++) {
      const d = step(on, i, k) - step(clip, i, k); // the clips' own fast moves (14 deg a frame while eating) are not ours
      if (d > extra) { extra = d; where = `${ANIMS[Math.floor(i / 240)]} ${arms[k]} frame ${i % 240}`; }
    }
    expect(extra, where).toBeLessThan(6);
  });

  it('works on another body: a head 40 % bigger (as an imported character may have) is measured and cleared too', async () => {
    const lr = await rigFor(LOOK);
    const r = inner(lr);
    r.clearance!.restore();
    // rest pose of this rig, head surface grown about the head bone
    const bones = [...r.bones.values()];
    const keep = bones.map((b) => b.quaternion.clone());
    const find = (n: string): THREE.Object3D | null => r.bones.get(n) ?? null;
    const small = measureClearance(r.inner, find, (m) => /^(Head|Hand_|ArmLower_|Shoe_)/.test(m.name) || /^(Head|Hand_|ArmLower_|Shoe_)/.test(m.parent?.name ?? ''))!;
    expect(small).not.toBeNull();
    const big = { ...small, radius: small.radius.map((v) => v * 1.4), maxRadius: small.maxRadius * 1.4 };
    const depth = (): number => {
      const head = find('head')!;
      r.inner.updateWorldMatrix(true, true);
      const inv = head.matrixWorld.clone().invert();
      let d = 0;
      for (const s of ['L', 'R'] as const) for (const p of big.hand[s]) {
        const v = p.clone().applyMatrix4(find(`hand_${s}`)!.matrixWorld).applyMatrix4(inv).sub(big.centre);
        d = Math.max(d, headRadius(big, v, v.length()) - v.length());
      }
      return d * 1000;
    };
    const layer = r.clearance;
    r.clearance = null;
    try {
      const mine = new ClearanceLayer(big, lr.rig.root, find);
      let before = 0;
      for (const anim of ['sitChess', 'standEat', 'phone'] as AnimState[]) {
        for (const t of [0.4, 1.2, 2.0, 2.8]) {
          poseRig(lr, { anim }, HOME, t);
          before = Math.max(before, depth());
          mine.apply({ arms: { L: true, R: true }, feet: { L: true, R: true }, floor: 0, embrace: 0, partnerDist: 0, item: null });
          expect(depth(), `${anim} ${t}`).toBeLessThan(8);
          mine.restore();
        }
      }
      expect(before).toBeGreaterThan(60); // control: this head really is in the way
    } finally {
      r.clearance = layer;
      bones.forEach((b, i) => b.quaternion.copy(keep[i]));
    }
  });

  it('lost limbs, tiny and tall bodies stay finite', async () => {
    for (const height of [0, 1]) {
      for (const limbs of [{ armL: 'missing' }, { armR: 'prosthetic', legL: 'missing' }] as const) {
        const lr = await rigFor({ body: 'classic', height, limbs: { ...intactLimbs(), ...limbs } });
        for (const anim of ['sitEat', 'phone', 'flirt'] as AnimState[]) {
          poseRig(lr, { anim }, HOME, 1.1);
          expect(quats(lr).every(Number.isFinite)).toBe(true);
        }
      }
    }
    await rigFor(LOOK);
  });
});

describe('clearance measuring', () => {
  it('a body with no head or no skin is left alone', () => {
    expect(measureClearance(new THREE.Group(), () => null, () => true)).toBeNull();
    const head = new THREE.Bone();
    expect(measureClearance(head, (n) => (n === 'head' ? head : null), () => true)).toBeNull();
  });
  it('spread keeps the extremes, copes with duplicates and never returns the caller\'s own vectors', () => {
    const pts = Array.from({ length: 50 }, (_, i) => new THREE.Vector3(i < 25 ? 0 : i, 0, 0));
    const s = spread(pts, 6);
    expect(s).toHaveLength(6);
    expect(Math.max(...s.map((p) => p.x))).toBe(49);
    expect(Math.min(...s.map((p) => p.x))).toBe(0);
    expect(spread([], 5)).toEqual([]);
    s[0].x = 999;
    expect(pts.some((p) => p.x === 999)).toBe(false);
  });
});
