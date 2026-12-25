/**
 * The soft light that fills shadows and rooms: a small sky picture worked out from a formula (nothing to download).
 *
 * It replaces three.js's RoomEnvironment, a photo studio whose lamps stand on some sides only: a white wall facing +z got
 * 2.7 times the light of one facing -z, so the walls with their backs to the lamps were nearly black. Here every
 * compass direction gets the same. Floors and ceilings keep the amount they had, and walls get what the Low level, which
 * has no picture, already gave them.
 */
import * as THREE from 'three';

/**
 * What a white surface gives back under the picture at strength 1, by the way it faces. Up and down are what the studio
 * gave; sideways is the middle of the two, which is what the hemisphere light of the Low level gives a wall. Measured in
 * a browser (three.js 0.180, PMREMGenerator): 1.61 up, 0.68 down, 1.14 to 1.15 on the four sides.
 */
export const SOFT_LIGHT = { up: 1.632, down: 0.701, side: 1.166 } as const;

const W = 256;
const H = 128;
/** Four soft "windows", one per diagonal: brass, chrome and glass need something bright to reflect. */
const PANE = { height: 0.5, tall: 0.2, wide: 0.24, bright: 2.2 } as const;

/** Brightness of the panes in a direction; `c` is the height (1 straight up), `az` the compass angle. Pure. */
function panes(c: number, az: number): number {
  const quarter = Math.PI / 2;
  const off = az - quarter / 2 - Math.round((az - quarter / 2) / quarter) * quarter;
  return PANE.bright * Math.exp(-(((c - PANE.height) / PANE.tall) ** 2) - (off / PANE.wide) ** 2);
}

/** Share of the light from height `c` that lands on a surface facing up, down or sideways (whole ring, over pi). */
function ring(c: number): { up: number; down: number; side: number } {
  return { up: 2 * Math.max(0, c), down: 2 * Math.max(0, -c), side: (2 / Math.PI) * Math.sqrt(Math.max(0, 1 - c * c)) };
}

/**
 * The plain part of the picture is a + b*c + d*c². Solves a, b and d so that with the panes the three amounts of
 * SOFT_LIGHT come out. For a + b*c + d*c²: up = a + 2b/3 + d/2, down = a - 2b/3 + d/2, side = a + d/4.
 */
function solve(): { a: number; b: number; d: number } {
  const from = { up: 0, down: 0, side: 0 };
  const n = 400;
  const m = 64;
  for (let i = 0; i < n; i++) {
    const c = -1 + (2 * (i + 0.5)) / n;
    let mean = 0;
    for (let j = 0; j < m; j++) mean += panes(c, ((j + 0.5) / m) * 2 * Math.PI) / m;
    const r = ring(c);
    from.up += (mean * r.up * 2) / n;
    from.down += (mean * r.down * 2) / n;
    from.side += (mean * r.side * 2) / n;
  }
  const up = SOFT_LIGHT.up - from.up;
  const down = SOFT_LIGHT.down - from.down;
  const side = SOFT_LIGHT.side - from.side;
  const d = 4 * ((up + down) / 2 - side);
  return { a: side - d / 4, b: (3 * (up - down)) / 4, d };
}

let plain: { a: number; b: number; d: number } | null = null;

/** Brightness of the picture in a direction (unit vector, y up). Pure. */
export function softLight(x: number, y: number, z: number): number {
  plain ??= solve();
  return plain.a + plain.b * y + plain.d * y * y + panes(y, Math.atan2(z, x));
}

/** The picture as an equirectangular texture for PMREMGenerator. Half floats: every WebGL2 chip can smooth those. */
export function softLightTexture(): THREE.DataTexture {
  const data = new Uint16Array(W * H * 4);
  const one = THREE.DataUtils.toHalfFloat(1);
  for (let j = 0; j < H; j++) {
    const v = ((j + 0.5) / H - 0.5) * Math.PI; // the first row is straight down
    for (let i = 0; i < W; i++) {
      const u = ((i + 0.5) / W - 0.5) * 2 * Math.PI;
      const k = THREE.DataUtils.toHalfFloat(softLight(Math.cos(v) * Math.cos(u), Math.sin(v), Math.cos(v) * Math.sin(u)));
      data.set([k, k, k, one], (j * W + i) * 4);
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType, THREE.EquirectangularReflectionMapping, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, THREE.LinearFilter, THREE.LinearFilter);
  t.needsUpdate = true;
  return t;
}
