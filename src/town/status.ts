/**
 * What the shared-street page says about its connection, and the one thing the player can do about it. PURE, so every
 * ending is tested (tests/unit/town/townPage.test.ts): a player who cannot get in is always told why.
 */
import type { TownStatus } from './connection';

export type TownAction = 'forget' | 'back' | 'reload';
export interface StatusView {
  /** What happened. Read out by screen readers, so it holds nothing that changes every second. */
  text: string;
  /** When the page tries again; changes every second. */
  again: string;
  /** The buttons under the text, the most useful first. None when there is nothing to do but wait. */
  actions: readonly { id: TownAction; label: string }[];
}

/** After this many failed tries in a row the page says that the street itself may be down. */
export const MANY_TRIES = 5;

export function statusView(s: TownStatus, players: number, now: number): StatusView {
  const wait = (text: string, again = ''): StatusView => ({ text, again, actions: [] });
  const act = (text: string, id: TownAction, label: string): StatusView => ({ text, again: '', actions: [{ id, label }] });
  switch (s.kind) {
    case 'connecting':
      return wait('Finding the street...');
    case 'inTown':
      return wait(players <= 1 ? 'You are the only one on the street right now.' : `${players} zombies on the street.`);
    case 'away':
      return act(s.why === 'hidden' ? 'This page was in the background, so it left the street.' : 'Nobody touched this page for 15 minutes, so it left the street.', 'back', 'Come back');
    case 'retrying': {
      const n = Math.max(0, Math.ceil((s.at - now) / 1000));
      const again = n > 0 ? `Trying again in ${n} s.` : 'Trying again now.';
      if (s.reason === 'full') return wait('The street is full.', again);
      if (s.reason === 'closed') return wait('The street is closed right now.', again);
      if (s.reason === 'slow') return wait('This connection was too slow to keep up.', again);
      return wait(s.tries >= MANY_TRIES ? 'The street does not answer. It may be down for now.' : 'Lost the street.', again);
    }
    case 'stopped':
      if (s.reason === 'version') return act('This page is out of date.', 'reload', 'Reload the page');
      if (s.reason === 'invite') {
        // the owner can switch an invite on again: the page does not go on asking by itself, the person can
        const text = 'This invite does not work any more. Ask the person who sent it for a new one.';
        return { text, again: '', actions: [{ id: 'back', label: 'Try again' }, { id: 'forget', label: 'Forget this invite' }] };
      }
      if (s.reason === 'replaced') return act('This invite was opened in another window, so this one left the street.', 'back', 'Come back here');
      return act('Could not join the street.', 'reload', 'Reload the page');
  }
}
