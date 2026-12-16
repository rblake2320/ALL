/**
 * Security review 2026-12-16 (autosave clobber by import), on the REAL controller, SaveFlow, JournalFlow, SaveManager
 * and engine over a memory backend:
 *
 *  The autosave slot (and the crash journal's namespace) used to be `auto-` + the world's seed. The seed is plain save
 *  data, so ANY imported file carrying the victim's seed — a hostile file built from a save the victim once shared, or
 *  simply an older export of the victim's own world — autosaved into the victim's slot once loaded: the first autosave
 *  rotated the victim's world into the backup, the second overwrote the backup, and the first committed save purged the
 *  victim's unsaved crash journal. Nothing warned.
 *
 *  Fix: the importer stamps a fresh random `WorldState.lineage` on every imported world; the autosave slot, the default
 *  manual slot and the journal namespace are derived from (seed, lineage). Worlds made in-game have no lineage and keep
 *  their old `auto-<seed>` / `save-<seed>` names (committed schema-v1 fixtures below).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SaveManager, StorageBackend } from '../../../src/persistence/contracts';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { createMemoryBackend, type MemoryBackend } from '../../../src/persistence/backends/memory';
import { noLocks } from '../../../src/persistence/locks';
import { engineRepairHook } from '../../../src/persistence/semanticRepair';
import { createGameController, type GameControllerImpl } from '../../../src/game/controller';
import type { SimModule } from '../../../src/game/simTypes';
import { buildCazCatalog } from '../../../src/game/gddCatalog';
import { randomHousehold } from '../../../src/game/randomZombie';
import { FakeAudio, FakeEnv, FakeProfile, FakeRenderer, flush } from './fakes';
import { FakeCanvas, FakeDocument, FakeWindow, adultEconomy } from './controllerHarness';
import { FakeLockManager } from '../persistence/fakeWebLocks';
import { V1_NAMES, backendOf, fixture } from '../world/v1Fixtures';
import * as real from '../../../src/sim/index';

const silent = { warn: () => undefined, error: () => undefined };
const SEED = 0xc0ffee;
const VICTIM_AUTO = 'auto-00c0ffee';
const LINEAGE_AUTO = /^auto-00c0ffee-[0-9a-f]{16}$/;

// Each test gets its own Web Locks; killPage() models the browser freeing a dead page's locks (see journal.test.ts).
const hostNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
function installLocks(): void {
  Object.defineProperty(globalThis, 'navigator', { value: { locks: new FakeLockManager() }, configurable: true, writable: true });
}
const killPage = installLocks;
beforeEach(installLocks);
afterEach(() => {
  if (hostNavigator) Object.defineProperty(globalThis, 'navigator', hostNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
});
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function mkSaves(backend: StorageBackend): SaveManagerImpl {
  return new SaveManagerImpl({ backend, compress: false, logger: silent, locks: noLocks, repair: engineRepairHook() });
}

function realModule(): SimModule {
  return { createNewWorld: real.createNewWorld, createSimulation: real.createSimulation, loadContent: real.loadContent, LOT_TEMPLATES: real.LOT_TEMPLATES };
}

interface Win {
  game: GameControllerImpl;
  env: FakeEnv;
  doc: FakeDocument;
  frames(n: number): Promise<void>;
  until(pred: () => boolean, max?: number): Promise<void>;
  /** Tab hidden → best-effort autosave (lifecycle.onVisibility), waited for; then visible again. */
  autosave(): Promise<void>;
}

async function openWindow(saves: SaveManager): Promise<Win> {
  const economy = await adultEconomy(); // typed household names
  const env = new FakeEnv();
  const win = new FakeWindow();
  const doc = new FakeDocument();
  env.window = win as unknown as Window;
  env.document = doc as unknown as Document;
  const game = createGameController({ renderer: new FakeRenderer(), audio: new FakeAudio(), saves, profile: new FakeProfile(), sim: realModule(), env, economy });
  const frame = async () => {
    env.frame(16);
    await flush(4);
    await sleep(0);
  };
  const until = async (pred: () => boolean, max = 1500) => {
    for (let i = 0; i < max && !pred(); i++) await frame();
    if (!pred()) throw new Error(`not reached; screen=${game.screen} fatal=${game.fatalError}`);
  };
  const frames = async (n: number) => {
    for (let i = 0; i < n; i++) await frame();
  };
  const autosave = async () => {
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    await frames(2);
    await until(() => !game.saving);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    await frames(2);
  };
  void game.boot(new FakeCanvas() as unknown as HTMLCanvasElement);
  await until(() => game.screen === 'menu');
  return { game, env, doc, frames, until, autosave };
}

async function newGame(w: Win, seed: number): Promise<void> {
  w.game.beginNewGame();
  w.game.addCazMember();
  w.env.randoms.push(seed);
  const p = w.game.startGame();
  await w.until(() => w.game.screen === 'game');
  await p;
  await w.until(() => !w.game.saving);
}

async function loadInto(w: Win, slotId: string): Promise<void> {
  const r = await w.game.loadGame(slotId);
  if (!r.ok) throw new Error(r.error);
  await w.until(() => w.game.screen === 'game' && !w.game.saving);
}

/** Every storage key of a slot (primary, backup, meta) → its exact bytes. */
function slotBytes(b: MemoryBackend, slotId: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of b.store) if (k.startsWith(`slot:${slotId}:`)) out.set(k, Buffer.from(v).toString('base64'));
  return out;
}

/** Every journal chunk of a namespace → its exact bytes. */
function journalBytes(b: MemoryBackend, ns: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of b.store) if (k.startsWith(`journal:${ns}:`)) out.set(k, Buffer.from(v).toString('base64'));
  return out;
}

function autoSlots(b: MemoryBackend): string[] {
  const ids = new Set<string>();
  for (const k of b.store.keys()) {
    const m = /^slot:(auto-[^:]+):/.exec(k);
    if (m) ids.add(m[1]);
  }
  return [...ids].sort();
}

/**
 * The hostile file: a different household on the victim's seed, saved and exported by a normal SaveManager (the
 * checksums are not a signature: anyone can produce a valid file with any seed).
 */
async function hostileFile(seed: number, name: string): Promise<File> {
  const catalog = buildCazCatalog(real.loadContent(), real.LOT_TEMPLATES);
  const h = randomHousehold(4242, catalog, 1);
  const world = real.createNewWorld({ seed, householdName: name, members: h.members, lotTemplate: 'starter', difficulty: 'normal' });
  const other = mkSaves(createMemoryBackend());
  const meta = { householdName: name, memberNames: [], day: 1, timeLabel: '', funds: 0, lotValue: 0, thumbnail: null };
  const saved = await other.save('shared', name, world, meta);
  if (!saved.ok) throw new Error(saved.error);
  const out = await other.exportSlot('shared');
  if (!out) throw new Error('export failed');
  return new File([new Uint8Array(out.data)], out.filename);
}

/** Victim: world V on SEED, two autosaves (primary V2, backup V1), then unsaved play (V3, journaled only) and a kill. */
async function victim(backend: MemoryBackend): Promise<void> {
  const a = await openWindow(mkSaves(backend));
  await newGame(a, SEED);
  a.game.setSpeed(1);
  a.game.renameHousehold('V1');
  await a.frames(20);
  await a.autosave();
  a.game.renameHousehold('V2');
  await a.frames(20);
  await a.autosave();
  a.game.renameHousehold('V3');
  await a.frames(90); // past the 250 ms command flush and the 1 s marker cadence: V3 is durable in the journal only
  a.game.setSpeed(0);
  a.env.frames.clear();
  killPage(); // the tab dies: no unload, no save
}

/** Household name stored under one storage key (uncompressed envelope; the test SaveManagers write compress: false). */
function householdAt(backend: MemoryBackend, key: string): string | null {
  const v = backend.store.get(key);
  if (!v) return null;
  return (JSON.parse(Buffer.from(v).toString('utf8')) as { payload: { household: { name: string } } }).payload.household.name;
}

async function householdIn(backend: MemoryBackend, slotId: string): Promise<string> {
  const r = await mkSaves(backend).load(slotId);
  if (!r.ok) throw new Error(r.error);
  return r.world.household.name;
}

describe('import lineage: an imported world never autosaves over another world', () => {
  it('a file carrying the victim’s seed, imported and played (two autosaves), leaves the victim’s autosave, backup and crash journal untouched', async () => {
    const backend = createMemoryBackend();
    await victim(backend);
    expect(householdAt(backend, `slot:${VICTIM_AUTO}:primary`)).toBe('V2');
    expect(householdAt(backend, `slot:${VICTIM_AUTO}:backup`)).toBe('V1');
    const victimSlot = slotBytes(backend, VICTIM_AUTO);
    const victimJournal = journalBytes(backend, VICTIM_AUTO);
    expect([...victimSlot.keys()].sort()).toEqual([`slot:${VICTIM_AUTO}:backup`, `slot:${VICTIM_AUTO}:meta`, `slot:${VICTIM_AUTO}:primary`]);
    expect(victimJournal.size).toBeGreaterThan(0);

    // The victim imports the file (it becomes the Continue target), continues, and plays long enough for two autosaves.
    const b = await openWindow(mkSaves(backend));
    const imported = await b.game.importSave(await hostileFile(SEED, 'EVIL'));
    if (!imported.ok) throw new Error(imported.error);
    expect(imported.info.slotId).toMatch(/^import-/);
    expect(await b.game.continueLatest()).toBe(true);
    await b.until(() => b.game.screen === 'game' && !b.game.saving);
    expect(b.game.sim!.state.household.name).toBe('EVIL');
    b.game.setSpeed(1);
    await b.frames(20);
    await b.autosave();
    b.game.renameHousehold('EVIL2');
    await b.frames(20);
    await b.autosave();
    await b.game.quitToMenu(); // a third autosave on the way out
    await b.until(() => b.game.screen === 'menu' && !b.game.saving);

    // The victim's slot and journal are byte-identical; the imported world has its own autosave slot.
    expect([householdAt(backend, `slot:${VICTIM_AUTO}:primary`), householdAt(backend, `slot:${VICTIM_AUTO}:backup`)]).toEqual(['V2', 'V1']);
    expect(slotBytes(backend, VICTIM_AUTO)).toEqual(victimSlot);
    expect(journalBytes(backend, VICTIM_AUTO)).toEqual(victimJournal);
    const autos = autoSlots(backend);
    expect(autos).toHaveLength(2);
    const lineageSlot = autos.find((s) => s !== VICTIM_AUTO)!;
    expect(lineageSlot).toMatch(LINEAGE_AUTO);
    expect(await householdIn(backend, lineageSlot)).toBe('EVIL2');

    // And the victim's world comes back whole: the snapshot plus the journaled V3.
    b.env.frames.clear();
    killPage();
    const c = await openWindow(mkSaves(backend));
    await loadInto(c, VICTIM_AUTO);
    expect(c.game.sim!.state.household.name).toBe('V3');
  }, 180_000);

  it('“Save as” a named slot, reload it, play: the autosave still goes to the imported world’s own slot, never auto-<seed>', async () => {
    const backend = createMemoryBackend();
    await victim(backend);
    const victimSlot = slotBytes(backend, VICTIM_AUTO);
    const victimJournal = journalBytes(backend, VICTIM_AUTO);

    const b = await openWindow(mkSaves(backend));
    const imported = await b.game.importSave(await hostileFile(SEED, 'EVIL'));
    if (!imported.ok) throw new Error(imported.error);
    await loadInto(b, imported.info.slotId);
    const saved = await b.game.saveGame('castle', 'Castle');
    expect(saved.ok).toBe(true);
    await b.game.quitToMenu();
    await b.until(() => b.game.screen === 'menu' && !b.game.saving);

    // Reload from the named slot: the session no longer knows it came from an import, only the world does.
    await loadInto(b, 'castle');
    b.game.setSpeed(1);
    b.game.renameHousehold('CASTLE2');
    await b.frames(20);
    await b.autosave();
    b.game.renameHousehold('CASTLE3');
    await b.frames(20);
    await b.autosave();
    await b.game.quitToMenu();
    await b.until(() => b.game.screen === 'menu' && !b.game.saving);

    expect(slotBytes(backend, VICTIM_AUTO)).toEqual(victimSlot);
    expect(journalBytes(backend, VICTIM_AUTO)).toEqual(victimJournal);
    const lineageSlot = autoSlots(backend).find((s) => s !== VICTIM_AUTO)!;
    expect(lineageSlot).toMatch(LINEAGE_AUTO);
    expect(await householdIn(backend, lineageSlot)).toBe('CASTLE3');
    // The default manual slot of a reloaded imported world is its own too (never save-<seed>, the victim's default).
    expect(slotBytes(backend, 'save-00c0ffee').size).toBe(0);
  }, 180_000);

  it('importing the same file twice gives two worlds with two lineages and two autosave slots', async () => {
    const backend = createMemoryBackend();
    const b = await openWindow(mkSaves(backend));
    const file = await hostileFile(SEED, 'TWIN');
    const r1 = await b.game.importSave(file);
    const r2 = await b.game.importSave(file);
    if (!r1.ok || !r2.ok) throw new Error('import failed');
    const l1 = (r1.world as { lineage?: unknown }).lineage;
    const l2 = (r2.world as { lineage?: unknown }).lineage;
    expect(l1).toMatch(/^[0-9a-f]{16}$/);
    expect(l2).toMatch(/^[0-9a-f]{16}$/);
    expect(l1).not.toBe(l2);
    for (const r of [r1, r2]) {
      await loadInto(b, r.info.slotId);
      b.game.setSpeed(1);
      await b.frames(20);
      await b.game.quitToMenu();
      await b.until(() => b.game.screen === 'menu' && !b.game.saving);
    }
    expect(autoSlots(backend)).toEqual([`auto-00c0ffee-${String(l1)}`, `auto-00c0ffee-${String(l2)}`].sort());

    // Crash while playing the first twin (its journal holds unsaved play), then delete that world: its journal goes
    // with it (JournalFlow.discard accepts lineage autosave slots); the other twin's slot and journal stay.
    const ns1 = `auto-00c0ffee-${String(l1)}`;
    const ns2 = `auto-00c0ffee-${String(l2)}`;
    await loadInto(b, ns1);
    b.game.setSpeed(1);
    b.game.renameHousehold('TWIN1');
    await b.frames(90);
    b.game.setSpeed(0);
    b.env.frames.clear();
    killPage();
    expect(journalBytes(backend, ns1).size).toBeGreaterThan(0);
    const twin2 = slotBytes(backend, ns2);
    const twin2Journal = journalBytes(backend, ns2);
    const c = await openWindow(mkSaves(backend));
    await c.game.deleteSave(ns1);
    await c.frames(10);
    expect(slotBytes(backend, ns1).size).toBe(0);
    expect(journalBytes(backend, ns1).size).toBe(0);
    expect(slotBytes(backend, ns2)).toEqual(twin2);
    expect(journalBytes(backend, ns2)).toEqual(twin2Journal);
  }, 180_000);
});

describe('existing saves (no lineage) keep their slots: committed schema-v1 fixtures', () => {
  it.each(V1_NAMES)('%s: loads (replaying its journal, if any) and autosaves to exactly the slot it was loaded from', async (name) => {
    const f = fixture(name);
    const backend = backendOf(f);
    const before = slotBytes(backend, f.slotId);
    const w = await openWindow(mkSaves(backend));
    const r = await w.game.loadGame(f.slotId);
    if (!r.ok) throw new Error(r.error);
    // The journal is still found under the old namespace (auto-<seed>): a journaled fixture replays to its end tick.
    expect(w.game.sim!.state.tick).toBe(f.journal ? f.journal.endTick : f.snapshotTick);
    if (f.journal) expect(f.journal.endTick).toBeGreaterThan(f.snapshotTick);
    await w.until(() => w.game.screen === 'game' && !w.game.saving);
    expect('lineage' in w.game.sim!.state).toBe(false);
    w.game.setSpeed(1);
    w.game.renameHousehold('Fixture');
    await w.frames(20);
    await w.game.quitToMenu();
    await w.until(() => w.game.screen === 'menu' && !w.game.saving);
    expect(autoSlots(backend)).toEqual([f.slotId]); // same slot as before the fix: auto-<seed>
    expect(slotBytes(backend, f.slotId)).not.toEqual(before); // and it was written there
    expect(await householdIn(backend, f.slotId)).toBe('Fixture');
    const stored = await mkSaves(backend).load(f.slotId);
    if (!stored.ok) throw new Error(stored.error);
    expect('lineage' in stored.world).toBe(false); // no field is added to a world made in-game
  }, 120_000);
});
