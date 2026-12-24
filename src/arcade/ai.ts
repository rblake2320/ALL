/**
 * The computer opponent (docs/ARCADE_FIGHT.md). It plays by the player's rules: it only holds buttons, has the same
 * health and moves, and never sees what the player presses. It sees where the fighters are and what they are doing,
 * and always late: `delay` frames ago, longer than a person's reaction on every level. Its only randomness is its own
 * seeded generator, so a fight can be replayed from the seed and the player's buttons.
 */
import type { FightState, Fighter, Side } from './engine';
import { airborne } from './engine';
import { BTN, MOVES, RULES, type MoveId } from './moves';

export const LEVELS = ['easy', 'normal', 'hard'] as const;
export type Level = (typeof LEVELS)[number];

export interface LevelDef {
  /** Age of what it sees, in frames. */
  delay: number;
  /** Chance (0..100) to defend against an attack it has seen. */
  guard: number;
  /** Chance to attack when in range, per decision. */
  attack: number;
  /** Most follow-up hits it goes for once a hit lands. */
  chain: number;
  /** Chance to throw a fighter it has seen blocking. */
  grab: number;
  /** Frames it rests between decisions (at least). */
  rest: number;
  /** Chance to spend a full power meter when in range. */
  power: number;
}

/** 15 frames = 250 ms: about how fast a practised person reacts to something seen. */
export const LEVEL_DEFS: Readonly<Record<Level, LevelDef>> = {
  easy: { delay: 34, guard: 22, attack: 38, chain: 1, grab: 20, rest: 24, power: 25 },
  normal: { delay: 23, guard: 48, attack: 58, chain: 2, grab: 45, rest: 13, power: 55 },
  hard: { delay: 15, guard: 72, attack: 76, chain: 4, grab: 70, rest: 6, power: 85 },
};

export function isLevel(v: unknown): v is Level {
  return typeof v === 'string' && (LEVELS as readonly string[]).includes(v);
}

/** What the computer is allowed to see of a fighter: what anyone watching the screen sees. No buttons, no plans. */
export interface Seen {
  x: number;
  air: boolean;
  act: Fighter['act'];
  move: MoveId | null;
  t: number;
  blocking: boolean;
  ducking: boolean;
}

export interface AiState {
  level: Level;
  rng: number;
  /** What it saw, oldest first; decisions use entry 0. */
  seen: Seen[];
  /** Buttons to hold, frame by frame. */
  plan: { b: number; n: number }[];
  rest: number;
  /** The attack it already made its mind up about (so one attack is one roll of the dice). */
  judged: string;
  guardLeft: number;
}

export function createAi(level: unknown, seed: unknown): AiState {
  const s = typeof seed === 'number' && Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 1;
  return { level: isLevel(level) ? level : 'normal', rng: (s ^ 0x9e3779b9) >>> 0 || 1, seen: [], plan: [], rest: 30, judged: '', guardLeft: 0 };
}

/** xorshift32: 0..99 */
function roll(ai: AiState): number {
  let x = ai.rng;
  x ^= x << 13;
  x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5;
  x >>>= 0;
  ai.rng = x || 1;
  return x % 100;
}

export function look(f: Fighter): Seen {
  return { x: f.x, air: airborne(f), act: f.act, move: f.move, t: f.t, blocking: f.blocking, ducking: f.ducking };
}

/** The buttons the computer holds this frame for fighter `side`. Changes only `ai`. */
export function aiButtons(ai: AiState, state: FightState, side: Side): number {
  const lv = LEVEL_DEFS[ai.level];
  const me = state.fighters[side];
  ai.seen.push(look(state.fighters[side === 0 ? 1 : 0]));
  while (ai.seen.length > lv.delay + 1) ai.seen.shift();
  if (state.phase !== 'fight') {
    ai.plan.length = 0;
    ai.seen.length = 0;
    ai.guardLeft = 0;
    ai.rest = Math.max(ai.rest, lv.rest);
    return 0;
  }
  if (ai.seen.length <= lv.delay) return 0; // nothing old enough to have been noticed yet
  const foe = ai.seen[0];
  const dist = Math.abs(foe.x - me.x);
  const toward = foe.x >= me.x ? BTN.right : BTN.left;
  const away = toward === BTN.right ? BTN.left : BTN.right;

  // defence: judge each attack it notices once
  if (foe.act === 'attack' && foe.move !== null) {
    const key = `${foe.move}:${state.frame - lv.delay - foe.t}`;
    const m = MOVES[foe.move];
    if (key !== ai.judged && dist < m.reach + 260) {
      ai.judged = key;
      if (roll(ai) < lv.guard) {
        ai.plan.length = 0;
        if (foe.move === 'grab') ai.plan.push({ b: BTN.down, n: 14 });
        else ai.guardLeft = 16 + (roll(ai) % 14);
      }
    }
  }
  if (ai.guardLeft > 0) {
    ai.guardLeft--;
    return BTN.block;
  }

  // follow up a hit it can feel (its own contact is not something it has to see)
  if (me.act === 'attack' && me.contact === 2 && me.move !== null && ai.plan.length === 0) {
    const combo = state.fighters[side === 0 ? 1 : 0].comboTaken;
    if (combo > 0 && combo <= lv.chain) {
      if (me.meter >= RULES.meterMax && roll(ai) < lv.power) ai.plan.push({ b: 0, n: 2 }, { b: BTN.power, n: 3 });
      else {
        const next = me.move === 'jab' || me.move === 'cross' ? BTN.punch : me.move === 'hook' ? BTN.kick : me.move === 'kick' ? BTN.heavy : 0;
        if (next !== 0) ai.plan.push({ b: 0, n: 2 + (roll(ai) % 3) }, { b: next, n: 3 });
      }
    }
  }

  while (ai.plan.length > 0) {
    const p = ai.plan[0];
    if (p.n > 0) {
      p.n--;
      return p.b;
    }
    ai.plan.shift();
  }
  if (me.act !== 'free' || airborne(me)) return 0;
  if (ai.rest > 0) {
    ai.rest--;
    // rest is not standing still: keep closing in or hold the ground
    return dist > 1700 ? toward : 0;
  }
  ai.rest = lv.rest + (roll(ai) % (lv.rest + 6));
  const down = foe.act === 'down' || foe.act === 'getUp' || foe.act === 'thrown' || foe.act === 'ko';
  const r = roll(ai);

  if (down) {
    // give a fallen fighter room
    ai.plan.push(dist < 1300 ? { b: away, n: 14 } : { b: 0, n: 10 });
    return 0;
  }
  if (dist > 1250) {
    if (r < 12) ai.plan.push({ b: toward | BTN.up, n: 3 }, { b: 0, n: 16 }, { b: BTN.kick, n: 3 });
    else if (r < 26) ai.plan.push({ b: 0, n: 12 });
    else ai.plan.push({ b: toward, n: 10 + (roll(ai) % 16) });
    return 0;
  }
  if (roll(ai) >= lv.attack) {
    // wait, back off or put the guard up for a moment
    if (r < 40) ai.plan.push({ b: away, n: 12 + (roll(ai) % 12) });
    else if (r < 70) ai.plan.push({ b: BTN.block, n: 14 + (roll(ai) % 16) });
    else ai.plan.push({ b: 0, n: 10 });
    return 0;
  }
  if (me.meter >= RULES.meterMax && roll(ai) < lv.power && !foe.blocking) {
    ai.plan.push({ b: BTN.power, n: 3 });
    return 0;
  }
  if (foe.air) {
    ai.plan.push({ b: BTN.down, n: 1 }, { b: BTN.down | BTN.heavy, n: 3 });
    return 0;
  }
  if (foe.blocking && roll(ai) < lv.grab) {
    ai.plan.push({ b: toward, n: dist > MOVES.grab.reach - 60 ? 8 : 1 }, { b: BTN.grab, n: 3 });
    return 0;
  }
  if (r < 48) ai.plan.push({ b: dist > 900 ? toward : 0, n: 4 }, { b: BTN.punch, n: 3 });
  else if (r < 68) ai.plan.push({ b: BTN.kick, n: 3 });
  else if (r < 80) ai.plan.push({ b: BTN.down, n: 2 }, { b: BTN.down | BTN.kick, n: 3 });
  else if (r < 90) ai.plan.push({ b: BTN.heavy, n: 3 });
  else ai.plan.push({ b: toward, n: 5 }, { b: BTN.grab, n: 3 });
  return 0;
}
