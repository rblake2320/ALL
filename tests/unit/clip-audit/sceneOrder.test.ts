import { afterAll, describe, expect, it } from 'vitest';
import { evaluate, lookName } from '../../../tools/clip-audit/audit';
import { GATE_LOOKS, GATE_OPTIONS, GATE_PARTS, gateScenarios } from '../../../tools/clip-audit/gate';
import { disposeRigs } from '../../../tools/clip-audit/rigs';

/**
 * A scene measures the same whatever was measured before it. Bodies used to be shared between scenes: a book still in
 * the hand from a reading scene was measured where reading had put it, and idle sway went on from where it was, so
 * adding one object to the catalogue moved numbers of objects nobody had touched.
 */
describe('clip audit: the order of the scenes does not matter', () => {
  const all = GATE_PARTS.flatMap((p) => gateScenarios(p));
  const scene = (key: string) => { const s = all.find((x) => x.key === key); if (!s) throw new Error(key); return s; };
  const measure = async (key: string, look: string) => (await evaluate(scene(key), GATE_LOOKS.find((l) => lookName(l) === look)!, GATE_OPTIONS)).checks.map((c) => [c.name, c.value]);
  afterAll(disposeRigs);

  it.each([
    ['classic@h0.5', 'slot:shelf_moldering#front:pickup+book', 'slot:sofa_velvet#sit1:sitRead+book'],
    ['classic@h0.5', 'slot:sofa_velvet#sit1:sit', 'slot:sofa_velvet#sit1:sitEat+plate'],
    ['boss@h0.5', 'floor:talk', 'floor:cheer'],
    ['tourist@h0.5', 'slot:mirror_cracked#front:admire', 'floor:talk'],
    ['fisherman@h0.5,low', 'slot:plant_carnivorous#use~a1:pickup', 'slot:plant_carnivorous#use:pickup'],
  ])('%s: %s after %s', async (look, key, before) => {
    disposeRigs();
    const alone = await measure(key, look);
    disposeRigs();
    await measure(before, look);
    expect(await measure(key, look)).toEqual(alone);
  }, 120_000);
});
