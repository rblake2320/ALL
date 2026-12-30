/**
 * The soft light that fills shadows and rooms (src/render/lighting/lighting.ts). From Medium up it comes mostly from an
 * environment picture that the Low level leaves out; without anything in its place an evening at Low was nearly black
 * (first-time player's review, 2026-12-24). Every level must get the same amount.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { qualitySettings } from '../../../src/render/core/quality';
import { Lighting } from '../../../src/render/lighting/lighting';
import type { QualityLevel } from '../../../src/render/contracts';

/**
 * What a white wall gives back under the environment picture at strength 1, by the way it faces: measured in a browser
 * (three.js 0.180, softLightTexture through PMREMGenerator, 2026-12-25). `side` is the darkest of the four sides; with
 * three.js's RoomEnvironment, used until then, it was 0.561 (and 1.489 on the opposite side).
 */
const PICTURE = { up: 1.611, down: 0.676, side: 1.139 };

function fill(level: QualityLevel, minute: number, built = true): { up: number; down: number; side: number } {
  const scene = new THREE.Scene();
  const l = new Lighting(scene, { warn: () => undefined } as never);
  l.configure(qualitySettings(level));
  // there is no graphics chip here to draw the picture: stand in for it where the level has one
  const picture = built && qualitySettings(level).environment;
  if (picture) (l as unknown as { envRT: unknown }).envRT = { texture: null, dispose: () => undefined };
  l.update(minute, 0, new THREE.PerspectiveCamera(), 0, 30, 0);
  const grey = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const of = (c: THREE.Color): number => (grey(c) * l.hemi.intensity) / Math.PI;
  const room = picture ? scene.environmentIntensity : 0;
  const [sky, ground] = [of(l.hemi.color), of(l.hemi.groundColor)];
  const out = { up: sky + PICTURE.up * room, down: ground + PICTURE.down * room, side: (sky + ground) / 2 + PICTURE.side * room };
  l.dispose();
  return out;
}

describe('the fill light', () => {
  it.each([['noon', 720], ['7 PM', 1140], ['9 PM', 1260], ['midnight', 0], ['5 AM', 300]])('%s: Low gives a floor, a wall and a ceiling as much as High', (_n, minute) => {
    const [low, high] = [fill('low', minute), fill('high', minute)];
    expect(low.up / high.up).toBeGreaterThan(0.95);
    expect(low.up / high.up).toBeLessThan(1.05);
    expect(low.down / high.down).toBeGreaterThan(0.95);
    expect(low.down / high.down).toBeLessThan(1.05);
    expect(low.side / high.side).toBeGreaterThan(0.95);
    expect(low.side / high.side).toBeLessThan(1.05);
  });
  it('is enough to see a dark wooden floor by at night, at every level', () => {
    for (const level of ['low', 'medium', 'high', 'ultra'] as const) expect(fill(level, 1260).up, level).toBeGreaterThan(0.15);
  });
  it('does not change while the picture is still being made, or when it cannot be', () => {
    for (const minute of [720, 1260]) expect(fill('high', minute, false).up / fill('high', minute).up).toBeCloseTo(1, 1);
  });
  it('a night is still much darker than a day', () => {
    expect(fill('low', 1260).up).toBeLessThan(0.45 * fill('low', 720).up);
  });
});
