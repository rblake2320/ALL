/**
 * Arcade Fight rules engine (docs/ARCADE_FIGHT.md): one fight between two fighters, stepped 60 times a second.
 *
 * - Pure and deterministic: `step(state, a, b)` depends only on the state and the two button masks. All numbers are
 *   integers, there is no clock and the only chance (which power-up drops) comes from the seed in the state, so the same buttons always give the same fight on every machine.
 * - Knows nothing about looks: it never sees an appearance, a name or who is the computer.
 * - Not the home simulation: it imports nothing from src/sim and can never touch a save.
 */
import { BOSSES, isBossId, type BossId } from './bosses';
import { BODY_SIGNATURES, CLASS_NUMBERS as CN, cleanKit, LIMITS, type FightClass, type Kit, type Signature } from './kit';
import { ACTION_BUTTONS, BTN, BTN_MASK, FPS, RULES, type MoveDef } from './moves';
import { cleanStats, EFFECTS, isFightPower, isPowerSlot, ITEM_KINDS, ITEMS, moveOf, STAT_STEP, type AnyMove, type FightPower, type ItemKind, type PowerMove, type StatPoints } from './powers';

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
  move: AnyMove | null;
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
  power: FightPower;
  stats: StatPoints;
  /** Class, how many of its abilities are open, and the fighter's own special power (null = none). */
  cls: FightClass | null;
  open: number;
  signature: Signature | null;
  /** Set for a boss: always the computer, never the first fighter. */
  boss: BossId | null;
  /** What a fighter does once a round when it is low (class ability, or a boss getting angry) is done. */
  rallied: boolean;
  maxHealth: number;
  /** Damage the shield still soaks up. */
  shield: number;
  /** Frames left of poison, slowness and fury (a power-up: more damage). */
  poison: number;
  slow: number;
  fury: number;
  buttons: number;
  /** Remembered press and the frames it is still valid. */
  wish: ActionName | null;
  wishLeft: number;
  /** Duck was held with the remembered press: letting go of Duck must not turn the second power into the first. */
  wishDuck: boolean;
  /** Block was held with it: that asks for the special power. */
  wishBlock: boolean;
}

/** A power flying through the ring or waiting on the floor. */
export interface Shot {
  id: number;
  side: Side;
  move: AnyMove;
  power: FightPower;
  signature: Signature | null;
  x: number;
  y: number;
  dir: 1 | -1;
  t: number;
  /** It has hit: one that stays in place is still seen until it runs out, but can do nothing more. */
  spent: boolean;
  /** It was cast by a furious fighter. */
  fury: boolean;
}

export interface Item {
  id: number;
  kind: ItemKind;
  x: number;
  t: number;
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
  shots: Shot[];
  items: Item[];
  /** Power-ups drop in this fight. */
  drops: boolean;
  rng: number;
  nextId: number;
}

export interface FightOptions {
  powers?: readonly [unknown, unknown];
  stats?: readonly [unknown, unknown];
  /** Class and special power, each through cleanKit. */
  kits?: readonly [unknown, unknown];
  /** The second fighter is this boss. Its numbers come from bosses.ts only. */
  boss?: unknown;
  drops?: boolean;
  seed?: unknown;
}

export type FightEvent =
  | { type: 'swing'; side: Side; move: AnyMove }
  | { type: 'hit'; side: Side; move: AnyMove; damage: number; combo: number; x: number; y: number; heavy: boolean }
  | { type: 'block'; side: Side; move: AnyMove; x: number; y: number }
  | { type: 'throw'; side: Side; damage: number; x: number; y: number }
  | { type: 'power'; side: Side; move: AnyMove; power: FightPower; x: number }
  | { type: 'drop'; kind: ItemKind; x: number }
  | { type: 'rally'; side: Side; x: number }
  | { type: 'pickup'; side: Side; kind: ItemKind; x: number }
  | { type: 'clash'; x: number; y: number }
  | { type: 'throwBreak'; x: number; y: number }
  | { type: 'jump' | 'land' | 'fall'; side: Side; x: number }
  | { type: 'roundStart'; round: number }
  | { type: 'fight' }
  | { type: 'roundEnd'; winner: Side | null; ending: 'ko' | 'time' }
  | { type: 'matchEnd'; winner: Side | null };

const has = (f: Pick<Fighter, 'cls' | 'open'>, cls: FightClass, n: number): boolean => f.cls === cls && f.open >= n;

function makeFighter(side: Side, power: FightPower, stats: StatPoints, kit: Kit, boss: BossId | null, wins = 0, meter: number = EFFECTS.startMeter): Fighter {
  const own = Math.min(LIMITS.health, STAT_STEP.grit * stats.grit);
  const maxHealth = Math.trunc((RULES.health * (100 + own) * (boss ? BOSSES[boss].health : 100)) / 10000);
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
    health: maxHealth,
    maxHealth,
    power,
    stats,
    cls: kit.cls,
    open: kit.open,
    signature: kit.signature,
    boss,
    rallied: false,
    shield: has(kit, 'wall', 1) ? CN.bellShield : 0,
    poison: 0,
    slow: 0,
    fury: 0,
    meter,
    wins,
    safe: 0,
    comboTaken: 0,
    comboDamage: 0,
    falling: false,
    buttons: 0,
    wish: null,
    wishLeft: 0,
    wishDuck: false,
    wishBlock: false,
  };
}

export function createFight(o: FightOptions = {}): FightState {
  const power = (i: Side): FightPower => (isFightPower(o.powers?.[i]) ? (o.powers[i] as FightPower) : 'bone');
  const boss = isBossId(o.boss) ? o.boss : null;
  const seed = typeof o.seed === 'number' && Number.isFinite(o.seed) ? Math.trunc(o.seed) >>> 0 : 1;
  return {
    frame: 0,
    phase: 'intro',
    phaseT: 0,
    round: 1,
    clock: RULES.roundFrames,
    hitstop: 0,
    fighters: [makeFighter(0, power(0), cleanStats(o.stats?.[0]), cleanKit(o.kits?.[0]), null), boss ? makeFighter(1, BOSSES[boss].power, cleanStats(null), cleanKit({ ...BOSSES[boss], signature: BODY_SIGNATURES[boss] }), boss) : makeFighter(1, power(1), cleanStats(o.stats?.[1]), cleanKit(o.kits?.[1]), null)],
    roundWinner: null,
    winner: null,
    ending: null,
    shots: [],
    items: [],
    drops: o.drops === true,
    rng: (seed ^ 0x51ed270b) >>> 0 || 1,
    nextId: 1,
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

/** What a power costs this fighter. */
export function costOf(f: Pick<Fighter, 'power' | 'signature' | 'cls' | 'open'>, id: AnyMove): number {
  return (moveOf(f.power, id, f.signature).cost ?? 0) - (id === 'signature' && has(f, 'wrangler', 3) ? CN.discount : 0);
}

function startMove(f: Fighter, side: Side, id: AnyMove, events: FightEvent[]): void {
  const m = moveOf(f.power, id, f.signature);
  setAct(f, 'attack', m.startup + m.active + m.recovery);
  f.move = id;
  f.contact = 0;
  f.ducking = id === 'sweep';
  f.wish = null;
  f.wishLeft = 0;
  if (m.cost !== undefined) f.meter = Math.max(0, f.meter - costOf(f, id));
  events.push({ type: 'swing', side, move: id });
}

/** The move a remembered press asks for right now, or null. */
function wishedMove(f: Fighter): AnyMove | null {
  const air = airborne(f);
  if (f.wish === null) return null;
  if (air) return f.wish === 'grab' || f.wish === 'power' ? null : 'airKick';
  const down = (f.buttons & BTN.down) !== 0;
  switch (f.wish) {
    case 'power':
      if (f.wishBlock && f.signature !== null) return f.meter >= costOf(f, 'signature') ? 'signature' : null;
      // a full bar is the big one; Duck always picks the second power
      if (f.wishDuck) return f.meter >= (moveOf(f.power, 'second', f.signature).cost ?? 0) ? 'second' : null;
      if (f.meter >= RULES.meterMax) return 'super';
      return f.meter >= (moveOf(f.power, 'first', f.signature).cost ?? 0) ? 'first' : null;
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
      f.wishDuck = (buttons & BTN.down) !== 0;
      f.wishBlock = (buttons & BTN.block) !== 0;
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
  if (f.act === 'attack' && id !== null && f.move !== null && f.contact > 0 && f.move !== 'airKick' && f.move !== 'grab' && id !== 'grab' && id !== 'airKick' && moveOf(f.power, id, f.signature).rank > moveOf(f.power, f.move, f.signature).rank) {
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
    f.vx = dir * Math.trunc(((f.walking > 0 ? RULES.walk : RULES.walkBack) * (f.slow > 0 ? EFFECTS.slowWalk : 100)) / 100);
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

/** Out of the holder's hands, backwards. */
function hurl(f: Fighter): void {
  f.y = 1;
  f.vy = 92;
  f.vx = -f.facing * 46;
}

function advance(f: Fighter, side: Side, events: FightEvent[]): void {
  f.t++;
  if (f.safe > 0) f.safe--;
  if (f.act === 'attack' && f.move !== null) {
    const m = moveOf(f.power, f.move, f.signature);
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
    if (f.t > RULES.holdPull && f.t <= RULES.holdFrames) f.vx = 0;
    if (f.t === RULES.holdFrames) hurl(f);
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
  const m = moveOf(a.power, a.move, a.signature);
  if (m.shot || m.damage === 0) return false; // it is out in the ring, or only for its user
  if (a.t <= m.startup || a.t > m.startup + m.active) return false;
  const ahead = (d.x - a.x) * a.facing;
  if (ahead < 0 || ahead > m.reach) return false;
  if (a.y + m.high < d.y || a.y + m.low > d.y + heightOf(d)) return false;
  // a throw needs someone standing on the floor and in control of themselves
  if (a.move === 'grab') return !airborne(d) && (d.act === 'free' || d.act === 'attack');
  return true;
}

function gain(f: Fighter, n: number): void {
  f.meter = Math.min(RULES.meterMax, f.meter + Math.trunc((n * (100 + Math.min(LIMITS.meter, STAT_STEP.spirit * f.stats.spirit))) / 100));
}

/** Damage after combo scaling (integer, at least 1). */
export function scaledDamage(base: number, hitsBefore: number): number {
  const pct = Math.max(RULES.comboFloor, 100 - RULES.comboStep * hitsBefore);
  return Math.max(1, Math.trunc((base * pct) / 100));
}

/** What a hit does besides health lost now; given out after both sides were judged, so order never matters. */
type Heals = [number, number];

function boosted(base: number, owner: Fighter, fury: boolean): number {
  const low = owner.health * 100 < owner.maxHealth * CN.corneredAt;
  const own = STAT_STEP.might * owner.stats.might + (base >= 95 && has(owner, 'bruiser', 1) ? CN.heavy : 0) + (low && has(owner, 'bruiser', 2) ? CN.cornered : 0);
  // points and class together stay under the limit; fury is a moment, not a build
  const all = 100 + Math.min(LIMITS.damage, own) + (fury ? ITEMS.furyDamage : 0);
  return Math.trunc((base * all * (owner.boss ? BOSSES[owner.boss].damage : 100)) / 10000);
}
/** How long slowness from this fighter lasts. */
const slowFor = (f: Fighter, n: number): number => Math.trunc((n * (has(f, 'wrangler', 2) ? 100 + CN.slow : 100)) / 100);
/** Health a fighter gets from `n` points of healing. */
const healing = (f: Fighter, n: number): number => Math.trunc((n * (has(f, 'mender', 2) ? 100 + CN.healing : 100)) / 100);
/** Takes health, through the shield first. Returns what came off the health. */
function hurt(d: Fighter, damage: number): number {
  const soaked = Math.min(d.shield, damage);
  d.shield -= soaked;
  const lost = Math.min(d.health, damage - soaked);
  d.health -= lost;
  return lost;
}

interface Blow {
  side: Side;
  move: AnyMove;
  m: MoveDef & Partial<PowerMove>;
  dir: 1 | -1;
  fury: boolean;
  /** Which way the guard must face. */
  from: number;
  x: number;
  y: number;
}
/** A strike or a power reaches `d`. Returns 1 when blocked, 2 when it hit. */
function landBlow(b: Blow, owner: Fighter, d: Fighter, state: FightState, events: FightEvent[], heals: Heals): 1 | 2 {
  const { m, move, side, x, y } = b;
  const special = isPowerSlot(move);
  const facingIt = b.from * d.facing >= 0;
  const guarded = !airborne(d) && facingIt && ((d.act === 'free' && d.blocking) || d.act === 'blockstun');
  if (guarded) {
    const ducking = d.ducking;
    setAct(d, 'blockstun', m.blockstun);
    d.ducking = ducking;
    d.vx = b.dir * m.push;
    // chip damage never finishes a round
    if (move === 'super' && !has(d, 'wall', 2)) d.health = Math.max(1, d.health - RULES.powerChip);
    gain(owner, special ? 0 : 15);
    gain(d, 25);
    state.hitstop = Math.max(state.hitstop, Math.trunc(m.hitstop / 2));
    events.push({ type: 'block', side, move, x, y });
    return 1;
  }
  const before = d.comboTaken;
  const damage = hurt(d, scaledDamage(boosted(m.damage, owner, b.fury), before));
  d.comboTaken = before + 1;
  d.comboDamage += damage;
  // powers do not refill the bar they were paid from
  gain(owner, special ? 0 : 30 + Math.trunc(damage / 2));
  gain(d, 20 + Math.trunc(damage / 2));
  if (m.poison) d.poison = Math.max(d.poison, Math.trunc((m.poison * (has(d, 'mender', 1) ? CN.poison : 100)) / 100));
  if (m.slow) d.slow = Math.max(d.slow, slowFor(owner, m.slow));
  if (m.drain) heals[side] += healing(owner, Math.trunc((damage * m.drain) / 100));
  if (move === 'signature' && has(owner, 'bruiser', 3)) owner.fury = Math.max(owner.fury, CN.furyFrames);
  const drop = m.knockdown === true || airborne(d) || d.comboTaken >= RULES.comboCap;
  // stun shortens as a combo grows, so links dry up as well as chains
  setAct(d, 'hitstun', Math.max(8, m.hitstun - 2 * before));
  d.falling = drop;
  d.vx = b.dir * m.push;
  if (drop) {
    d.y = Math.max(1, d.y);
    d.vy = m.launch ?? 46;
    d.safe = 0;
  }
  state.hitstop = Math.max(state.hitstop, m.hitstop);
  events.push({ type: 'hit', side, move, damage, combo: d.comboTaken, x, y, heavy: m.damage >= 95 });
  if (d.comboTaken >= RULES.comboCap) d.safe = 60;
  return 2;
}

function resolve(a: Fighter, d: Fighter, side: Side, state: FightState, events: FightEvent[], heals: Heals): void {
  const id = a.move as AnyMove;
  const m = moveOf(a.power, id, a.signature);
  const x = Math.trunc((a.x + d.x) / 2 + a.facing * 120);
  const y = Math.max(200, Math.min(a.y + Math.trunc((Math.max(0, m.low) + m.high) / 2), d.y + heightOf(d) - 100));
  if (id === 'grab') {
    a.contact = 2;
    const damage = hurt(d, boosted(m.damage, a, a.fury > 0));
    gain(a, 90);
    gain(d, 60);
    if (has(a, 'wrangler', 1)) d.slow = Math.max(d.slow, slowFor(a, CN.throwSlow));
    setAct(d, 'thrown', RULES.throwFrames);
    d.facing = a.facing === 1 ? -1 : 1;
    // beaten by the grab itself: the round ends now, so it is hurled at once
    if (d.health <= 0) hurl(d);
    else d.vx = Math.trunc((clampX(a.x + a.facing * RULES.holdGap) - d.x) / RULES.holdPull);
    state.hitstop = Math.max(state.hitstop, m.hitstop);
    events.push({ type: 'throw', side, damage, x, y });
    return;
  }
  a.contact = landBlow({ side, move: id, m, dir: a.facing, fury: a.fury > 0, from: a.x - d.x, x, y }, a, d, state, events, heals);
  // against the wall the push goes to the attacker instead
  if (Math.abs(d.x) >= RULES.wall - 40 && Math.sign(d.x) === a.facing && !airborne(a)) a.x = clampX(a.x - a.facing * m.push * 3);
}

// ───────────── powers in the ring ─────────────

/** The frame a power goes off: it leaves the hand, or works on its user. */
function release(f: Fighter, side: Side, state: FightState, events: FightEvent[]): void {
  if (f.act !== 'attack' || f.move === null || !isPowerSlot(f.move) || f.t !== moveOf(f.power, f.move, f.signature).startup + 1) return;
  const m = moveOf(f.power, f.move, f.signature);
  if (m.heal) f.health = Math.min(f.maxHealth, f.health + healing(f, m.heal));
  if (m.shield) f.shield = Math.max(f.shield, m.shield);
  if (m.shot) state.shots.push({ id: state.nextId++, side, move: f.move, power: f.power, signature: f.signature, x: clampX(f.x + f.facing * m.shot.ahead), y: 0, dir: f.facing, t: 0, spent: false, fury: f.fury > 0 });
  events.push({ type: 'power', side, move: f.move, power: f.power, x: f.x });
}

function moveShots(state: FightState, events: FightEvent[]): void {
  for (const s of state.shots) {
    s.t++;
    s.x += s.dir * (moveOf(s.power, s.move, s.signature).shot?.speed ?? 0);
  }
  state.shots = state.shots.filter((s) => {
    const d = moveOf(s.power, s.move, s.signature).shot;
    return !!d && s.t <= d.arm + d.life && Math.abs(s.x) <= RULES.wall + d.radius;
  });
  // two flying powers that meet use each other up; a full-bar one flies on
  const gone = new Set<number>();
  for (const a of state.shots) {
    for (const b of state.shots) {
      if (a.side !== 0 || b.side !== 1 || gone.has(a.id) || gone.has(b.id)) continue;
      const [da, db] = [moveOf(a.power, a.move, a.signature).shot, moveOf(b.power, b.move, b.signature).shot];
      if (!da || !db || da.speed === 0 || db.speed === 0 || Math.abs(a.x - b.x) > da.radius + db.radius) continue;
      if (a.move !== 'super' || b.move === 'super') gone.add(a.id);
      if (b.move !== 'super' || a.move === 'super') gone.add(b.id);
      events.push({ type: 'clash', x: Math.trunc((a.x + b.x) / 2), y: 1000 });
    }
  }
  if (gone.size > 0) state.shots = state.shots.filter((s) => !gone.has(s.id));
}

function shotTouches(s: Shot, d: Fighter): boolean {
  const m = moveOf(s.power, s.move, s.signature);
  if (!m.shot || s.spent || s.t <= m.shot.arm || !hittable(d)) return false;
  if (Math.abs(d.x - s.x) > m.shot.radius + 200) return false;
  return m.high >= d.y && m.low <= d.y + heightOf(d);
}

function shotHits(state: FightState, events: FightEvent[], heals: Heals): void {
  // one power per side and frame, all judged before any takes effect
  const pick = ([0, 1] as const).map((side) => state.shots.find((s) => s.side === side && shotTouches(s, state.fighters[side === 0 ? 1 : 0])));
  for (const s of pick) {
    if (!s) continue;
    const d = state.fighters[s.side === 0 ? 1 : 0];
    const m = moveOf(s.power, s.move, s.signature);
    const y = Math.max(200, Math.min(Math.trunc((m.low + m.high) / 2), d.y + heightOf(d) - 100));
    // something that flies must be faced; something on the floor can be blocked either way
    const from = m.shot && m.shot.speed > 0 ? -s.dir : 0;
    landBlow({ side: s.side, move: s.move, m, dir: s.dir, fury: s.fury, from, x: d.x - s.dir * 150, y }, state.fighters[s.side], d, state, events, heals);
  }
  for (const s of pick) if (s) s.spent = true;
  if (pick[0] || pick[1]) state.shots = state.shots.filter((s) => !s.spent || moveOf(s.power, s.move, s.signature).shot?.speed === 0);
}

/** Poison, slowness and fury run out; poison never takes the last of a fighter's health. */
function runEffects(f: Fighter): void {
  if (f.poison > 0) {
    if (f.poison % EFFECTS.poisonEvery === 0) f.health = Math.max(Math.min(1, f.health), f.health - EFFECTS.poisonDamage);
    f.poison--;
  }
  if (f.slow > 0) f.slow--;
  if (f.fury > 0) f.fury--;
}

/** Once a round a low fighter may rally: a Wall digs in, a Mender will not go yet, a boss gets angry. */
function rally(f: Fighter, side: Side, events: FightEvent[]): void {
  if (f.rallied || f.health <= 0) return;
  const under = (pct: number): boolean => f.health * 100 < f.maxHealth * pct;
  if (f.boss) {
    if (!under(50)) return;
    f.shield = Math.max(f.shield, BOSSES[f.boss].shield);
    f.fury = Math.max(f.fury, BOSSES[f.boss].fury);
    f.poison = 0;
  } else if (has(f, 'wall', 3) && under(CN.digInAt)) f.shield = Math.max(f.shield, CN.digIn);
  else if (has(f, 'mender', 3) && under(CN.notYetAt)) f.health = Math.min(f.maxHealth, f.health + CN.notYet);
  else return;
  f.rallied = true;
  events.push({ type: 'rally', side, x: f.x });
}

function nextRandom(state: FightState): number {
  let x = state.rng;
  x ^= x << 13;
  x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5;
  state.rng = x >>> 0 || 1;
  return state.rng;
}

function runItems(state: FightState, events: FightEvent[]): void {
  if (!state.drops) return;
  const since = RULES.roundFrames - state.clock;
  if (since >= ITEMS.first && (since - ITEMS.first) % ITEMS.every === 0) {
    const kind = ITEM_KINDS[(nextRandom(state) >>> 8) % ITEM_KINDS.length];
    // one in the middle or one on each side: never closer to either corner
    for (const x of (nextRandom(state) >>> 8) % 2 === 0 ? [0] : [-ITEMS.pairX, ITEMS.pairX]) {
      state.items.push({ id: state.nextId++, kind, x, t: 0 });
      events.push({ type: 'drop', kind, x });
    }
  }
  const taken = new Set<number>();
  for (const it of state.items) {
    it.t++;
    if (it.t <= ITEMS.fall) continue;
    state.fighters.forEach((f, i) => {
      // both reach it on the same frame: both get it
      if ((f.act !== 'free' && f.act !== 'attack') || f.y > 700 || Math.abs(f.x - it.x) > ITEMS.reach) return;
      taken.add(it.id);
      if (it.kind === 'snack') f.health = Math.min(f.maxHealth, f.health + healing(f, ITEMS.snackHeal));
      else if (it.kind === 'fury') f.fury = ITEMS.furyFrames;
      else if (it.kind === 'lid') f.shield = Math.max(f.shield, ITEMS.lidShield);
      else gain(f, ITEMS.joltMeter);
      events.push({ type: 'pickup', side: i as Side, kind: it.kind, x: it.x });
    });
  }
  state.items = state.items.filter((it) => !taken.has(it.id) && it.t <= ITEMS.fall + ITEMS.stay);
}

function endRound(state: FightState, events: FightEvent[], ending: 'ko' | 'time'): void {
  const [a, b] = state.fighters;
  const winner: Side | null = a.health * b.maxHealth === b.health * a.maxHealth ? null : a.health * b.maxHealth > b.health * a.maxHealth ? 0 : 1; // the fuller bar wins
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
  state.fighters = [makeFighter(0, a.power, a.stats, a, a.boss, a.wins, a.meter), makeFighter(1, b.power, b.stats, b, b.boss, b.wins, b.meter)];
  state.shots = [];
  state.items = [];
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
  if (live) {
    release(f0, 0, state, events);
    release(f1, 1, state, events);
    moveShots(state, events);
    runEffects(f0);
    runEffects(f1);
  } else state.shots = [];
  keepApart(f0, f1);
  if (live) {
    const heals: Heals = [0, 0];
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
        resolve(m0, f1, 0, state, events, heals);
        resolve(m1, f0, 1, state, events, heals);
        // each was judged as a copy: what it earned as the attacker is still its own
        // (Spirit is already in it, so it is added as it is)
        f0.meter = Math.min(RULES.meterMax, f0.meter + m0.meter - had[0]);
        f1.meter = Math.min(RULES.meterMax, f1.meter + m1.meter - had[1]);
      } else if (strike0) resolve(f0, f1, 0, state, events, heals);
      else if (strike1) resolve(f1, f0, 1, state, events, heals);
      else if (hit0) resolve(f0, f1, 0, state, events, heals);
      else if (hit1) resolve(f1, f0, 1, state, events, heals);
    }
    shotHits(state, events, heals);
    [f0, f1].forEach((f, i) => {
      if (f.health > 0) f.health = Math.min(f.maxHealth, f.health + heals[i]);
    });
    runItems(state, events);
    rally(f0, 0, events);
    rally(f1, 1, events);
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
