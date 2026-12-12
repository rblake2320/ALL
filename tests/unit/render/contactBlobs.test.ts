/** Contact shadows for Low (src/render/core/contactBlobs.ts): patch sizing, refusal of garbage, and the instancing. */
import { describe, expect, it } from 'vitest';
import { BLOB_TRUNK_SIDE, BLOB_MAX_ALPHA, BLOB_MIN_HEIGHT, BLOB_MIN_SIDE, BLOB_SPREAD, ContactBlobs, blobFor } from '../../../src/render/core/contactBlobs';

describe('blobFor', () => {
  it('reaches past the footprint and darkens taller items more, within the cap', () => {
    const chair = blobFor({ w: 0.5, d: 0.5, h: 0.9 })!;
    const wardrobe = blobFor({ w: 1, d: 0.6, h: 2.1 })!;
    expect(chair.sx).toBeCloseTo(0.5 * (1 + BLOB_SPREAD));
    expect(wardrobe.sz).toBeCloseTo(0.6 * (1 + BLOB_SPREAD));
    expect(wardrobe.alpha).toBeGreaterThan(chair.alpha);
    for (const h of [0.2, 1, 3, 50]) expect(blobFor({ w: 1, d: 1, h })!.alpha).toBeLessThanOrEqual(BLOB_MAX_ALPHA);
  });
  it('gives small items a minimum patch, and flat items none', () => {
    const mug = blobFor({ w: 0.05, d: 0.05, h: 0.2 })!;
    expect(mug.sx).toBeCloseTo(BLOB_MIN_SIDE * (1 + BLOB_SPREAD));
    expect(blobFor({ w: 2, d: 3, h: BLOB_MIN_HEIGHT - 0.01 })).toBeNull(); // a rug
  });
  it('draws a trunk-sized patch under a tree, not one as wide as its crown', () => {
    const tree = blobFor({ w: 4.7, d: 3.8, h: 4.5 })!;
    expect(tree.sx).toBeCloseTo(BLOB_TRUNK_SIDE * (1 + BLOB_SPREAD));
    expect(tree.sz).toBeCloseTo(BLOB_TRUNK_SIDE * (1 + BLOB_SPREAD));
    // control: a long, low sofa keeps its own footprint
    expect(blobFor({ w: 1.8, d: 0.7, h: 0.9 })!.sx).toBeCloseTo(1.8 * (1 + BLOB_SPREAD));
  });
  it('never returns NaN for garbage', () => {
    for (const bad of [{ w: NaN, d: 1, h: 1 }, { w: 1, d: Infinity, h: 1 }, { w: -1, d: 1, h: 1 }, { w: 0, d: 1, h: 1 }, { w: '1', d: 1, h: 1 }, null, undefined, {}])
      expect(blobFor(bad as never)).toBeNull();
  });
});

describe('ContactBlobs', () => {
  it('draws nothing while off, one instance per pushed patch while on, and drops garbage', () => {
    const b = new ContactBlobs('t', 3);
    const p = blobFor({ w: 1, d: 1, h: 1 });
    b.begin();
    b.push(0, 0, 0, 0, p);
    b.end();
    expect(b.mesh.count).toBe(0);
    expect(b.mesh.visible).toBe(false);
    b.setEnabled(true);
    b.begin();
    b.push(1, 0, 2, 0.5, p);
    b.push(NaN, 0, 0, 0, p);
    b.push(0, 0, 0, 0, null);
    b.push(3, 0, 4, 0, p);
    b.end();
    expect(b.mesh.count).toBe(2);
    expect(b.mesh.visible).toBe(true);
    b.dispose();
  });
  it('stops at capacity instead of writing past the buffer', () => {
    const b = new ContactBlobs('t', 2);
    b.setEnabled(true);
    b.begin();
    for (let i = 0; i < 10; i++) b.push(i, 0, 0, 0, blobFor({ w: 1, d: 1, h: 1 }));
    b.end();
    expect(b.mesh.count).toBe(2);
    b.dispose();
  });
});
