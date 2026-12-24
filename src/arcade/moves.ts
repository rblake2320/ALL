/**
 * Arcade Fight move table (docs/ARCADE_FIGHT.md). Lengths are millimetres and times are frames at 60 per second. Every
 * fighter uses this one table: a body, a premium look or an imported character never changes a number here.
 */
export const FPS = 60;

export const BTN = {
  left: 1,
  right: 2,
  up: 4,
  down: 8,
  punch: 16,
  kick: 32,
  heavy: 64,
  grab: 128,
  block: 256,
  power: 512,
} as const;
export type ButtonName = keyof typeof BTN;
export const BTN_MASK = 1023;
/** Buttons that start a move (a press is remembered for a few frames). */
export const ACTION_BUTTONS = ['power', 'grab', 'heavy', 'kick', 'punch'] as const;

export const MOVE_IDS = ['jab', 'cross', 'hook', 'kick', 'sweep', 'heavy', 'uppercut', 'airKick', 'grab', 'power'] as const;
export type MoveId = (typeof MOVE_IDS)[number];

export interface MoveDef {
  /** Frames before the move can hit, frames it can hit, frames until the fighter is free again. */
  startup: number;
  active: number;
  recovery: number;
  damage: number;
  /** Longest centre-to-centre distance at which it connects. */
  reach: number;
  /** Height band it covers, above the attacker's feet. */
  low: number;
  high: number;
  hitstun: number;
  blockstun: number;
  /** Knock-back speed on hit (mm per frame, fading). */
  push: number;
  /** Forward speed during start-up and active frames. */
  lunge: number;
  knockdown?: boolean;
  /** Upward speed given to the target. */
  launch?: number;
  /** Both fighters freeze this long on contact. */
  hitstop: number;
  /**
   * Place in a combo: a move that has connected may be cut short only by one of a HIGHER rank. Ranks only go up, so a
   * chain always ends.
   */
  rank: number;
}

export const MOVES: Readonly<Record<MoveId, MoveDef>> = {
  jab: { startup: 5, active: 3, recovery: 9, damage: 40, reach: 980, low: 1050, high: 1500, hitstun: 15, blockstun: 9, push: 26, lunge: 8, hitstop: 5, rank: 1 },
  cross: { startup: 6, active: 3, recovery: 11, damage: 45, reach: 1020, low: 1000, high: 1500, hitstun: 17, blockstun: 10, push: 30, lunge: 16, hitstop: 6, rank: 2 },
  hook: { startup: 8, active: 3, recovery: 15, damage: 60, reach: 1000, low: 800, high: 1500, hitstun: 20, blockstun: 12, push: 40, lunge: 16, hitstop: 7, rank: 3 },
  kick: { startup: 8, active: 4, recovery: 15, damage: 65, reach: 1120, low: 600, high: 1100, hitstun: 20, blockstun: 12, push: 58, lunge: 12, hitstop: 7, rank: 4 },
  sweep: { startup: 9, active: 4, recovery: 21, damage: 60, reach: 1080, low: 0, high: 300, hitstun: 20, blockstun: 11, push: 30, lunge: 6, knockdown: true, hitstop: 7, rank: 5 },
  heavy: { startup: 15, active: 4, recovery: 22, damage: 110, reach: 1120, low: 700, high: 1700, hitstun: 26, blockstun: 17, push: 78, lunge: 24, knockdown: true, hitstop: 11, rank: 6 },
  uppercut: { startup: 9, active: 5, recovery: 27, damage: 95, reach: 900, low: 500, high: 2400, hitstun: 26, blockstun: 14, push: 34, lunge: 10, knockdown: true, launch: 104, hitstop: 10, rank: 7 },
  airKick: { startup: 5, active: 14, recovery: 0, damage: 65, reach: 960, low: -250, high: 800, hitstun: 19, blockstun: 12, push: 40, lunge: 0, hitstop: 7, rank: 1 },
  grab: { startup: 9, active: 3, recovery: 24, damage: 120, reach: 860, low: 1050, high: 1500, hitstun: 0, blockstun: 0, push: 0, lunge: 14, knockdown: true, hitstop: 4, rank: 1 },
  power: { startup: 18, active: 9, recovery: 32, damage: 230, reach: 1080, low: 300, high: 1900, hitstun: 34, blockstun: 20, push: 110, lunge: 74, knockdown: true, launch: 70, hitstop: 18, rank: 8 },
};

export const RULES = {
  health: 1000,
  meterMax: 1000,
  roundFrames: 60 * FPS,
  introFrames: 100,
  roundEndFrames: 170,
  winsNeeded: 2,
  /** The ring runs from -wall to +wall. */
  wall: 3600,
  startX: 1000,
  /** Fighters on the ground never stand closer than this. */
  bodyGap: 640,
  walk: 36,
  walkBack: 28,
  jumpSpeed: 122,
  jumpDrift: 40,
  gravity: 6,
  standHeight: 1500,
  duckHeight: 980,
  /** A pressed action button is remembered this long. */
  bufferFrames: 7,
  /** Hits in one combo before the target is knocked down whatever hit them. */
  comboCap: 7,
  /** Each hit of a combo after the first does 12% less, never under 30%. */
  comboStep: 12,
  comboFloor: 30,
  downFrames: 44,
  getUpFrames: 22,
  /** After getting up nothing can hit for this long. */
  safeFrames: 14,
  throwFrames: 34,
  /** A blocked power move still does this much. */
  powerChip: 25,
} as const;

export function moveLength(id: MoveId): number {
  const m = MOVES[id];
  return m.startup + m.active + m.recovery;
}
