/** The picture that lights shadows and rooms (src/render/lighting/softLight.ts): even all round, never too dark, right way up. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SOFT_LIGHT, softLight, softLightTexture } from '../../../src/render/lighting/softLight';

/** What a white surface facing `n` gives back: light from the whole sphere, weighted by the angle, over pi. */
function received(n: THREE.Vector3, from: (x: number, y: number, z: number) => number): number {
  let sum = 0;
  const [rows, cols] = [90, 180];
  for (let j = 0; j < rows; j++) {
    const c = -1 + (2 * (j + 0.5)) / rows;
    const s = Math.sqrt(1 - c * c);
    for (let i = 0; i < cols; i++) {
      const a = ((i + 0.5) / cols) * 2 * Math.PI;
      const [x, z] = [s * Math.cos(a), s * Math.sin(a)];
      sum += Math.max(0, x * n.x + c * n.y + z * n.z) * from(x, c, z);
    }
  }
  return (sum * (2 / rows) * ((2 * Math.PI) / cols)) / Math.PI;
}
const compass = Array.from({ length: 16 }, (_, i) => new THREE.Vector3(Math.cos((i * Math.PI) / 8), 0, Math.sin((i * Math.PI) / 8)));
const spread = (from: (x: number, y: number, z: number) => number): number => {
  const got = compass.map((n) => received(n, from));
  return Math.max(...got) / Math.min(...got);
};

describe('the soft light', () => {
  it('gives a wall the same light whichever way it faces', () => {
    expect(spread(softLight)).toBeLessThan(1.03); // the four panes make about 2%; RoomEnvironment measured 2.65
  });
  it('the check notices a lamp that stands on one side only', () => {
    expect(spread((x, y, z) => softLight(x, y, z) + (z > 0.8 ? 5 : 0))).toBeGreaterThan(1.5);
  });
  it('gives floors, ceilings and walls the amounts the other quality levels are matched to', () => {
    expect(received(new THREE.Vector3(0, 1, 0), softLight)).toBeCloseTo(SOFT_LIGHT.up, 2);
    expect(received(new THREE.Vector3(0, -1, 0), softLight)).toBeCloseTo(SOFT_LIGHT.down, 2);
    const walls = compass.map((n) => received(n, softLight));
    expect(walls.reduce((a, b) => a + b, 0) / walls.length).toBeCloseTo(SOFT_LIGHT.side, 2);
  });
  it('is a real picture: finite, never black, brighter above, with something for metal to reflect', () => {
    const t = softLightTexture();
    const { data, width, height } = t.image as unknown as { data: Uint16Array; width: number; height: number };
    const at = (row: number, col: number): number => THREE.DataUtils.fromHalfFloat(data[(row * width + col) * 4]);
    let [low, high] = [Infinity, 0];
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) [low, high] = [Math.min(low, at(j, i)), Math.max(high, at(j, i))];
    expect(low).toBeGreaterThan(0.2);
    expect(Number.isFinite(high)).toBe(true);
    expect(high / low).toBeGreaterThan(4);
    expect(at(height - 1, 0)).toBeGreaterThan(at(0, 0)); // PMREMGenerator reads the first row as straight down
    expect(t.mapping).toBe(THREE.EquirectangularReflectionMapping);
    t.dispose();
  });
});
