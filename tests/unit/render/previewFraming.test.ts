import { describe, expect, it } from 'vitest';
import { previewFraming } from '../../../src/render/thumbs/previewStage';
import { defaultAppearance } from '../../../src/shared/appearance';

describe('CAZ preview framing for cast bodies', () => {
  it('is the same from three feet to seven, or the difference would not be seen', () => {
    const base = previewFraming(defaultAppearance());
    for (const look of [{ height: 1 }, { body: 'walker' }, { stature: 0.914 }, { stature: 2.134 }, { body: 'boss', stature: 2.134 }]) expect(previewFraming({ ...defaultAppearance(), ...look })).toEqual(base);
    // seven feet on the plinth are inside the picture, and use most of it
    const ang = Math.atan2(0.2 + 2.134 - base.y, base.z) - Math.atan2(base.lookY - base.y, base.z);
    expect(ang).toBeLessThan((14 * Math.PI) / 180);
    expect(ang).toBeGreaterThan((11 * Math.PI) / 180);
  });
  it('pulls back / raises for tall bosses so the head stays in frame; total on garbage', () => {
    const boss = previewFraming({ ...defaultAppearance(), body: 'boss', height: 1 });
    expect(boss.z).toBeGreaterThan(4.3);
    expect(boss.lookY).toBeGreaterThan(0.95);
    // top of the figure (plinth + 2.0 m x 1.06 + clearance) inside the vertical half-FOV
    const top = 0.2 + 2.0 * 1.06;
    const ang = Math.atan2(top - boss.y, boss.z) - Math.atan2(boss.lookY - boss.y, boss.z);
    expect(ang).toBeLessThan((14 * Math.PI) / 180);
    for (const j of [null, undefined, 7, 'x', { body: 'nope', height: NaN }]) {
      const f = previewFraming(j);
      expect(Number.isFinite(f.z + f.y + f.lookY)).toBe(true);
    }
  });
});
