/**
 * Own characters in the rest of the game: a world only holds the id, plays the same with or without the character installed,
 * never tells other players about it, and the renderer swaps to and from the classic body as it comes and goes.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultAppearance, intactLimbs } from '../../../src/shared/appearance';
import { castBody, isCastBodyId, SCULPTED_BODY_IDS } from '../../../src/shared/cast';
import { isOwnBodyId, ownBodyId, setOwnBodies } from '../../../src/shared/ownBodies';
import { lookOf, parseLook } from '../../../src/shared/townNet/protocol';
import { appearanceProblems, sanitizeAppearance as cazSanitize } from '../../../src/game/cazState';
import { canUseBody } from '../../../src/game/premiumAccess';
import { sanitizeAppearance as simSanitize } from '../../../src/sim/engine/agents';
import { createNewWorld, createSimulation, loadContent, LOT_TEMPLATES } from '../../../src/sim/index';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { canonicalJson } from '../../../src/persistence/canonicalJson';
import { buildCazCatalog } from '../../../src/game/gddCatalog';
import { demoOptions } from '../../../src/game/demoWorld';
import { createCharacterFactory } from '../../../src/render/characters';
import { frontProfile } from '../../../src/render/agents/reach';
import { castFaceCrop, castGroups, castName, castThumbUrl, lookOptionApplies } from '../../../src/ui/common/castArt';
import { castArtHref, preloadCastArt, setCastArtEnv } from '../../../src/ui/common/castArtCache';
import { makeCharacter } from '../../lib/makeCharacter.mjs';
import { loadGltf } from '../characters/helpers';
import { makeMeta, makeWorld } from '../persistence/fixtures';
import { convert } from './support';

const ID = ownBodyId('0123456789abcdef'.repeat(4));
const info = { id: ID, name: 'Bones McGraw', height: 1.9, thumb: 'data:image/webp;base64,AAAA', crop: { fx: 0.5, fy: 0.2, size: 210 } };
const JUNK = ['own-', 'own-xyz', `${ID}0`, ID.toUpperCase(), ID.slice(0, -1), ` ${ID}`, `${ID}\n`, 'own-../../../../etc/passwd000000000', 'own-__proto__', { toString: () => ID }, [ID], null];
const silent = { warn: () => undefined, error: () => undefined };

beforeEach(() => setOwnBodies([]));

describe('the id', () => {
  it('only the exact form counts, everywhere a look is read', () => {
    const base = defaultAppearance();
    expect(isCastBodyId(ID)).toBe(true);
    expect(cazSanitize({ body: ID }, base).body).toBe(ID);
    expect(simSanitize({ ...base, body: ID }).body).toBe(ID);
    expect(appearanceProblems({ ...base, body: ID })).toEqual([]);
    for (const j of JUNK) {
      expect(isOwnBodyId(j), String(j)).toBe(false);
      expect('body' in cazSanitize({ body: j }, base), String(j)).toBe(false);
      expect('body' in simSanitize({ ...base, body: j }), String(j)).toBe(false);
    }
  });

  it('is not one of the game’s bodies, so it is never dealt, sold or asked for a price', () => {
    expect((SCULPTED_BODY_IDS as readonly string[]).includes(ID)).toBe(false);
    expect(canUseBody(ID, null)).toBe(true);
  });
});

describe('saves', () => {
  it('a save keeps the id and nothing else about the character; a junk id reads as classic', async () => {
    setOwnBodies([info]);
    const world = makeWorld();
    const [a, b] = Object.values(world.agents);
    a.appearance = { ...a.appearance, body: ID };
    if (b) (b.appearance as { body?: unknown }).body = 'own-nope';
    const disk = createMemoryBackend();
    const m = new SaveManagerImpl({ backend: disk, logger: silent } as never);
    expect((await m.save('s1', 'S', world, makeMeta())).ok).toBe(true);
    for (const v of disk.store.values()) expect(Buffer.from(v).toString('latin1')).not.toMatch(/McGraw|image\/webp/);
    setOwnBodies([]); // another device
    const r = await m.load('s1');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.world.agents[a.id].appearance.body).toBe(ID);
    if (b) expect(r.world.agents[b.id].appearance.body).toBeUndefined();
  });

  it('a world plays the same whether the character is on the device or not, and differs from classic only by the id', () => {
    const opts = () => demoOptions(buildCazCatalog(loadContent(), LOT_TEMPLATES));
    const run = (body: string | undefined, installed: boolean): string => {
      setOwnBodies(installed ? [info] : []);
      const world = createNewWorld(opts());
      const first = Object.values(world.agents)[0];
      if (body) (first.appearance as { body?: string }).body = body;
      else delete first.appearance.body;
      const sim = createSimulation(world);
      for (let i = 0; i < 600; i++) sim.step();
      return canonicalJson(sim.serialize());
    };
    const there = run(ID, true);
    expect(run(ID, false)).toBe(there);
    const classic = run(undefined, true);
    expect(there).toContain(`"body":"${ID}"`);
    expect(there.split(`"body":"${ID}",`).join('')).toBe(classic);
  }, 60_000);
});

describe('other players', () => {
  it('the town is told "classic", and an id from the network is refused', () => {
    setOwnBodies([info]);
    const look = lookOf({ ...defaultAppearance(), body: ID });
    expect(JSON.stringify(look)).not.toContain('own-');
    expect(parseLook(look)).toEqual(look);
    expect(parseLook({ ...look, body: ID })).toBeNull();
  });
});

describe('screens', () => {
  it('shows the player’s name and picture, or a plain stand-in, and never asks the network for either', async () => {
    const asked: string[] = [];
    setCastArtEnv({ online: () => true, fetchBlob: async (u) => { asked.push(u); return new Blob([]); }, objectUrl: () => 'blob:x' });
    expect(castName(ID)).toBe('Your character');
    expect(castThumbUrl(ID)).toBe('');
    expect(castArtHref(ID)).toBeNull();
    expect(castGroups([]).map((g) => g.category)).not.toContain('own');
    setOwnBodies([info]);
    await preloadCastArt([ID]);
    expect(asked).toEqual([]);
    expect(castName(ID)).toBe('Bones McGraw');
    expect(castArtHref(ID)).toBe(info.thumb);
    expect(castFaceCrop(ID)).toEqual(info.crop);
    expect(castBody(ID)).toMatchObject({ name: 'Bones McGraw', height: 1.9 });
    expect(castGroups([info])[0]).toMatchObject({ category: 'own', bodies: [{ id: ID }] });
    expect(lookOptionApplies(ID, 'height')).toBe(true);
    for (const o of ['eyeColor', 'hair', 'outfit'] as const) expect(lookOptionApplies(ID, o)).toBe(false);
    setCastArtEnv(null);
  });
  it('people stand as far from it as from a classic body', () => {
    expect(frontProfile(ID, 'talk')).toEqual(frontProfile('classic', 'talk'));
    expect(frontProfile('own-nope', 'talk')).toBeNull();
  });
});

describe('the renderer', () => {
  type Rig = { body: string; root: { getObjectByName(n: string): unknown } };
  async function factory(load: () => Promise<Uint8Array | null>, online = true) {
    const urls: string[] = [];
    const warnings: string[] = [];
    const f = createCharacterFactory({
      baseUrl: '/assets/', gltf: await loadGltf(true), online: () => online, warn: (m: string) => warnings.push(m), loadOwn: load,
      loadCast: async (u: string) => { urls.push(u); throw new Error('no'); }, loadCastManifest: async () => { urls.push('manifest'); return {}; },
    } as never);
    await f.ready;
    const rig = f.create({ ...defaultAppearance(), body: ID }, intactLimbs());
    await f.castSettled();
    return { f, rig, r: rig as unknown as Rig, urls, warnings };
  }

  it('comes, changes and goes while a zombie wears it, offline, with no request and nothing leaked', async () => {
    let glb: Uint8Array | null = null;
    const t = await factory(async () => glb, false);
    expect(t.r.body).toBe('classic');
    expect(t.f.bodyStatus(ID)).toBe('unavailable');
    glb = (await convert(makeCharacter({ picture: false }))).glb;
    t.f.refreshOwn(ID);
    await t.f.castSettled();
    expect(t.r.body).toBe(ID);
    expect(t.f.bodyStatus(ID)).toBe('ready');
    const first = t.r.root.getObjectByName('Body');
    glb = (await convert(glb, { height: 1.45 })).glb;
    t.f.refreshOwn(ID);
    await t.f.castSettled();
    expect(t.r.body).toBe(ID);
    expect(t.r.root.getObjectByName('Body')).not.toBe(first);
    expect(t.f.castStats().refs).toEqual({ [ID]: 1 });
    glb = null;
    t.f.refreshOwn(ID);
    await t.f.castSettled();
    expect(t.r.body).toBe('classic');
    expect(t.f.castStats().refs).toEqual({});
    for (let i = 0; i < 5; i++) t.rig.update(0.1);
    expect(t.urls).toEqual([]);
    t.rig.dispose();
    t.f.dispose();
  });

  it('a stored file that is not a model leaves the classic body', async () => {
    const t = await factory(async () => new Uint8Array([1, 2, 3, 4]));
    expect(t.r.body).toBe('classic');
    expect(t.warnings.join()).toContain(ID);
    t.f.dispose();
  });

  it('changing it while it is still loading ends with the newest one', async () => {
    const [a, b] = [(await convert(makeCharacter({ picture: false }))).glb, (await convert(makeCharacter({ picture: false }), { height: 1.45 })).glb];
    const waits: ((v: Uint8Array) => void)[] = [];
    const f = createCharacterFactory({ baseUrl: '/', gltf: await loadGltf(true), loadOwn: () => new Promise((r) => waits.push(r)) } as never);
    await f.ready;
    const rig = f.create({ ...defaultAppearance(), height: 0.5, body: ID }, intactLimbs());
    await new Promise((r) => setTimeout(r, 20));
    f.refreshOwn(ID);
    await new Promise((r) => setTimeout(r, 20));
    expect(waits).toHaveLength(2);
    waits[1](b);
    await new Promise((r) => setTimeout(r, 30));
    waits[0](a);
    await f.castSettled();
    const three = await import('three');
    expect((rig as unknown as Rig).body).toBe(ID);
    rig.update(0.1);
    expect(rig.headTop(new three.Vector3()).y).toBeLessThan(1.6);
    expect(f.castStats().refs).toEqual({ [ID]: 1 });
    rig.dispose();
    f.dispose();
  });
});
