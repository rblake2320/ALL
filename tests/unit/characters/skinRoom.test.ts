/**
 * Every part of a body gets its share of the picture (W-207). Half of the Gamer's face and of the king's came out smeared because a
 * piece of the texture layout was pressed into a few pixels, and the Streamer was blurred all over because a spike took the room; every
 * other check of the files passed. The layout step (prep_source.py `uneven`) refuses both now; this holds the published files to it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PREMIUM_BODY_IDS } from '../../../src/shared/premiumBodies';
import { REBUILT_BODY_IDS } from '../../../tools/clip-audit/gate';

interface Skin { pos: Float32Array; uv: Float32Array; tri: Uint16Array | Uint32Array }

function skinOf(file: string): Skin {
  const b = readFileSync(resolve('public/assets/models/characters', file));
  const n = b.readUInt32LE(12);
  const j = JSON.parse(b.toString('utf8', 20, 20 + n)) as {
    accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number }[]; bufferViews: { byteOffset?: number }[];
    meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
  };
  const p = j.meshes[0]!.primitives[0]!;
  const bytes = (i: number, size: number): ArrayBuffer => {
    const a = j.accessors[i]!, o = 28 + n + (j.bufferViews[a.bufferView]!.byteOffset ?? 0) + (a.byteOffset ?? 0);
    return b.buffer.slice(b.byteOffset + o, b.byteOffset + o + a.count * size) as ArrayBuffer;
  };
  const wide = j.accessors[p.indices]!.componentType === 5125;
  return {
    pos: new Float32Array(bytes(p.attributes.POSITION!, 12)), uv: new Float32Array(bytes(p.attributes.TEXCOORD_0!, 8)),
    tri: wide ? new Uint32Array(bytes(p.indices, 4)) : new Uint16Array(bytes(p.indices, 2)),
  };
}

/** Share of the skin with less than a quarter of the usual texture per metre, and share of the picture in use. */
function room({ pos, uv, tri }: Skin): { smeared: number; used: number } {
  const rows: [scale: number, skin: number][] = [];
  let skin = 0, used = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t]!, tri[t + 1]!, tri[t + 2]!];
    const e = [0, 1, 2].map((k) => pos[b * 3 + k]! - pos[a * 3 + k]!), f = [0, 1, 2].map((k) => pos[c * 3 + k]! - pos[a * 3 + k]!);
    const area = Math.hypot(e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!) / 2;
    const flat = Math.abs((uv[b * 2]! - uv[a * 2]!) * (uv[c * 2 + 1]! - uv[a * 2 + 1]!) - (uv[b * 2 + 1]! - uv[a * 2 + 1]!) * (uv[c * 2]! - uv[a * 2]!)) / 2;
    skin += area; used += flat;
    rows.push([Math.sqrt(flat / Math.max(area, 1e-12)), area]);
  }
  rows.sort((x, y) => x[0] - y[0]);
  let sum = 0, usual = 0;
  for (const [s, area] of rows) { sum += area; if (sum >= skin / 2) { usual = s; break; } }
  let thin = 0;
  for (const [s, area] of rows) if (s < usual / 4) thin += area;
  return { smeared: thin / skin, used };
}

const FILES = [...REBUILT_BODY_IDS.flatMap((b) => [`cast/${b}_high.glb`, `cast/${b}.glb`]), ...PREMIUM_BODY_IDS.flatMap((b) => [`premium/${b}.glb`, `premium/${b}_low.glb`])];

describe('texture room of rebuilt and premium bodies', () => {
  it.each(FILES)('%s: no part is smeared, and the picture is used', (file) => {
    const r = room(skinOf(file));
    expect(r.smeared, 'share of the skin that is smeared').toBeLessThan(0.02);
    expect(r.used, 'share of the picture in use').toBeGreaterThan(0.35);
    expect(r.used, 'nothing lies outside the picture or twice on one spot').toBeLessThan(1);
  });

  it('control: a head pressed into a corner, and a layout shrunk by a spike, are both noticed', () => {
    const s = skinOf('cast/walker_high.glb');
    const head = { ...s, uv: s.uv.slice() };
    for (let i = 0; i < s.pos.length / 3; i++) if (s.pos[i * 3 + 1]! > 1.45) { head.uv[i * 2] = 0.5 + head.uv[i * 2]! * 0.02; head.uv[i * 2 + 1] = 0.5 + head.uv[i * 2 + 1]! * 0.02; }
    expect(room(head).smeared).toBeGreaterThan(0.05);
    expect(room({ ...s, uv: s.uv.map((v) => v * 0.4) }).used).toBeLessThan(0.35);
  });
});
