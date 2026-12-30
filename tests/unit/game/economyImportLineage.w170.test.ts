/**
 * W-170 on the REAL controller, SaveManager (which stamps the import lineage, D-090) and EconomyService: the player
 * starts a game (registered native), exports it, imports the export, and plays the imported copy. The native world's
 * registry record stays native; the copy is recorded on its own as imported (and so is never reconciled, H-1).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SaveManagerImpl } from '../../../src/persistence/saveManager';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { noLocks } from '../../../src/persistence/locks';
import { engineRepairHook } from '../../../src/persistence/semanticRepair';
import { createGameController, type GameControllerImpl } from '../../../src/game/controller';
import type { SimModule } from '../../../src/game/simTypes';
import { worldKey } from '../../../src/economy/grants';
import type { EconomyService } from '../../../src/economy/service';
import { FakeAudio, FakeEnv, FakeProfile, FakeRenderer, flush } from './fakes';
import { FakeCanvas, FakeDocument, FakeWindow, adultEconomy } from './controllerHarness';
import { FakeLockManager } from '../persistence/fakeWebLocks';
import * as real from '../../../src/sim/index';

const silent = { warn: () => undefined, error: () => undefined };
const hostNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
beforeEach(() => {
  Object.defineProperty(globalThis, 'navigator', { value: { locks: new FakeLockManager() }, configurable: true, writable: true });
});
afterEach(() => {
  if (hostNavigator) Object.defineProperty(globalThis, 'navigator', hostNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
});
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function openWindow(): Promise<{ game: GameControllerImpl; env: FakeEnv; econ: EconomyService; until(p: () => boolean): Promise<void> }> {
  const econ = await adultEconomy();
  const env = new FakeEnv();
  env.window = new FakeWindow() as unknown as Window;
  env.document = new FakeDocument() as unknown as Document;
  const saves = new SaveManagerImpl({ backend: createMemoryBackend(), compress: false, logger: silent, locks: noLocks, repair: engineRepairHook() });
  const sim: SimModule = { createNewWorld: real.createNewWorld, createSimulation: real.createSimulation, loadContent: real.loadContent, LOT_TEMPLATES: real.LOT_TEMPLATES };
  const game = createGameController({ renderer: new FakeRenderer(), audio: new FakeAudio(), saves, profile: new FakeProfile(), sim, env, economy: econ });
  const until = async (pred: () => boolean) => {
    for (let i = 0; i < 1500 && !pred(); i++) {
      env.frame(16);
      await flush(4);
      await sleep(0);
    }
    if (!pred()) throw new Error(`not reached; screen=${game.screen} fatal=${game.fatalError}`);
  };
  void game.boot(new FakeCanvas() as unknown as HTMLCanvasElement);
  await until(() => game.screen === 'menu');
  return { game, env, econ, until };
}

describe('W-170: export your world, import the export, play it — your world stays native', () => {
  it('the native record is unchanged and the imported copy has its own imported record', async () => {
    const w = await openWindow();
    w.game.beginNewGame();
    w.game.addCazMember();
    w.env.randoms.push(0xc0ffee);
    const started = w.game.startGame();
    await w.until(() => w.game.screen === 'game');
    await started;
    await w.until(() => !w.game.saving);
    const id = worldKey(w.game.sim!.state as never)!;
    expect(id).toBeTruthy();
    expect(w.econ.worldRegistry.worlds[id]).toMatchObject({ origin: 'native', pre: [] });

    await w.game.quitToMenu();
    await w.until(() => w.game.screen === 'menu' && !w.game.saving);
    await w.game.exportSave('auto-00c0ffee');
    const file = w.env.downloads.at(-1);
    expect(file).toBeTruthy();
    const imported = await w.game.importSave(new File([new Uint8Array(file!.data)], file!.filename));
    if (!imported.ok) throw new Error(imported.error);
    const lineage = (imported.world as { lineage?: unknown }).lineage;
    expect(lineage).toMatch(/^[0-9a-f]{16}$/);
    expect(worldKey(imported.world as never)).toBe(id); // the copy carries the native world's key …
    expect(w.econ.worldRegistry.worlds[id]).toMatchObject({ origin: 'native', cheated: false, pre: [] }); // … and leaves it alone
    expect(w.econ.worldRegistry.worlds[`${id}.${String(lineage)}`]?.origin).toBe('imported');

    // Playing the copy and then the original changes nothing about either record.
    expect((await w.game.loadGame(imported.info.slotId)).ok).toBe(true);
    await w.until(() => w.game.screen === 'game' && !w.game.saving);
    await w.game.quitToMenu();
    await w.until(() => w.game.screen === 'menu' && !w.game.saving);
    expect((await w.game.loadGame('auto-00c0ffee')).ok).toBe(true);
    await w.until(() => w.game.screen === 'game' && !w.game.saving);
    expect(w.econ.worldRegistry.worlds[id]).toMatchObject({ origin: 'native', cheated: false, pre: [] });
    expect(w.econ.worldRegistry.worlds[`${id}.${String(lineage)}`]?.origin).toBe('imported');
  }, 120_000);
});
