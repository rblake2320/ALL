/**
 * Fighters must touch, not merge. Real character files, real fights through the real stage; the depth of one body inside
 * the other is measured on their triangles, not with the shapes the solver itself uses.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createFight, step, type FightState } from '../../../src/arcade/engine';
import { BTN, RULES } from '../../../src/arcade/moves';
import { createArcadeStage } from '../../../src/render/arcade/arcadeStage';
import { Gore } from '../../../src/render/arcade/gore';
import { Contact } from '../../../src/render/arcade/contact';
import { loadBody } from './bodies';
import { BLOWS, files, film, victim, type Shot } from './film';
import { deepest, skinned } from './meshDepth';

const IDS = ['beasts/slab', 'beasts/gnash', 'beasts/maw', 'beasts/oldkeys', 'premium/sexton', 'premium/waitress'];
beforeAll(async () => {
  for (const id of IDS) files.set(id, await loadBody(`${id}_low.glb`));
}, 60_000);
afterEach(() => void vi.restoreAllMocks());

/** The most one body may be inside the other on any frame looked at (metres); without the contact step it is 70 to 180 mm. */
const LIMIT = 0.036;
/** The most a body may be moved aside in one frame (metres): more is a visible jump. While somebody
 *  flies across the ring, 1.7 times that. */
const JUMP = 0.07;
const PAIRS = [['beasts/maw', 'beasts/oldkeys'], ['beasts/slab', 'beasts/gnash'], ['premium/sexton', 'premium/waitress']] as const;

describe('the ruler', () => {
  it('knows inside from outside on every body, also under layers of clothing', () => {
    for (const [id, o] of files) {
      const body = skinned(o);
      const at = (n: string) => o.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
      const probe = (p: THREE.Vector3) => deepest([{ points: Float32Array.from(p.toArray()), index: [], bone: ['probe'] }], body).depth;
      expect(probe(at('spine')), id).toBeGreaterThan(0.05);
      expect(probe(at('head').add(new THREE.Vector3(0, 0.6, 0))), id).toBe(0);
      expect(probe(at('spine').add(new THREE.Vector3(0, 0, 0.5))), id).toBe(0);
    }
  });
});

describe('contact, measured on the triangles', () => {
  for (const [a, b] of PAIRS)
    it(`${a} and ${b}: no blow and no grab sinks one body into the other`, async () => {
      for (const [name, press] of Object.entries(BLOWS)) {
        const look = await film(a, b, press);
        expect(look.depth, `${name}: ${look.where}`).toBeLessThan(LIMIT);
        expect(look.jump, `${name} jumps`).toBeLessThan(JUMP);
        if (name === 'grab') {
          expect(look.grip, 'somebody was held').not.toBeNull();
          for (const g of look.grip!) expect(g, 'both hands are on an arm, not beside it').toBeLessThan(0.012);
        }
      }
    }, 180_000);

  it('the same from the other side, close up, and with a back to the ropes', async () => {
    for (const shot of [{ side: 1 }, { gap: 640 }, { at: 3000 }, { at: -3000, side: 1 }] as Shot[]) {
      const look = await film('beasts/maw', 'beasts/oldkeys', BTN.grab, { ...shot, every: 4 });
      expect(look.depth, `${JSON.stringify(shot)}: ${look.where}`).toBeLessThan(LIMIT);
      expect(look.grip, JSON.stringify(shot)).not.toBeNull();
      expect(look.jump, JSON.stringify(shot)).toBeLessThan(JUMP);
    }
  }, 180_000);

  it('jumping over the other: nobody is thrown aside, and the two do not pass through each other', async () => {
    const look = await film('beasts/maw', 'beasts/oldkeys', BTN.up | BTN.right, { frames: 60, hold: 50, every: 3 });
    const [a, b] = (JSON.parse(look.fight) as FightState).fighters;
    expect(a.x, 'came down on the other side').toBeGreaterThan(b.x);
    expect(look.jump).toBeLessThan(JUMP);
    expect(look.depth, look.where).toBeLessThan(LIMIT * 1.5);
  }, 60_000);

  it('a blow stops at the body in its way and never comes out at the back or flickers', async () => {
    // the furthest a limb came out behind the spine, and the furthest it flickered while its pose held still
    const past = async (): Promise<{ behind: number; flicker: number }> => {
      let [worst, flicker] = [-Infinity, 0];
      const steps: THREE.Vector3[] = [];
      const spots: THREE.Vector3[] = [];
      const poses: THREE.Vector3[] = [];
      const real = Contact.prototype.solve;
      vi.spyOn(Contact.prototype, 'solve').mockImplementation(function (this: Contact, ...args) {
        const [[me, foe], , , , strikes] = args;
        const at = strikes[0] && me.shape.part(strikes[0].replace('hand', 'hand_').replace('foot', 'foot_'))!.bone;
        me.spot.updateMatrixWorld(true);
        const drawn = at && new THREE.Vector3().setFromMatrixPosition(at.matrixWorld).sub(me.spot.position);
        real.apply(this, args);
        if (!strikes[0]) {
          steps.length = spots.length = poses.length = 0;
          return;
        }
        const tip = me.shape.part(strikes[0].replace('hand', 'hand_').replace('foot', 'foot_'))!;
        // there and back again from one frame to the next, in any direction, while the animation itself holds still
        poses.push(drawn!);
        const still = poses.length > 2 && poses.at(-1)!.distanceTo(poses.at(-3)!) < 0.12;
        spots.push(tip.b.clone().sub(me.spot.position));
        if (spots.length > 1) steps.push(spots.at(-1)!.clone().sub(spots.at(-2)!));
        const [one, two] = [steps.at(-2), steps.at(-1)];
        if (still && one && two && one.dot(two) < 0) flicker = Math.max(flicker, Math.min(one.length(), two.length()));
        // level with the trunk: how far the hand or foot is behind the spine
        const [low, high] = [foe.shape.part('pelvis')!.a, foe.shape.part('neck')!.a];
        if (tip.b.y < low.y || tip.b.y > high.y) return;
        worst = Math.max(worst, tip.b.x - (low.x + (high.x - low.x) * ((tip.b.y - low.y) / (high.y - low.y))));
      });
      for (const [a, b] of PAIRS) for (const press of [BLOWS.jab, BLOWS.kick, BLOWS.heavy]) await film(a, b, press, { measure: false });
      vi.restoreAllMocks();
      return { behind: worst, flicker };
    };
    const held = await past();
    // a hand may go by at the side of the hip (8.5 cm past the spine line); without the step limbs come out 23 cm past it
    expect(held.behind).toBeLessThan(0.1);
    expect(held.flicker, 'flickers').toBeLessThan(0.12);
    // controls: only pushed out by the nearest way; and begun afresh every frame
    type Steps = Record<'stop' | 'resume' | 'settle', () => void>;
    const steps = Contact.prototype as unknown as Steps;
    const without = async (...names: (keyof Steps)[]): Promise<{ behind: number; flicker: number }> => {
      const was = names.map((n) => steps[n]);
      for (const n of names) steps[n] = () => undefined;
      try {
        return await past();
      } finally {
        names.forEach((n, i) => (steps[n] = was[i]));
      }
    };
    expect((await without('stop')).behind).toBeGreaterThan(0.2);
    expect((await without('resume', 'settle')).flicker).toBeGreaterThan(0.2);
  }, 60_000);

  it('blood starts on the skin of the one who was hit, not where the fist flew on to', async () => {
    for (const [name, press] of Object.entries(BLOWS)) {
      const from: [number, number][] = [];
      let skin: number[] = [];
      vi.spyOn(Gore.prototype, 'spray').mockImplementation((x, y) => {
        from.push([x, y]);
        skin = skinned(victim!).flatMap((m) => Array.from(m.points));
      });
      await film('beasts/maw', 'beasts/oldkeys', press, { measure: false });
      vi.restoreAllMocks();
      expect(from.length, name).toBeGreaterThan(0);
      if (name === 'grab') continue; // the bite is where the jaw is
      const [x, y] = from.at(-1)!;
      let best = Infinity;
      for (let i = 0; i < skin.length; i += 3) best = Math.min(best, Math.hypot(skin[i] - x, skin[i + 1] - y));
      expect(best, name).toBeLessThan(0.02);
    }
  }, 60_000);

  it('on low quality, with fewer steps, still nothing sinks in deep', async () => {
    for (const press of [BLOWS.heavy, BLOWS.sweep, BLOWS.grab]) {
      const look = await film('beasts/slab', 'beasts/gnash', press, { level: 'low', every: 3 });
      expect(look.depth, look.where).toBeLessThan(LIMIT * 1.5);
      expect(look.jump).toBeLessThan(JUMP);
    }
  }, 180_000);

  it('control: without the contact step the same blows go deep, and the fight itself is the same', async () => {
    const on = await film('beasts/maw', 'beasts/oldkeys', BTN.grab, { measure: false });
    vi.spyOn(Contact.prototype, 'solve').mockImplementation(() => undefined);
    const off = await film('beasts/maw', 'beasts/oldkeys', BTN.grab, { every: 6 });
    expect(off.depth).toBeGreaterThan(LIMIT * 3);
    expect(off.grip!.some((g) => g > 0.012), 'hands miss the arms').toBe(true);
    expect(off.fight).toBe(on.fight);
  }, 60_000);
});
