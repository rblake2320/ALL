/**
 * A world with an import lineage is STORED at schema version + 100 (header and payload alike), so a build that does not
 * know about lineage refuses it as "a newer game's save" instead of loading it, dropping the lineage, and autosaving
 * it into the seed-named slot of another world (the rollback gap left by the lineage fix, D-090). Worlds without a
 * lineage, which is every world made in the game, are stored exactly as before; in memory every world keeps the plain
 * world schema, so nothing past the persistence layer changes.
 */
import { describe, expect, it } from 'vitest';
import { SaveManagerImpl, savePayloadSha256 } from '../../../src/persistence/saveManager';
import { createMemoryBackend, type MemoryBackend } from '../../../src/persistence/backends/memory';
import { canonicalJson } from '../../../src/persistence/canonicalJson';
import { buildEnvelope, verifyEnvelope } from '../../../src/persistence/envelope';
import { utf8DecodeStrict, utf8Encode } from '../../../src/persistence/bytes';
import { slotKeys } from '../../../src/persistence/slotKeys';
import { LINEAGE_SCHEMA_OFFSET, storedSchemaVersion, worldSchemaOf } from '../../../src/persistence/lineage';
import { SAVE_SCHEMA_VERSION } from '../../../src/sim/types';
import { makeMeta, makeWorld, silentLogger } from './fixtures';

const PLAIN = SAVE_SCHEMA_VERSION;
const MARKED = SAVE_SCHEMA_VERSION + 100;
const LINEAGE = '0123456789abcdef';

function manager(backend: MemoryBackend = createMemoryBackend()) {
  let t = Date.parse('2026-12-24T12:00:00.000Z');
  return new SaveManagerImpl({ backend, logger: silentLogger, now: () => (t += 1000), compress: false });
}

/** Header and payload schema versions of a slot's stored copies, read from the raw bytes (as any build would). */
async function storedVersions(backend: MemoryBackend, id: string): Promise<{ primary: [number, number] | null; backup: [number, number] | null }> {
  const read = async (key: string): Promise<[number, number] | null> => {
    const b = await backend.read(key);
    if (!b) return null;
    const env = JSON.parse(utf8DecodeStrict(b)) as { schemaVersion: number; payload: { schemaVersion: number } };
    return [env.schemaVersion, env.payload.schemaVersion];
  };
  const k = slotKeys(id);
  return { primary: await read(k.primary), backup: await read(k.backup) };
}

async function fileOf(world: object): Promise<Uint8Array> {
  const m = manager();
  expect((await m.save('shared', 'Shared', world as never, makeMeta())).ok).toBe(true);
  return (await m.exportSlot('shared'))!.data;
}

/** Write a slot by hand, the way another build would have (exact header and payload versions). */
async function writeRaw(backend: MemoryBackend, id: string, payload: Record<string, unknown>, schemaVersion: number): Promise<void> {
  const built = await buildEnvelope({
    payloadText: canonicalJson(payload),
    schemaVersion,
    gameVersion: 'other-build',
    slotId: id,
    name: 'By hand',
    createdAt: '2026-12-20T10:00:00.000Z',
    savedAt: '2026-12-20T10:00:00.000Z',
    playMinutes: 5,
    meta: makeMeta(),
  });
  await backend.write(slotKeys(id).primary, utf8Encode(built.text));
}

describe('storedSchemaVersion / worldSchemaOf', () => {
  it('marks only worlds with a well-formed lineage, and maps back', () => {
    expect(LINEAGE_SCHEMA_OFFSET).toBe(100);
    expect(storedSchemaVersion(3, {})).toBe(3);
    expect(storedSchemaVersion(3, { lineage: LINEAGE })).toBe(103);
    expect(storedSchemaVersion(4, { lineage: LINEAGE })).toBe(104);
    for (const bad of ['', 'UPPER', 'x', '../../etc', 5, null]) expect(storedSchemaVersion(3, { lineage: bad as never })).toBe(3);
    expect(worldSchemaOf(3)).toEqual({ schema: 3, lineage: false });
    expect(worldSchemaOf(103)).toEqual({ schema: 3, lineage: true });
    expect(worldSchemaOf(104)).toEqual({ schema: 4, lineage: true });
    expect(worldSchemaOf(100)).toEqual({ schema: 100, lineage: false });
  });
});

describe('what is stored', () => {
  it('a world made in the game: the plain schema version, header and payload (unchanged)', async () => {
    const backend = createMemoryBackend();
    const m = manager(backend);
    expect((await m.save('home', 'Home', makeWorld(), makeMeta())).ok).toBe(true);
    expect((await storedVersions(backend, 'home')).primary).toEqual([PLAIN, PLAIN]);
  });

  it('an imported world: schema + 100 in header AND payload, so a build without lineage refuses it as a newer game\'s save', async () => {
    const backend = createMemoryBackend();
    const m = manager(backend);
    const imp = await m.importFile(await fileOf(makeWorld()));
    if (!imp.ok) throw new Error(imp.error);
    const v = await storedVersions(backend, imp.slotId!);
    expect(v.primary).toEqual([MARKED, MARKED]);
    // What every build before this change checks: header must equal payload (else "damaged", and it would fall back
    // to the backup), and a header above its own schema is "update the game". Both hold, so it is refused cleanly.
    expect(v.primary![0]).toBeGreaterThan(SAVE_SCHEMA_VERSION);
  });

  it('this build loads it back at the plain schema, lineage kept; every later save keeps the marker, backup included', async () => {
    const backend = createMemoryBackend();
    const m = manager(backend);
    const imp = await m.importFile(await fileOf(makeWorld()));
    if (!imp.ok) throw new Error(imp.error);
    const id = imp.slotId!;
    const loaded = await m.load(id);
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.world.schemaVersion).toBe(PLAIN);
    expect(loaded.world.lineage).toBe(imp.world.lineage);
    expect(loaded.warnings).toEqual([]);
    expect(loaded.migrated).toEqual([]);
    expect((await m.save(id, 'Again', loaded.world, makeMeta())).ok).toBe(true);
    expect((await m.save(id, 'Again', loaded.world, makeMeta())).ok).toBe(true);
    expect(await storedVersions(backend, id)).toEqual({ primary: [MARKED, MARKED], backup: [MARKED, MARKED] });
    const again = await manager(backend).load(id);
    expect(again.ok && again.world.schemaVersion).toBe(PLAIN);
    expect(again.ok && again.world.lineage).toBe(imp.world.lineage);
  });

  it('save() reports the hash savePayloadSha256 predicts, with and without a lineage (the journal anchors on it)', async () => {
    const m = manager();
    for (const world of [makeWorld(), { ...makeWorld(), lineage: LINEAGE }]) {
      const r = await m.save('pred', 'Pred', world, makeMeta());
      if (!r.ok) throw new Error(r.error);
      expect(r.payloadSha256).toBe(savePayloadSha256(world));
    }
  });

  it('export of an imported world keeps the marker; importing that file stamps a new lineage and keeps the marker', async () => {
    const backend = createMemoryBackend();
    const m = manager(backend);
    const imp = await m.importFile(await fileOf(makeWorld()));
    if (!imp.ok) throw new Error(imp.error);
    const ex = await m.exportSlot(imp.slotId!);
    const env = JSON.parse(utf8DecodeStrict(ex!.data)) as { schemaVersion: number; payload: { schemaVersion: number } };
    expect([env.schemaVersion, env.payload.schemaVersion]).toEqual([MARKED, MARKED]);
    const re = await m.importFile(ex!.data);
    if (!re.ok) throw new Error(re.error);
    expect(re.world.lineage).not.toBe(imp.world.lineage);
    expect(re.world.schemaVersion).toBe(PLAIN);
    expect((await storedVersions(backend, re.slotId!)).primary).toEqual([MARKED, MARKED]);
  });
});

describe('saves written by other builds', () => {
  it('a lineage world stored at the plain version (the build before this one) loads, and its next save adds the marker', async () => {
    const backend = createMemoryBackend();
    await writeRaw(backend, 'older', { ...makeWorld(), lineage: LINEAGE }, PLAIN);
    const m = manager(backend);
    const loaded = await m.load('older');
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.world.lineage).toBe(LINEAGE);
    expect(loaded.world.schemaVersion).toBe(PLAIN);
    expect((await m.save('older', 'Older', loaded.world, makeMeta())).ok).toBe(true);
    expect((await storedVersions(backend, 'older')).primary).toEqual([MARKED, MARKED]);
  });

  it('a marked version whose payload has no lineage (a hand edit) loads as a plain world; its next save is plain', async () => {
    const backend = createMemoryBackend();
    await writeRaw(backend, 'edited', { ...makeWorld(), schemaVersion: MARKED }, MARKED);
    const m = manager(backend);
    const loaded = await m.load('edited');
    if (!loaded.ok) throw new Error(loaded.error);
    expect('lineage' in loaded.world).toBe(false);
    expect(loaded.world.schemaVersion).toBe(PLAIN);
    expect((await m.save('edited', 'Edited', loaded.world, makeMeta())).ok).toBe(true);
    expect((await storedVersions(backend, 'edited')).primary).toEqual([PLAIN, PLAIN]);
  });

  it('a lineage world of a NEWER world schema is still refused as a newer game\'s save', async () => {
    const backend = createMemoryBackend();
    await writeRaw(backend, 'future', { ...makeWorld(), schemaVersion: MARKED + 1, lineage: LINEAGE }, MARKED + 1);
    const r = await manager(backend).load('future');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('future_version');
  });

  it('verifyEnvelope compares the WORLD schema of a marked save with the build\'s newest', async () => {
    const built = await buildEnvelope({
      payloadText: canonicalJson({ ...makeWorld(), schemaVersion: MARKED, lineage: LINEAGE }),
      schemaVersion: MARKED,
      gameVersion: 'x',
      slotId: 'v',
      name: 'V',
      createdAt: '2026-12-20T10:00:00.000Z',
      savedAt: '2026-12-20T10:00:00.000Z',
      playMinutes: 0,
      meta: makeMeta(),
    });
    const obj = JSON.parse(built.text) as unknown;
    expect((await verifyEnvelope(obj, PLAIN)).ok).toBe(true);
    const older = await verifyEnvelope(obj, PLAIN - 1);
    expect(older.ok).toBe(false);
    if (!older.ok) expect(older.code).toBe('future_version');
  });
});
