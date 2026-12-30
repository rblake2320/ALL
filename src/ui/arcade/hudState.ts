/** What the fight's bars and banners show, read from the engine state. Pure, so it is tested without a browser. */
import type { Fighter, FightState, Side } from '../../arcade/engine';
import { clockSeconds, costOf } from '../../arcade/engine';
import { POWER_SLOTS } from '../../arcade/powers';
import { RULES } from '../../arcade/moves';

export type BannerKey = '' | 'round' | 'final' | 'fight' | 'ko' | 'time' | 'wins' | 'draw';

export interface HudState {
  /** Whole percent, but never 0 while the fighter still stands. */
  health: [number, number];
  meter: [number, number];
  /** Which powers the bar pays for now: bit 1 first, 2 second, 4 super, 8 the special power. */
  can: [number, number];
  /** Effects running on each fighter, in drawing order. */
  on: [string, string];
  wins: [number, number];
  clock: number;
  banner: BannerKey;
  round: number;
  /** Who the banner is about (`wins`). */
  who: Side | null;
  done: boolean;
}

const payable = (f: Fighter): number => POWER_SLOTS.reduce((n, slot, i) => n | (f.meter >= costOf(f, slot) ? 1 << i : 0), 0) | (f.signature !== null && f.meter >= costOf(f, 'signature') ? 8 : 0);
const effects = (f: Fighter): string => [...(['shield', 'fury', 'poison', 'slow'] as const).filter((k) => f[k] > 0), ...((payable(f) & 8) !== 0 ? ['special'] : [])].join(' ');

export function hudState(s: FightState): HudState {
  const [a, b] = s.fighters;
  const pct = (v: number, max: number): number => (v <= 0 ? 0 : Math.max(1, Math.round((v / max) * 100)));
  let banner: BannerKey = '';
  if (s.phase === 'intro') banner = a.wins === RULES.winsNeeded - 1 && b.wins === RULES.winsNeeded - 1 ? 'final' : 'round';
  else if (s.phase === 'fight' && s.phaseT < 45) banner = 'fight';
  else if (s.phase === 'roundEnd') banner = s.phaseT < 80 ? (s.ending === 'time' ? 'time' : 'ko') : s.roundWinner === null ? 'draw' : 'wins';
  return {
    health: [pct(a.health, a.maxHealth), pct(b.health, b.maxHealth)],
    meter: [Math.floor((a.meter / RULES.meterMax) * 100), Math.floor((b.meter / RULES.meterMax) * 100)],
    can: [payable(a), payable(b)],
    on: [effects(a), effects(b)],
    wins: [a.wins, b.wins],
    clock: clockSeconds(s),
    banner,
    round: s.round,
    who: banner === 'wins' ? s.roundWinner : null,
    done: s.phase === 'matchEnd' && s.phaseT > 50,
  };
}

export function sameHud(a: HudState, b: HudState): boolean {
  return a.health[0] === b.health[0] && a.health[1] === b.health[1] && a.meter[0] === b.meter[0] && a.meter[1] === b.meter[1] && a.can[0] === b.can[0] && a.can[1] === b.can[1] && a.on[0] === b.on[0] && a.on[1] === b.on[1] && a.wins[0] === b.wins[0] && a.wins[1] === b.wins[1] && a.clock === b.clock && a.banner === b.banner && a.round === b.round && a.who === b.who && a.done === b.done;
}
