/**
 * Security review 2026-12-16, item 2: the save-file COUNT limit (`maxKeys`) must hold under concurrent writes.
 *
 * write() checked `known.size >= maxKeys` inside a per-KEY mutex, but added the new name to `known` only after the
 * atomic write finished, so many concurrent writes to different new keys all passed the check (5,000 files with
 * maxKeys 512 through the real IPC handler). Zero-byte values also escape the 2 GiB byte reservation, so the count
 * limit is the only bound on them. A new key's slot is now reserved synchronously, before any await, and released if
 * the write fails.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FileStore, nodeFs, type FsLike } from '../../../electron/fileStore';
import { createIpcHandlers } from '../../../electron/ipcHandlers';
import { IPC } from '../../../electron/ipcChannels';

const bytes = (n: number) => new Uint8Array(n).fill(7);
const dataFiles = (d: string) => fs.readdirSync(d).filter((n) => n.endsWith('.dat'));
const temps = (d: string) => fs.readdirSync(d).filter((n) => n.includes('.tmp-'));

let dir = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'al-keyslots-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('FileStore key-count limit under concurrency', () => {
  it('64 concurrent writes to new keys with maxKeys 8: exactly 8 land, the rest are quota errors', async () => {
    const s = new FileStore({ dir, maxKeys: 8 });
    const r = await Promise.allSettled(Array.from({ length: 64 }, (_, i) => s.write(`k${i}`, bytes(10))));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(8);
    for (const x of r) if (x.status === 'rejected') expect((x.reason as { code: string }).code).toBe('quota');
    expect(dataFiles(dir)).toHaveLength(8);
    expect(temps(dir)).toEqual([]);
  });

  it('zero-byte values (which the byte quota does not count) are still bounded by the key count', async () => {
    const s = new FileStore({ dir, maxKeys: 8 });
    await Promise.allSettled(Array.from({ length: 64 }, (_, i) => s.write(`z${i}`, bytes(0))));
    expect(dataFiles(dir)).toHaveLength(8);
    expect(s.usedBytes).toBe(0);
  });

  it('through the real IPC handler: 600 concurrent zero-byte writes cannot exceed maxKeys 32', async () => {
    const store = new FileStore({ dir, maxKeys: 32 });
    const h = createIpcHandlers({
      store,
      window: () => ({ setFullscreen: () => undefined, isFullscreen: () => false }),
      app: { openSavesFolder: async () => undefined, quit: () => undefined },
      maxValueBytes: 1024,
      log: () => undefined,
    });
    const r = await Promise.all(Array.from({ length: 600 }, (_, i) => h.invoke[IPC.storageWrite]([`slot:s${i}:primary`, bytes(0)])));
    expect(r.filter((x) => x.ok)).toHaveLength(32);
    expect(dataFiles(dir)).toHaveLength(32);
  });

  it('a failed write releases its reserved slot', async () => {
    let failNext = true;
    const flaky: FsLike = {
      ...nodeFs,
      open: async (p, flags) => {
        if (flags === 'wx' && failNext) {
          failNext = false;
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        return nodeFs.open(p, flags);
      },
    };
    const s = new FileStore({ dir, maxKeys: 1, fs: flaky });
    await expect(s.write('first', bytes(5))).rejects.toMatchObject({ code: 'quota' });
    expect(dataFiles(dir)).toEqual([]);
    await s.write('second', bytes(5)); // the slot the failed write held is free again
    expect(dataFiles(dir)).toEqual(['second.dat']);
  });

  it('concurrent writes to the SAME new key take one slot; overwrites and remove-then-write still work at the limit', async () => {
    const s = new FileStore({ dir, maxKeys: 2 });
    await Promise.all([s.write('a', bytes(1)), s.write('a', bytes(2)), s.write('a', bytes(3))]);
    await s.write('b', bytes(1));
    await expect(s.write('c', bytes(1))).rejects.toMatchObject({ code: 'quota' });
    await s.write('a', bytes(4)); // overwrite at the limit
    await s.remove('b');
    await s.write('c', bytes(1));
    expect(dataFiles(dir).sort()).toEqual(['a.dat', 'c.dat']);
  });
});
