/**
 * The style layer beside the rig's other post-mixer layers (review of phase 3 step 1):
 * - with the mood posture layer on the same bones over a FROZEN clip (three's PropertyMixer then writes nothing), the
 *   two edits never accumulate and undo exactly (the restore order is the reverse of the apply order), on the classic
 *   and the cast rig;
 * - the scratch idle never raises a hand that holds a sculpted prop (the shield, the cane, the phone, and the props
 *   the king's sceptre, or welded into the hand of the gamer and tourist bodies): it uses the other hand, or none.
 */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CARRY_ITEMS, defaultAppearance, intactLimbs } from '../../../src/shared/appearance';
import type { LimbState, ZombieAppearance } from '../../../src/shared/appearance';
import { createCharacterFactory } from '../../../src/render/characters/index';
import type { ZombieRigDebug } from '../../../src/render/characters/index';
import { STYLE_BONES, styleScratchArm } from '../../../src/render/characters/style';
import { WELDED_PROP_HANDS } from '../../../src/render/characters/heldProps';
import { auditFactory } from '../../../tools/clip-audit/rigs';
import { loadGltf } from '../characters/helpers';
import { castGltf } from '../characters/castFixture';

let gltf: GLTF;
beforeAll(async () => {
  gltf = await loadGltf();
});
const quiet = () => undefined;
const pos = (r: ZombieRigDebug, n: string) => {
  r.root.updateMatrixWorld(true);
  return r.root.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
};
const step = (rigs: ZombieRigDebug[], sec: number) => {
  for (let i = 0; i < Math.round(sec * 30); i++) for (const r of rigs) r.update(1 / 30);
};

describe('style + mood posture over a frozen clip', () => {
  for (const cast of [false, true]) {
    it(`never accumulates and undoes exactly (${cast ? 'cast' : 'classic'} rig)`, async () => {
      const f = createCharacterFactory({
        baseUrl: '/assets/', gltf: Promise.resolve(gltf), warn: quiet,
        ...(cast ? { loadCast: () => castGltf({}), loadCastManifest: async () => ({ version: 1, bodies: [{ id: 'walker', eyeMaterial: 'CastEyes' }] }) } : {}),
      });
      const app = (cast ? { ...defaultAppearance(), body: 'walker' } : defaultAppearance()) as ZombieAppearance;
      const a = f.create(app, intactLimbs()) as ZombieRigDebug;
      const b = f.create(app, intactLimbs()) as ZombieRigDebug;
      await f.ready;
      if (cast) {
        await f.castSettled();
        expect(b.kind).toBe('cast');
      }
      for (const r of [a, b]) {
        r.setAnim('walk');
        r.setMoveSpeed(0); // the walk clip holds still: the mixer rewrites no bone
        r.setExpression('sad'); // the posture layer bends chest, neck, head, shoulders
      }
      b.setStyle({ stance: 'upright', walk: 'march' }); // march is still (no motion) at speed 0; the stance is constant
      step([a, b], 2.5); // the posture blend settles exactly (posture.ts), so a correct pose now holds still
      const held = STYLE_BONES.map((n) => pos(b, n));
      step([a, b], 2);
      STYLE_BONES.forEach((n, i) => expect(pos(b, n).distanceTo(held[i]), `${n} drifted`).toBeLessThan(1e-6));
      expect(pos(b, 'head').distanceTo(pos(a, 'head'))).toBeGreaterThan(0.005);
      b.setStyle(undefined);
      step([a, b], 0.2);
      for (const n of STYLE_BONES) expect(pos(b, n).distanceTo(pos(a, n)), n).toBeLessThan(1e-6);
      for (const r of [a, b]) r.setExpression('neutral');
      step([a, b], 3);
      for (const n of STYLE_BONES) expect(pos(b, n).distanceTo(pos(a, n)), n).toBeLessThan(1e-6);
      f.dispose();
    });
  }
});

describe('the scratch keeps away from a hand that holds a prop', () => {
  it('picks the left hand, else the right; never a busy, lost or prop-holding hand', () => {
    const limbs = (p: Partial<LimbState> = {}): LimbState => ({ ...intactLimbs(), ...p });
    expect(styleScratchArm(limbs(), false, false, false)).toBe('L');
    expect(styleScratchArm(limbs(), true, false, false)).toBe(null);
    expect(styleScratchArm(limbs(), false, true, false)).toBe('R');
    expect(styleScratchArm(limbs(), false, false, true)).toBe('L');
    expect(styleScratchArm(limbs(), false, true, true)).toBe(null);
    expect(styleScratchArm(limbs({ armL: 'missing' }), false, false, false)).toBe('R');
    expect(styleScratchArm(limbs({ armL: 'missing' }), false, false, true)).toBe(null);
    expect(styleScratchArm(limbs({ armL: 'missing', armR: 'missing' }), false, false, false)).toBe(null);
    expect(styleScratchArm(limbs({ armL: 'prosthetic' }), false, false, false)).toBe('L');
  });

  // real cast bodies: shield / ringmaster / streamer hold a separable prop in the left hand, the boss his sceptre, gamer a welded
  // one; the tourist's welded prop is in the right hand
  for (const [body, propHand] of [['shield', 'L'], ['ringmaster', 'L'], ['streamer', 'L'], ['boss', 'L'], ['gamer', 'L'], ['tourist', 'R']] as const) {
    it(`${body}: the ${propHand === 'L' ? 'left' : 'right'} hand with the prop stays put`, async () => {
      const f = auditFactory();
      await f.ready;
      const app = { ...defaultAppearance(), body } as ZombieAppearance;
      for (const lostOther of [false, true]) {
        const other = propHand === 'L' ? 'R' : 'L';
        const limbs: LimbState = { ...intactLimbs(), ...(lostOther ? { [`arm${other}`]: 'missing' } : {}) };
        const a = f.create(app, limbs) as ZombieRigDebug;
        const b = f.create(app, limbs) as ZombieRigDebug;
        await f.castSettled();
        expect(b.kind).toBe('cast');
        a.setAnim('idle');
        b.setAnim('idle');
        b.setStyle({ idle: 'scratch' });
        let propMoved = 0;
        let otherLift = 0;
        for (let i = 0; i < 6 * 30; i++) {
          a.update(1 / 30);
          b.update(1 / 30);
          propMoved = Math.max(propMoved, pos(b, `hand_${propHand}`).distanceTo(pos(a, `hand_${propHand}`)));
          otherLift = Math.max(otherLift, pos(b, `hand_${other}`).y - pos(a, `hand_${other}`).y);
        }
        expect(propMoved, `${body} prop hand (other arm lost: ${lostOther})`).toBeLessThan(0.02);
        if (lostOther) expect(otherLift).toBeLessThan(1e-6);
        else expect(otherLift, `${body} free hand scratches`).toBeGreaterThan(0.25);
        a.dispose();
        b.dispose();
      }
    });
  }

  it('classic rig: no carried item (held by the hold pose or anchored by the clip) is ever lifted by the scratch', async () => {
    const f = createCharacterFactory({ baseUrl: '/assets/', gltf: Promise.resolve(gltf), warn: quiet });
    await f.ready;
    for (const item of CARRY_ITEMS) {
      const a = f.create(defaultAppearance(), intactLimbs()) as ZombieRigDebug;
      const b = f.create(defaultAppearance(), intactLimbs()) as ZombieRigDebug;
      for (const r of [a, b]) {
        r.setAnim('idle');
        r.setCarry(item);
      }
      b.setStyle({ idle: 'scratch' });
      let moved = 0;
      for (let i = 0; i < 6 * 30; i++) {
        a.update(1 / 30);
        b.update(1 / 30);
        for (const h of ['hand_L', 'hand_R']) moved = Math.max(moved, pos(b, h).distanceTo(pos(a, h)));
      }
      expect(moved, item).toBeLessThan(1e-5);
      a.dispose();
      b.dispose();
    }
    f.dispose();
  });

  it('the welded-prop table names cast bodies and hands only', () => {
    for (const [body, hand] of Object.entries(WELDED_PROP_HANDS)) {
      expect(['gamer', 'ringmaster', 'tourist']).toContain(body);
      expect(['L', 'R']).toContain(hand);
    }
  });
});
