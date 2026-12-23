/** Own characters on the device: never half a character, whatever stops half-way. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { StorageError } from '../../../src/persistence/errors';
import { noLocks, type LockProvider } from '../../../src/persistence/locks';
import type { StorageBackend } from '../../../src/persistence/contracts';
import { validateKey } from '../../../electron/storageKeys';
import { createOwnCharacters, type OwnCharactersDeps } from '../../../src/ownCharacters';
import { MAX_OWN, OWN_NAME_MAX } from '../../../src/ownCharacters/contracts';
import { OwnStore, cleanName, parseRecord, type OwnRecord } from '../../../src/ownCharacters/store';
import { ownBodies, ownBodyId, setOwnBodies, type OwnBodyId } from '../../../src/shared/ownBodies';
import { makeCharacter } from '../../lib/makeCharacter.mjs';
import { keepPicture, source } from './support';

const id = (n: number): OwnBodyId => ownBodyId(n.toString(16).padStart(2, '0').repeat(32));
const rec = (n: number, over: Partial<OwnRecord> = {}): Omit<OwnRecord, 'sha'> => ({ id: id(n), name: `C${n}`, height: 1.7, madeHeight: 1.7, triangles: 10, thumb: '', crop: { fx: 0.5, fy: 0.2, size: 200 }, order: 0, ...over });
const bytes = (n: number): Uint8Array => new Uint8Array([n, 1, 2, 3]);

/** A device that dies at the k-th write or removal, before or after it lands; nothing after that happens. */
function dying(inner: StorageBackend, k: number, lands: boolean): StorageBackend {
  let n = 0;
  let dead = false;
  const step = async (fn: () => Promise<void>): Promise<void> => {
    if (dead) throw new Error('power is off');
    if (++n === k) {
      dead = true;
      if (lands) await fn();
      throw new Error('power cut');
    }
    return fn();
  };
  return { ...inner, id: inner.id, durable: true, available: () => inner.available(), read: (key) => (dead ? Promise.reject(new Error('power is off')) : inner.read(key)), list: (p) => inner.list(p), quota: () => inner.quota(), write: (key, d) => step(() => inner.write(key, d)), remove: (key) => step(() => inner.remove(key)) };
}

beforeEach(() => setOwnBodies([]));

describe('the store', () => {
  it('keeps, lists in order, renames and removes, with keys the desktop app accepts', async () => {
    const b = createMemoryBackend();
    const s = new OwnStore(b, noLocks);
    await s.put(rec(2), bytes(2));
    await s.put(rec(1), bytes(1));
    expect((await s.all()).map((r) => r.name)).toEqual(['C2', 'C1']);
    for (const p of ['own:', 'ownmeta:']) for (const k of await b.list(p)) expect(validateKey(k)).toMatchObject({ ok: true });
    await s.rename(id(1), '  New\u202E   name\n ');
    expect((await s.record(id(1)))!.name).toBe('New name');
    await s.rename(id(1), ' \u200B ');
    expect((await s.record(id(1)))!.name).toBe('New name');
    await s.remove(id(2));
    expect(await s.model(id(2))).toBeNull();
    expect((await b.list('own')).length).toBe(2);
  });

  it('a crash at any step of adding, resizing or removing leaves the old or the new character, whole', async () => {
    let cuts = 0;
    const seen = new Set<string>();
    for (const job of ['add', 'resize', 'remove'] as const) for (const lands of [false, true]) for (let k = 1; k <= 4; k++) {
      const disk = createMemoryBackend();
      if (job !== 'add') await new OwnStore(disk, noLocks).put(rec(1), bytes(1));
      const s = new OwnStore(dying(disk, k, lands), noLocks);
      const run = job === 'remove' ? s.remove(id(1)) : s.put(rec(1, { height: 1.9 }), bytes(9));
      await run.then(() => undefined, () => cuts++);
      // the next start
      const after = new OwnStore(disk, noLocks);
      const all = await after.all();
      const model = await after.model(id(1));
      const where = `${job} step ${k} ${lands ? 'after' : 'before'}`;
      if (all.length === 0) {
        expect(job, where).not.toBe('resize');
        expect(model, where).toBeNull();
      } else {
        expect(Array.from(model!), where).toEqual(Array.from(all[0].height === 1.9 ? bytes(9) : bytes(1)));
      }
      seen.add(`${job}:${all.length ? all[0].height : 'none'}`);
      await after.tidy();
      expect((await disk.list('own:')).length, `${where}: left-overs`).toBe(all.length);
      expect(await after.model(id(1)), where).toEqual(model);
    }
    expect(cuts).toBeGreaterThan(6);
    expect([...seen].sort()).toEqual(['add:1.9', 'add:none', 'remove:1.7', 'remove:none', 'resize:1.7', 'resize:1.9']);
  });

  it('a full device says so, keeps what was there and gives the space back', async () => {
    const disk = createMemoryBackend();
    const s = new OwnStore(disk, noLocks);
    await s.put(rec(1), bytes(1));
    const real = disk.write.bind(disk);
    disk.write = (k, d) => (k.startsWith('ownmeta:') ? Promise.reject(new StorageError('quota', 'full')) : real(k, d));
    await expect(s.put(rec(1, { height: 1.9 }), bytes(9))).rejects.toMatchObject({ code: 'storageFull' });
    await expect(s.put(rec(2), bytes(2))).rejects.toMatchObject({ code: 'storageFull' });
    expect((await disk.list('own:')).length).toBe(1);
    expect(Array.from((await s.model(id(1)))!)).toEqual(Array.from(bytes(1)));
  });

  it(`keeps at most ${MAX_OWN}, also when two windows add at once`, async () => {
    const disk = createMemoryBackend();
    let tail: Promise<unknown> = Promise.resolve();
    const locks: LockProvider = { kind: 'custom', run: (_n, fn) => { const p = tail.then(fn, fn); tail = p.catch(() => undefined); return p; } };
    const [a, b] = [new OwnStore(disk, locks), new OwnStore(disk, locks)];
    const r = await Promise.allSettled(Array.from({ length: MAX_OWN + 6 }, (_, i) => (i % 2 ? a : b).put(rec(i + 1), bytes(i))));
    expect(r.filter((x) => x.status === 'rejected')).toHaveLength(6);
    const all = await a.all();
    expect(all).toHaveLength(MAX_OWN);
    expect(new Set(all.map((x) => x.order)).size).toBe(MAX_OWN);
  });

  it('a changed model or record is not used, and tidying removes nothing it cannot account for', async () => {
    const disk = createMemoryBackend();
    const s = new OwnStore(disk, noLocks);
    await s.put(rec(1), bytes(1));
    await s.put(rec(2), bytes(2));
    const key = (await disk.list('own:')).find((k) => k.includes('0101'))!;
    await disk.write(key, bytes(7));
    expect(await s.model(id(1))).toBeNull();
    await disk.write(`ownmeta:${id(2).slice(4)}`, new TextEncoder().encode('{"v":1'));
    expect((await s.all()).map((r) => r.id)).toEqual([id(1)]);
    await s.tidy();
    expect(await disk.list('own:')).toHaveLength(2);
  });

  it('a record with anything out of place reads as none', async () => {
    const good = { v: 1, ...rec(1, { order: 1, thumb: 'data:image/webp;base64,AAAA' }), sha: 'a'.repeat(64) };
    const key = `ownmeta:${id(1).slice(4)}`;
    const parse = (o: unknown) => parseRecord(new TextEncoder().encode(JSON.stringify(o)), key);
    expect(parse(good)).toMatchObject({ name: 'C1' });
    for (const bad of [
      { v: 2 }, { id: id(2) }, { id: 'walker' }, { name: '' }, { name: 'x\u202Ey' }, { name: 'n'.repeat(OWN_NAME_MAX + 1) }, { sha: 'zz' }, { height: 9 }, { height: '1.7' }, { madeHeight: undefined },
      { thumb: 'https://example.invalid/a.png' }, { thumb: 'data:image/svg+xml;base64,AAAA' }, { thumb: 'data:image/webp;base64,"><script>' }, { crop: null }, { crop: { fx: 0.5, fy: 0.5, size: 1e9 } }, { order: 0 },
    ]) expect(parse({ ...good, ...bad }), JSON.stringify(bad)).toBeNull();
    expect(cleanName({})).toBe('');
  });
});

describe('adding through the whole path', () => {
  async function setup(over: Partial<OwnCharactersDeps> = {}, disk: StorageBackend = createMemoryBackend()) {
    const src = await source();
    const refresh = vi.fn();
    const own = createOwnCharacters({
      backend: async () => disk, locks: noLocks, source: () => src, picture: keepPicture, refresh, warn: () => undefined,
      portrait: async () => ({ thumb: 'data:image/webp;base64,AAAA', crop: { fx: 0.5, fy: 0.2, size: 200 } }), defaultName: (n) => `My character ${n}`, ...over,
    });
    await own.ready;
    return { own, disk, refresh };
  }
  const file = makeCharacter({ picture: false });

  it('add, reload, resize, remove; the same file is one character with one id everywhere', async () => {
    const { own, disk, refresh } = await setup();
    const c = await own.add(file);
    expect(c.name).toBe('My character 1');
    expect(ownBodies().map((b) => b.id)).toEqual([c.id]);
    expect(refresh).toHaveBeenLastCalledWith(c.id);
    expect((await own.add(file, { name: 'Again' })).name).toBe('My character 1');
    expect(own.list()).toHaveLength(1);
    const other = await setup();
    expect((await other.own.add(file, { name: 'Zed' })).id).toBe(c.id);
    const next = await setup({}, disk);
    expect(next.own.list()).toEqual(own.list());
    const before = (await next.own.load(c.id))!;
    await next.own.resize(c.id, 'tall');
    expect(next.own.list()[0]).toMatchObject({ height: 1.95, madeHeight: c.madeHeight, name: c.name, order: c.order });
    expect(Buffer.from((await next.own.load(c.id))!).equals(Buffer.from(before))).toBe(false);
    expect(await disk.list('own:')).toHaveLength(1);
    await next.own.remove(c.id);
    expect(await next.own.load(c.id)).toBeNull();
    expect(await disk.list('own')).toEqual([]);
    expect(ownBodies()).toEqual([]);
  });

  it('keeps nothing when the game cannot show it, when stopped, or before the game is ready', async () => {
    const bad = await setup({ portrait: async () => { throw new Error('the loader said no'); } });
    await expect(bad.own.add(file)).rejects.toThrow('the loader said no');
    expect(await bad.disk.list('own')).toEqual([]);
    expect(bad.refresh).toHaveBeenCalledTimes(2); // back to the classic body
    let stop = false;
    const stopped = await setup({ portrait: async () => { stop = true; return { thumb: '', crop: { fx: 0.5, fy: 0.2, size: 200 } }; } });
    await expect(stopped.own.add(file, { cancelled: () => stop })).rejects.toMatchObject({ code: 'cancelled' });
    expect(await stopped.disk.list('own')).toEqual([]);
    const early = await setup({ source: () => null });
    await expect(early.own.add(file)).rejects.toMatchObject({ code: 'notReady' });
  });

  it('storage that does not work never stops the game: an empty list and a plain refusal', async () => {
    const { own } = await setup({ backend: () => Promise.reject(new Error('blocked')) });
    expect(own.list()).toEqual([]);
    expect(await own.load(id(1))).toBeNull();
    await expect(own.add(file)).rejects.toMatchObject({ code: 'storage' });
  });

  it('two files added at the same moment are both kept', async () => {
    const { own } = await setup();
    await Promise.all([own.add(file), own.add(makeCharacter({ picture: false, naming: 'snake' }))]);
    expect(own.list().map((c) => c.name)).toEqual(['My character 1', 'My character 2']);
  });
});
