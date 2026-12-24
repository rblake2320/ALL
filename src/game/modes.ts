/**
 * Game modes (docs/ARCADE_FIGHT.md): the mode menu and Arcade Fight as screens of the running app. A world that was
 * being played stays in memory and stops; it is saved on the way out and comes back exactly as it was left. A fight
 * never reads or writes that world.
 */
import { arcadeAllowedFor } from '../arcade/access';
import { cleanProgress, type ArcadeProgress } from '../arcade/progress';
import type { ArcadeStage } from '../render/contracts';
import type { Core } from './core';
import { noopArcadeStage } from './fallbacks';

export const ARCADE_PROFILE_KEY = 'arcade';

/** Change what was earned or chosen in the arcade, and store it. Refused for a profile that may not fight. */
export function updateArcade(c: Core, change: (p: ArcadeProgress) => ArcadeProgress): void {
  if (!arcadeAllowed(c)) return;
  const next = cleanProgress(change(c.arcade));
  if (JSON.stringify(next) === JSON.stringify(c.arcade)) return;
  c.arcade = next;
  void c.profileWriter.write(ARCADE_PROFILE_KEY, next);
  c.notifier.notifyNow();
}

export { isAwayScreen, isWorldScreen } from './screens';

export function arcadeAllowed(c: Core): boolean {
  try {
    return c.economy?.ready === true && arcadeAllowedFor(c.economy.age?.bracket);
  } catch {
    return false;
  }
}

/** Open the mode menu or the fight. Refused (nothing changes) for a profile that may not fight. */
export function openMode(c: Core, target: 'modes' | 'arcade'): void {
  const cur = c.screen;
  if (cur !== 'menu' && cur !== 'game' && cur !== 'modes' && cur !== 'arcade') return;
  if (!arcadeAllowed(c)) return;
  if (cur === 'game') {
    if (!c.inGame()) return;
    c.play.closeMenu();
    c.play.closeAllDialogs();
    c.router.stopAll(c.audio); // a running shower or stereo must not be heard in the ring
    void c.saveFlow.autosaveNow('modes');
  }
  c.setScreen(target);
}

export function createArcadeStage(c: Core, canvas: HTMLCanvasElement): ArcadeStage {
  if (c.screen !== 'arcade') return noopArcadeStage();
  let stage: ArcadeStage | undefined;
  try {
    stage = c.renderer.createArcadeStage?.(canvas);
  } catch (e) {
    c.report('renderer.createArcadeStage', e);
  }
  if (!stage) return noopArcadeStage();
  const real = stage;
  let alive = true;
  const call = <T>(name: string, fallback: T, fn: () => T): T => {
    if (!alive) return fallback;
    try {
      return fn();
    } catch (e) {
      c.report(`arcade.${name}`, e);
      return fallback;
    }
  };
  const wrapped: ArcadeStage = {
    setFighters: (a, b) => call('setFighters', undefined, () => real.setFighters(a, b)),
    bodyStatus: (side) => call('bodyStatus', 'ready', () => real.bodyStatus(side)),
    setBlood: (on) => call('setBlood', undefined, () => real.setBlood(on)),
    setExtreme: (on) => call('setExtreme', undefined, () => real.setExtreme(on)),
    frame: (f, dt) => call('frame', undefined, () => real.frame(f, dt)),
    resize: (w, h) => call('resize', undefined, () => real.resize(w, h)),
    stats: () => call('stats', { calls: 0, triangles: 0, drops: 0, stains: 0 }, () => real.stats()),
    dispose: () => {
      call('dispose', undefined, () => real.dispose());
      alive = false;
      c.arcadeStages.delete(wrapped);
    },
  };
  c.arcadeStages.add(wrapped);
  return wrapped;
}

/** Release fight pictures the UI forgot to dispose (leaving the arcade screen, tearing the app down). */
export function disposeArcadeStages(c: Core): void {
  for (const s of Array.from(c.arcadeStages)) s.dispose();
  c.arcadeStages.clear();
}
