/**
 * Security review 2026-12-16, item 1: a small import file must not make validation allocate memory out of
 * proportion to its size.
 *
 * The lot check repairs a home lot whose `floors` list does not cover `width × depth` by padding it with `null`
 * (up to 512 × 512 = 262,144 tiles). Region snapshots reuse that check, and a town may hold 2,000 regions, so a file
 * of a few hundred kilobytes whose snapshots claim 512 × 512 lots with no floors used to expand to ~524 million
 * slots and run the tab out of memory. A snapshot whose floors do not cover its lot is now treated as damaged and
 * dropped (the region is regenerated from the seed), the same rule the engine's own thaw check applies
 * (`lotUsable` in src/sim/engine/streaming.ts). The home lot keeps its repair.
 */
import { describe, expect, it } from 'vitest';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { canonicalJson } from '../../../src/persistence/canonicalJson';
import { utf8DecodeStrict, utf8Encode } from '../../../src/persistence/bytes';
import { sha256Hex } from '../../../src/persistence/sha256';
import { validateWorld } from '../../../src/persistence/validation';
import { TOWN_LIMITS } from '../../../src/persistence/validation/townSchema';
import { legacyTown } from '../../../src/shared/town';
import type { TownStateV2 } from '../../../src/shared/world';
import { makeMeta, makeWorld, silentLogger } from './fixtures';

const SIDE = 512;

function bigLot(floors: (string | null)[] | undefined) {
  const lot: Record<string, unknown> = {
    width: SIDE,
    depth: SIDE,
    buildable: { x0: 0, z0: 0, x1: SIDE, z1: SIDE },
    sidewalkZ: 0,
    entryPoints: [],
    walls: {},
    version: 0,
    wallVersion: 0,
    floorVersion: 0,
  };
  if (floors !== undefined) lot.floors = floors;
  return lot;
}

/** A world whose town holds `n` extra regions, each with a snapshot claiming a 512 × 512 lot and no floors. */
function hostileWorld(n: number): Record<string, unknown> {
  const w = makeWorld() as unknown as Record<string, unknown>;
  const town = legacyTown(w.seed, w.tick) as TownStateV2 & { regions: Record<string, unknown> };
  for (let i = 0; i < n; i++) {
    const id = `wormwood:r${i}`;
    town.regions[id] = { id, snapshot: { savedTick: 0, lot: bigLot(undefined), objects: {}, data: {} }, caughtUpTick: 0, firstActiveTick: null };
  }
  w.town = town;
  return w;
}

/** Total floor slots held by every region snapshot of a validated world. */
function snapshotFloorSlots(town: TownStateV2 | undefined): number {
  let total = 0;
  for (const r of Object.values(town?.regions ?? {})) {
    const lot = r.snapshot?.lot as { floors?: unknown[] } | undefined;
    total += lot?.floors?.length ?? 0;
  }
  return total;
}

function manager() {
  const backend = createMemoryBackend();
  let t = Date.parse('2026-12-16T12:00:00.000Z');
  return new SaveManagerImpl({ backend, logger: silentLogger, now: () => (t += 1000), compress: false });
}

/** A genuine export with its payload replaced and both checksums recomputed (the attacker can do this). */
async function resealedImport(payload: Record<string, unknown>): Promise<Uint8Array> {
  const m = manager();
  expect((await m.save('slot1', 'Mine', makeWorld(), makeMeta())).ok).toBe(true);
  const ex = await m.exportSlot('slot1');
  const env = JSON.parse(utf8DecodeStrict(ex!.data)) as Record<string, unknown>;
  env.payload = payload;
  env.payloadSha256 = await sha256Hex(canonicalJson(payload));
  const header = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(env)) if (k !== 'payload' && k !== 'headerSha256') header[k] = v;
  env.headerSha256 = await sha256Hex(canonicalJson(header));
  return utf8Encode(JSON.stringify(env));
}

describe('region snapshot floors are bounded by the input, not by the claimed lot size', () => {
  it('a snapshot whose floors do not cover its lot is dropped (regenerated from the seed), not padded', () => {
    const v = validateWorld(hostileWorld(20));
    if (!v.ok) throw new Error(v.errors.join('; '));
    for (let i = 0; i < 20; i++) expect(v.world.town!.regions[`wormwood:r${i}`].snapshot).toBeNull();
    expect(snapshotFloorSlots(v.world.town)).toBe(0);
    expect(v.issues.some((x) => x.kind === 'dropped' && /floors/.test(x.message) && /snapshot dropped/.test(x.message))).toBe(true);
  });

  it('a short (non-empty) floors list in a snapshot is dropped too', () => {
    const w = hostileWorld(0);
    const town = w.town as { regions: Record<string, unknown> };
    town.regions['wormwood:short'] = {
      id: 'wormwood:short',
      snapshot: { savedTick: 0, lot: bigLot(['f']), objects: {}, data: {} },
      caughtUpTick: 0,
      firstActiveTick: null,
    };
    const v = validateWorld(w);
    if (!v.ok) throw new Error(v.errors.join('; '));
    expect(v.world.town!.regions['wormwood:short'].snapshot).toBeNull();
  });

  it('a snapshot whose floors cover its lot exactly is kept', () => {
    const w = hostileWorld(0);
    const town = w.town as { regions: Record<string, unknown> };
    const floors: (string | null)[] = new Array(4 * 3).fill(null);
    floors[5] = 'tile_wood';
    const lot = { ...bigLot(floors), width: 4, depth: 3, buildable: { x0: 0, z0: 0, x1: 4, z1: 3 }, floors };
    town.regions['wormwood:ok'] = { id: 'wormwood:ok', snapshot: { savedTick: 7, lot, objects: {}, data: {} }, caughtUpTick: 0, firstActiveTick: null };
    const v = validateWorld(w);
    if (!v.ok) throw new Error(v.errors.join('; '));
    const snap = v.world.town!.regions['wormwood:ok'].snapshot;
    expect(snap).not.toBeNull();
    expect((snap!.lot as { floors: unknown[] }).floors).toEqual(lot.floors);
  });

  it('the home lot keeps its repair: a short floors list is padded to width × depth', () => {
    const w = makeWorld() as unknown as { lot: { width: number; depth: number; floors: (string | null)[] } };
    const want = w.lot.width * w.lot.depth;
    w.lot.floors = w.lot.floors.slice(0, 3);
    const v = validateWorld(w);
    if (!v.ok) throw new Error(v.errors.join('; '));
    expect(v.world.lot.floors).toHaveLength(want);
    expect(v.issues.some((x) => x.kind === 'repaired' && x.path === 'lot.floors')).toBe(true);
  });

  it(`importing a re-sealed file with ${TOWN_LIMITS.maxRegions} such regions finishes in bounded time and memory`, async () => {
    const bytes = await resealedImport(hostileWorld(TOWN_LIMITS.maxRegions - 1));
    expect(bytes.byteLength).toBeLessThan(1_000_000); // the "small file" of the report
    const heapBefore = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const r = await manager().importFile(bytes);
    const ms = performance.now() - t0;
    const heapGrowth = process.memoryUsage().heapUsed - heapBefore;
    if (!r.ok) throw new Error(r.error);
    expect(Object.keys(r.world.town!.regions)).toHaveLength(TOWN_LIMITS.maxRegions);
    expect(snapshotFloorSlots(r.world.town)).toBe(0);
    // Before the fix this expanded to ~524 million slots (several GB) and crashed the worker.
    expect(heapGrowth).toBeLessThan(256 * 1024 * 1024);
    expect(ms).toBeLessThan(20_000);
  }, 60_000);
});
