/**
 * Own characters on this device, in the same storage as the saves. Each has a record `ownmeta:<hex>` and a model
 * `own:<hex>:<start of the model's SHA-256>`. The record is the commit point: a model is written under a new key first, then
 * the record that names it, then the old model is removed. A crash between any two steps leaves the old or the new
 * character, never half of one; models no record names are removed at the next start.
 */
import { sha256Hex, SHA256_HEX_RE } from '../persistence/sha256';
import type { StorageBackend } from '../persistence/contracts';
import type { LockProvider } from '../persistence/locks';
import { isQuotaError } from '../persistence/errors';
import { ImportError } from '../render/characters/import/errors';
import { isOwnBodyId, type OwnBodyId } from '../shared/ownBodies';
import { MAX_OWN, OWN_NAME_MAX, type OwnCharacter } from './contracts';

const META = 'ownmeta:';
const MODEL = 'own:';
const LOCK = 'afterlife-own-characters';
const MAX_THUMB = 400_000;
const THUMB_RE = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

export interface OwnRecord extends OwnCharacter {
  /** SHA-256 of the stored model. */
  sha: string;
}

const hexOf = (id: OwnBodyId): string => id.slice(4);
const modelKey = (r: { id: OwnBodyId; sha: string }): string => `${MODEL}${hexOf(r.id)}:${r.sha.slice(0, 32)}`;

/** A name fit to show: no control or direction-changing characters, single spaces, at most OWN_NAME_MAX characters. */
export function cleanName(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(s).slice(0, OWN_NAME_MAX).join('').trim();
}

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** A stored record, or null when any part of it is not exactly what `put` writes. */
export function parseRecord(bytes: Uint8Array | null, key: string): OwnRecord | null {
  if (!bytes || bytes.length > MAX_THUMB + 4096) return null;
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1) return null;
  if (!isOwnBodyId(r.id) || key !== META + hexOf(r.id)) return null;
  const name = cleanName(r.name);
  const c = r.crop as Record<string, unknown> | null;
  if (!name || name !== r.name || typeof r.sha !== 'string' || !SHA256_HEX_RE.test(r.sha)) return null;
  if (!num(r.height, 1, 2.1) || !(r.madeHeight === null || num(r.madeHeight, 1, 2.1)) || !num(r.triangles, 1, 1e6) || !num(r.order, 1, 1e9)) return null;
  if (typeof r.thumb !== 'string' || r.thumb.length > MAX_THUMB || !(r.thumb === '' || THUMB_RE.test(r.thumb))) return null;
  if (!c || typeof c !== 'object' || !num(c.fx, 0, 1) || !num(c.fy, 0, 1) || !num(c.size, 50, 1000)) return null;
  return {
    id: r.id, name, sha: r.sha, height: r.height, madeHeight: r.madeHeight as number | null, triangles: r.triangles, order: r.order,
    thumb: r.thumb, crop: { fx: c.fx, fy: c.fy, size: c.size },
  };
}

const storageError = (e: unknown): ImportError =>
  e instanceof ImportError ? e : new ImportError(isQuotaError(e) ? 'storageFull' : 'storage', e instanceof Error ? e.message : String(e));

export class OwnStore {
  constructor(
    private readonly backend: StorageBackend,
    private readonly locks: LockProvider,
  ) {}

  get durable(): boolean {
    return this.backend.durable;
  }

  /** Every readable record, oldest first. A damaged record is skipped, and left in place. */
  async all(): Promise<OwnRecord[]> {
    const out: OwnRecord[] = [];
    for (const key of await this.backend.list(META)) {
      const r = parseRecord(await this.backend.read(key).catch(() => null), key);
      if (r) out.push(r);
    }
    return out.sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
  }

  /** Remove models that no record names (a crash between two steps of `put` or `remove`). */
  tidy(): Promise<void> {
    return this.locked(async () => {
      const metas = await this.backend.list(META);
      const named = new Set<string>();
      for (const key of metas) {
        const r = parseRecord(await this.backend.read(key), key);
        if (!r) return; // cannot tell which model it names: leave everything alone
        named.add(modelKey(r));
      }
      for (const key of await this.backend.list(MODEL)) if (!named.has(key)) await this.backend.remove(key);
    });
  }

  /** Keep a character: a new one (order 0 = the next number), or a new model for one already kept. */
  async put(rec: Omit<OwnRecord, 'sha'>, model: Uint8Array): Promise<OwnRecord> {
    const sha = await sha256Hex(model);
    return this.locked(async () => {
      const have = await this.all();
      const old = have.find((r) => r.id === rec.id) ?? null;
      if (!old && have.length >= MAX_OWN) throw new ImportError('limit', `${MAX_OWN}`);
      const next: OwnRecord = { ...rec, sha, order: old?.order ?? (rec.order || Math.max(0, ...have.map((r) => r.order)) + 1) };
      const replaces = old && modelKey(old) !== modelKey(next) ? modelKey(old) : null;
      try {
        await this.backend.write(modelKey(next), model);
        await this.writeRecord(next);
      } catch (e) {
        // give the space back, unless the record that stands names this very model
        const stands = await this.record(rec.id).catch(() => next);
        if (!stands || modelKey(stands) !== modelKey(next)) await this.backend.remove(modelKey(next)).catch(() => undefined);
        throw e;
      }
      if (replaces) await this.backend.remove(replaces).catch(() => undefined);
      return next;
    });
  }

  rename(id: OwnBodyId, name: string): Promise<OwnRecord | null> {
    return this.locked(async () => {
      const old = await this.record(id);
      const clean = cleanName(name);
      if (!old || !clean) return old;
      const next = { ...old, name: clean };
      await this.writeRecord(next);
      return next;
    });
  }

  remove(id: OwnBodyId): Promise<void> {
    return this.locked(async () => {
      const old = await this.record(id);
      await this.backend.remove(META + hexOf(id));
      if (old) await this.backend.remove(modelKey(old)).catch(() => undefined);
    });
  }

  /** The model, or null when the character is not here or its bytes are not the ones that were stored. */
  async model(id: OwnBodyId): Promise<Uint8Array | null> {
    const r = await this.record(id);
    const bytes = r ? await this.backend.read(modelKey(r)) : null;
    return r && bytes && (await sha256Hex(bytes)) === r.sha ? bytes : null;
  }

  async record(id: OwnBodyId): Promise<OwnRecord | null> {
    const key = META + hexOf(id);
    return parseRecord(await this.backend.read(key), key);
  }

  private writeRecord(r: OwnRecord): Promise<void> {
    return this.backend.write(META + hexOf(r.id), new TextEncoder().encode(JSON.stringify({ v: 1, ...r })));
  }

  private async locked<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await this.locks.run(LOCK, fn);
    } catch (e) {
      throw storageError(e);
    }
  }
}
