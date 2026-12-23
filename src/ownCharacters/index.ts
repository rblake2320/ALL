/**
 * The player's own characters: convert a file, draw its picture, keep it on this device, and tell the renderer and the
 * screens. Nothing is uploaded; a world only ever stores the id (src/shared/ownBodies.ts).
 */
import type { StorageBackend } from '../persistence/contracts';
import type { LockProvider } from '../persistence/locks';
import { Mutex } from '../persistence/locks';
import { sha256Hex } from '../persistence/sha256';
import { convertCharacter, type Converted, type PictureCodec } from '../render/characters/import/convert';
import { ImportError } from '../render/characters/import/errors';
import type { FitSource } from '../render/characters/import/fit';
import { MAX_FILE_BYTES } from '../render/characters/import/glb';
import { ownBodyId, setOwnBodies, type OwnBodyId } from '../shared/ownBodies';
import { MAX_OWN, OWN_SIZES, type OwnCharacter, type OwnCharacters } from './contracts';
import { OwnStore, cleanName } from './store';

export interface OwnPicture {
  thumb: string;
  crop: { fx: number; fy: number; size: number };
}

export interface OwnCharactersDeps {
  backend: () => Promise<StorageBackend>;
  locks: LockProvider;
  /** The game's own character model and clips; null until it is loaded. */
  source: () => FitSource | null;
  picture: PictureCodec;
  /** Draws the character through the game's own loader. '' = the drawn face is used instead. */
  portrait: (id: OwnBodyId, c: Converted) => Promise<OwnPicture>;
  /** The model behind an id changed: zombies wearing it are redrawn. */
  refresh: (id: OwnBodyId) => void;
  defaultName: (n: number) => string;
  pause?: () => Promise<void>;
  warn?: (msg: string, e?: unknown) => void;
}

export function createOwnCharacters(deps: OwnCharactersDeps): OwnCharacters {
  const warn = deps.warn ?? ((m, e) => console.warn(`[own characters] ${m}`, e ?? ''));
  const jobs = new Mutex(); // one change at a time in this window; the store's lock covers other windows
  /** Converted but not kept yet: the picture is drawn from it. */
  const trial = new Map<OwnBodyId, Uint8Array>();
  let items: OwnCharacter[] = [];
  let store: OwnStore | null = null;

  const publish = (list: OwnCharacter[]): void => {
    items = list.map(({ id, name, height, madeHeight, triangles, thumb, crop, order }) => ({ id, name, height, madeHeight, triangles, thumb, crop, order }));
    setOwnBodies(items);
  };
  const reread = async (s: OwnStore): Promise<void> => {
    try {
      publish(await s.all());
    } catch (e) {
      warn('the list could not be read', e);
    }
  };
  const ready = (async () => {
    try {
      store = new OwnStore(await deps.backend(), deps.locks);
      await reread(store);
      void store.tidy().catch((e) => warn('left-over models were not removed', e));
    } catch (e) {
      warn('storage is not available', e);
    }
  })();
  const opened = async (): Promise<OwnStore> => {
    await ready;
    if (!store) throw new ImportError('storage', 'no storage');
    return store;
  };

  const convert = (bytes: Uint8Array, picture: PictureCodec, height: number | undefined, progress?: (f: number) => void, cancelled?: () => boolean): Promise<Converted> => {
    const source = deps.source();
    if (!source) throw new ImportError('notReady');
    return convertCharacter(bytes, { source, picture, height, progress, pause: deps.pause, cancelled });
  };
  /** Draw the picture through the game's loader, so a model the game cannot show is found before it is kept. */
  const draw = async (id: OwnBodyId, c: Converted): Promise<OwnPicture> => {
    trial.set(id, c.glb);
    deps.refresh(id);
    try {
      return await deps.portrait(id, c);
    } finally {
      trial.delete(id);
    }
  };

  return {
    ready,
    get durable() {
      return store?.durable ?? false;
    },
    list: () => items.slice(),
    add: (file, opts = {}) =>
      jobs.run(async () => {
        const s = await opened();
        if (file.length > MAX_FILE_BYTES) throw new ImportError('tooBig', `${file.length}`);
        const id = ownBodyId(await sha256Hex(file));
        const have = (await s.all().catch(() => [])) as OwnCharacter[];
        const known = have.find((x) => x.id === id);
        if (known && (await s.model(id).catch(() => null))) {
          await reread(s);
          return known;
        }
        if (!known && have.length >= MAX_OWN) throw new ImportError('limit', `${MAX_OWN}`);
        const c = await convert(file, deps.picture, known?.height, opts.progress, opts.cancelled);
        try {
          const pic = await draw(id, c);
          if (opts.cancelled?.()) throw new ImportError('cancelled');
          const n = Math.max(0, ...have.map((x) => x.order)) + 1;
          const rec = await s.put({
            id, name: known?.name ?? (cleanName(opts.name) || cleanName(deps.defaultName(n)) || `${n}`), height: c.height, madeHeight: c.madeHeight,
            triangles: c.triangles, thumb: pic.thumb, crop: pic.crop, order: 0,
          }, c.glb);
          await reread(s);
          return items.find((x) => x.id === id) ?? rec;
        } finally {
          deps.refresh(id); // kept: load it from storage; not kept: back to the classic body
        }
      }),
    rename: (id, name) =>
      jobs.run(async () => {
        const s = await opened();
        await s.rename(id, name);
        await reread(s);
      }),
    resize: (id, size) =>
      jobs.run(async () => {
        const s = await opened();
        const [rec, model] = [await s.record(id), await s.model(id)];
        if (!rec || !model) throw new ImportError('storage', 'the character is not on this device');
        const height = size === 'made' ? rec.madeHeight : OWN_SIZES[size];
        if (height === null || Math.abs(height - rec.height) < 1e-4) return;
        // from the converted model, whose pictures are already small and clean: kept as they are
        const c = await convert(model, async (p) => ({ bytes: p.bytes, mime: p.mime }), height);
        try {
          const pic = await draw(id, c);
          await s.put({ ...rec, height: c.height, thumb: pic.thumb, crop: pic.crop }, c.glb);
          await reread(s);
        } finally {
          deps.refresh(id);
        }
      }),
    remove: (id) =>
      jobs.run(async () => {
        const s = await opened();
        await s.remove(id);
        await reread(s);
        deps.refresh(id);
      }),
    load: async (id) => {
      const t = trial.get(id);
      if (t) return t;
      await ready;
      try {
        return (await store?.model(id)) ?? null;
      } catch (e) {
        warn(`'${id}' could not be read`, e);
        return null;
      }
    },
  };
}
