/**
 * Sculpted yard models (tools/blender/objects/sources + sculpt.py): painted per vertex instead of textured, light
 * versions for phones, and every published file traceable to a recorded source.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENV_MODELS, PHYSICAL_BY_ID } from '../../../src/shared/catalog';
import { PHONE_LITE } from '../../../src/render/world/regionVisuals';
import { boundsOf, readGlb } from './glbReader';

const ROOT = join(__dirname, '..', '..', '..');
const SRC = join(ROOT, 'tools', 'blender', 'objects', 'sources');
const OUT = join(ROOT, 'public', 'assets', 'models', 'objects');

interface Source {
  masterSha256: string;
  concept: { tool: string; job: string; prompt: string };
  model: { tool: string; job: string };
  prep: { height: number; tris: number; lite?: number };
}
const sources = (JSON.parse(readFileSync(join(SRC, 'sources.json'), 'utf8')) as { sources: Record<string, Source> }).sources;
const IDS = Object.keys(sources);
const LITES = IDS.filter((id) => sources[id].prep.lite).map((id) => `${id}_lite`);

/** Raw COLOR_0 of the `Sculpt` primitives, 0..1 linear. */
function paint(file: string): { rgb: number[][]; componentType: number; images: number } {
  const buf = readFileSync(file);
  const jsonLen = buf.readUInt32LE(12);
  const j = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const bin = buf.subarray(20 + jsonLen + 8);
  const rgb: number[][] = [];
  let componentType = 0;
  for (const m of j.meshes) {
    for (const p of m.primitives) {
      if (j.materials[p.material].name !== 'Sculpt') continue;
      const a = j.accessors[p.attributes.COLOR_0];
      const v = j.bufferViews[a.bufferView];
      componentType = a.componentType;
      const size = { 5121: 1, 5123: 2, 5126: 4 }[a.componentType as 5121 | 5123 | 5126];
      const stride = v.byteStride ?? (a.type === 'VEC3' ? 3 : 4) * size;
      for (let i = 0; i < a.count; i++) {
        const at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + i * stride;
        rgb.push([0, 1, 2].map((k) => (size === 4 ? bin.readFloatLE(at + k * 4) : size === 2 ? bin.readUInt16LE(at + k * 2) / 65535 : bin[at + k] / 255)));
      }
    }
  }
  return { rgb, componentType, images: (j.images ?? []).length };
}

describe('sculpted sources', () => {
  it('lists exactly the source files on disk, each traceable to the model it came from', () => {
    expect(readdirSync(SRC).filter((f) => f.endsWith('.glb')).sort()).toEqual([...IDS, ...LITES].map((id) => `${id}.glb`).sort());
    for (const id of IDS) {
      const s = sources[id];
      expect(s.masterSha256, id).toMatch(/^[0-9a-f]{64}$/);
      for (const v of [s.concept.tool, s.concept.job, s.concept.prompt, s.model.tool, s.model.job]) expect(v, id).toBeTruthy();
    }
  });
});

describe.each([...IDS, ...LITES])('%s', (id) => {
  const file = join(OUT, `${id}.glb`);

  it('is published, untextured, and painted in 16-bit colour', () => {
    expect(existsSync(file)).toBe(true);
    const p = paint(file);
    expect(p.images).toBe(0);
    expect(p.componentType, 'COLOR_0 must stay uint16: 8-bit linear colour bands on dark bark').toBe(5123);
    expect(p.rgb.length).toBeGreaterThan(50);
  });

  it('has no unpainted (white) spots', () => {
    // a vertex that lost its paint would be neutral grey at the occlusion level: 0.58 or brighter in all channels
    const bare = paint(file).rgb.filter(([r, g, b]) => Math.min(r, g, b) > 0.57 && Math.max(r, g, b) - Math.min(r, g, b) < 0.01);
    expect(bare.length).toBe(0);
  });
});

describe('phone light versions', () => {
  it('cover every sculpted yard prop and point at real models', () => {
    const env = new Set<string>(ENV_MODELS.map((e) => e.id));
    expect(Object.values(PHONE_LITE).sort()).toEqual([...LITES].sort());
    for (const [full, lite] of Object.entries(PHONE_LITE)) {
      expect(env.has(full) || full in PHYSICAL_BY_ID, full).toBe(true);
      expect(env.has(lite!), lite).toBe(true);
    }
  });

  it('are far lighter than the full model and keep its silhouette', () => {
    for (const [full, lite] of Object.entries(PHONE_LITE)) {
      const a = readGlb(join(OUT, `${full}.glb`));
      const b = readGlb(join(OUT, `${lite}.glb`));
      expect(b.tris, lite).toBeLessThanOrEqual(700);
      expect(b.tris, lite).toBeLessThan(a.tris * 0.4);
      const A = boundsOf(readGlb(join(SRC, `${full}.glb`))); // the sculpt alone: the light one has no waving hand
      const B = boundsOf(b);
      for (const k of [0, 1, 2]) {
        const size = A.max[k] - A.min[k];
        expect(Math.abs(B.max[k] - A.max[k]), `${lite} max[${k}]`).toBeLessThan(size * 0.2);
        expect(Math.abs(B.min[k] - A.min[k]), `${lite} min[${k}]`).toBeLessThan(size * 0.2);
      }
    }
  });
});

describe('catalogue promises', () => {
  it('the gnarled tree is leafless, carries its raven and roots inside its tile', () => {
    const f = join(OUT, 'tree_gnarled.glb');
    const g = readGlb(f);
    // "Leafless year-round": green only as moss low on the trunk, never up in the crown
    const src = readGlb(join(SRC, 'tree_gnarled.glb'));
    const rgb = paint(join(SRC, 'tree_gnarled.glb')).rgb;
    const ys = src.nodes.flatMap((n) => Array.from(n.positions).filter((_, i) => i % 3 === 1));
    expect(ys.length).toBe(rgb.length);
    expect(rgb.filter(([r]) => r > 0.01).length).toBeGreaterThan(rgb.length / 2); // the reader really read colours
    expect(rgb.filter(([r, gr], i) => ys[i] > 2.2 && gr > r * 1.05).length).toBe(0);
    expect((g.json.materials ?? []).some((m) => m.name === 'Crow'), 'raven').toBe(true);
    let reach = 0;
    for (const n of g.nodes) {
      for (let i = 0; i < n.positions.length; i += 3) {
        if (n.positions[i + 1] < 1) reach = Math.max(reach, Math.abs(n.positions[i]), Math.abs(n.positions[i + 2]));
      }
    }
    expect(reach).toBeLessThan(0.66);
  });
});
