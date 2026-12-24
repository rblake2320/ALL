/** Which screens belong to a running world. Pure. */
import type { Screen } from './contracts';

/** The mode menu and a fight: a world opened before them waits, stopped, until the player goes back to it. */
export function isAwayScreen(s: Screen): boolean {
  return s === 'modes' || s === 'arcade';
}

/** Screens during which a live world may be in memory and must be saved like one being played. */
export function isWorldScreen(s: Screen): boolean {
  return s === 'game' || isAwayScreen(s);
}
