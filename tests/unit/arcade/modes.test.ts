/**
 * Game modes in the running app (docs/ARCADE_FIGHT.md). Proves: a profile under 15 (or one that has not answered) cannot
 * reach the mode menu or a fight by any route, and a home that is being played stops, is saved and comes back unchanged.
 */
import { describe, expect, it } from 'vitest';
import { arcadeAllowedFor } from '../../../src/arcade/access';
import { EconomyService } from '../../../src/economy';
import { createMemoryBackend } from '../../../src/persistence/backends/memory';
import { ProfileStoreImpl } from '../../../src/persistence/profileStore';
import type { ArcadeStage } from '../../../src/render/contracts';
import { chooseMusic } from '../../../src/game/music';
import { areaFor } from '../../../src/feedback/form';
import { adultEconomy, createHarness, FakeCanvas, startedHarness } from '../game/controllerHarness';

const NOW = Date.parse('2026-11-12T12:00:00Z');
async function economyOfAge(age: number | null): Promise<EconomyService> {
  const b = createMemoryBackend();
  const now = () => NOW;
  const profile = new ProfileStoreImpl(() => Promise.resolve(b), { logger: { warn: () => undefined }, now });
  const econ = new EconomyService({ backend: () => Promise.resolve(b), profile, now, logger: { warn: () => undefined }, broadcast: false });
  await econ.init();
  if (age !== null) expect(econ.answerAgeGate(2026 - age)).toBe('ok');
  return econ;
}
const canvas = () => new FakeCanvas() as unknown as HTMLCanvasElement;

describe('who may fight', () => {
  it('only a decided profile of 15 or over', () => {
    expect([arcadeAllowedFor('teen'), arcadeAllowedFor('adult')]).toEqual([true, true]);
    for (const b of ['under13', 'unknown', '', null, undefined, 18, true, {}, 'Adult']) expect(arcadeAllowedFor(b)).toBe(false);
  });

  it('under 15, unanswered or no profile: both screens stay shut from the menu and from a running home', async () => {
    for (const economy of [await economyOfAge(12), await economyOfAge(14), await economyOfAge(null), undefined]) {
      const h = await createHarness({ economy });
      expect(h.game.arcadeAllowed).toBe(false);
      for (const s of ['modes', 'arcade'] as const) {
        h.game.goto(s);
        expect(h.game.screen).toBe('menu');
      }
      const g = await startedHarness({ economy });
      for (const s of ['modes', 'arcade'] as const) {
        g.game.goto(s);
        expect(g.game.screen).toBe('game');
      }
    }
  });

  it('control: at 16 and at 30 the same calls open them', async () => {
    for (const age of [16, 30]) {
      const h = await createHarness({ economy: await economyOfAge(age) });
      expect(h.game.arcadeAllowed).toBe(true);
      h.game.goto('modes');
      expect(h.game.screen).toBe('modes');
      h.game.goto('arcade');
      expect(h.game.screen).toBe('arcade');
      h.game.goto('modes');
      h.game.goto('menu');
      expect(h.game.screen).toBe('menu');
    }
  });

  it('neither screen opens while a new household is being made', async () => {
    const h = await createHarness({ economy: await adultEconomy() });
    h.game.beginNewGame();
    const at = h.game.screen;
    h.game.goto('arcade');
    expect(h.game.screen).toBe(at);
  });
});

describe('a home waits while you fight', () => {
  const play = async () => {
    const h = await startedHarness({ economy: await adultEconomy() });
    await h.frames(5);
    return h;
  };

  it('is saved on the way out, stands still, and comes back the same', async () => {
    const h = await play();
    const sim = h.gameSim();
    const saves = h.saves.saveCalls.length;
    sim.state.tick += 40;
    h.game.goto('modes');
    await h.until(() => h.saves.saveCalls.length > saves);
    const before = JSON.stringify(sim.state);
    h.game.goto('arcade');
    await h.frames(200);
    expect(h.game.screen).toBe('arcade');
    expect(JSON.stringify(sim.state)).toBe(before);
    h.game.goto('game');
    expect(h.game.screen).toBe('game');
    expect(h.gameSim()).toBe(sim);
    expect(JSON.stringify(sim.state)).toBe(before);
  });

  it('control: the same frames on the game screen do move the home', async () => {
    const h = await play();
    const tick = h.gameSim().state.tick;
    await h.frames(200);
    expect(h.gameSim().state.tick).toBeGreaterThan(tick);
  });

  it('leaving for the main menu from the mode menu saves first, and a failed save keeps the home', async () => {
    const h = await play();
    h.game.goto('modes');
    await h.frames(3);
    h.gameSim().state.tick += 40;
    const n = h.saves.saveCalls.length;
    h.game.goto('menu');
    await h.until(() => h.game.screen === 'menu');
    expect(h.saves.saveCalls.length).toBeGreaterThan(n);

    const f = await play();
    f.game.goto('modes');
    f.game.goto('arcade');
    await f.frames(3);
    f.gameSim().state.tick += 40;
    f.saves.failSaves = 99;
    f.game.goto('menu');
    await f.frames(60);
    expect(f.game.screen).toBe('modes'); // still here, on a screen that can go back
    expect(f.game.sim).not.toBeNull();
    f.game.goto('game');
    expect(f.game.screen).toBe('game');
  });

  it('closing the tab during a fight still saves the home', async () => {
    const h = await play();
    h.game.goto('arcade');
    await h.frames(5);
    h.gameSim().state.tick += 40;
    const n = h.saves.saveCalls.length;
    h.win.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await h.until(() => h.saves.saveCalls.length > n);
    expect(h.saves.saveCalls.at(-1)!.tick).toBe(h.gameSim().state.tick);
  });
});

describe('the fight picture', () => {
  it('is handed out only on the arcade screen, survives a broken renderer, and is released on leaving', async () => {
    const h = await createHarness({ economy: await adultEconomy() });
    let made = 0;
    let gone = 0;
    const real: ArcadeStage = {
      setFighters: () => { throw new Error('boom'); },
      bodyStatus: () => { throw new Error('boom'); },
      setBlood: () => { throw new Error('boom'); },
      setExtreme: () => { throw new Error('boom'); },
      frame: () => { throw new Error('boom'); },
      resize: () => undefined,
      stats: () => ({ calls: 7, triangles: 8, drops: 0, stains: 0 }),
      dispose: () => void gone++,
    };
    (h.renderer as { createArcadeStage?: unknown }).createArcadeStage = () => (made++, real);
    h.game.createArcadeStage(canvas()).dispose();
    expect(made).toBe(0);
    h.game.goto('arcade');
    const s = h.game.createArcadeStage(canvas());
    expect(() => s.setFighters({} as never, {} as never)).not.toThrow();
    expect(s.bodyStatus(0)).toBe('ready');
    expect(() => s.setExtreme(true)).not.toThrow();
    expect(s.stats().calls).toBe(7);
    h.game.goto('modes');
    expect(gone).toBe(1);
    s.dispose();
    expect(gone).toBe(1);
    (h.renderer as { createArcadeStage?: unknown }).createArcadeStage = () => { throw new Error('no WebGL'); };
    h.game.goto('arcade');
    expect(h.game.createArcadeStage(canvas()).bodyStatus(1)).toBe('ready');
  });

  it('other parts know the new screens', () => {
    const base = { mode: 'live' as const, fatal: false, isNight: false, partyActive: false, tense: false, override: null };
    expect(chooseMusic({ ...base, screen: 'modes' })).toBe('menu');
    expect(chooseMusic({ ...base, screen: 'arcade' })).toBe('party');
    expect(areaFor('arcade', 'live', null)).toBe('menu');
  });
});
