/**
 * Look pass (contact shading, 3D lawn, character material light). Proves:
 *  1. contact shading exists only where the composer does, sits right after the scene pass, reads that pass's own depth
 *     (both composer buffers carry one), and its half-size buffer survives garbage sizes;
 *  2. the shader takes depth and position from the same pixel centre (the banding defect found while building it);
 *  3. the lawn grows only on open ground: never on a floor, never on the sidewalk row or past the lot; it is repeatable,
 *     and painting one floor moves no blade elsewhere; garbage lots give no lawn instead of a throw or a huge buffer;
 *  4. the layer rebuilds only when something it shows changed, frees what it drops, and holds still under reduced motion;
 *  5. every shader edit on zombies and grass really lands in three.js's standard material (a renamed chunk would make
 *     the edit vanish without an error).
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { PostPipeline } from '../../../src/render/core/post';
import { AmbientOcclusionPass, aoBufferSize } from '../../../src/render/core/ambientOcclusion';
import { QUALITY_LEVELS, qualitySettings } from '../../../src/render/core/quality';
import { LawnLayer, lawnTufts, type LawnLot } from '../../../src/render/world/lawn';
import { createRigUniforms, patchMaterial } from '../../../src/render/characters/materials';

const fakeGl = () =>
  ({ getPixelRatio: () => 1, getSize: (v: THREE.Vector2) => v.set(640, 360), capabilities: { isWebGL2: true }, extensions: { has: () => true } }) as unknown as THREE.WebGLRenderer;

type Inner = { composer: { passes: object[]; renderTarget1: THREE.WebGLRenderTarget; renderTarget2: THREE.WebGLRenderTarget } | null };

function pipeline(level: string) {
  const post = new PostPipeline(fakeGl(), new THREE.Scene(), new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 400));
  post.configure(qualitySettings(level), 640, 360, 1);
  return { post, composer: (post as unknown as Inner).composer };
}

function lot(over: Partial<LawnLot> = {}): LawnLot {
  const width = over.width ?? 12;
  const depth = over.depth ?? 12;
  return { width, depth, sidewalkZ: 10, floors: new Array(width * depth).fill(null), floorVersion: 1, ...over };
}

const tiles = (t: Float32Array) => {
  const m = new Map<string, number[]>();
  for (let i = 0; i < t.length; i += 5) {
    const k = `${Math.floor(t[i])},${Math.floor(t[i + 1])}`;
    m.set(k, [...(m.get(k) ?? []), ...t.slice(i, i + 5)]);
  }
  return m;
};

describe('contact shading', () => {
  it('runs on high and ultra only, and never without the composer', () => {
    for (const l of QUALITY_LEVELS) {
      const q = qualitySettings(l);
      expect(q.ao).toBe(l === 'high' || l === 'ultra');
      if (q.ao) expect(q.post).toBe(true);
      expect(pipeline(l).post.aoActive).toBe(q.ao);
    }
  });

  it('comes straight after the scene pass and both buffers carry their own depth', () => {
    const { composer } = pipeline('high');
    expect(composer!.passes[1]).toBeInstanceOf(AmbientOcclusionPass);
    const a = composer!.renderTarget1.depthTexture;
    const b = composer!.renderTarget2.depthTexture;
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(a).not.toBe(b);
  });

  it('is dropped, not kept, when quality falls', () => {
    const { post } = pipeline('ultra');
    post.configure(qualitySettings('medium'), 640, 360, 1);
    expect(post.aoActive).toBe(false);
  });

  it('half-size buffer: rounds up, and garbage never gives zero or NaN', () => {
    expect(aoBufferSize(1281, 720)).toEqual({ width: 641, height: 360 });
    for (const v of [0, -5, 1, NaN, Infinity]) expect(aoBufferSize(v, v)).toEqual({ width: 1, height: 1 });
  });

  it('depth and position come from one pixel centre', () => {
    const pass = new AmbientOcclusionPass(new THREE.PerspectiveCamera());
    const src = (pass as unknown as { aoMat: THREE.ShaderMaterial }).aoMat.fragmentShader;
    expect(src).toMatch(/vec2 uv = \(floor\(at \/ uTexel\) \+ 0\.5\) \* uTexel;\s*float d = viewDepth\(uv\);/);
    pass.dispose();
  });
});

describe('lawn placement', () => {
  it('covers open tiles and leaves floors, the sidewalk row and the outside clear', () => {
    const floors: (string | null)[] = new Array(144).fill(null);
    for (let z = 4; z < 7; z++) for (let x = 4; x < 8; x++) floors[z * 12 + x] = 'planks';
    const by = tiles(lawnTufts(lot({ floors }), 14));
    expect(by.size).toBeGreaterThan(80);
    for (const k of by.keys()) {
      const [x, z] = k.split(',').map(Number);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(12);
      expect(z).toBeGreaterThanOrEqual(0);
      expect(z).toBeLessThan(10);
      expect(floors[z * 12 + x]).toBeNull();
    }
    expect(by.has('6,8')).toBe(true); // control: an open middle tile does have grass
  });

  it('is repeatable, and painting one floor moves nothing elsewhere', () => {
    const before = lawnTufts(lot(), 14);
    expect(lawnTufts(lot(), 14)).toEqual(before);
    const floors: (string | null)[] = new Array(144).fill(null);
    floors[5 * 12 + 5] = 'tile';
    const a = tiles(before);
    const b = tiles(lawnTufts(lot({ floors }), 14));
    expect(b.has('5,5')).toBe(false);
    a.delete('5,5');
    expect(b).toEqual(a);
  });

  it('thins toward the lot edge', () => {
    const by = tiles(lawnTufts(lot({ width: 30, depth: 30, sidewalkZ: 28, floors: new Array(900).fill(null) }), 20));
    const column = (x: number) => Array.from({ length: 20 }, (_, i) => (by.get(`${x},${i + 5}`)?.length ?? 0) / 5).reduce((s, n) => s + n, 0);
    expect(column(0)).toBeLessThan(column(15) * 0.5);
  });

  it('garbage lots and densities give an empty lawn', () => {
    for (const bad of [NaN, -3, 0, Infinity, 1e9]) expect(lawnTufts({ ...lot(), width: bad }, 14).length).toBe(0);
    for (const n of [0, -1, NaN]) expect(lawnTufts(lot(), n).length).toBe(0);
  });
});

describe('lawn layer', () => {
  it('one mesh, rebuilt only on change, and the old one is freed', () => {
    const l = new LawnLayer();
    l.sync(lot(), 14);
    const first = l.group.children[0] as THREE.InstancedMesh;
    const freed = vi.fn();
    first.addEventListener('dispose', freed);
    l.sync(lot(), 14);
    expect(l.group.children).toEqual([first]);
    l.sync(lot({ floorVersion: 2 }), 14);
    expect(l.group.children.length).toBe(1);
    expect(l.group.children[0]).not.toBe(first);
    expect(freed).toHaveBeenCalledTimes(1);
    const second = l.group.children[0];
    l.sync(lot({ floorVersion: 2 }), 14, true);
    expect(l.group.children[0]).not.toBe(second);
    l.sync(lot({ floorVersion: 2 }), 0);
    expect(l.tufts).toBe(0);
    expect(l.group.children.length).toBe(0);
    l.dispose();
  });

  it('is off on low and medium, never picked, and stays inside the triangle budget', () => {
    expect(qualitySettings('low').lawnPerTile).toBe(0);
    expect(qualitySettings('medium').lawnPerTile).toBe(0);
    const l = new LawnLayer();
    l.sync(lot({ width: 30, depth: 30, sidewalkZ: 28, floors: new Array(900).fill(null) }), qualitySettings('ultra').lawnPerTile);
    const mesh = l.group.children[0] as THREE.InstancedMesh;
    expect((mesh.geometry.index!.count / 3) * mesh.count).toBeLessThan(300_000);
    const hits: THREE.Intersection[] = [];
    mesh.raycast(new THREE.Raycaster(new THREE.Vector3(15, 5, 15), new THREE.Vector3(0, -1, 0)), hits);
    expect(hits).toEqual([]);
    l.dispose();
  });

  it('holds still under reduced motion', () => {
    const l = new LawnLayer();
    const time = (l as unknown as { uTime: { value: number } }).uTime;
    l.update(3, false);
    l.update(9, true);
    l.update(NaN, false);
    expect(time.value).toBe(3);
  });
});

describe('shader edits land in the real standard material', () => {
  const compile = (m: THREE.Material) => {
    const s = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(s as never, null as never);
    return s;
  };

  it('zombies: gloss floor and soft light on every material, warm light only through skin', () => {
    const body = new THREE.MeshStandardMaterial();
    const skin = new THREE.MeshStandardMaterial();
    patchMaterial(body, createRigUniforms(), false);
    patchMaterial(skin, createRigUniforms(), true);
    const b = compile(body).fragmentShader;
    const s = compile(skin).fragmentShader;
    for (const f of [b, s]) {
      const metal = f.indexOf('#include <metalnessmap_fragment>');
      const floor = f.indexOf('roughnessFactor = max(');
      expect(floor).toBeGreaterThan(metal);
      expect(floor).toBeLessThan(f.indexOf('#include <lights_physical_fragment>')); // before the light model reads it
      expect(f.indexOf('sWrap')).toBeGreaterThan(f.indexOf('#include <lights_fragment_end>'));
    }
    expect(s).toContain('vec3(0.62, 0.34, 0.24)');
    expect(b).not.toContain('vec3(0.62, 0.34, 0.24)');
  });

  it('grass: the breeze and the ground-like normals', () => {
    const l = new LawnLayer();
    l.sync(lot(), 4);
    const s = compile((l.group.children[0] as THREE.InstancedMesh).material as THREE.Material);
    expect(s.vertexShader).toContain('float gust');
    expect(s.fragmentShader).toContain('normal = normalize(vNormal);');
    l.dispose();
  });
});
