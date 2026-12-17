import { expect } from 'vitest';
import type { WorldState } from '../../../src/sim/types';
import { LINEAGE_RE } from '../../../src/shared/lineage';

/**
 * Every import stamps a fresh lineage on the world (src/shared/lineage.ts). Assert it is there and well formed, and
 * give back the world without it, so a test can still compare everything else byte for byte with the original.
 */
export function importedWorld(world: WorldState): WorldState {
  expect(world.lineage).toMatch(LINEAGE_RE);
  const { lineage: _lineage, ...rest } = world;
  return rest as WorldState;
}
