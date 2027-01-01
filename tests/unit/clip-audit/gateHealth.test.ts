import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { judgeEvaluation } from '../../../tools/clip-audit/gate';
import { lookName, type Evaluation } from '../../../tools/clip-audit/audit';
import { GATE_LOOKS, LOOK_HALVES } from './gate';

describe('sampled gate measurement health', () => {
  it.each([NaN, Infinity, -Infinity])('rejects a nonfinite penetration (%s)', (value) => {
    const e: Evaluation = { key: 'floor:read+book', look: 'waitress@h0.5', clip: 'read', verdict: 'PASS', times: [0.1],
      checks: [{ name: 'pen:item-body', value, verdict: 'PASS', detail: '', t: 0.1 }] };
    expect(judgeEvaluation(e).failures).toHaveLength(1);
  });
  it('rejects an explicit error and an empty evaluation', () => {
    const e: Evaluation = { key: 'floor:read+book', look: 'waitress@h0.5', clip: '', verdict: 'FAIL', times: [], checks: [] };
    expect(judgeEvaluation(e).failures).toHaveLength(1);
    expect(judgeEvaluation({ ...e, times: [0.1], checks: [{ name: 'error', value: 0, verdict: 'FAIL', detail: 'loader failed', t: 0 }] }).failures).toHaveLength(1);
  });
  it('rejects nonfinite sample and check times', () => {
    const e: Evaluation = { key: 'floor:read+book', look: 'waitress@h0.5', clip: 'read', verdict: 'PASS', times: [NaN],
      checks: [{ name: 'pen:item-body', value: 0, verdict: 'PASS', detail: '', t: NaN }] };
    expect(judgeEvaluation(e).failures.length).toBeGreaterThan(0);
  });
  it('deals every look to exactly one half, and every half of the slot and floor parts has its file', () => {
    expect(LOOK_HALVES.flat().map(lookName).sort()).toEqual(GATE_LOOKS.map(lookName).sort());
    for (const part of ['slotsA', 'slotsB', 'floor']) for (const h of LOOK_HALVES.keys()) {
      const file = readFileSync(join(__dirname, `gate-${part}${h + 1}.test.ts`), 'utf8');
      expect(file).toContain(`gateScenarios('${part}')`);
      expect(file).toContain(`LOOK_HALVES[${h}]`);
    }
  });
});
