/**
 * The beasts of Arcade Fight (D-094): they load and fight in the ring from the real published files, and nothing outside the
 * ring can wear, draw, offer or deal one (saves: tests/unit/game/cast.test.ts), because the home and the town stay E10+.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeAppearance as cazSanitize } from '../../../src/game/cazState';
import { bodyForKey } from '../../../src/game/randomZombie';
import { BEASTS_MANIFEST, parsePremiumManifest } from '../../../src/render/characters/cast';
import { createCharacterFactory, type ZombieRigDebug } from '../../../src/render/characters/index';
import { sanitizeAppearance as drawSanitize } from '../../../src/render/characters/plan';
import { ANIM_STATES, defaultAppearance, intactLimbs, type ZombieAppearance } from '../../../src/shared/appearance';
import { BEAST_BODY_IDS, beastGlbPath, isBeastBodyId } from '../../../src/shared/beastBodies';
import { castBody, isCastBodyId, normalizeBody, SCULPTED_BODY_IDS } from '../../../src/shared/cast';
import { sanitizeAppearance as simSanitize } from '../../../src/sim/engine/agents';
import { townieBodies } from '../../../src/sim/systems/people/townies/castBodies';
import { bodyFighter, fighterBodies } from '../../../src/ui/arcade/fighters';
import { castGroups, castName, castThumbUrl } from '../../../src/ui/common/castArt';
import { parseGlbWithoutTextures } from '../characters/castFixture';
import { loadGltf, ROOT } from '../characters/helpers';

const ASSETS = resolve(ROOT, 'public/assets');
const wearing = (body: string): ZombieAppearance => ({ ...defaultAppearance(), body: body as ZombieAppearance['body'] });

function factory(detail: 'high' | 'low', fail: (url: string) => boolean = () => false) {
  const urls: string[] = [];
  const warnings: string[] = [];
  const f = createCharacterFactory({
    baseUrl: '/assets/', gltf: loadGltf(), warn: (m: string) => warnings.push(m), premiumDetail: () => detail,
    loadCast: async (url: string) => {
      urls.push(url);
      if (fail(url)) throw new Error('HTTP 404');
      return parseGlbWithoutTextures(readFileSync(resolve(ASSETS, url.replace('/assets/', ''))));
    },
    loadCastManifest: async (url: string) => {
      urls.push(url);
      return JSON.parse(readFileSync(resolve(ASSETS, url.replace('/assets/', '')), 'utf8'));
    },
  });
  return { f, urls, warnings };
}

describe('beasts in the ring', () => {
  for (const detail of ['high', 'low'] as const) {
    it(`${detail}: every one loads from its own files and plays every state`, async () => {
      const { f, urls, warnings } = factory(detail);
      const rigs = BEAST_BODY_IDS.map((id) => f.create(wearing(id), intactLimbs(), { ring: true }) as ZombieRigDebug);
      await f.ready;
      await f.castSettled();
      expect(warnings).toEqual([]);
      expect(urls.sort()).toEqual([`/assets/${BEASTS_MANIFEST}`, ...BEAST_BODY_IDS.map((id) => `/assets/${beastGlbPath(id, detail)}`)].sort());
      rigs.forEach((r, i) => {
        expect([r.kind, r.body]).toEqual(['cast', BEAST_BODY_IDS[i]]);
        expect(r.stats().drawCalls).toBe(1);
        for (const a of ANIM_STATES) {
          r.setAnim(a);
          r.update(1 / 30);
        }
        r.root.traverse((o) => expect(o.matrixWorld.elements.every(Number.isFinite)).toBe(true));
        r.dispose();
      });
    });
  }
  it('a detailed file that does not arrive falls back to the light one', async () => {
    const { f, urls } = factory('high', (u) => u.endsWith('/slab.glb'));
    const r = f.create(wearing('slab'), intactLimbs(), { ring: true }) as ZombieRigDebug;
    await f.ready;
    await f.castSettled();
    expect(r.body).toBe('slab');
    expect(urls.at(-1)).toBe(`/assets/${beastGlbPath('slab', 'low')}`);
  });
  it('is offered to everyone in fighter choice, free, first, with a name, a picture and a power of its own', () => {
    const list = fighterBodies([], { owned: [] } as never);
    for (const id of BEAST_BODY_IDS) {
      expect(list).toContain(id);
      const f = bodyFighter(id);
      expect(f.appearance.body).toBe(id);
      expect(f.name).toBe(castName(id));
      expect(f.name).not.toMatch(/cast\./);
      expect(castThumbUrl(id)).toMatch(new RegExp(`assets/ui/beasts/${id}\\.webp$`));
      expect(existsSync(resolve(ASSETS, `ui/beasts/${id}.webp`))).toBe(true);
      expect(castBody(id).category).toBe('beast');
    }
    expect(castGroups([], true)[0].bodies.map((b) => b.id)).toEqual([...BEAST_BODY_IDS]);
  });
  it('a hostile list can send neither set to a file that is not its own', () => {
    const evil = { bodies: [{ id: 'slab', representations: { high: { file: '../../x.glb' }, low: { file: 'models/characters/premium/sexton.glb' } } }, { id: 'sexton', representations: { high: { file: beastGlbPath('slab', 'high') } } }] };
    for (const d of ['high', 'low'] as const) {
      expect(parsePremiumManifest(evil, d, BEAST_BODY_IDS).get('slab')!.file).toBe(beastGlbPath('slab', d));
      expect(parsePremiumManifest(evil, d, BEAST_BODY_IDS).has('sexton')).toBe(false);
      expect(parsePremiumManifest(evil, d).has('slab')).toBe(false);
    }
  });
});

describe('beasts nowhere else', () => {
  it('no zombie of a home or town can have one: sim, Create-a-Zombie, saves and dealt bodies all refuse', () => {
    for (const id of BEAST_BODY_IDS) {
      expect(isCastBodyId(id)).toBe(false);
      expect(normalizeBody(id)).toBe('classic');
      expect(SCULPTED_BODY_IDS).not.toContain(id);
      for (const clean of [simSanitize(wearing(id)), cazSanitize(wearing(id), defaultAppearance()), drawSanitize(wearing(id))]) expect(isBeastBodyId(clean.body)).toBe(false);
    }
    expect(castGroups().flatMap((g) => g.bodies).some((b) => isBeastBodyId(b.id))).toBe(false);
    for (let k = 0; k < 5000; k++) expect(isBeastBodyId(bodyForKey(k))).toBe(false);
    for (let seed = 1; seed <= 100; seed++) for (const b of townieBodies(seed, 24)) expect(isBeastBodyId(b)).toBe(false);
  });
  it('the renderer draws the plain body for one outside the ring, and downloads nothing', async () => {
    const { f, urls } = factory('high');
    const at = f.create(wearing('maw'), intactLimbs()) as ZombieRigDebug;
    at.setAppearance(wearing('gnash'));
    await f.ready;
    await f.castSettled();
    expect(at.body).toBe('classic');
    expect(urls).toEqual([]);
  });
});
