/**
 * Arcade Fight rules engine (docs/ARCADE_FIGHT.md): one fight between two fighters, stepped 60 times a second.
 *
 * - Pure and deterministic: `step(state, a, b)` depends only on the state and the two button masks. All numbers are
 *   integers, there is no clock and no randomness, so the same buttons always give the same fight on every machine.
 * - Knows nothing about looks: it never sees an appearance, a name or who is the computer.
 * - Not the home simulation: it imports nothing from src/sim and can never touch a save.
 */
import { ACTION_BUTTONS, BTN, BTN_MASK, FPS, MOVES, RULES, moveLength, type MoveId } from './moves';

export type Side = 0 | 1;
export type Act = 'free' | 'attack' | 'hitstun' | 'blockstun' | 'thrown' | 'down' | 'getUp' | 'ko' | 'win';
export type Phase = 'intro' | 'fight' | 'roundEnd' | 'matchEnd';
type ActionName = (typeof ACTION_BUTTONS)[number];

export interface Fighter {
  x: number;
  /** Height of the feet above the floor. */
  y: number;
  vx: number;
  vy: number;
  /** 1 = faces +x. */
  facing: 1 | -1;
  act: Act;
  /** Frames spent in this act. */
  t: number;
  /** Frames this act lasts (stun lengths differ). */
  len: number;
  move: MoveId | null;
  /** 0 = has not touched the target yet, 1 = blocked, 2 = hit. */
  contact: 0 | 1 | 2;
  ducking: boolean;
  blocking: boolean;
  /** -1, 0 or 1: walking relative to the facing (drawing only). */
  walking: number;
  health: number;
  meter: number;
  wins: number;
  /** Frames left in which nothing can hit. */
  safe: number;
  /** Hits taken in the running combo. */
  comboTaken: number;
  comboDamage: number;
  /** Knocked down when the current stun or flight ends. */
  falling: boolean;
  buttons: number;
  /** Remembered press and the frames it is still valid. */
  wish: ActionName | null;
  wishLeft: number;
}

export interface FightState {
  frame: number;
  phase: Phase;
  phaseT: number;
  round: number;
  /** Frames left on the round clock. */
  clock: number;
  /** Both fighters are frozen this many more frames after a hit. */
  hitstop: number;
  fighters: [Fighter, Fighter];
  /** Winner of the last finished round (null = a draw), and of the match. */
  roundWinner: Side | null;
  winner: Side | null;
  /** How the last round ended. */
  ending: 'ko' | 'time' | null;
}

export type FightEvent =
  | { type: 'swing'; side: Side; move: MoveId }
  | { type: 'hit'; side: Side; move: MoveId; damage: number; combo: number; x: number; y: number; heavy: boolean }
  | { type: 'block'; side: Side; move: MoveId; x: number; y: number }
  | { type: 'throw'; side: Side; damage: number; x: number; y: number }
  | { type: 'throwBreak'; x: number; y: number }
  | { type: 'jump' | 'land' | 'fall'; side: Side; x: number }
  | { type: 'roundStart'; round: number }
  | { type: 'fight' }
  | { type: 'roundEnd'; winner: Side | null; ending: 'ko' | 'time' }
  | { type: 'matchEnd'; winner: Side | null };

function makeFighter(side: Side, wins = 0, meter = 0): Fighter {
  return {
    x: side === 0 ? -RULES.startX : RULES.startX,
    y: 0,
    vx: 0,
    vy: 0,
    facing: side === 0 ? 1 : -1,
    act: 'free',
    t: 0,
    len: 0,
    move: null,
    contact: 0,
    ducking: false,
    blocking: false,
    walking: 0,
    health: RULES.health,
    meter,
    wins,
    safe: 0,
    comboTaken: 0,
    comboDamage: 0,
    falling: false,
    buttons: 0,
    wish: null,
    wishLeft: 0,
  };
}

export function createFight(): FightState {
  return {
    frame: 0,
    phase: 'intro',
    phaseT: 0,
    round: 1,
    clock: RULES.roundFrames,
    hitstop: 0,
    fighters: [makeFighter(0), makeFighter(1)],
    roundWinner: null,
    winner: null,
    ending: null,
  };
}

/** Any value to a legal button mask: unknown bits are dropped and opposite directions cancel. */
export function cleanButtons(v: unknown): number {
  let b = typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0x7fffffff ? v & BTN_MASK : 0;
  if ((b & 3) === 3) b &= ~3;
  if ((b & 12) === 12) b &= ~12;
  return b;
}

export const airborne = (f: Fighter): boolean => f.y > 0 || f.vy > 0;

function setAct(f: Fighter, act: Act, len = 0): void {
  f.act = act;
  f.t = 0;
  f.len = len;
  if (act !== 'attack') {
    f.move = null;
    f.contact = 0;
  }
  if (act !== 'free') {
    f.walking = 0;
    f.blocking = act === 'blockstun';
    if (act !== 'attack' && act !== 'blockstun') f.ducking = false;
  }
}

function startMove(f: Fighter, side: Side, id: MoveId, events: FightEvent[]): void {
  setAct(f, 'attack', moveLength(id));
  f.move = id;
  f.contact = 0;
  f.ducking = id === 'sweep';
  f.wish = null;
  f.wishLeft = 0;
  if (id === 'power') f.meter = 0;
  events.push({ type: 'swing', side, move: id });
}

/** The move a remembered press asks for right now, or null. */
function wishedMove(f: Fighter): MoveId | null {
  const air = airborne(f);
  if (f.wish === null) return null;
  if (air) return f.wish === 'grab' || f.wish === 'power' ? null : 'airKick';
  const down = (f.buttons & BTN.down) !== 0;
  switch (f.wish) {
    case 'power':
      return f.meter >= RULES.meterMax ? 'power' : null;
    case 'grab':
      return 'grab';
    case 'heavy':
      return down ? 'uppercut' : 'heavy';
    case 'kick':
      return down ? 'sweep' : 'kick';
    default:
      // punch, punch, punch walks up the jab string while the last one is connecting
      if (f.act === 'attack' && f.contact > 0) {
        if (f.move === 'jab') return 'cross';
        if (f.move === 'cross') return 'hook';
      }
      return 'jab';
  }
}

function readButtons(f: Fighter, buttons: number): void {
  const pressed = buttons & ~f.buttons;
  f.buttons = buttons;
  if (f.wishLeft > 0 && --f.wishLeft === 0) f.wish = null;
  for (const name of ACTION_BUTTONS) {
    if (pressed & BTN[name]) {
      f.wish = name;
      f.wishLeft = RULES.bufferFrames;
      break; // strongest first when several land on one frame
    }
  }
}

function control(f: Fighter, foe: Fighter, side: Side, events: FightEvent[]): void {
  const air = airborne(f);
  if (f.act === 'free' && !air) {
    const want = foe.x === f.x ? f.facing : foe.x > f.x ? 1 : -1;
    f.facing = want;
  }
  const id = wishedMove(f);
  if (f.act === 'free' && id !== null) {
    startMove(f, side, id, events);
    return;
  }
  if (f.act === 'attack' && id !== null && f.move !== null && f.contact > 0 && f.move !== 'airKick' && f.move !== 'grab' && id !== 'grab' && id !== 'airKick' && MOVES[id].rank > MOVES[f.move].rank) {
    startMove(f, side, id, events);
    return;
  }
  if (f.act !== 'free' || air) return;
  const b = f.buttons;
  f.blocking = (b & BTN.block) !== 0;
  f.ducking = (b & BTN.down) !== 0;
  f.walking = 0;
  f.vx = 0;
  if (f.blocking || f.ducking) return;
  const dir = b & BTN.right ? 1 : b & BTN.left ? -1 : 0;
  if (b & BTN.up) {
    f.vy = RULES.jumpSpeed;
    f.vx = dir * RULES.jumpDrift;
    events.push({ type: 'jump', side, x: f.x });
    return;
  }
  if (dir !== 0) {
    f.walking = dir === f.facing ? 1 : -1;
    f.vx = dir * (f.walking > 0 ? RULES.walk : RULES.walkBack);
  }
}

function land(f: Fighter, side: Side, events: FightEvent[]): void {
  f.y = 0;
  f.vy = 0;
  f.vx = 0;
  if (f.act === 'ko') {
    events.push({ type: 'fall', side, x: f.x });
    return;
  }
  if (f.falling) {
    f.falling = false;
    setAct(f, 'down', RULES.downFrames);
    events.push({ type: 'fall', side, x: f.x });
    return;
  }
  events.push({ type: 'land', side, x: f.x });
  if (f.act === 'attack' && f.move === 'airKick') setAct(f, 'free');
}

function advance(f: Fighter, side: Side, events: FightEvent[]): void {
  f.t++;
  if (f.safe > 0) f.safe--;
  if (f.act === 'attack' && f.move !== null) {
    const m = MOVES[f.move];
    if (f.move !== 'airKick') f.vx = f.t <= m.startup + m.active && f.contact === 0 ? f.facing * m.lunge : 0;
    // an air kick lasts until the landing, however high it began
    if (f.move !== 'airKick' && f.t >= f.len) setAct(f, 'free');
  } else if (f.act === 'hitstun' || f.act === 'blockstun') {
    if (!airborne(f)) f.vx = Math.trunc((f.vx * 7) / 8);
    if (f.t >= f.len && !airborne(f)) {
      if (f.falling) {
        f.falling = false;
        setAct(f, 'down', RULES.downFrames);
        events.push({ type: 'fall', side, x: f.x });
      } else setAct(f, 'free');
    }
  } else if (f.act === 'thrown') {
    if (f.t >= f.len && !airborne(f)) {
      setAct(f, 'down', RULES.downFrames);
      events.push({ type: 'fall', side, x: f.x });
    }
  } else if (f.act === 'down') {
    f.vx = Math.trunc((f.vx * 3) / 4);
    if (f.t >= f.len) {
      setAct(f, 'getUp', RULES.getUpFrames);
      f.safe = RULES.getUpFrames + RULES.safeFrames;
    }
  } else if (f.act === 'getUp') {
    f.vx = 0;
    if (f.t >= f.len) setAct(f, 'free');
  } else if (f.act === 'ko' && !airborne(f)) f.vx = Math.trunc((f.vx * 3) / 4);
  if (f.act === 'free' || f.act === 'getUp' || f.act === 'down') {
    f.comboTaken = 0;
    f.comboDamage = 0;
  }
  // motion
  f.x += f.vx;
  if (airborne(f)) {
    f.y += f.vy;
    f.vy -= RULES.gravity;
    if (f.y <= 0) land(f, side, events);
  }
}

function keepApart(a: Fighter, b: Fighter): void {
  clampWall(a);
  clampWall(b);
  const lying = (f: Fighter): boolean => f.act === 'down' || f.act === 'ko' || f.act === 'thrown';
  if (Math.abs(a.y - b.y) > 900 || lying(a) || lying(b)) return;
  const dx = b.x - a.x;
  const gap = RULES.bodyGap - Math.abs(dx);
  if (gap <= 0) return;
  // same spot (landing on top): each goes to the side behind it, or to its starting side when both face the same way
  // (a rule that treats the two fighters as mirror images, so neither gains by it)
  const dir = dx === 0 ? (a.facing === b.facing ? 1 : a.facing) : dx > 0 ? 1 : -1;
  const half = Math.ceil(gap / 2);
  a.x -= dir * half;
  b.x += dir * half;
  // a fighter against the wall cannot give way: the other one gives the rest
  const overA = a.x - clampX(a.x);
  const overB = b.x - clampX(b.x);
  a.x = clampX(a.x - overA - overB);
  b.x = clampX(b.x - overB - overA);
}

const clampX = (x: number): number => Math.max(-RULES.wall, Math.min(RULES.wall, x));
function clampWall(f: Fighter): void {
  f.x = clampX(f.x);
}

const heightOf = (f: Fighter): number => (f.ducking ? RULES.duckHeight : RULES.standHeight);

/** Can `f` be touched by anything at all right now? */
function hittable(f: Fighter): boolean {
  return f.safe === 0 && f.act !== 'down' && f.act !== 'getUp' && f.act !== 'thrown' && f.act !== 'ko' && f.act !== 'win';
}

function touches(a: Fighter, d: Fighter): boolean {
  if (a.act !== 'attack' || a.move === null || a.contact > 0 || !hittable(d)) return false;
  const m = MOVES[a.move];
  if (a.t <= m.startup || a.t > m.startup + m.active) return false;
  const ahead = (d.x - a.x) * a.facing;
  if (ahead < 0 || ahead > m.reach) return false;
  if (a.y + m.high < d.y || a.y + m.low > d.y + heightOf(d)) return false;
  // a throw needs someone standing on the floor and in control of themselves
  if (a.move === 'grab') return !airborne(d) && (d.act === 'free' || d.act === 'attack');
  return true;
}

function gain(f: Fighter, n: number): void {
  f.meter = Math.min(RULES.meterMax, f.meter + n);
}

/** Damage after combo scaling (integer, at least 1). */
export function scaledDamage(base: number, hitsBefore: number): number {
  const pct = Math.max(RULES.comboFloor, 100 - RULES.comboStep * hitsBefore);
  return Math.max(1, Math.trunc((base * pct) / 100));
}

function resolve(a: Fighter, d: Fighter, side: Side, state: FightState, events: FightEvent[]): void {
  const id = a.move as MoveId;
  const m = MOVES[id];
  const x = Math.trunc((a.x + d.x) / 2 + a.facing * 120);
  const y = Math.max(200, Math.min(a.y + Math.trunc((Math.max(0, m.low) + m.high) / 2), d.y + heightOf(d) - 100));
  if (id === 'grab') {
    a.contact = 2;
    const damage = Math.min(d.health, m.damage);
    d.health -= damage;
    gain(a, 90);
    gain(d, 60);
    setAct(d, 'thrown', RULES.throwFrames);
    d.y = 1;
    d.vy = 92;
    d.vx = a.facing * 46;
    d.facing = a.facing === 1 ? -1 : 1;
    state.hitstop = Math.max(state.hitstop, m.hitstop);
    events.push({ type: 'throw', side, damage, x, y });
    return;
  }
  const facingIt = (a.x - d.x) * d.facing >= 0;
  const guarded = !airborne(d) && facingIt && ((d.act === 'free' && d.blocking) || d.act === 'blockstun');
  if (guarded) {
    a.contact = 1;
    const ducking = d.ducking;
    setAct(d, 'blockstun', m.blockstun);
    d.ducking = ducking;
    d.vx = a.facing * m.push;
    // chip damage never finishes a round
    if (id === 'power') d.health = Math.max(1, d.health - RULES.powerChip);
    gain(a, 15);
    gain(d, 25);
    state.hitstop = Math.max(state.hitstop, Math.trunc(m.hitstop / 2));
    events.push({ type: 'block', side, move: id, x, y });
  } else {
    a.contact = 2;
    const before = d.comboTaken;
    const damage = Math.min(d.health, scaledDamage(m.damage, before));
    d.health -= damage;
    d.comboTaken = before + 1;
    d.comboDamage += damage;
    gain(a, id === 'power' ? 0 : 30 + Math.trunc(damage / 2));
    gain(d, 20 + Math.trunc(damage / 2));
    const drop = m.knockdown === true || airborne(d) || d.comboTaken >= RULES.comboCap;
    // stun shortens as a combo grows, so links dry up as well as chains
    setAct(d, 'hitstun', Math.max(8, m.hitstun - 2 * before));
    d.falling = drop;
    d.vx = a.facing * m.push;
    if (drop) {
      d.y = Math.max(1, d.y);
      d.vy = m.launch ?? 46;
      d.safe = 0;
    }
    state.hitstop = Math.max(state.hitstop, m.hitstop);
    events.push({ type: 'hit', side, move: id, damage, combo: d.comboTaken, x, y, heavy: m.damage >= 95 });
    if (d.comboTaken >= RULES.comboCap) d.safe = 60;
  }
  // against the wall the push goes to the attacker instead
  if (Math.abs(d.x) >= RULES.wall - 40 && Math.sign(d.x) === a.facing && !airborne(a)) a.x = clampX(a.x - a.facing * m.push * 3);
}

function endRound(state: FightState, events: FightEvent[], ending: 'ko' | 'time'): void {
  const [a, b] = state.fighters;
  const winner: Side | null = a.health === b.health ? null : a.health > b.health ? 0 : 1;
  state.roundWinner = winner;
  state.ending = ending;
  // a draw counts for both, so a match is never longer than three rounds
  if (winner !== 1) a.wins++;
  if (winner !== 0) b.wins++;
  state.phase = 'roundEnd';
  state.phaseT = 0;
  state.fighters.forEach((f) => {
    f.wish = null;
    f.wishLeft = 0;
    f.blocking = false;
    if (f.health <= 0) {
      const { vx, vy, y } = f;
      setAct(f, 'ko');
      f.falling = false;
      f.vx = vx;
      f.y = Math.max(1, y);
      f.vy = Math.max(vy, 60);
    }
  });
  events.push({ type: 'roundEnd', winner, ending });
}

function nextRound(state: FightState, events: FightEvent[]): void {
  const [a, b] = state.fighters;
  if (a.wins >= RULES.winsNeeded || b.wins >= RULES.winsNeeded) {
    state.phase = 'matchEnd';
    state.phaseT = 0;
    state.winner = a.wins === b.wins ? null : a.wins > b.wins ? 0 : 1;
    events.push({ type: 'matchEnd', winner: state.winner });
    return;
  }
  state.round++;
  state.phase = 'intro';
  state.phaseT = 0;
  state.clock = RULES.roundFrames;
  state.hitstop = 0;
  state.fighters = [makeFighter(0, a.wins, a.meter), makeFighter(1, b.wins, b.meter)];
}

/** Advance one frame. `a` and `b` are the button masks held this frame (any other value reads as no buttons). */
export function step(state: FightState, a: unknown, b: unknown): FightEvent[] {
  const events: FightEvent[] = [];
  if (state.phase === 'matchEnd') {
    state.phaseT++;
    return events;
  }
  state.frame++;
  state.phaseT++;
  const [f0, f1] = state.fighters;
  if (state.phase === 'intro') {
    if (state.phaseT === 1) events.push({ type: 'roundStart', round: state.round });
    // held buttons are known, but a press made before the bell never comes out as a move
    f0.buttons = cleanButtons(a);
    f1.buttons = cleanButtons(b);
    if (state.phaseT >= RULES.introFrames) {
      state.phase = 'fight';
      state.phaseT = 0;
      events.push({ type: 'fight' });
    }
    return events;
  }
  const live = state.phase === 'fight';
  readButtons(f0, live ? cleanButtons(a) : 0);
  readButtons(f1, live ? cleanButtons(b) : 0);
  if (state.hitstop > 0) {
    state.hitstop--;
    return events;
  }
  if (live) {
    control(f0, f1, 0, events);
    control(f1, f0, 1, events);
  } else {
    for (const f of [f0, f1]) {
      if (f.act !== 'free' || airborne(f)) continue;
      f.vx = 0;
      f.walking = 0;
      f.ducking = false;
      if (f.health > 0 && state.phaseT > 40 && state.roundWinner !== null && state.fighters[state.roundWinner] === f) setAct(f, 'win');
    }
  }
  advance(f0, 0, events);
  advance(f1, 1, events);
  keepApart(f0, f1);
  if (live) {
    // both contacts are judged before either takes effect: no advantage for being fighter one
    const hit0 = touches(f0, f1);
    const hit1 = touches(f1, f0);
    if (hit0 && hit1 && f0.move === 'grab' && f1.move === 'grab') {
      for (const [f, foe] of [[f0, f1], [f1, f0]] as const) {
        setAct(f, 'blockstun', 16);
        f.vx = foe.x > f.x ? -70 : 70;
      }
      events.push({ type: 'throwBreak', x: Math.trunc((f0.x + f1.x) / 2), y: 1100 });
    } else {
      // a strike and a throw on the same frame: the strike wins
      const strike0 = hit0 && f0.move !== 'grab';
      const strike1 = hit1 && f1.move !== 'grab';
      if (strike0 && strike1) {
        const m0 = { ...f0 };
        const m1 = { ...f1 };
        const had = [f0.meter, f1.meter];
        resolve(m0, f1, 0, state, events);
        resolve(m1, f0, 1, state, events);
        // each was judged as a copy: what it earned as the attacker is still its own
        gain(f0, m0.meter - had[0]);
        gain(f1, m1.meter - had[1]);
      } else if (strike0) resolve(f0, f1, 0, state, events);
      else if (strike1) resolve(f1, f0, 1, state, events);
      else if (hit0) resolve(f0, f1, 0, state, events);
      else if (hit1) resolve(f1, f0, 1, state, events);
    }
    clampWall(f0);
    clampWall(f1);
    if (state.clock > 0) state.clock--;
    if (f0.health <= 0 || f1.health <= 0) endRound(state, events, 'ko');
    else if (state.clock === 0) endRound(state, events, 'time');
  } else if (state.phaseT >= RULES.roundEndFrames) nextRound(state, events);
  return events;
}

/** Seconds shown on the round clock. */
export function clockSeconds(state: FightState): number {
  return Math.ceil(state.clock / FPS);
}
