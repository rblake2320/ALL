/** Bodies the player can recolour (W-213): the choice survives saves, junk never gets in, every map is there, and the shader really uses it. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { appearanceProblems, sanitizeAppearance as sanitizeLook } from '../../../src/game/cazState';
import { Paint, PaintMaps, parsePaint } from '../../../src/render/characters/paint';
import { defaultAppearance, SKIN_TONES } from '../../../src/shared/appearance';
import { CAST_BODIES, DEALT_BODY_IDS } from '../../../src/shared/cast';
import { canRot, cleanRotten, isPainted, PAINTED_BODIES, ROTTEN_STAGES } from '../../../src/shared/paint';
import { castGroups, lookOptionApplies } from '../../../src/ui/common/castArt';

const ASSETS = resolve(__dirname, '../../../public/assets');
const manifest = JSON.parse(readFileSync(resolve(ASSETS, 'manifest.cast.json'), 'utf8'));
const bodies = Object.keys(PAINTED_BODIES);
const entry = (id: string) => manifest.bodies.find((b: { id: string }) => b.id === id);
const texture = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('what may be stored', () => {
  it('only the three stages are kept; fresh and junk are absent', () => {
    for (const ok of [1, 2, 3]) expect(cleanRotten(ok)).toBe(ok);
    for (const bad of [0, 4, -1, 1.5, NaN, Infinity, '2', null, undefined, {}, [1], true]) expect(cleanRotten(bad)).toBeUndefined();
  });

  it('a look without the choice has no such key, so old saves stay as they are', () => {
    const before = defaultAppearance();
    const after = sanitizeLook(before, before);
    expect('rotten' in after).toBe(false);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  });

  it('a stage stays when something else changes, fresh takes it away, junk does not get in', () => {
    const base = { ...defaultAppearance(), body: 'starter' as const, rotten: 2 as const };
    expect(sanitizeLook({ topColor: '#3f5a4a' }, base).rotten).toBe(2);
    expect('rotten' in sanitizeLook({ rotten: 0 }, base)).toBe(false);
    expect('rotten' in sanitizeLook({ rotten: 'very' }, base)).toBe(false);
    expect(appearanceProblems(base)).toEqual([]);
    expect(appearanceProblems({ ...base, rotten: 9 as never })).toEqual(['rotten']);
  });
});

describe('which bodies', () => {
  it('names real bodies only, never one dealt at random, and they lead their list', () => {
    for (const id of bodies) {
      expect(CAST_BODIES.some((b) => b.id === id)).toBe(true);
      expect((DEALT_BODY_IDS as readonly string[]).includes(id)).toBe(false);
    }
    expect(castGroups().find((g) => g.category === 'zombie')!.bodies.slice(0, 2).map((b) => b.id)).toEqual(bodies);
    for (const junk of ['toString', '__proto__', 'constructor', '', null, 3]) expect(isPainted(junk)).toBe(false);
  });

  it('colours are open on them, styles stay closed; on other bodies nothing changed', () => {
    for (const o of ['colours', 'skinTone'] as const) {
      expect(lookOptionApplies('starter', o)).toBe(true);
      expect(lookOptionApplies('walker', o)).toBe(false);
      expect(lookOptionApplies(null, o)).toBe(true);
    }
    for (const o of ['hair', 'outfit'] as const) expect(lookOptionApplies('starter', o)).toBe(false);
    expect([canRot('starter'), canRot('scrapper'), canRot('walker'), lookOptionApplies(null, 'rotten')]).toEqual([true, false, false, false]);
  });
});

describe('the maps', () => {
  it.each(bodies)('%s: both versions list maps that are there, unchanged and small', (id) => {
    for (const e of [entry(id), entry(id).high]) {
      const p = parsePaint(e.paint)!;
      expect(p).not.toBeNull();
      expect(p.rot).toHaveLength(canRot(id) ? 3 : 0);
      let total = 0;
      for (const f of Object.values(e.paint.files) as { file: string; bytes: number; sha256: string }[]) {
        const b = readFileSync(resolve(ASSETS, f.file));
        expect(createHash('sha256').update(b).digest('hex')).toBe(f.sha256);
        expect(b.length).toBe(f.bytes);
        total += b.length;
      }
      expect(total).toBeLessThan(400 * 1024);
    }
    if (canRot(id)) for (const s of ROTTEN_STAGES) expect(existsSync(resolve(ASSETS, `ui/cast/${id}_${s}.webp`))).toBe(true);
  });

  it('refuses a broken or hostile entry, so the body keeps its own colours', () => {
    const good = entry('starter').paint;
    const changed = (f: (p: any) => void) => { const p = structuredClone(good); f(p); return parsePaint(p); };
    expect(parsePaint(good)).not.toBeNull();
    for (const bad of [null, undefined, 'x', [], {}]) expect(parsePaint(bad)).toBeNull();
    expect(changed((p) => { p.usual.pop(); })).toBeNull();
    expect(changed((p) => { p.usual[0][1] = 'red'; })).toBeNull();
    for (const file of ['https://elsewhere.example/a.webp', 'models/characters/cast/paint/../../x.webp', '/etc/passwd', 7]) expect(changed((p) => { p.files.areas.file = file; })).toBeNull();
    expect(changed((p) => { delete p.files.rot2; })!.rot).toEqual([]);
  });
});

describe('the colours on the body', () => {
  const open = (load = vi.fn(async (_f: string) => texture() as THREE.Texture)) => PaintMaps.open(parsePaint(entry('starter').paint)!, load).then((maps) => ({ maps, load }));

  it('puts each choice on its own area', async () => {
    const paint = new Paint((await open()).maps);
    paint.apply({ ...defaultAppearance(), skinTone: 4, hairColor: '#111213', topColor: '#212223', bottomColor: '#313233', shoeColor: '#414243' });
    expect(paint.state.chosen).toEqual([SKIN_TONES[4].toLowerCase(), '#111213', '#212223', '#313233', '#414243']);
  });

  it('loads a stage only when it is wanted, once; the last choice wins; fresh clears it', async () => {
    const { maps, load } = await open();
    const paint = new Paint(maps), look = defaultAppearance();
    paint.apply(look);
    expect(load).toHaveBeenCalledTimes(2);
    paint.apply({ ...look, rotten: 1 });
    paint.apply({ ...look, rotten: 3 });
    await tick();
    expect(paint.state.rotten).toBe(3);
    paint.apply({ ...look, rotten: 1 });
    await tick();
    expect(load).toHaveBeenCalledTimes(4);
    expect(paint.state.rotten).toBe(1);
    paint.apply(look);
    expect(paint.state.rotten).toBe(0);
  });

  it('a stage that cannot be loaded leaves the zombie whole, and everything is given back at the end', async () => {
    const made: THREE.Texture[] = [], gone: THREE.Texture[] = [];
    const { maps } = await open(vi.fn(async (f: string) => {
      if (f.includes('rot2')) throw new Error('HTTP 404');
      const t = texture();
      t.addEventListener('dispose', () => gone.push(t));
      made.push(t);
      return t;
    }));
    const paint = new Paint(maps);
    paint.apply({ ...defaultAppearance(), rotten: 2 });
    await tick();
    expect(paint.state.rotten).toBe(0);
    paint.apply({ ...defaultAppearance(), rotten: 3 });
    await tick();
    maps.dispose();
    maps.dispose();
    await tick();
    expect(made).toHaveLength(3);
    expect(new Set(gone)).toEqual(new Set(made));
    expect(gone).toHaveLength(3);
  });

  it('a failed stage never leaves the one before it on show, and the next look tries again', async () => {
    let broken = true;
    const { maps } = await open(vi.fn(async (f: string) => {
      if (f.includes('rot3') && broken) throw new Error('offline');
      return texture() as THREE.Texture;
    }));
    const paint = new Paint(maps), look = defaultAppearance();
    paint.apply({ ...look, rotten: 1 });
    await tick();
    expect(paint.drawn).toBe(1);
    paint.apply({ ...look, rotten: 3 });
    await tick();
    expect(paint.drawn).toBe(0);
    broken = false;
    paint.apply({ ...look, rotten: 3 });
    await tick();
    expect(paint.drawn).toBe(3);
  });

  it('keeps what the material already did and gets a shader of its own', async () => {
    const m = new THREE.MeshStandardMaterial(), before = vi.fn();
    m.onBeforeCompile = before;
    m.customProgramCacheKey = () => 'mine';
    new Paint((await open()).maps).patch(m);
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: '', fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(shader as never, null as never);
    expect(before).toHaveBeenCalledTimes(1);
    expect(m.customProgramCacheKey()).toBe('mine-paint-v1');
    expect(shader.fragmentShader).toContain('uniform sampler2D uAreas');
    expect(shader.fragmentShader.indexOf('uChosen[i]')).toBeGreaterThan(shader.fragmentShader.indexOf('#include <map_fragment>'));
    for (const u of ['uAreas', 'uAreas2', 'uStage', 'uUsual', 'uChosen', 'uRotten']) expect(shader.uniforms).toHaveProperty(u);
  });
});
