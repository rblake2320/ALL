/**
 * A fighter's own arms: never behind the back, never deep in the own trunk. Measured on the drawn triangles of every
 * fighter's body, in every blow, for the one who throws it and the one who takes it.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Contact } from '../../../src/render/arcade/contact';
import { loadBody } from './bodies';
import { BLOWS, files, film } from './film';
import { armsOf } from './ownArms';

const PAIRS = [['beasts/maw', 'beasts/oldkeys'], ['beasts/slab', 'beasts/gnash'], ['premium/sexton', 'premium/waitress']] as const;
beforeAll(async () => {
  for (const id of PAIRS.flat()) files.set(id, await loadBody(`${id}_low.glb`));
}, 60_000);
afterEach(() => void vi.restoreAllMocks());

/** The worst over a blow: metres a hand is behind the line of the shoulders, and metres an arm is inside the trunk. */
async function worst(a: string, b: string, press: number): Promise<{ behind: number; inside: number; at: string }> {
  const w = { behind: -Infinity, inside: 0, at: '' };
  const seen = (bodies: THREE.Object3D[], frame: number): void => {
    if (frame % 3) return;
    bodies.forEach((body, i) => {
      const { behind, inside } = armsOf(body, w.inside);
      if (behind > w.behind) Object.assign(w, { behind, at: `${[a, b][i]}, frame ${frame}` });
      w.inside = Math.max(w.inside, inside);
    });
  };
  await film(a, b, press, { measure: false, each: seen });
  return w;
}

describe('own arms, measured on the triangles', () => {
  for (const [a, b] of PAIRS) {
    it(`${a} and ${b}: no hand behind the back, no arm deep in the own trunk`, async () => {
      for (const [name, press] of Object.entries(BLOWS)) {
        const w = await worst(a, b, press);
        expect(w.behind, `${name}: ${w.at}`).toBeLessThan(0);
        expect(w.inside, name).toBeLessThan(0.08); // the upper end of a forearm resting on the ribs
      }
    }, 60_000);
  }
  it('control: without the step that keeps them out, arms go deep into the own trunk', async () => {
    vi.spyOn(Contact.prototype as unknown as { own: () => void }, 'own').mockImplementation(() => undefined);
    expect((await worst('beasts/maw', 'beasts/oldkeys', BLOWS.kick)).inside).toBeGreaterThan(0.1);
  }, 60_000);
  it('control: the ruler sees a hand that is behind the back, and not one that hangs at the side', () => {
    const body = clone(files.get('beasts/maw')!);
    expect(armsOf(body).behind).toBeLessThan(0.05);
    const at = (n: string): THREE.Vector3 => body.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
    const hand = body.getObjectByName('hand_L')!;
    // the body faces +z: 30 cm behind the spine
    const to = at('spine').add(new THREE.Vector3(0, 0, -0.3));
    hand.position.copy(hand.parent!.worldToLocal(to));
    expect(armsOf(body).behind).toBeGreaterThan(0.2);
  });
});
