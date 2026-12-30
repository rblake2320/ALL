/**
 * W-073 request D1 (docs/contract-requests/clipping.md): a fridge door must not swing into the zombie using it.
 *
 * The door is a `door` node whose GLB extras carry `openAngle` (radians); the renderer swings it open while the
 * fridge is in use. This runs the clipping audit on every fridge interaction with the door open, on every
 * look of the gate, and holds what the door leaf does to the body.
 *
 * Measured on the mascot (the widest body), deepest contact with the leaf by open angle: 97-100 degrees (as
 * shipped) 98-99 mm, 110 degrees 57-61 mm, 115 degrees 37-50 mm, 120 degrees 23 mm, 125 degrees none.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluate, lookName } from '../../../tools/clip-audit/audit';
import { buildMatrix, type SlotScenario } from '../../../tools/clip-audit/scenarios';
import { readGlb } from '../models/glbReader';
import { fullGate, GATE_LOOKS } from './gate';

const FRIDGES = ['fridge_humming', 'fridge_cryo'];
const MODELS = join(__dirname, '..', '..', '..', 'public', 'assets', 'models', 'objects');

/**
 * Known contacts, capped at measured x 1.1 + 3 mm like the rows of premiumBaseline.json. The rebuilt Big Lug is 1 m wide: scrubbing the
 * fridge, his hand reaches into the leaf. 130 degrees instead of 125 takes off only 1 to 5 mm; the movement has to change (W-205).
 */
const KNOWN_MM: Readonly<Record<string, number>> = {
  'slot:fridge_humming#front:clean boss@h0.5': 50,
  'slot:fridge_humming#front:clean boss@h0.5,low': 44,
  'slot:fridge_cryo#front:clean boss@h0.5': 31,
  'slot:fridge_cryo#front:clean boss@h0.5,low': 34,
};

describe('fridge doors open away from the user (W-073 D1)', () => {
  it.each(FRIDGES)('%s: the door opens between 110 and 130 degrees', (id) => {
    const g = readGlb(join(MODELS, `${id}.glb`));
    const door = g.json.nodes!.find((n) => n.name === 'door') as unknown as { extras: { part: string; openAngle: number } };
    expect(door.extras.part).toBe('door');
    expect(Math.abs(door.extras.openAngle)).toBeGreaterThanOrEqual((110 * Math.PI) / 180 - 1e-6);
    expect(Math.abs(door.extras.openAngle)).toBeLessThanOrEqual((130 * Math.PI) / 180);   // no further than it needs: the leaf sweeps the tile beside the fridge
    expect(door.extras.openAngle).toBeLessThan(0);                                         // left hinge, swings to the front
  });

  it.each(FRIDGES)('%s: the door node says which side it hinges on, and that is where the hinge is', (id) => {
    const g = readGlb(join(MODELS, `${id}.glb`));
    const door = g.json.nodes!.find((n) => n.name === 'door') as unknown as {
      translation: number[]; extras: { hingeSide: string; openAngle: number };
    };
    expect(['left', 'right']).toContain(door.extras.hingeSide);
    // object-local, seen from the front (+Z): left is -X. The hinge is the door node's own origin.
    expect(Math.abs(door.translation[0]!)).toBeGreaterThan(0.2);
    expect(door.extras.hingeSide).toBe(door.translation[0]! < 0 ? 'left' : 'right');
    // a left hinge opens with a negative angle (the free edge swings to the front), a right hinge with a positive one
    expect(Math.sign(door.extras.openAngle)).toBe(door.extras.hingeSide === 'left' ? -1 : 1);
  });

  // the audit part runs with the full gate (`npm run clip:gate`), like the other gate suites; the angle is checked always
  it.skipIf(!fullGate).each(FRIDGES.flatMap((id) => GATE_LOOKS.map((look) => [id, lookName(look), look] as const)))('%s, %s: with the door open, no interaction puts the body deeper than 15 mm into the door leaf, known contacts capped', async (id, _name, look) => {
    const scenarios = buildMatrix().filter((s): s is SlotScenario => s.kind === 'slot' && s.objectId === id);
    expect(scenarios.length).toBeGreaterThan(0);
    const rows: string[] = [];
    const deep: string[] = [];
    for (const sc of scenarios) {
      const ev = await evaluate(sc, look, { times: 6, rot: 0 });
      for (const c of ev.checks) {
        if (!/door_leaf/.test(c.detail)) continue;
        rows.push(`${sc.key} ${ev.look} ${c.name} ${c.value.toFixed(1)} mm ${c.detail}`);
        if (c.value > (KNOWN_MM[`${sc.key} ${ev.look}`] ?? 15)) deep.push(rows[rows.length - 1]!);
      }
    }
    console.log(`[fridge-door] ${id} ${lookName(look)}: ${scenarios.length} scenarios; door-leaf contacts:\n${rows.join('\n') || '(none)'}`);
    expect(deep).toEqual([]);
  }, 600000);
});
