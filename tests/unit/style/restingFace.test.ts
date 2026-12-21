/**
 * The Style's resting face (render/characters/face.ts RESTING_FACES): it shows only while the game asks for no
 * expression and the clip acts no face, on the classic and the cast rig, and 'mood' draws exactly as before.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ANIM_STATES, EXPRESSIONS, defaultAppearance, intactLimbs, type ZombieAppearance } from '../../../src/shared/appearance';
import { FACE_STYLE_IDS } from '../../../src/shared/zombieStyle';
import { FACE_INDEX, FaceController, RESTING_FACES } from '../../../src/render/characters/face';
import { createCharacterFactory, type ZombieRigDebug } from '../../../src/render/characters/index';
import { loadGltf } from '../characters/helpers';
import { castGltf } from '../characters/castFixture';

const run = (f: FaceController, sec = 2): number[] => {
  for (let i = 0; i < sec * 60; i++) f.update(1 / 60);
  return [...f.weights];
};

describe('FaceController resting face', () => {
  it('has a face for every choice; only mood has none', () => {
    expect(Object.keys(RESTING_FACES).sort()).toEqual([...FACE_STYLE_IDS].sort());
    for (const id of FACE_STYLE_IDS) expect(RESTING_FACES[id] === null).toBe(id === 'mood');
  });
  it('mood and junk ids draw exactly as a face never given a style', () => {
    const plain = run(new FaceController(5));
    for (const id of ['mood', 'nope', 'toString', undefined]) {
      const f = new FaceController(5);
      f.setRestingFace(id as never);
      expect(run(f), String(id)).toEqual(plain);
    }
  });
  it('shows at rest and fades when cleared', () => {
    const f = new FaceController(5);
    f.setRestingFace('angry');
    expect(run(f)[FACE_INDEX.angry]).toBeCloseTo(0.75, 2);
    f.setRestingFace('mood');
    expect(run(f)[FACE_INDEX.angry]).toBeLessThan(0.01);
  });
  it('never touches a real expression or a clip that acts its own face', () => {
    for (const rest of FACE_STYLE_IDS) {
      for (const e of EXPRESSIONS) if (e !== 'neutral') {
        const a = new FaceController(5);
        const b = new FaceController(5);
        b.setRestingFace(rest);
        for (const f of [a, b]) f.setExpression(e);
        expect(run(b), `${rest} over ${e}`).toEqual(run(a));
      }
      for (const anim of ['cry', 'sleep', 'beEmbalmed', 'mourn', 'laugh', 'feral'] as const) {
        const a = new FaceController(5);
        const b = new FaceController(5);
        b.setRestingFace(rest);
        for (const f of [a, b]) f.setAnimHint(anim);
        expect(run(b), `${rest} over ${anim}`).toEqual(run(a));
      }
    }
  });
});

describe('on the rigs', () => {
  let gltf: GLTF;
  beforeAll(async () => { gltf = await loadGltf(); });
  for (const cast of [false, true]) {
    it(`${cast ? 'cast' : 'classic'}: carriage at rest only, below a real expression's weight, gone on mood`, async () => {
      const f = createCharacterFactory({
        baseUrl: '/assets/', gltf: Promise.resolve(gltf), warn: () => undefined,
        ...(cast ? { loadCast: () => castGltf({}), loadCastManifest: async () => ({ version: 1, bodies: [{ id: 'walker', eyeMaterial: 'CastEyes' }] }) } : {}),
      });
      const app = (cast ? { ...defaultAppearance(), body: 'walker' } : defaultAppearance()) as ZombieAppearance;
      const r = f.create(app, intactLimbs()) as ZombieRigDebug;
      r.setStyle({ face: 'angry' }); // set before the body loads: the handle must replay it
      await f.ready;
      if (cast) await f.castSettled();
      const settle = () => { for (let i = 0; i < 120; i++) r.update(1 / 30); };
      const w = (e: (typeof EXPRESSIONS)[number]) => (r as unknown as { _impl: { postureWeight(e: string): number } })._impl.postureWeight(e);
      settle();
      expect(w('angry')).toBeCloseTo(0.5, 3);
      r.setExpression('sad');
      settle();
      expect([w('angry'), w('sad')]).toEqual([0, 1]);
      r.setExpression('neutral');
      r.setAnim('cry');
      settle();
      expect(w('angry')).toBe(0);
      r.setAnim('idle');
      r.setStyle({ face: 'smug' }); // only the face differs: the handle must not skip it
      settle();
      expect(w('flirty')).toBeCloseTo(0.5, 3);
      r.setStyle(undefined);
      settle();
      for (const e of EXPRESSIONS) if (e !== 'neutral') expect(w(e), e).toBe(0);
      f.dispose();
    });
  }
  it('control: the clips used above are real clips', () => {
    for (const a of ['cry', 'sleep', 'laugh', 'idle']) expect(ANIM_STATES).toContain(a);
  });
});
