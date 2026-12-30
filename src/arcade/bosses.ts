/**
 * The bosses of Arcade Fight (docs/ARCADE_FIGHT.md), fought in order. A boss may go past the limits of kit.ts, and that
 * is why only the computer can be one: the engine takes a boss by its name, for the second fighter only, and no kit,
 * save or creator can carry a boss's numbers.
 */
import type { Level } from './ai';
import type { FightClass } from './kit';
import type { FightPower } from './powers';

export const BOSS_IDS = ['boss', 'strongman', 'mascot', 'fortune', 'ringmaster', 'crimson'] as const;
export type BossId = (typeof BOSS_IDS)[number];
export const isBossId = (v: unknown): v is BossId => typeof v === 'string' && (BOSS_IDS as readonly string[]).includes(v);

export interface BossDef {
  power: FightPower;
  cls: FightClass;
  /** Class abilities it has. */
  open: number;
  level: Level;
  /** Health and damage, percent of a fighter's. */
  health: number;
  damage: number;
  /** Once a round, under half its health, it gets angry: a shield and this many frames of fury. */
  shield: number;
  fury: number;
  /** Experience for the first win. */
  xp: number;
}
export const BOSSES: Readonly<Record<BossId, BossDef>> = {
  boss: { power: 'bone', cls: 'wall', open: 0, level: 'easy', health: 125, damage: 100, shield: 60, fury: 120, xp: 150 },
  strongman: { power: 'bone', cls: 'bruiser', open: 1, level: 'normal', health: 125, damage: 100, shield: 60, fury: 180, xp: 200 },
  mascot: { power: 'bog', cls: 'wrangler', open: 2, level: 'normal', health: 140, damage: 105, shield: 90, fury: 180, xp: 260 },
  fortune: { power: 'graveCall', cls: 'mender', open: 2, level: 'hard', health: 120, damage: 100, shield: 90, fury: 180, xp: 330 },
  ringmaster: { power: 'voltage', cls: 'wrangler', open: 3, level: 'hard', health: 130, damage: 105, shield: 110, fury: 240, xp: 420 },
  crimson: { power: 'graveCall', cls: 'bruiser', open: 3, level: 'hard', health: 145, damage: 110, shield: 130, fury: 300, xp: 600 },
};
/** A boss is open once the one before it was beaten. */
export const bossOpen = (id: BossId, beaten: readonly BossId[]): boolean => {
  const i = BOSS_IDS.indexOf(id);
  return i <= 0 || beaten.includes(BOSS_IDS[i - 1]);
};
