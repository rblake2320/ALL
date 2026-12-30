/** Height from three to seven feet (W-191): the number itself, where it is stored, and what a body of another size does with furniture that stays as it is. */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadGlb, readJson } from '../../../tools/clip-audit/assets';
import { sanitizeAppearance as cazClean, appearanceProblems } from '../../../src/game/cazState';
import { prepareTemplate } from '../../../src/render/characters';
import { CarryLibrary } from '../../../src/render/characters/carry';
import { parseCastManifest, prepareCastTemplate } from '../../../src/render/characters/cast';
import { atSize, GAITS, measureFitBody, Posed, reader, type FitBody } from '../../../src/render/characters/clipFit';
import { DuckLayer } from '../../../src/render/characters/duck';
import { walkRate, type SizedMoves } from '../../../src/render/characters/moves';
import { sanitizeAppearance as rigClean } from '../../../src/render/characters/plan';
import { animatorsBody, movesOf } from '../../../src/render/characters/rig';
import { sanitizeAppearance as simClean } from '../../../src/sim/engine/agents';
import { defaultAppearance, type AnyAnimState } from '../../../src/shared/appearance';
import { bodyScale, cleanStature, feetAndInches, INCH, STATURE_MAX, STATURE_MIN, statureOf } from '../../../src/shared/stature';
import { lookOf, parseLook } from '../../../src/shared/townNet/protocol';
import { loadGltf } from './helpers';

const BAD: unknown[] = [NaN, Infinity, '1.7', null, {}, [1.7], true];

describe('the number', () => {
  it('goes from three feet to seven, to the millimetre', () => {
    expect([feetAndInches(STATURE_MIN), feetAndInches(STATURE_MAX), feetAndInches(68 * INCH)]).toEqual(["3'0\"", "7'0\"", "5'8\""]);
    expect([cleanStature(0), cleanStature(-5), cleanStature(99), cleanStature(1.70049)]).toEqual([0.914, 0.914, 2.134, 1.7]);
    for (const v of BAD) expect(cleanStature(v)).toBeUndefined();
  });
  it('is the height of any body, and looks without it keep theirs', () => {
    for (const body of [undefined, 'walker', 'boss', 'mascot'] as const) for (const stature of [0.914, 1.5, 2.134]) expect(statureOf({ ...defaultAppearance(), body, stature })).toBeCloseTo(stature, 6);
    expect(bodyScale({ ...defaultAppearance() })).toBeCloseTo(0.98);
    expect(bodyScale({ ...defaultAppearance(), body: 'walker', height: 1 })).toBeCloseTo(1.06);
  });
  it('is kept by everything that cleans a look, and never appears where it was not chosen', () => {
    const base = defaultAppearance();
    const town = (a: typeof base): unknown => parseLook(JSON.parse(JSON.stringify(lookOf(a))));
    for (const clean of [simClean, rigClean, (a: unknown) => cazClean(a, base), (a: unknown) => town(a as typeof base)] as ((a: unknown) => unknown)[]) {
      expect(clean({ ...base, stature: 0.914 })).toMatchObject({ stature: 0.914 });
      expect(clean({ ...base, stature: 50 })).toMatchObject({ stature: 2.134 });
      expect(Object.keys(clean(base) as object)).not.toContain('stature');
      for (const v of BAD) expect(Object.keys(clean({ ...base, stature: v }) as object), String(v)).not.toContain('stature');
    }
    // the street takes only heights a player can choose
    for (const v of [...BAD, 0.5, 3, 1.70049]) expect(parseLook({ ...lookOf(base), stature: v }), String(v)).toBeNull();
    expect(appearanceProblems({ ...base, stature: 9 })).toContain('stature');
  });
});

describe('a body of another size', () => {
  const bodies: [string, SizedMoves, FitBody, number][] = [];
  let made: FitBody;
  beforeAll(async () => {
    const classic = prepareTemplate(await loadGltf(), new CarryLibrary());
    made = animatorsBody(classic)!;
    bodies.push(['classic', movesOf(classic), made, 1.62]);
    const cast = parseCastManifest(readJson('manifest.cast.json'));
    for (const [id, tall] of [['walker', 1.72], ['nurse', 1.7]] as const) {
      const tpl = prepareCastTemplate(id, await loadGlb(cast.get(id)!.file), cast.get(id)!, classic);
      bodies.push([id, tpl.moves, measureFitBody(tpl.scene)!, tall]);
    }
  });
  /** A body in the room at a moment of a clip, and how high it stands. */
  const pose = (moves: SizedMoves, fit: FitBody, by: number, name: AnyAnimState, part: number): { p: Posed; up: number } => {
    const m = moves.at(by);
    const clip = m.clip(name)!;
    const p = new Posed(atSize(fit, by));
    reader(clip, p.body)(clip.duration * part, p);
    p.pelvis.multiplyScalar(by);
    p.solve();
    const on = m.support(name);
    return { p, up: on && on.kind !== 'cushion' ? on.height : 0 };
  };

  it('stands and walks on the floor, and sits on the same seat with its feet out of the floor', () => {
    for (const [id, moves, fit, tall] of bodies) for (const m of [STATURE_MIN, 1.3, STATURE_MAX]) for (const n of ['idle', 'walk', 'sit', 'sitEat', 'sitTV', 'cook'] as const) for (const t of [0.1, 0.6]) {
      const { p } = pose(moves, fit, m / tall, n, t);
      const low = Math.min(p.low('foot_L'), p.low('foot_R'));
      expect(low, `${id} ${m} ${n}`).toBeGreaterThan(-0.02);
      if (n === 'idle') expect(low).toBeLessThan(0.02);
      const hips = p.at[p.id('thigh_L')].y;
      if (n === 'sit') expect(hips, `${id} ${m}: hips over the seat`).toBeGreaterThan(0.46);
      if (n === 'sit') expect(hips, `${id} ${m}: hips on the seat`).toBeLessThan(0.72);
    }
  });
  it('reaches the counter: from a stool when small, from the floor when not', () => {
    for (const [id, moves, fit, tall] of bodies) {
      expect(moves.at(STATURE_MIN / tall).support('washHands')?.kind, id).toBe('stool');
      expect(moves.at(STATURE_MAX / tall).support('washHands'), id).toBeNull();
      for (const m of [STATURE_MIN, STATURE_MAX]) {
        const { p, up } = pose(moves, fit, m / tall, 'washHands', 0.5);
        expect(p.at[p.id('hand_L')].y + up, `${id} ${m}`).toBeGreaterThan(0.9);
        expect(p.at[p.id('hand_L')].y + up, `${id} ${m}`).toBeLessThan(1.2);
      }
    }
  });
  it('sleeps with its feet in the bed and its head at the top', () => {
    for (const [id, moves, fit, tall] of bodies) for (const m of [STATURE_MIN, STATURE_MAX]) {
      const { p } = pose(moves, fit, m / tall, 'sleep', 0.5);
      const far = Math.max(...(['foot_L', 'foot_R'] as const).flatMap((f) => p.body.hull[f]!.map((h) => h.clone().applyQuaternion(p.turn[p.id(f)]).add(p.at[p.id(f)]).z)));
      expect(far, `${id} ${m}: feet`).toBeLessThan(0.93);
      const top = Math.min(...p.body.hull.head!.map((h) => h.clone().applyQuaternion(p.turn[p.id('head')]).add(p.at[p.id('head')]).z));
      expect(top, `${id} ${m}: head`).toBeLessThan(-0.6);
      expect(top, `${id} ${m}: head`).toBeGreaterThan(-0.8);
    }
  });
  it('covers the ground it walks, with longer steps for short legs', () => {
    for (const [id, moves, , tall] of bodies) for (const m of [STATURE_MIN, tall, STATURE_MAX]) {
      const by = m / tall;
      const pace = moves.at(by).pace('walk') * by;
      // no gliding at normal speed; the shortest legs of all are a hundredth short
      expect(Math.abs(walkRate(1, pace) * pace - GAITS.walk), `${id} ${m}`).toBeLessThan(0.02);
    }
    expect(walkRate(0, 1)).toBe(0);
  });
  it('shares the movements of its model when it is about as tall', () => {
    const [, moves] = bodies[1];
    expect(moves.at(1.01)).toBe(moves.own);
    expect(moves.at(0.7)).toBe(moves.at(0.7));
    expect(moves.at(0.7).clip('dance')).toBe(moves.own.clip('dance'));
  });
});

describe('under a door', () => {
  it('bends until the head has room, and stands up again as it was', () => {
    const root = new THREE.Group();
    const [spine, head] = [new THREE.Group(), new THREE.Group()];
    spine.position.y = 1.1;
    head.position.y = 0.8;
    root.add(spine);
    spine.add(head);
    const duck = new DuckLayer((n) => (n === 'spine' ? spine : n === 'head' ? head : null));
    const top = (): THREE.Vector3 => {
      root.updateMatrixWorld(true);
      return head.localToWorld(new THREE.Vector3(0, 0.23, 0));
    };
    const run = (room: number | null): number => {
      duck.setRoom(room);
      for (let i = 0; i < 60; i++) {
        duck.restore();
        duck.apply(0.05, top(), root);
      }
      return top().y;
    };
    expect(run(null)).toBeCloseTo(2.13);
    expect(run(2.1)).toBeLessThan(2.1);
    expect(run(null)).toBeCloseTo(2.13, 2);
    expect(run(2.5)).toBeCloseTo(2.13, 2);
  });
});
