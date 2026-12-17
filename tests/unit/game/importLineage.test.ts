/**
 * An imported save gets its own storage identity (WorldState.lineage, stamped at import), so it can never write to,
 * rotate the backup of, or purge the crash journal of another world's autosave.
 *
 * The autosave slot ("auto-<seed hex>") and the journal namespace used to come from the save's own `seed`. A file
 * with the same seed as a world the player already has (any exported save shows its seed; an older export of the
 * player's own world has it anyway) was imported into a fresh slot, loaded, and its first two autosaves replaced the
 * primary and the backup of that other world's autosave slot, while its first committed save purged that world's
 * journal. Runs on the real SaveFlow / JournalFlow / SaveManager / engine (the rig of journal.world.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNewWorld, createSimulation, loadContent, LOT_TEMPLATES } from '../../../src/sim/index';
import type { SimulationAPI } from '../../../src/sim/contracts';
import type { WorldState } from '../../../src/sim/types';
import type { SaveManager, StorageBackend } from '../../../src/persistence/contracts';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { noLocks } from '../../../src/persistence/locks';
import { engineRepairHook } from '../../../src/persistence/semanticRepair';
import { validateWorld } from '../../../src/persistence/validation/index';
import { SaveFlow, type SaveFlowHost } from '../../../src/game/saveFlow';
import { GameSession } from '../../../src/game/session';
import { DEFAULT_SETTINGS } from '../../../src/game/contracts';
import { autosaveSlotFor, buildSaveMeta, isValidSlotId, manualSlotFor } from '../../../src/game/saves';
import { buildCazCatalog } from '../../../src/game/gddCatalog';
import { randomHousehold } from '../../../src/game/randomZombie';
import { FakeEnv, FakeRenderer, flush } from './fakes';
import { FakeLockManager } from '../persistence/fakeWebLocks';
import { backendOf, fixture, V1_NAMES } from '../world/v1Fixtures';

const silent = { warn: () => undefined, error: () => undefined };
const hostNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
function installLocks(): void {
  Object.defineProperty(globalThis, 'navigator', { value: { locks: new FakeLockManager() }, configurable: true, writable: true });
}
/** The page that held the locks is gone (closed tab): the browser frees its locks. */
const closePage = installLocks;
beforeEach(installLocks);
afterEach(() => {
  if (hostNavigator) Object.defineProperty(globalThis, 'navigator', hostNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
});
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const SEED = 0x1234abcd;
const VICTIM_SLOT = 'auto-1234abcd';

function newWorld(seed: number, household: string): WorldState {
  const catalog = buildCazCatalog(loadContent(), LOT_TEMPLATES);
  const h = randomHousehold(seed * 7919, catalog, 2);
  return createNewWorld({ seed, householdName: household, members: h.members, lotTemplate: 'starter', difficulty: 'normal' });
}

function mkSaves(backend: StorageBackend): SaveManager {
  return new SaveManagerImpl({ backend, compress: false, logger: silent, locks: noLocks, repair: engineRepairHook() });
}

/** One page: a SaveFlow over real persistence, entered the way lifecycle.startGame / loadGame enter a world. */
function page(backend: StorageBackend) {
  const env = new FakeEnv();
  const saves = mkSaves(backend);
  const reports: string[] = [];
  let live: GameSession | null = null;
  const host: SaveFlowHost = {
    env,
    renderer: new FakeRenderer(),
    saves,
    session: () => live,
    screen: () => 'game',
    settings: () => ({ ...DEFAULT_SETTINGS, autosaveMinutes: 0 }),
    choicePending: () => false,
    toast: () => undefined,
    sfx: () => undefined,
    report: (w) => reports.push(w),
    changed: () => undefined,
  };
  const flow = new SaveFlow(host);
  return {
    env,
    saves,
    flow,
    reports,
    /** A new game: no load, no journal to recover. */
    start(world: WorldState): GameSession {
      live = new GameSession(createSimulation(world), { loadedFrom: null, playMinutesBase: 0 }, (w, e) => reports.push(`${w}: ${String(e)}`));
      flow.beginSession(null);
      return live;
    },
    /** load → createSimulation → recoverJournal → enter: lifecycle.loadGame's order. */
    async open(slotId: string): Promise<{ session: GameSession; recovered: number; household: string }> {
      const res = await saves.load(slotId);
      if (!res.ok) throw new Error(res.error);
      const out = await flow.recoverJournal(res, createSimulation(res.world), (w) => createSimulation(w));
      live = new GameSession(out.sim, { loadedFrom: slotId, playMinutesBase: res.info.playMinutes }, (w, e) => reports.push(`${w}: ${String(e)}`));
      flow.beginSession(res.info);
      return { session: live, recovered: out.recovered?.entries ?? 0, household: out.sim.state.household.name };
    },
  };
}

async function settle(flow: SaveFlow): Promise<void> {
  let quiet = 0;
  const t0 = performance.now();
  for (let i = 0; quiet < 3 || i < 3; i++) {
    await flush(4);
    await sleep(0);
    const w = flow.journal.active;
    const busy = flow.saving || flow.autosave.busy || (!!w && w.busy);
    quiet = busy ? 0 : quiet + 1;
    if (performance.now() - t0 > 60_000) throw new Error('settle: the write queue never drained');
  }
}

/** Play `ticks` with journaled commands (renames keep the journal busy without touching the sim's rng). */
async function play(p: ReturnType<typeof page>, session: GameSession, ticks: number): Promise<void> {
  const sim: SimulationAPI = session.sim;
  for (let i = 0; i < ticks; i++) {
    if (i % 40 === 0) session.dispatch({ type: 'setSpeed', speed: (i / 40) % 2 === 0 ? 2 : 1 } as never);
    sim.step();
    if ((i & 63) === 0) sim.drainEvents();
    if (i % 30 === 0) {
      p.env.advance(250);
      p.flow.tick();
      await flush(2);
    }
  }
  p.env.advance(1000);
  p.flow.tick();
  await settle(p.flow);
}

/** The household stored in a slot's primary and backup copies (null = no such copy). */
async function copiesOf(backend: StorageBackend, slotId: string): Promise<{ primary: string | null; backup: string | null }> {
  const keys = await backend.list('');
  const read = async (suffix: string) => {
    const k = keys.find((x) => x.includes(`:${slotId}:`) && x.endsWith(`:${suffix}`));
    if (!k) return null;
    const bytes = await backend.read(k);
    if (!bytes) return null;
    const text = new TextDecoder().decode(bytes);
    const m = /"household":\{[^}]*?"name":"([^"]*)"/.exec(text);
    return m ? m[1] : '?';
  };
  return { primary: await read('primary'), backup: await read('backup') };
}

/** An .alsave file of `world`, made on its own machine (what a player receives from someone else). */
async function fileOf(world: WorldState): Promise<Uint8Array> {
  const other = mkSaves(createMemoryBackend());
  const sim = createSimulation(world);
  const r = await other.save('their-house', 'their house', sim.serialize(), buildSaveMeta(sim, null));
  if (!r.ok) throw new Error(r.error);
  const f = await other.exportSlot('their-house');
  if (!f) throw new Error('export failed');
  return f.data;
}

describe('an imported save never touches another world\'s autosave or journal', () => {
  it('a hostile file with the same seed: the victim world\'s primary, backup and crash journal all survive', async () => {
    const backend = createMemoryBackend();

    // 1. The victim plays world V; it lives only in its autosave slot, and its latest moments only in the journal.
    const a = page(backend);
    const victim = a.start(newWorld(SEED, 'Victim'));
    expect(victim.autosaveSlot).toBe(VICTIM_SLOT);
    await play(a, victim, 200);
    expect(await a.flow.autosaveNow('mid')).toBe('saved');
    await settle(a.flow);
    await play(a, victim, 300); // after the last save: only the journal has this stretch
    const victimTick = victim.sim.state.tick;
    expect(await copiesOf(backend, VICTIM_SLOT)).toMatchObject({ primary: 'Victim' });
    closePage();

    // 2. Someone sends a file whose world claims the same seed. The player imports it and plays it for a while.
    const b = page(backend);
    const imported = await b.saves.importFile(await fileOf(newWorld(SEED, 'Attacker')));
    if (!imported.ok) throw new Error(imported.error);
    const opened = await b.open(imported.slotId!);
    expect(opened.household).toBe('Attacker');
    expect(opened.session.autosaveSlot).not.toBe(VICTIM_SLOT);
    await play(b, opened.session, 120);
    expect(await b.flow.autosaveNow('one')).toBe('saved');
    await settle(b.flow);
    await play(b, opened.session, 120);
    expect(await b.flow.autosaveNow('two')).toBe('saved');
    await settle(b.flow);
    expect(b.reports).toEqual([]);
    closePage();

    // 3. The victim's slot still holds the victim's world, in both copies, and its journal still replays to the end.
    const copies = await copiesOf(backend, VICTIM_SLOT);
    expect(copies.primary).toBe('Victim');
    expect(copies.backup === null || copies.backup === 'Victim').toBe(true);
    const c = page(backend);
    const back = await c.open(VICTIM_SLOT);
    expect(back.household).toBe('Victim');
    expect(back.recovered).toBeGreaterThan(0);
    expect(back.session.sim.state.tick).toBe(victimTick);
  });

  it('an older export of the player\'s own world, imported and played: the current progress is not replaced', async () => {
    const backend = createMemoryBackend();
    const a = page(backend);
    const own = a.start(newWorld(SEED, 'Mine'));
    await play(a, own, 100);
    expect(await a.flow.autosaveNow('early')).toBe('saved');
    await settle(a.flow);
    const early = await a.saves.exportSlot(VICTIM_SLOT); // the player keeps a copy of their world on day 1
    if (!early) throw new Error('export failed');
    await play(a, own, 400);
    expect(await a.flow.autosaveNow('late')).toBe('saved');
    await settle(a.flow);
    const lateTick = own.sim.state.tick;
    closePage();

    const b = page(backend);
    const imported = await b.saves.importFile(early.data);
    if (!imported.ok) throw new Error(imported.error);
    const opened = await b.open(imported.slotId!);
    await play(b, opened.session, 60);
    expect(await b.flow.autosaveNow('after-import')).toBe('saved');
    await settle(b.flow);
    closePage();

    const res = await mkSaves(backend).load(VICTIM_SLOT);
    if (!res.ok) throw new Error(res.error);
    expect(res.world.tick).toBe(lateTick);
  });
});

describe('deleting an imported world', () => {
  it('drops the journal of its own autosave slot, and nothing of another world\'s', async () => {
    const backend = createMemoryBackend();
    const a = page(backend);
    const victim = a.start(newWorld(SEED, 'Victim'));
    await play(a, victim, 120);
    expect(await a.flow.autosaveNow('v')).toBe('saved');
    await settle(a.flow);
    await play(a, victim, 120); // journal-only stretch for the victim
    closePage();

    const b = page(backend);
    const imported = await b.saves.importFile(await fileOf(newWorld(SEED, 'Other')));
    if (!imported.ok) throw new Error(imported.error);
    const opened = await b.open(imported.slotId!);
    const ns = opened.session.autosaveSlot;
    await play(b, opened.session, 120);
    expect(await b.flow.autosaveNow('o')).toBe('saved');
    await settle(b.flow);
    await play(b, opened.session, 120);
    closePage();

    const journalKeys = async (n: string) => (await backend.list('')).filter((k) => k.includes(`journal:${n}:`));
    expect((await journalKeys(ns)).length).toBeGreaterThan(0);
    const victimJournal = await journalKeys(VICTIM_SLOT);
    expect(victimJournal.length).toBeGreaterThan(0);
    const c = page(backend);
    await c.flow.remove(ns);
    await settle(c.flow);
    await sleep(20);
    expect(await journalKeys(ns)).toEqual([]);
    expect(await journalKeys(VICTIM_SLOT)).toEqual(victimJournal);
  });
});

describe('import lineage', () => {
  it('each import stamps a fresh lineage; a world created in the game has none', async () => {
    const backend = createMemoryBackend();
    const saves = mkSaves(backend);
    const file = await fileOf(newWorld(SEED, 'Twice'));
    const one = await saves.importFile(file);
    const two = await saves.importFile(file);
    if (!one.ok || !two.ok) throw new Error('import failed');
    const l1 = one.world.lineage;
    const l2 = two.world.lineage;
    expect(l1).toMatch(/^[a-z0-9]{12}$/);
    expect(l2).toMatch(/^[a-z0-9]{12}$/);
    expect(l1).not.toBe(l2);
    // stored with the world: a load gives it back
    const loaded = await saves.load(one.slotId!);
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.world.lineage).toBe(l1);
    expect(newWorld(SEED, 'Fresh').lineage).toBeUndefined();
    // re-importing a file that already carries a lineage still gets a new one (the importer, not the file, decides)
    const again = await saves.importFile((await saves.exportSlot(one.slotId!))!.data);
    if (!again.ok) throw new Error(again.error);
    expect(again.world.lineage).not.toBe(l1);
  });

  it('slot names: unchanged for worlds without a lineage, separate (and valid) for imported ones', () => {
    expect(autosaveSlotFor({ seed: SEED })).toBe(VICTIM_SLOT);
    expect(manualSlotFor({ seed: SEED }, null)).toBe('save-1234abcd');
    const imp = { seed: SEED, lineage: 'k3x9qz0a7m2c' };
    expect(autosaveSlotFor(imp)).toBe('auto-1234abcd-k3x9qz0a7m2c');
    expect(manualSlotFor(imp, null)).toBe('save-1234abcd-k3x9qz0a7m2c');
    expect(manualSlotFor(imp, 'my-house')).toBe('my-house');
    expect(isValidSlotId(autosaveSlotFor(imp))).toBe(true);
    // anything that is not a well-formed lineage is ignored (the seed-only names)
    for (const bad of ['', 'ABC', 'short', 'x'.repeat(13), '../../etc', 'k3x9qz0a7m2c ', 7, null, { a: 1 }]) {
      expect(autosaveSlotFor({ seed: SEED, lineage: bad as never })).toBe(VICTIM_SLOT);
    }
  });

  it('validation keeps a well-formed lineage and drops anything else with a warning', () => {
    const world = newWorld(SEED, 'Valid');
    const ok = validateWorld({ ...world, lineage: 'k3x9qz0a7m2c' });
    expect(ok.ok && ok.world.lineage).toBe('k3x9qz0a7m2c');
    for (const bad of ['NOT-OK', 'x'.repeat(40), 5, { evil: true }]) {
      const r = validateWorld({ ...world, lineage: bad });
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.world.lineage).toBeUndefined();
        expect(r.issues.some((i) => i.path === 'lineage')).toBe(true);
      }
    }
    const none = validateWorld(world);
    expect(none.ok && 'lineage' in none.world).toBe(false);
  });

  it('the lineage survives the simulation: an imported world keeps its slots across save and reload', () => {
    const world = { ...newWorld(SEED, 'Kept'), lineage: 'k3x9qz0a7m2c' };
    const sim = createSimulation(world);
    for (let i = 0; i < 50; i++) sim.step();
    expect(sim.serialize().lineage).toBe('k3x9qz0a7m2c');
    const s = new GameSession(sim, { loadedFrom: 'my-house', playMinutesBase: 0 }, () => undefined);
    expect(s.autosaveSlot).toBe('auto-1234abcd-k3x9qz0a7m2c');
    expect(s.manualSlot).toBe('my-house');
  });
});

describe('saves written before lineage existed are unchanged', () => {
  it.each(V1_NAMES)('fixture %s (an older build\'s save + journal): no lineage, the same autosave slot, its journal still replays', async (name) => {
    const f = fixture(name);
    const p = page(backendOf(f));
    const { session, recovered } = await p.open(f.slotId);
    expect(session.sim.state.lineage).toBeUndefined();
    expect(session.autosaveSlot).toBe(autosaveSlotFor({ seed: f.seed }));
    expect(session.autosaveSlot).toBe(f.slotId.toLowerCase());
    if (f.journal) expect(recovered).toBeGreaterThan(0);
    expect(p.reports).toEqual([]);
  });
});

