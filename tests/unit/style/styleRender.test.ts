/**
 * The Style drawn on the shared rig (src/render/characters/style.ts, plan.ts WALK_TIME_SCALE): pure offsets are
 * finite, bounded, zero for the default style (today's pose untouched) and off for seated / lying / crawling clips;
 * the real GLB rig and a cast body both draw it; it never accumulates on a frozen clip and is exactly reversible; the
 * agent manager passes AgentState.style to the rig and makes no call for a zombie without one.
 */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ANIM_STATES, EXTRA_ANIM_STATES, defaultAppearance, intactLimbs } from '../../../src/shared/appearance';
import type { AnimState, AnyAnimState, LimbState, ZombieAppearance } from '../../../src/shared/appearance';
import { DEFAULT_STYLE, IDLE_STYLE_IDS, STANCE_IDS, WALK_STYLE_IDS, type FullZombieStyle } from '../../../src/shared/zombieStyle';
import {
  STYLE_BONES, STYLE_MAX_ARM_DEG, STYLE_MAX_BODY_DEG, STYLE_SIZE, isStyleWalkClip, phasePulse, styleFrame, styleStandGain,
} from '../../../src/render/characters/style';
import { HANDS_DOWN_PRONE_ANIMS, OFF_FEET_ANIMS, WALK_TIME_SCALE, effectiveAnim, resolveAnim } from '../../../src/render/characters/plan';
import { createCharacterFactory } from '../../../src/render/characters/index';
import type { ZombieRigDebug } from '../../../src/render/characters/index';
import type { GltfRig } from '../../../src/render/characters/rig';
import { AgentManager } from '../../../src/render/agents/agents';
import { FxSystem } from '../../../src/render/fx/fx';
import { ThrottledWarn } from '../../../src/render/core/diagnostics';
import type { CharacterFactory, ZombieRig } from '../../../src/render/contracts';
import type { AgentState, WorldState } from '../../../src/sim/types';
import { loadGltf } from '../characters/helpers';
import { castGltf } from '../characters/castFixture';

const ALL: FullZombieStyle[] = [];
for (const walk of WALK_STYLE_IDS) for (const idle of IDLE_STYLE_IDS) for (const stance of STANCE_IDS) ALL.push({ walk, idle, stance });
const TIMES = [0, 0.013, 0.26, 0.5, 0.77, 1.1, 2.3, 4.9, 7.7, 123.4, 1e5, -3, NaN, Infinity];
const FULL = { stand: 1, loco: 1, idle: 1 };
const ZERO = { stand: 0, loco: 0, idle: 0 };

describe('style offsets (pure)', () => {
  const buf = new Float32Array(STYLE_SIZE);
  it('the default style is all zeros at any weight, time, seed and arm: today\'s pose is unchanged', () => {
    for (const t of TIMES) for (const arm of ['L', 'R', null] as const) {
      styleFrame({ ...DEFAULT_STYLE }, FULL, t, t, t, 12345, arm, buf);
      expect([...buf].every((v) => v === 0), `t=${t} arm=${arm}`).toBe(true);
    }
  });
  it('every style is zero with zero weights, and finite and bounded at any time', () => {
    let moved = 0;
    for (const s of ALL) {
      styleFrame(s, ZERO, 1.3, 0.4, 2.2, 7, 'L', buf);
      expect([...buf].every((v) => v === 0)).toBe(true);
      for (const t of TIMES) {
        for (const w of [FULL, { stand: 2, loco: 5, idle: 9 }, { stand: NaN, loco: -1, idle: Infinity }]) {
          styleFrame(s, w, t, t, t, 99, 'L', buf);
          for (let i = 0; i < STYLE_SIZE; i++) {
            const max = i >= 18 ? STYLE_MAX_ARM_DEG : STYLE_MAX_BODY_DEG;
            expect(Number.isFinite(buf[i]) && Math.abs(buf[i]) <= max, `${JSON.stringify(s)} t=${t} ${STYLE_BONES[Math.floor(i / 3)]}`).toBe(true);
          }
          if (buf.some((v) => v !== 0)) moved++;
        }
      }
    }
    expect(moved).toBeGreaterThan(0);
  });
  it('every non-default choice moves something on its own slot (no dead labels)', () => {
    const peak = (s: FullZombieStyle, w: typeof FULL) => {
      let m = 0;
      for (let t = 0; t < 12; t += 0.05) {
        styleFrame(s, w, t, (t * 0.37) % 1, t, 3, 'L', buf);
        for (const v of buf) m = Math.max(m, Math.abs(v));
      }
      return m;
    };
    for (const stance of STANCE_IDS.filter((x) => x !== 'hunched')) expect(peak({ ...DEFAULT_STYLE, stance }, { stand: 1, loco: 0, idle: 0 }), stance).toBeGreaterThan(1);
    for (const walk of WALK_STYLE_IDS.filter((x) => x !== 'shamble')) expect(peak({ ...DEFAULT_STYLE, walk }, { stand: 0, loco: 1, idle: 0 }), walk).toBeGreaterThan(1);
    for (const idle of IDLE_STYLE_IDS.filter((x) => x !== 'sway')) expect(peak({ ...DEFAULT_STYLE, idle }, { stand: 0, loco: 0, idle: 1 }), idle).toBeGreaterThan(1);
  });
  it('the arm channels stay zero unless a free arm is named', () => {
    for (const s of ALL) for (const t of TIMES) {
      styleFrame(s, FULL, t, t, t, 5, null, buf);
      for (let i = 18; i < STYLE_SIZE; i++) expect(buf[i]).toBe(0);
    }
  });
  it('limp dips on the walk clip\'s own sag beat (phase 0.77, clips_move.py), not on the lurch', () => {
    expect(phasePulse(0.77, 0.77, 0.18)).toBeCloseTo(1, 6);
    expect(phasePulse(0.26, 0.77, 0.18)).toBe(0);
    expect(phasePulse(1.77, 0.77, 0.18)).toBeCloseTo(1, 6);
    expect(phasePulse(NaN, 0.77, 0.18)).toBe(0);
    styleFrame({ ...DEFAULT_STYLE, walk: 'limp' }, { stand: 0, loco: 1, idle: 0 }, 0, 0.77, 0, 0, null, buf);
    const atSag = Math.abs(buf[1]);
    styleFrame({ ...DEFAULT_STYLE, walk: 'limp' }, { stand: 0, loco: 1, idle: 0 }, 0, 0.26, 0, 0, null, buf);
    expect(atSag).toBeGreaterThan(5);
    expect(Math.abs(buf[1])).toBe(0);
  });
  it('the stance is off for every seated, lying, crawling and floor-bent clip; on for standing ones', () => {
    for (const c of [...ANIM_STATES, ...EXTRA_ANIM_STATES] as AnyAnimState[]) {
      const off = OFF_FEET_ANIMS.has(c) || HANDS_DOWN_PRONE_ANIMS.has(c);
      expect(styleStandGain(c), c).toBe(off ? 0 : 1);
    }
    for (const c of ['sit', 'sleep', 'crawl', 'bath', 'collapse', 'beEmbalmed', 'sitTV'] as AnimState[]) expect(styleStandGain(c), c).toBe(0);
    for (const c of ['idle', 'walk', 'cook', 'talk'] as AnimState[]) expect(styleStandGain(c), c).toBe(1);
    expect([...ANIM_STATES, ...EXTRA_ANIM_STATES].filter((c) => isStyleWalkClip(c as AnyAnimState))).toEqual(['walk']);
  });
});

describe('walk gait (plan.ts)', () => {
  const limbs = intactLimbs();
  it('absent, unknown or shamble walks plan exactly what they did before Style existed', () => {
    for (const state of [...ANIM_STATES, ...EXTRA_ANIM_STATES]) {
      const before = resolveAnim(state, limbs);
      for (const w of [undefined, 'shamble', 'moonwalk', 42, null]) expect(resolveAnim(state, limbs, undefined, w), `${state} ${String(w)}`).toEqual(before);
    }
    expect(resolveAnim('walk', limbs)).toEqual({ clip: 'walk', mirror: false, timeScale: 1 });
  });
  it('each walk keeps the shared walk clip at its own speed, within -20 % / +15 %; other states are untouched', () => {
    for (const w of WALK_STYLE_IDS) {
      expect(WALK_TIME_SCALE[w]).toBeGreaterThanOrEqual(0.8);
      expect(WALK_TIME_SCALE[w]).toBeLessThanOrEqual(1.15);
      expect(resolveAnim('walk', limbs, undefined, w)).toEqual({ clip: 'walk', mirror: false, timeScale: WALK_TIME_SCALE[w] });
      for (const state of [...ANIM_STATES, ...EXTRA_ANIM_STATES]) {
        // (an extra whose clip is missing plays its core fallback: one that falls back to the walk is a walk)
        const eff = effectiveAnim(state);
        if (eff === 'walk' || eff === 'limp') continue;
        expect(resolveAnim(state, limbs, undefined, w), `${state} ${w}`).toEqual(resolveAnim(state, limbs));
      }
    }
    expect(WALK_TIME_SCALE.shamble).toBe(1);
    expect(new Set(WALK_STYLE_IDS.map((w) => WALK_TIME_SCALE[w])).size).toBeGreaterThan(2);
  });
  it('a lost leg still hops on the limp clip and no legs still crawl, whatever the walk style', () => {
    for (const w of WALK_STYLE_IDS) {
      expect(resolveAnim('walk', { ...limbs, legL: 'missing' }, undefined, w)).toEqual({ clip: 'limp', mirror: false, timeScale: 1 });
      expect(resolveAnim('walk', { ...limbs, legR: 'missing' }, undefined, w)).toEqual({ clip: 'limp', mirror: true, timeScale: 1 });
      expect(resolveAnim('walk', { ...limbs, legL: 'missing', legR: 'missing' }, undefined, w).clip).toBe('crawl');
    }
  });
});

// ───────────────────────────── on the real rigs

let gltf: GLTF;
beforeAll(async () => {
  gltf = await loadGltf();
});
const quiet = () => undefined;
async function makeFactory() {
  const f = createCharacterFactory({ baseUrl: '/assets/', gltf: Promise.resolve(gltf), warn: quiet });
  await f.ready;
  return f;
}
const step = (rig: { update(dt: number): void }, sec: number, dt = 1 / 30) => {
  for (let i = 0; i < Math.round(sec / dt); i++) rig.update(dt);
};
const bonePos = (rig: ZombieRigDebug, name: string) => {
  rig.root.updateMatrixWorld(true);
  return rig.root.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
};
const boneQuats = (rig: ZombieRigDebug): number[] => {
  const out: number[] = [];
  rig.root.traverse((o) => {
    if ((o as THREE.Bone).isBone) out.push(...o.quaternion.toArray());
  });
  return out;
};
async function twins(anim: AnyAnimState, app: ZombieAppearance = defaultAppearance(), limbs: LimbState = intactLimbs()) {
  const f = await makeFactory();
  const a = f.create(app, limbs) as ZombieRigDebug;
  const b = f.create(app, limbs) as ZombieRigDebug;
  a.setAnim(anim);
  b.setAnim(anim);
  return { f, a, b };
}

describe('style layer on the classic rig', () => {
  it('no style, an empty style, an all-default style or junk draw bit-identically to a rig never given one', async () => {
    for (const anim of ['idle', 'walk', 'sit', 'cook'] as AnimState[]) {
      const f = await makeFactory();
      const ref = f.create(defaultAppearance(), intactLimbs()) as ZombieRigDebug;
      const rigs = [undefined, {}, { ...DEFAULT_STYLE }, { walk: 'nope', stance: 7 }, 'march', null].map((s) => {
        const r = f.create(defaultAppearance(), intactLimbs()) as ZombieRigDebug;
        r.setStyle(s);
        return r;
      });
      for (const r of [ref, ...rigs]) r.setAnim(anim);
      for (let i = 0; i < 40; i++) for (const r of [ref, ...rigs]) r.update(1 / 30);
      const want = boneQuats(ref);
      for (const r of rigs) {
        expect(boneQuats(r), anim).toEqual(want);
        expect((r.impl as GltfRig).styleActive()).toBe(false);
        expect(r.drawnStyle).toEqual(DEFAULT_STYLE);
      }
      f.dispose();
    }
  });

  it('upright stands taller than its hunched twin; lopsided tips the head sideways', async () => {
    const { f, a, b } = await twins('idle');
    const c = f.create(defaultAppearance(), intactLimbs()) as ZombieRigDebug;
    c.setAnim('idle');
    b.setStyle({ stance: 'upright' });
    c.setStyle({ stance: 'lopsided' });
    step(a, 1);
    step(b, 1);
    step(c, 1);
    expect((b.impl as GltfRig).styleActive()).toBe(true);
    expect(bonePos(b, 'head').y - bonePos(a, 'head').y).toBeGreaterThan(0.005);
    expect(Math.abs(bonePos(c, 'head').x - bonePos(a, 'head').x)).toBeGreaterThan(0.02);
    f.dispose();
  });

  it('the stance is off while seated, sleeping or crawling (the pose matches the unstyled twin)', async () => {
    for (const anim of ['sit', 'sleep', 'crawl', 'bath'] as AnimState[]) {
      const { f, a, b } = await twins(anim);
      b.setStyle({ stance: 'lopsided', walk: 'stagger', idle: 'twitch' });
      step(a, 1.5);
      step(b, 1.5);
      for (const bone of ['head', 'chest', 'hand_L', 'hand_R']) expect(bonePos(a, bone).distanceTo(bonePos(b, bone)), `${anim} ${bone}`).toBeLessThan(1e-5);
      expect((b.impl as GltfRig).styleActive(), anim).toBe(false);
      f.dispose();
    }
  });

  it('a walk style keeps the walk clip and sets its speed; a style change mid-walk re-plans without a reset', async () => {
    const { f, a, b } = await twins('walk');
    b.setStyle({ walk: 'march' });
    step(a, 0.4);
    step(b, 0.4);
    const plan = (r: ZombieRigDebug) => (r.impl as unknown as { plan: { clip: string; timeScale: number } }).plan;
    expect(plan(b)).toEqual({ clip: 'walk', mirror: false, timeScale: 1.15 });
    expect(plan(a)).toEqual({ clip: 'walk', mirror: false, timeScale: 1 });
    b.setStyle({ walk: 'sneak' });
    expect(plan(b).timeScale).toBe(0.8);
    expect((b.impl as GltfRig).activeClips().map((x) => x.clip)).toEqual(['walk']);
    f.dispose();
  });

  it('scratch raises the free hand toward the head; never while carrying; the other hand when the left arm is lost', async () => {
    const { f, a, b } = await twins('idle');
    b.setStyle({ idle: 'scratch' });
    const nearHead = (r: ZombieRigDebug, hand: string, side: number) => {
      r.root.updateMatrixWorld(true);
      const target = new THREE.Vector3(side, 0.09, 0).applyMatrix4(r.root.getObjectByName('head')!.matrixWorld);
      return bonePos(r, hand).distanceTo(target);
    };
    let best = 0;
    let closest = 9;
    for (let i = 0; i < 6 * 30; i++) {
      a.update(1 / 30);
      b.update(1 / 30);
      best = Math.max(best, bonePos(b, 'hand_L').y - bonePos(a, 'hand_L').y);
      closest = Math.min(closest, nearHead(b, 'hand_L', 0.09));
    }
    expect(best).toBeGreaterThan(0.3);
    // the wrist comes within a hand's length of the side of the head (the unstyled twin's never gets near it)
    expect(closest).toBeLessThan(0.2);
    expect(nearHead(a, 'hand_L', 0.09)).toBeGreaterThan(0.4);
    // carrying: the arms are the carry pose's, the style leaves them alone
    a.setCarry('book');
    b.setCarry('book');
    let worst = 0;
    for (let i = 0; i < 6 * 30; i++) {
      a.update(1 / 30);
      b.update(1 / 30);
      for (const h of ['hand_L', 'hand_R']) worst = Math.max(worst, bonePos(b, h).distanceTo(bonePos(a, h)));
    }
    // no free arm: the scratch draws nothing at all (neither the hands nor the head lean)
    expect(worst).toBeLessThan(1e-5);
    f.dispose();
    const lost = await twins('idle', defaultAppearance(), { ...intactLimbs(), armL: 'missing' });
    lost.b.setStyle({ idle: 'scratch' });
    let right = 0;
    for (let i = 0; i < 6 * 30; i++) {
      lost.a.update(1 / 30);
      lost.b.update(1 / 30);
      right = Math.max(right, bonePos(lost.b, 'hand_R').y - bonePos(lost.a, 'hand_R').y);
    }
    expect(right).toBeGreaterThan(0.3);
    lost.f.dispose();
  });

  it('never accumulates on a frozen clip and is exactly reversible', async () => {
    const { f, a, b } = await twins('walk');
    b.setStyle({ stance: 'upright', walk: 'sneak' });
    a.setMoveSpeed(0);
    b.setMoveSpeed(0);
    step(a, 0.5);
    step(b, 0.5);
    const h0 = bonePos(b, 'head');
    step(a, 1);
    step(b, 1);
    expect(bonePos(b, 'head').distanceTo(h0)).toBeLessThan(1e-6);
    expect(bonePos(b, 'head').distanceTo(bonePos(a, 'head'))).toBeGreaterThan(0.005);
    b.setStyle(undefined);
    step(a, 0.5);
    step(b, 0.5);
    for (const bone of STYLE_BONES) expect(bonePos(a, bone).distanceTo(bonePos(b, bone)), bone).toBeLessThan(1e-6);
    f.dispose();
  });

  it('hostile style input never throws and draws the default', async () => {
    const f = await makeFactory();
    const r = f.create(defaultAppearance(), intactLimbs()) as ZombieRigDebug;
    const getter = {};
    Object.defineProperty(getter, 'stance', { enumerable: true, get: () => 'upright' });
    for (const bad of [null, 3, 'upright', [], Object.create({ stance: 'upright' }), getter, new Proxy({}, { getOwnPropertyDescriptor: () => { throw new Error('x'); } })]) {
      expect(() => r.setStyle(bad)).not.toThrow();
      expect(r.drawnStyle).toEqual(DEFAULT_STYLE);
    }
    r.dispose();
    expect(() => r.setStyle({ stance: 'upright' })).not.toThrow();
    f.dispose();
  });
});

describe('every body draws the style (cast rig, upgrade replay)', () => {
  it('a cast body set up before its GLB arrives draws the stance once swapped in', async () => {
    const f = createCharacterFactory({
      baseUrl: '/assets/',
      gltf: Promise.resolve(gltf),
      warn: quiet,
      loadCast: () => castGltf({}),
      loadCastManifest: async () => ({ version: 1, bodies: [{ id: 'walker', eyeMaterial: 'CastEyes' }] }),
    });
    const app = { ...defaultAppearance(), body: 'walker' } as ZombieAppearance;
    const a = f.create(app, intactLimbs()) as ZombieRigDebug;
    const b = f.create(app, intactLimbs()) as ZombieRigDebug;
    b.setStyle({ stance: 'lopsided' }); // before the cast GLB is there: replayed on the upgrade
    a.setAnim('idle');
    b.setAnim('idle');
    await f.ready;
    await f.castSettled();
    expect(b.kind).toBe('cast');
    step(a, 1);
    step(b, 1);
    expect((b.impl as unknown as { styleActive(): boolean }).styleActive()).toBe(true);
    expect(Math.abs(bonePos(b, 'head').x - bonePos(a, 'head').x)).toBeGreaterThan(0.02);
    b.setAnim('sit');
    a.setAnim('sit');
    step(a, 1);
    step(b, 1);
    expect(bonePos(b, 'head').distanceTo(bonePos(a, 'head'))).toBeLessThan(1e-5);
    f.dispose();
  });
});

describe('agent manager -> rig', () => {
  function fake() {
    const calls: unknown[] = [];
    const factory: CharacterFactory = {
      ready: Promise.resolve(),
      progress: () => 1,
      create(): ZombieRig {
        const root = new THREE.Group();
        return {
          root, setAppearance() {}, setLimbs() {}, setDecay() {}, setAnim() {}, setExpression() {}, setTalking() {}, setCarry() {},
          setHighlight() {}, setMoveSpeed() {}, update() {}, dispose() {},
          setStyle: (s: unknown) => calls.push(s),
          headTop: (out: THREE.Vector3) => out.set(0, 1.78, 0),
        };
      },
      dispose() {},
    };
    return { factory, calls };
  }
  const agent = (id: string, style?: unknown): AgentState =>
    ({
      id, presence: 'onLot', appearance: defaultAppearance(), limbs: intactLimbs(), pos: { x: 2, z: 2 }, prevPos: { x: 2, z: 2 }, posY: 0,
      facing: 0, prevFacing: 0, anim: 'idle', expression: 'neutral', carrying: null,
      needs: { hunger: 80, energy: 80, preservation: 70, social: 50, fun: 50, hygiene: 80 },
      ...(style === undefined ? {} : { style }),
    }) as unknown as AgentState;

  it('passes the stored style once, again only when it changes, and never calls for a zombie without one', () => {
    const { factory, calls } = fake();
    const fx = new FxSystem({ particleCapacity: 32, particleScale: 1 }, (() => ({ width: 512, height: 256 })) as never);
    const am = new AgentManager(factory, fx, new ThrottledWarn(1e9, () => 0));
    const agents: Record<string, AgentState> = { plain: agent('plain'), styled: agent('styled', { walk: 'march' }) };
    const state = { tick: 0, agents, objects: {} } as unknown as WorldState;
    for (let i = 0; i < 5; i++) am.sync(state, 1, 1 / 60);
    expect(calls).toEqual([{ walk: 'march' }]);
    agents.styled = { ...agents.styled, style: { walk: 'march' } } as AgentState; // new object, same style: no call
    am.sync(state, 1, 1 / 60);
    expect(calls).toHaveLength(1);
    agents.styled = { ...agents.styled, style: { walk: 'march', stance: 'upright' } } as AgentState;
    am.sync(state, 1, 1 / 60);
    expect(calls).toEqual([{ walk: 'march' }, { walk: 'march', stance: 'upright' }]);
    am.dispose();
    fx.dispose();
  });
});
