/**
 * Rebuilt bodies of Create-a-Zombie (W-190, D-103): one id, two files. Against the REAL published files and manifest: the
 * light file stands in the old one's place and inside the old limits, the detailed one has its own, both say what they
 * are. Then the loader: the graphics level picks the file, a detailed file that cannot be had falls back to the light
 * one, and a manifest cannot send it anywhere else. Bodies that have not been rebuilt load as they always did.
 */
import * as THREE from 'three';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCastManifest } from '../../../src/render/characters/cast';
import { createCharacterFactory, type ZombieRigDebug } from '../../../src/render/characters/index';
import { ANIM_STATES, defaultAppearance, intactLimbs } from '../../../src/shared/appearance';
import type { CastBodyId } from '../../../src/shared/cast';
import type { PremiumDetail } from '../../../src/shared/premiumBodies';
import { REBUILT_BODY_IDS } from '../../../tools/clip-audit/gate';
import { CAST_BONES, GLB_BYTES_BUDGET, TEX_MAX, TRI_BUDGET, images, jointNames, parseGlb, sha256, triangles as trianglesOf } from '../cast-assets/helpers';
import { parseGlbWithoutTextures } from './castFixture';
import { ROOT, loadGltf } from './helpers';

const ASSETS = resolve(ROOT, 'public/assets');
const DIR = 'models/characters/cast';
/* eslint-disable @typescript-eslint/no-explicit-any */
const manifest = JSON.parse(readFileSync(resolve(ASSETS, 'manifest.cast.json'), 'utf8')) as any;
const limits = JSON.parse(readFileSync(resolve(ROOT, 'tools/blender/cast/premium/creator.json'), 'utf8')) as any;
const rebuilt: any[] = manifest.bodies.filter((b: any) => 'high' in b);
const file = (f: string): Buffer => readFileSync(resolve(ASSETS, f));

describe('the files', () => {
  it('every body with a detailed file goes through the clipping gate in both files, and only those have one', () => {
    expect(rebuilt.map((b) => b.id).sort()).toEqual([...REBUILT_BODY_IDS].sort());
    const detailed = readdirSync(resolve(ASSETS, DIR)).filter((f) => f.endsWith('_high.glb'));
    expect(detailed.sort()).toEqual(rebuilt.map((b) => `${b.id}_high.glb`).sort());
  });

  it.each(rebuilt.map((b) => [b.id as string, b]))('%s: both files are what the manifest says, on the same bones, each inside its own limits', (id, b) => {
    const { high } = limits.representations;
    for (const [e, most] of [[b, { tris: TRI_BUDGET, bytes: GLB_BYTES_BUDGET, tex: TEX_MAX }], [b.high, { tris: high.triBudget, bytes: high.bytesBudget, tex: high.texBase }]] as const) {
      const raw = file(e.file);
      expect(raw.length, e.file).toBe(e.bytes);
      expect(sha256(raw), e.file).toBe(e.sha256);
      const g = parseGlb(raw);
      expect(trianglesOf(g)).toBe(e.triangles);
      expect(e.triangles).toBeLessThanOrEqual(most.tris);
      expect(e.bytes).toBeLessThanOrEqual(most.bytes);
      expect(images(g)).toHaveLength(3);
      for (const im of images(g)) expect(Math.max(...(im.size ?? [Infinity]))).toBeLessThanOrEqual(most.tex);
      expect(jointNames(g).sort()).toEqual([...CAST_BONES].sort());
      expect(g.json.animations ?? []).toEqual([]);
    }
    expect(b.file).toBe(`${DIR}/${id}.glb`);
    expect(b.high.file).toBe(`${DIR}/${id}_high.glb`);
    expect(b.high.triangles).toBeGreaterThan(b.triangles * 3);
    // one body, two levels of detail: what the runtime places it by may not differ
    for (const k of ['pelvisRest', 'pelvisScale', 'seatPelvisOffset', 'lyingOffset']) expect(b.high[k], k).toEqual(b[k]);
    expect(existsSync(resolve(ASSETS, `ui/cast/${id}.webp`))).toBe(true);
  });

  it('the total of the detailed files is stated and inside its budget; every one has an origin on record', () => {
    expect(manifest.highBytes).toBe(rebuilt.reduce((s, b) => s + b.high.bytes, 0));
    expect(manifest.highBytes).toBeLessThanOrEqual(limits.highBytesBudget);
    const origin = readFileSync(resolve(ROOT, 'tools/blender/cast/premium/CREATOR_PROVENANCE.md'), 'utf8');
    for (const b of rebuilt) expect(origin, b.id).toMatch(new RegExp(`^\\| \`${b.id}\` \\|.*\`[0-9a-f]{64}\` \\|$`, 'm'));
  });
});

interface Setup { urls: string[]; warnings: string[]; f: ReturnType<typeof createCharacterFactory> }
function setup(o: { detail?: PremiumDetail; fail?: (url: string) => boolean; manifest?: unknown; online?: () => boolean } = {}): Setup {
  const h: Setup = { urls: [], warnings: [], f: null as unknown as Setup['f'] };
  h.f = createCharacterFactory({
    baseUrl: '/assets/',
    gltf: loadGltf(),
    warn: (m) => h.warnings.push(m),
    premiumDetail: o.detail ? () => o.detail! : undefined,
    online: o.online,
    loadCast: async (url) => {
      h.urls.push(url.replace(`/assets/${DIR}/`, ''));
      if (o.fail?.(url)) throw new Error('HTTP 404');
      return parseGlbWithoutTextures(file(url.replace(/^\/assets\//, '')));
    },
    loadCastManifest: async (url) => (url.endsWith('manifest.premium.json') ? { bodies: [] } : o.manifest ?? manifest),
  });
  return h;
}
async function make(h: Setup, body: string): Promise<ZombieRigDebug> {
  const r = h.f.create({ ...defaultAppearance(), body: body as CastBodyId }, intactLimbs()) as ZombieRigDebug;
  await h.f.ready;
  await h.f.castSettled();
  return r;
}
const drawn = (r: ZombieRigDebug): number => {
  let n = 0;
  r.root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh) n += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
  });
  return n;
};

describe('the loader', () => {
  it('takes the detailed file on High and Ultra, the light one on Low and Medium, and plays every movement on both', async () => {
    for (const id of REBUILT_BODY_IDS) for (const [detail, name, tris] of [['high', `${id}_high.glb`, 30_000], ['low', `${id}.glb`, 8_800]] as const) {
      const h = setup({ detail });
      const r = await make(h, id);
      expect(h.urls).toEqual([name]);
      expect(h.warnings).toEqual([]);
      expect(r.kind).toBe('cast');
      // eyelids (add_face.py) come on top of the sculpt, and stay within the file's budget
      let lids = 0;
      r.root.traverse((o) => { const f = o.userData.face as { indices: number } | undefined; if (f) lids += ((o as THREE.Mesh).geometry.index!.count - f.indices) / 3; });
      expect(Math.abs(drawn(r) - lids - tris)).toBeLessThan(200);
      expect(drawn(r)).toBeLessThanOrEqual(detail === 'high' ? 30_500 : 9_000);
      for (const a of ANIM_STATES) {
        r.setAnim(a);
        r.update(0.1);
        expect(r.root.getObjectByName('pelvis')!.quaternion.toArray().every(Number.isFinite), a).toBe(true);
      }
      h.f.dispose();
    }
  });

  it('a body that has not been rebuilt has one file at every level', async () => {
    for (const detail of ['high', 'low'] as const) {
      const h = setup({ detail });
      await make(h, 'granny');
      expect(h.urls).toEqual(['granny.glb']);
      h.f.dispose();
    }
  });

  it('a detailed file that cannot be loaded: the light one, one warning, no second try', async () => {
    const h = setup({ detail: 'high', fail: (u) => u.includes('_high') });
    const r = await make(h, 'walker');
    expect(h.urls).toEqual(['walker_high.glb', 'walker.glb']);
    expect(h.warnings).toHaveLength(1);
    expect(h.warnings[0]).toMatch(/high-detail file of 'walker'/);
    expect(r.kind).toBe('cast');
    expect(drawn(r)).toBeLessThan(9000);
    await make(h, 'walker');
    expect(h.urls).toHaveLength(2);
    h.f.dispose();
  });

  it('neither file: the classic body stands in; a light file that fails never asks for the heavy one', async () => {
    const both = setup({ detail: 'high', fail: () => true });
    expect((await make(both, 'walker')).kind).toBe('gltf');
    expect(both.urls).toEqual(['walker_high.glb', 'walker.glb']);
    const light = setup({ detail: 'low', fail: () => true });
    expect((await make(light, 'walker')).kind).toBe('gltf');
    expect(light.urls).toEqual(['walker.glb']);
  });

  it('nothing is fetched while there is no connection', async () => {
    const h = setup({ detail: 'high', online: () => false });
    expect((await make(h, 'walker')).kind).toBe('gltf');
    expect(h.urls).toEqual([]);
    expect(h.warnings).toEqual([]);
  });

  it('a detailed file may only be the body\'s own: every other name is ignored and the light file is used', () => {
    const walker = manifest.bodies.find((b: any) => b.id === 'walker');
    const entry = (high: unknown): { file: string; high: { file: string } | null } => parseCastManifest({ ...manifest, bodies: [{ ...walker, high }] }).get('walker')!;
    expect(entry(walker.high).high!.file).toBe(`${DIR}/walker_high.glb`);
    for (const bad of [
      { ...walker.high, file: `${DIR}/granny_high.glb` }, { ...walker.high, file: `${DIR}/walker.glb` }, { ...walker.high, file: '../../secrets_high.glb' },
      { ...walker.high, file: 'https://evil.example/walker_high.glb' }, { ...walker.high, file: `${DIR}/../cast/walker_high.glb` }, { ...walker.high, file: null }, { ...walker.high, file: ['x'] },
      {}, [], 'walker_high.glb', 7, null, undefined, true,
    ]) {
      const e = entry(bad);
      expect(e.high, JSON.stringify(bad)).toBeNull();
      expect(e.file).toBe(`${DIR}/walker.glb`);
    }
    // numbers that are no numbers fall back to the defaults, they do not reach the rig
    const odd = parseCastManifest({ ...manifest, bodies: [{ ...walker, high: { ...walker.high, pelvisScale: 'big', headTop: -3, seatPelvisOffset: [1, 2] } }] }).get('walker')!.high!;
    expect([odd.pelvisScale, odd.headTop, odd.seatPelvisOffset]).toEqual([null, null, null]);
  });
});
