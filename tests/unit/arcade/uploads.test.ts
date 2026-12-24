/**
 * Characters that players bring fight like the game's own: converted as the game converts them, in the real stage, giving
 * and taking every blow. Measured on the triangles. Covers person-shaped bodies in any naming, size and direction.
 * Not covered, and known not to pass yet: big heads on short arms (docs/ARCADE_FIGHT.md, "What does not work yet").
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { makeCharacter, type CharacterOptions } from '../../lib/makeCharacter.mjs';
import { convert } from '../own-characters/support';
import { loadBody, openBody } from './bodies';
import { BLOWS, files, film } from './film';
import { armsOf } from './ownArms';

const MADE: Record<string, CharacterOptions> = { 'one naming': {}, 'another naming': { naming: 'snake' }, 'in centimetres': { scale: 100 }, 'very small': { scale: 0.01 }, 'facing backwards': { yaw: Math.PI } };
const FOE = 'beasts/maw';
beforeAll(async () => {
  files.set(FOE, await loadBody(`${FOE}_low.glb`));
  for (const [name, o] of Object.entries(MADE)) files.set(name, await openBody(Buffer.from((await convert(makeCharacter({ picture: false, ...o }))).glb)));
}, 60_000);

describe('characters that players bring, in a fight', () => {
  for (const mine of Object.keys(MADE)) {
    it(`${mine}: bodies touch and do not merge, arms stay out of the own body, hands hold`, async () => {
      for (const [name, press] of Object.entries(BLOWS)) for (const [a, b] of [[mine, FOE], [FOE, mine]]) {
        const own = { behind: -Infinity, inside: 0 };
        const look = await film(a, b, press, {
          each: (bodies, frame) => {
            if (frame % 6) return;
            const o = armsOf(bodies[a === mine ? 0 : 1], own.inside);
            own.behind = Math.max(own.behind, o.behind);
            own.inside = Math.max(own.inside, o.inside);
          },
        });
        const what = `${a}, ${name} on ${b}`;
        expect(look.depth, `${what}: ${look.where}`).toBeLessThan(0.036);
        expect(look.jump, what).toBeLessThan(0.07);
        // whoever is knocked over lets an arm trail behind in the fall
        if (a === mine) expect(own.behind, `${what}: hand behind the back`).toBeLessThan(0);
        expect(own.inside, `${what}: arm in the own body`).toBeLessThan(0.08);
        // held by the brought character, one hand must hold; by the game's own, both
        if (name === 'grab') expect(look.grip![a === mine ? 0 : 1], what).toBeLessThan(0.012);
      }
    }, 60_000);
  }
});
