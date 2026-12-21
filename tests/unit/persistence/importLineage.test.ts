/**
 * WorldState.lineage (security review 2026-12-16, autosave clobber by import): the importer stamps every imported
 * world with a fresh random lineage, whatever the file says; validation keeps a well-formed lineage of a stored world,
 * drops anything else, and never adds the field to a world that has none.
 */
import { describe, expect, it } from 'vitest';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { canonicalJson } from '../../../src/persistence/canonicalJson';
import { utf8DecodeStrict, utf8Encode } from '../../../src/persistence/bytes';
import { sha256Hex } from '../../../src/persistence/sha256';
import { validateWorld } from '../../../src/persistence/validation';
import { LINEAGE_RE, newWorldLineage } from '../../../src/persistence/lineage';
import { createMemorySaveManager } from '../../../src/game/fallbacks';
import { noLocks } from '../../../src/persistence/locks';
import { JournalWriter, readJournal, type JournalBase } from '../../../src/persistence/journal';
import { makeMeta, makeWorld, silentLogger } from './fixtures';

function manager() {
  let t = Date.parse('2026-12-16T12:00:00.000Z');
  return new SaveManagerImpl({ backend: createMemoryBackend(), logger: silentLogger, now: () => (t += 1000), compress: false });
}

async function exportOf(world: Record<string, unknown>): Promise<Uint8Array> {
  const m = manager();
  expect((await m.save('shared', 'Shared', world as never, makeMeta())).ok).toBe(true);
  return (await m.exportSlot('shared'))!.data;
}

/** An attacker's edit: set payload fields, then recompute both checksums (they are not a signature). */
async function resealWith(bytes: Uint8Array, fields: Record<string, unknown>): Promise<Uint8Array> {
  const env = JSON.parse(utf8DecodeStrict(bytes)) as Record<string, unknown>;
  Object.assign(env.payload as Record<string, unknown>, fields);
  env.payloadSha256 = await sha256Hex(canonicalJson(env.payload));
  const header: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(env)) if (k !== 'payload' && k !== 'headerSha256') header[k] = v;
  env.headerSha256 = await sha256Hex(canonicalJson(header));
  return utf8Encode(JSON.stringify(env));
}

describe('newWorldLineage', () => {
  it('is 16 lowercase hex chars from the platform CSPRNG, and matches the validator', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const l = newWorldLineage();
      expect(l).toMatch(/^[0-9a-f]{16}$/);
      expect(LINEAGE_RE.test(l)).toBe(true);
      seen.add(l);
    }
    expect(seen.size).toBe(200);
  });
});

describe('validateWorld: lineage', () => {
  it('absent stays absent, with no repair note (every save made before the field)', () => {
    const v = validateWorld(makeWorld());
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect('lineage' in v.world).toBe(false);
    expect(v.issues.filter((i) => i.path.startsWith('lineage'))).toEqual([]);
  });

  it.each(['0123456789abcdef', 'abcdefgh', 'z9z9z9z9z9z9z9z9z9z9'])('keeps a well-formed lineage %j', (lineage) => {
    const v = validateWorld({ ...makeWorld(), lineage });
    expect(v.ok && v.world.lineage).toBe(lineage);
    expect(v.issues).toEqual([]);
  });

  it.each([
    ['too short', 'abc'],
    ['too long', 'a'.repeat(21)],
    ['upper case', 'ABCDEFGHIJ'],
    ['path characters', '../../etc'],
    ['slot separator', 'abcdefgh-ijkl'],
    ['empty', ''],
    ['a number', 12345678],
    ['an object', { toString: 'x' }],
    ['null', null],
  ])('drops a malformed lineage (%s) with a note; the world still loads', (_what, lineage) => {
    const v = validateWorld({ ...makeWorld(), lineage });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect('lineage' in v.world).toBe(false);
    expect(v.issues).toEqual([expect.objectContaining({ kind: 'dropped', path: 'lineage' })]);
  });
});

describe('SaveManager.importFile stamps a fresh lineage', () => {
  it('on a file without one; stored with the world; a second import of the same bytes gets another', async () => {
    const bytes = await exportOf(makeWorld() as never);
    const m = manager();
    const r1 = await m.importFile(bytes);
    const r2 = await m.importFile(bytes);
    if (!r1.ok || !r2.ok) throw new Error('import failed');
    expect(r1.world.lineage).toMatch(/^[0-9a-f]{16}$/);
    expect(r2.world.lineage).toMatch(/^[0-9a-f]{16}$/);
    expect(r1.world.lineage).not.toBe(r2.world.lineage);
    for (const r of [r1, r2]) {
      const loaded = await m.load(r.info.slotId);
      expect(loaded.ok && loaded.world.lineage).toBe(r.world.lineage);
    }
  });

  it('replaces a lineage the file carries (a copied victim lineage is never kept), also into a named slot', async () => {
    const victimLineage = '00000000deadbeef';
    const hostile = await resealWith(await exportOf(makeWorld() as never), { lineage: victimLineage });
    const m = manager();
    const r = await m.importFile(hostile);
    const named = await m.importFile(hostile, 'named-import');
    if (!r.ok || !named.ok) throw new Error('import failed');
    for (const x of [r, named]) {
      expect(x.world.lineage).toMatch(/^[0-9a-f]{16}$/);
      expect(x.world.lineage).not.toBe(victimLineage);
      const loaded = await m.load(x.info.slotId);
      expect(loaded.ok && loaded.world.lineage).toBe(x.world.lineage);
    }
  });

  it('a malformed lineage in the file is replaced too (never a failed import)', async () => {
    const hostile = await resealWith(await exportOf(makeWorld() as never), { lineage: '../../x' });
    const r = await manager().importFile(hostile);
    expect(r.ok && r.world.lineage).toMatch(/^[0-9a-f]{16}$/);
  });

  it('plain save → load round trip never adds a lineage (in-game worlds keep their byte-identical payload)', async () => {
    const m = manager();
    const w = makeWorld();
    expect((await m.save('mine', 'Mine', w, makeMeta())).ok).toBe(true);
    const loaded = await m.load('mine');
    if (!loaded.ok) throw new Error(loaded.error);
    expect('lineage' in loaded.world).toBe(false);
    expect(loaded.payloadSha256).toBe(await sha256Hex(canonicalJson(w)));
  });
});

describe('in-memory fallback SaveManager (storage unavailable) stamps a lineage on import as well', () => {
  it('every import gets its own lineage, whatever the file says', async () => {
    const bytes = await resealWith(await exportOf(makeWorld() as never), { lineage: '00000000deadbeef' });
    const m = createMemorySaveManager();
    const r1 = await m.importFile(bytes);
    const r2 = await m.importFile(bytes);
    if (!r1.ok || !r2.ok) throw new Error('import failed');
    expect(r1.world.lineage).toMatch(/^[0-9a-f]{16}$/);
    expect(r2.world.lineage).toMatch(/^[0-9a-f]{16}$/);
    expect(new Set([r1.world.lineage, r2.world.lineage, '00000000deadbeef']).size).toBe(3);
    const loaded = await m.load(r1.info.slotId);
    expect(loaded.ok && loaded.world.lineage).toBe(r1.world.lineage);
  });
});

describe('journal namespaces of a seed and of its imported lineage never purge each other', () => {
  const NS_SEED = 'auto-00c0ffee';
  const NS_LINEAGE = 'auto-00c0ffee-0123456789abcdef';
  const base = (slotId: string, c: string, tick: number): JournalBase => ({ slotId, payloadSha256: c.repeat(64), tick });
  const silent = { warn: () => undefined };
  let n = 0;
  const mk = (backend: ReturnType<typeof createMemoryBackend>, ns: string) =>
    new JournalWriter({ backend, ns, locks: noLocks, newEpoch: () => (++n).toString(16).padStart(16, '0'), logger: silent, wallNow: () => 1_700_000_000_000 });

  it.each([
    [NS_SEED, NS_LINEAGE],
    [NS_LINEAGE, NS_SEED],
  ])('a rebase with purgeOthers (every other epoch) in %s leaves every chunk of %s', async (rebasing, other) => {
    const m = createMemoryBackend();
    const keep = mk(m, other);
    await keep.acquire();
    const kb = base(`slot-${other}`.slice(0, 40), 'a', 10);
    await keep.rebase(kb, keep.mark(), 0);
    keep.record({ t: 10, atAbs: 1, c: { type: 'cancel', actorId: 'a1', uid: 1 }, ok: true });
    keep.record({ t: 11, atAbs: 2, c: { type: 'cancel', actorId: 'a1', uid: 2 }, ok: true });
    expect(await keep.flush()).toBe('written');
    const before = [...m.store.keys()].filter((k) => k.startsWith(`journal:${other}:`)).sort();
    expect(before.length).toBeGreaterThan(0);

    const w = mk(m, rebasing);
    await w.acquire();
    await w.rebase(base('x', 'b', 20), w.mark(), 0, { purgeOthers: true });
    w.record({ t: 20, atAbs: 1, c: { type: 'cancel', actorId: 'a1', uid: 3 }, ok: true });
    expect(await w.flush()).toBe('written');
    await w.rebase(base('x', 'c', 21), w.mark(), 0, { purgeOthers: true });
    w.record({ t: 21, atAbs: 1, c: { type: 'cancel', actorId: 'a1', uid: 4 }, ok: true });
    expect(await w.flush()).toBe('written');

    expect([...m.store.keys()].filter((k) => k.startsWith(`journal:${other}:`)).sort()).toEqual(before);
    expect((await readJournal(m, other, kb))!.entries).toHaveLength(2);
  });
});

describe('in-memory fallback import slot ids', () => {
  it('two imports in the same millisecond land in two slots (the second never overwrites the first)', async () => {
    const bytes = await exportOf(makeWorld() as never);
    const m = createMemorySaveManager(() => 1_700_000_000_000);
    const r1 = await m.importFile(bytes);
    const r2 = await m.importFile(bytes);
    if (!r1.ok || !r2.ok) throw new Error('import failed');
    expect(r1.info.slotId).not.toBe(r2.info.slotId);
    expect((await m.listSlots()).length).toBe(2);
    const l1 = await m.load(r1.info.slotId);
    expect(l1.ok && l1.world.lineage).toBe(r1.world.lineage);
  });
});
