/**
 * W-170: importing a save must never re-mark one of this profile's own worlds as imported.
 *
 * Before: the world registry (worldRegistry.ts, security review H-1) was keyed by `worldKey()` (`quests.worldId`, else
 * the seed), and `registerImported` overwrote the record. A copy of the player's own world (an older export, a
 * friend's copy) carries the same key, so importing it turned the NATIVE world into 'imported': its recorded grants
 * were never reconciled again and its in-progress quests were listed as unpaid.
 *
 * After: an imported world carries a lineage stamped by the importer (D-090, persistence/lineage.ts), and the registry
 * keys it `<worldKey>.<lineage>` (`registryWorldId`). The copy is still never reconciled and the progress it arrived
 * with is still never paid (H-1 holds); the native world keeps its own record. An import without a valid lineage
 * (imported before D-090, or edited) keeps the old fail-closed downgrade.
 */
import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../../../src/sim/contracts';
import { ALL_QUESTS } from '../../../src/sim/content/quests';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { engineRepairHook } from '../../../src/persistence/semanticRepair';
import { canonicalJson } from '../../../src/persistence/canonicalJson';
import { utf8DecodeStrict, utf8Encode } from '../../../src/persistence/bytes';
import { sha256Hex } from '../../../src/persistence/sha256';
import { ProfileStoreImpl } from '../../../src/persistence/profileStore';
import type { StorageBackend } from '../../../src/persistence/contracts';
import { EconomyService } from '../../../src/economy/service';
import { worldKey } from '../../../src/economy/grants';
import { registryWorldId } from '../../../src/economy/worldRegistry';
import { makeMeta } from '../persistence/fixtures';
import { jsonClone, newWorld, opts, simOf, systemsWithQuests } from '../quests/helpers';
import { quiet } from './helpers';

const T0 = Date.parse('2026-12-24T12:00:00Z');
const silent = { warn: () => undefined, error: () => undefined };
const ONE_OFF = ALL_QUESTS.filter((q) => !q.repeat);
const L1 = '0123456789abcdef';
const L2 = 'fedcba9876543210';

function econ(backend: StorageBackend = createMemoryBackend()): EconomyService {
  const profile = new ProfileStoreImpl(() => Promise.resolve(backend), { logger: quiet, now: () => T0 });
  let r = 777;
  return new EconomyService({ backend: () => Promise.resolve(backend), profile, now: () => T0, randomU32: () => (r = (r * 1103515245 + 12345) >>> 0), logger: quiet, broadcast: false });
}

const qc = (wid: string, questId: string, bones: number, instance = 1): SimEvent =>
  ({ type: 'questCompleted', questId, instance, grantId: `${wid}:${questId}:${instance}`, title: questId, grant: { grantId: `${wid}:${questId}:${instance}`, bones, reason: 'x' } }) as SimEvent;
const recorded = (wid: string, questId: string) => [{ grantId: `${wid}:${questId}:1`, questId, instance: 1, tick: 1, bones: 0, entitlements: [] }];
const worldOf = (wid: string, extra: Record<string, unknown> = {}) => ({ seed: 42, tick: 10, flags: {}, quests: { worldId: wid, grants: [], active: [] }, household: { memberIds: [], bills: [] }, agents: {}, objects: {}, relationships: {}, stats: { counters: {}, agent: {} }, ...extra });
/** The same world as `worldOf(wid, extra)`, as the importer hands it over: with a lineage. */
const importedCopy = (wid: string, lineage: string, extra: Record<string, unknown> = {}) => ({ ...worldOf(wid, extra), lineage });

describe('registryWorldId', () => {
  it('is the world key for a world made in-game, `<key>.<lineage>` for an imported one, and never longer than 96', () => {
    expect(registryWorldId(worldOf('mine'))).toBe('mine');
    expect(registryWorldId(importedCopy('mine', L1))).toBe(`mine.${L1}`);
    expect(registryWorldId({ seed: 0xc0ffee })).toBe(worldKey({ seed: 0xc0ffee }));
    expect(registryWorldId({ seed: 0xc0ffee, lineage: L1 })).toBe(`${worldKey({ seed: 0xc0ffee })}.${L1}`);
    const long = 'x'.repeat(96);
    const id = registryWorldId(importedCopy(long, 'z'.repeat(20)))!;
    expect(id.length).toBeLessThanOrEqual(96);
    expect(id.endsWith(`.${'z'.repeat(20)}`)).toBe(true);
    expect(registryWorldId(null)).toBeNull();
    // A malformed lineage is not a lineage: the world is keyed like one without (fail closed, see below).
    for (const bad of ['short', 'UPPERCASE1', '../../etc', 'a'.repeat(21), 7]) expect(registryWorldId({ ...worldOf('mine'), lineage: bad })).toBe('mine');
  });
});

describe('W-170: an imported copy never downgrades the native world it copies', () => {
  it('importing a copy (same worldId) leaves the native record native; the copy gets its own imported record', async () => {
    const svc = econ();
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    const q = ONE_OFF[0];
    svc.noteImportedWorld(importedCopy('mine', L1, { quests: { worldId: 'mine', grants: [], active: [{ questId: q.id, instance: 1 }] } }));
    expect(svc.worldRegistry.worlds.mine).toMatchObject({ origin: 'native', cheated: false, pre: [] });
    expect(svc.worldRegistry.worlds[`mine.${L1}`]).toMatchObject({ origin: 'imported', pre: [`mine:${q.id}:1`] });
  });

  it('the native world still reconciles a crash-lost grant after a copy of it was imported', async () => {
    const svc = econ();
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    svc.noteImportedWorld(importedCopy('mine', L1));
    const q = ONE_OFF[0];
    svc.onFrame({ state: worldOf('mine', { quests: { worldId: 'mine', grants: recorded('mine', q.id), active: [] } }) } as never);
    await svc.idle();
    expect(svc.wallet.bones).toBe(q.reward.bones);
  });

  it('H-1 still holds for the copy: its recorded grants are never reconciled, even though its worldId is a native one', async () => {
    const svc = econ();
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    const forgedRecord = { quests: { worldId: 'mine', grants: ONE_OFF.flatMap((q) => recorded('mine', q.id)), active: [] } };
    svc.noteImportedWorld(importedCopy('mine', L1, forgedRecord));
    svc.onFrame({ state: importedCopy('mine', L1, forgedRecord) } as never);
    await svc.idle();
    expect(svc.wallet.bones).toBe(0);
  });

  it('progress the copy arrived with is not paid in the copy; the native world earns the same quest normally', async () => {
    const svc = econ();
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    const q = ONE_OFF[1];
    const copy = importedCopy('mine', L1, { quests: { worldId: 'mine', grants: [], active: [{ questId: q.id, instance: 1 }] } });
    svc.noteImportedWorld(copy);
    svc.onSimEvents({ state: copy }, [qc('mine', q.id, q.reward.bones)]);
    await svc.idle();
    expect(svc.wallet.bones).toBe(0);
    svc.onSimEvents({ state: worldOf('mine') }, [qc('mine', q.id, q.reward.bones)]);
    await svc.idle();
    expect(svc.wallet.bones).toBe(q.reward.bones);
  });

  it('cheating in the copy makes the copy ineligible (sticky), never the native world', async () => {
    const svc = econ();
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    svc.noteImportedWorld(importedCopy('mine', L1));
    const [a, b] = [ONE_OFF[2], ONE_OFF[3]];
    svc.onSimEvents({ state: importedCopy('mine', L1, { flags: { cheated: true } }) }, [qc('mine', a.id, a.reward.bones)]);
    await svc.idle();
    expect(svc.wallet.bones).toBe(0);
    svc.onSimEvents({ state: importedCopy('mine', L1, { flags: { cheated: false } }) }, [qc('mine', a.id, a.reward.bones)]);
    await svc.idle();
    expect(svc.wallet.bones).toBe(0);
    expect(svc.worldRegistry.worlds[`mine.${L1}`].cheated).toBe(true);
    expect(svc.worldRegistry.worlds.mine.cheated).toBe(false);
    svc.onSimEvents({ state: worldOf('mine') }, [qc('mine', b.id, b.reward.bones)]);
    await svc.idle();
    expect(svc.wallet.bones).toBe(b.reward.bones);
  });

  it('a cheat cannot be laundered through export/import: a copy of a world the profile saw cheating stays ineligible', async () => {
    const svc = econ();
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    const q = ONE_OFF[4];
    svc.onSimEvents({ state: worldOf('mine', { flags: { cheated: true } }) }, [qc('mine', q.id, q.reward.bones)]);
    await svc.idle();
    expect(svc.worldRegistry.worlds.mine.cheated).toBe(true);
    // Export, edit `cheated` back to false, import: the copy has a fresh record of its own …
    const copy = importedCopy('mine', L1, { flags: { cheated: false } });
    svc.noteImportedWorld(copy);
    svc.onSimEvents({ state: copy }, [qc('mine', q.id, q.reward.bones)]);
    await svc.idle();
    // … but the world it was copied from was seen cheating: it earns nothing.
    expect(svc.wallet.bones).toBe(0);
  });

  it('a cheat in an imported copy survives exporting that copy and importing it again (new lineage), without tainting the native world', async () => {
    const svc = econ();
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    const [a, b] = [ONE_OFF[6], ONE_OFF[7]];
    svc.noteImportedWorld(importedCopy('mine', L1));
    svc.onSimEvents({ state: importedCopy('mine', L1, { flags: { cheated: true } }) }, [qc('mine', a.id, a.reward.bones)]);
    await svc.idle();
    // Export the cheating copy, set `cheated` back to false, import it: the importer stamps a NEW lineage (L2).
    const reimport = importedCopy('mine', L2, { flags: { cheated: false } });
    svc.noteImportedWorld(reimport);
    svc.onSimEvents({ state: reimport }, [qc('mine', a.id, a.reward.bones)]);
    await svc.idle();
    expect(svc.wallet.bones).toBe(0);
    // The native world never cheated: it still earns.
    expect(svc.worldRegistry.worlds.mine).toMatchObject({ origin: 'native', cheated: false });
    svc.onSimEvents({ state: worldOf('mine') }, [qc('mine', b.id, b.reward.bones)]);
    await svc.idle();
    expect(svc.wallet.bones).toBe(b.reward.bones);
  });

  it('a copy imported before this fix (lineage, but recorded under the plain world key) keeps its "already in the file" list', async () => {
    const svc = econ();
    await svc.init();
    const q = ONE_OFF[5];
    // What the D-090 build without W-170 wrote: the record under `mine`, the world with a lineage.
    svc.noteImportedWorld(worldOf('mine', { quests: { worldId: 'mine', grants: [], active: [{ questId: q.id, instance: 1 }] } }));
    expect(svc.worldRegistry.worlds.mine).toMatchObject({ origin: 'imported', pre: [`mine:${q.id}:1`] });
    const copy = importedCopy('mine', L1, { quests: { worldId: 'mine', grants: [], active: [{ questId: q.id, instance: 1 }] } });
    svc.onSimEvents({ state: copy }, [qc('mine', q.id, q.reward.bones)]);
    await svc.idle();
    expect(svc.wallet.bones).toBe(0);
  });

  it('two imports of the same file are two records; neither touches the native one', async () => {
    const svc = econ();
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    svc.noteImportedWorld(importedCopy('mine', L1));
    svc.noteImportedWorld(importedCopy('mine', L2));
    expect(Object.keys(svc.worldRegistry.worlds).sort()).toEqual(['mine', `mine.${L2}`, `mine.${L1}`].sort());
    expect(svc.worldRegistry.worlds.mine.origin).toBe('native');
  });

  it('an import WITHOUT a valid lineage (imported before D-090, or edited) still downgrades the native record (fail closed)', async () => {
    for (const lineage of [undefined, 'not-a-lineage!']) {
      const svc = econ();
      await svc.init();
      svc.registerNewWorld(worldOf('mine'));
      svc.noteImportedWorld(lineage === undefined ? worldOf('mine') : { ...worldOf('mine'), lineage });
      expect(svc.worldRegistry.worlds.mine.origin).toBe('imported');
    }
  });

  it('the registry with lineage records survives a restart', async () => {
    const b = createMemoryBackend();
    const svc = econ(b);
    await svc.init();
    svc.registerNewWorld(worldOf('mine'));
    svc.noteImportedWorld(importedCopy('mine', L1));
    await new Promise((r) => setTimeout(r, 20));
    const again = econ(b);
    await again.init();
    expect(again.worldRegistry.worlds.mine?.origin).toBe('native');
    expect(again.worldRegistry.worlds[`mine.${L1}`]?.origin).toBe('imported');
  });
});

describe('W-170 through the real importer (SaveManager stamps the lineage)', () => {
  /** A real exported `.alsave` of a freshly created world (real sim + quests system). */
  async function realExport(): Promise<{ data: Uint8Array; world: Record<string, unknown> }> {
    const systems = systemsWithQuests();
    const sim = simOf(newWorld(opts(31), systems), systems);
    const mgr = new SaveManagerImpl({ backend: createMemoryBackend(), logger: silent, compress: false, repair: engineRepairHook(), now: () => T0 });
    const world = jsonClone(sim.state) as unknown as Record<string, unknown>;
    const r = await mgr.save('mine', 'Mine', world as never, makeMeta());
    if (!r.ok) throw new Error('save failed');
    const ex = await mgr.exportSlot('mine');
    if (!ex) throw new Error('export failed');
    return { data: ex.data, world };
  }

  /** The H-1 attack on one's OWN world: keep the worldId, add a recorded grant per one-off quest, reseal. */
  async function forgeOwn(exported: Uint8Array): Promise<Uint8Array> {
    const env = JSON.parse(utf8DecodeStrict(exported)) as { payload: Record<string, unknown> } & Record<string, unknown>;
    const q = env.payload.quests as Record<string, unknown>;
    const wid = String(q.worldId);
    q.grants = ONE_OFF.flatMap((d) => recorded(wid, d.id));
    env.payloadSha256 = await sha256Hex(canonicalJson(env.payload));
    const h: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(env)) if (k !== 'payload' && k !== 'headerSha256') h[k] = v;
    env.headerSha256 = await sha256Hex(canonicalJson(h));
    return utf8Encode(JSON.stringify(env));
  }

  it('export your own world, forge its grant record, import it, load it: 0 Bones; your native world stays native', async () => {
    const own = await realExport();
    const id = worldKey(own.world as never)!;
    expect(id).toBeTruthy();
    const backend = createMemoryBackend();
    const svc = econ(backend);
    await svc.init();
    svc.registerNewWorld(own.world as never);
    const mgr = new SaveManagerImpl({ backend, logger: silent, compress: false, repair: engineRepairHook(), now: () => T0 });
    for (let n = 0; n < 3; n++) {
      const r = await mgr.importFile(await forgeOwn(own.data));
      if (!r.ok) throw new Error(r.error);
      svc.noteImportedWorld(r.world);
      const loaded = await mgr.load(r.info.slotId);
      if (!loaded.ok) throw new Error(loaded.error);
      svc.onFrame({ state: loaded.world } as never);
      await svc.idle();
      expect(svc.wallet.bones, `after forged import #${n}`).toBe(0);
      expect(svc.worldRegistry.worlds[`${id}.${String(r.world.lineage)}`]?.origin).toBe('imported');
    }
    expect(svc.worldRegistry.worlds[id]).toMatchObject({ origin: 'native', cheated: false, pre: [] });
  }, 60_000);
});
