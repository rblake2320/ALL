/** W-073 clipping gate, part 'floor', half 2 of the looks (see gate.ts): fails on any penetration deeper than 15 mm not covered by allowlist.ts. */
import { describe, expect, it } from 'vitest';
import { lookName } from '../../../tools/clip-audit/audit';
import { describeFailures, fullGate, gateScenarios, LOOK_HALVES, runGate } from './gate';

describe.skipIf(!fullGate)('clipping gate: every clip on the floor x every look (real GLBs, real clips)', () => {
  it.each(LOOK_HALVES[1]!.map((l) => [lookName(l), l] as const))('%s: no interaction penetrates deeper than the threshold outside the allow-list', async (_name, look) => {
    const sc = gateScenarios('floor');
    expect(sc.length).toBeGreaterThan(0);
    const r = await runGate(sc, [look]);
    console.log(`[clip-gate:floor] ${r.evaluated} evaluations, ${r.allowed.length} allow-listed, ${r.failures.length} failures`);
    expect(r.evaluated).toBe(sc.length);
    expect(r.failures, describeFailures(r.failures)).toEqual([]);
  }, 600_000);
});
