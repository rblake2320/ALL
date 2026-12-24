/** Own characters: whatever is in the file, the answer is a character or a plain refusal; never a crash, a hang or a request. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IMPORT_ERRORS, ImportError } from '../../../src/render/characters/import/errors';
import { MAX_FILE_BYTES, readGlb } from '../../../src/render/characters/import/glb';
import { en } from '../../../src/i18n/en';
import { makeCharacter, makePng, packGlb } from '../../lib/makeCharacter.mjs';
import { convert } from './support';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const good = makeCharacter();
const edited = (edit: (j: Json) => void, detail = 2): Uint8Array => makeCharacter({ edit, detail });
const code = async (b: Uint8Array): Promise<string> => convert(b).then(() => 'ok', (e: unknown) => (e instanceof ImportError ? e.code : `CRASH ${String(e)}`));

/** Small repeatable random numbers. */
function rng(seed: number): () => number {
  let s = seed;
  return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 8) / 2 ** 24;
}

afterEach(() => vi.unstubAllGlobals());

describe('files that are not usable say why', () => {
  it('control: the untouched file converts', async () => expect(await code(good)).toBe('ok'));
  const cases: [string, () => Uint8Array, string][] = [
    ['an empty file', () => new Uint8Array(0), 'notGlb'],
    ['text', () => Buffer.from('{"asset":{"version":"2.0"}}'), 'notGlb'],
    ['a web page', () => Buffer.from('<!doctype html><script>alert(1)</script>'), 'notGlb'],
    ['version 1', () => { const b = good.slice(); b[4] = 1; return b; }, 'notGlb'],
    ['broken JSON', () => packGlb('{"asset":', new Uint8Array(4)), 'damaged'],
    ['a list instead of an object', () => packGlb('[]', new Uint8Array(4)), 'damaged'],
    ['a buffer on a web site', () => edited((j) => { j.buffers[0].uri = 'https://example.invalid/a.bin'; }), 'external'],
    ['a picture on a web site', () => edited((j) => { j.images[0] = { uri: 'https://example.invalid/a.png' }; }), 'external'],
    ['a picture beside the file', () => edited((j) => { j.images[0] = { uri: '../../secret.png' }; }), 'external'],
    ['Draco', () => edited((j) => { j.extensionsRequired = ['KHR_draco_mesh_compression']; j.extensionsUsed = j.extensionsRequired; }), 'compressed'],
    ['meshopt', () => edited((j) => { j.extensionsRequired = ['EXT_meshopt_compression']; j.extensionsUsed = j.extensionsRequired; }), 'compressed'],
    ['no mesh', () => edited((j) => { delete j.meshes; for (const n of j.nodes) delete n.mesh; }), 'noMesh'],
    ['no skeleton', () => makeCharacter({ noSkin: true }), 'noSkeleton'],
    ['a loop in the tree', () => edited((j) => { j.nodes[5].children = [2]; }), 'damaged'],
    ['a node that is its own child', () => edited((j) => { j.nodes[2].children.push(2); }), 'damaged'],
    ['an accessor past the end', () => edited((j) => { j.accessors[0].count = 1e6; }), 'damaged'],
    ['a count of 1e308', () => edited((j) => { j.accessors[0].count = 1e308; }), 'damaged'],
    ['a negative offset', () => edited((j) => { j.bufferViews[0].byteOffset = -4; }), 'damaged'],
    ['a joint that does not exist', () => edited((j) => { j.skins[0].joints = j.skins[0].joints.slice(0, 2); }), 'damaged'],
    ['a picture that says it is 60000 wide', () => {
      const png = Buffer.from(makePng());
      const b = Buffer.from(good);
      const at = b.indexOf(png.subarray(0, 16));
      b.writeUInt32BE(60_000, at + 16);
      return b;
    }, 'picture'],
  ];
  it.each(cases)('%s', async (_n, make, want) => expect(await code(make())).toBe(want));

  it('a file over the limit is refused before it is read', () => {
    const big = { byteLength: MAX_FILE_BYTES + 1, length: MAX_FILE_BYTES + 1 } as unknown as Uint8Array;
    expect(() => readGlb(big)).toThrowError(expect.objectContaining({ code: 'tooBig' }));
  });

  it('positions that are not numbers are refused', async () => {
    const b = Buffer.from(good);
    const json = 20 + b.readUInt32LE(12);
    b.writeFloatLE(NaN, json + 8 + 12);
    expect(await code(b)).toBe('damaged');
  });
});

describe('random damage', () => {
  it('800 files with flipped bytes: a character or a refusal, and no request', async () => {
    const asked = vi.fn(() => Promise.reject(new Error('no network')));
    vi.stubGlobal('fetch', asked);
    const r = rng(7);
    const seen = new Map<string, number>();
    const head = 20 + Buffer.from(good).readUInt32LE(12);
    for (let i = 0; i < 800; i++) {
      const b = good.slice();
      // half of them in the description, where one byte changes most
      for (let k = 0, n = 1 + Math.floor(r() * 6); k < n; k++) b[Math.floor(r() * (i % 2 ? head : b.length))] = Math.floor(r() * 256);
      let c = 'ok';
      try {
        readGlb(b);
      } catch (e) {
        c = e instanceof ImportError ? e.code : `CRASH ${String(e)}`;
      }
      seen.set(c, (seen.get(c) ?? 0) + 1);
    }
    expect([...seen.keys()].filter((k) => k.startsWith('CRASH'))).toEqual([]);
    expect(seen.get('damaged')).toBeGreaterThan(50); // the damage was real
    expect(asked).not.toHaveBeenCalled();
  });

  it('every kind of value in every place of the description', async () => {
    const junk: unknown[] = [null, -1, 1.5, 1e308, '', 'x', [], {}, true, [[[]]], { length: 1e9 }, '__proto__'];
    const paths: (string | number)[][] = [];
    makeCharacter({ detail: 1, edit: (j) => {
      const walk = (o: Json, p: (string | number)[]): void => {
        if (paths.length > 4000 || o === null || typeof o !== 'object') return;
        // one of each kind of list entry is enough: the first two
        for (const k of Array.isArray(o) ? [0, 1].filter((i) => i < o.length) : Object.keys(o)) { paths.push([...p, k]); walk(o[k], [...p, k]); }
      };
      walk(j, []);
    } });
    const crashed: string[] = [];
    let n = 0;
    for (const p of paths) for (const v of junk) {
      const b = edited((j) => {
        let o = j;
        for (const k of p.slice(0, -1)) o = o[k];
        o[p[p.length - 1]] = v;
      }, 1);
      n++;
      const c = await convert(b).then(() => 'ok', (e: unknown) => (e instanceof ImportError ? e.code : `CRASH ${String(e)}`));
      if (c.startsWith('CRASH')) crashed.push(`${p.join('.')} = ${JSON.stringify(v)}: ${c}`);
    }
    expect(n).toBeGreaterThan(800);
    expect(crashed).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  }, 110_000);
});

it('every refusal has a sentence for the player', () => {
  for (const c of IMPORT_ERRORS) expect((en as Record<string, string>)[`ownChar.error.${c}`], c).toMatch(/\w.*[.]$/);
  for (const p of ['head', 'legs', 'arms', 'hips', 'skeleton']) expect((en as Record<string, string>)[`ownChar.part.${p}`], p).toBeTruthy();
});
