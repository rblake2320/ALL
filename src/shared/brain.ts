/**
 * The Brain Tank (docs/systems/brain-tank.md): what a zombie gets done fills its tank; a full tank is spent on something the zombie
 * learns for good, and the next tank is a bit bigger. Pure rules and state, no clock and no randomness: the brain system
 * (src/sim/systems/brain) feeds them, the save validator and the HUD read them.
 *
 * Why it cannot be rushed: at most DAY_LIMIT points per day of the zombie's life, less for the same task again on one day,
 * only what the PLAYER ordered counts as a deed, and nothing counts in a house where the player did nothing today or yesterday.
 */
import type { ContentRegistry, InteractionDef } from '../sim/contracts';
import { AHEAD } from './foresight';
import { jobInteractionAllowed } from './jobs';

export const TANK_STEP = 100;
export const DAY_LIMIT = 100;
/** The same task again on the same day: full, half, a quarter, then nothing. */
export const AGAIN = [1, 0.5, 0.25] as const;
export const FIRST_TRY = 6;
export const POINTS = { story: 40, weekly: 40, challenge: 25, daily: 25, skillUp: 15, promotion: 15, milestone: 15 } as const;
/** A zombie that lived before the tank came starts with this much at most (tanks 1 to 3). */
export const HEAD_START_MAX = 600;

export const MAX_HABITS = 6;
/** The player's orders remembered per zombie, to offer a habit that fits them. */
export const MAX_ORDERS = 16;
export const ORDER_DAYS = 3;
/** Days after which an order that was not given again is forgotten. */
export const ORDER_FORGET_DAYS = 7;
export const MAX_LOG = 12;
export const MAX_TRIED = 400;
export const MAX_AGENTS = 64;
export const MAX_TASKS = 24;
/** `daily:<day>:<task>` or `weekly:<week>:<task>`, as the profile's daily tasks name them (src/economy/daily.ts). */
export const TASK_KEY = /^(daily|weekly):[A-Za-z0-9_-]{1,20}:[A-Za-z0-9_-]{1,40}$/;

/** Points of an ordinary deed by the first tag that matches. Order matters. */
const DEED_TAGS: readonly (readonly [string, number])[] = [
  ['repair', 12], ['money', 12], ['cook', 8], ['embalm', 8], ['stitch', 8], ['skill', 8], ['read', 8], ['paint', 8], ['chess', 8], ['clean', 8], ['exercise', 8], ['plant', 8], ['social', 4],
];
/** What the zombie does for a laugh, or to somebody, teaches it nothing. */
const NO_DEED_TAGS: ReadonlySet<string> = new Set(['mean', 'feral', 'furious', 'gross', 'light', 'door', 'seat', 'knock']);

export interface Habit {
  id: string;
  /** Interactions it may use, best first. */
  ix: string[];
  /** Hours of the day it wants to do it in: from (included) to (excluded). */
  from: number;
  to: number;
  on: boolean;
  /** The day it last did it (0 = never), and how often it has done it. */
  last: number;
  done: number;
}

export interface OrderMemory {
  /** Distinct days it was ordered on, oldest first. */
  days: number[];
  /** Earliest and latest hour it was done at. */
  lo: number;
  hi: number;
}

export interface BrainLog { day: number; what: string; points: number }

export interface Brain {
  /** Tanks spent so far; the next one holds TANK_STEP * (spent + 1). */
  spent: number;
  points: number;
  /** The day `today` and `did` belong to. */
  day: number;
  today: number;
  did: Record<string, number>;
  tried: string[];
  orders: Record<string, OrderMemory>;
  habits: Habit[];
  log: BrainLog[];
  /** No look for a habit's next turn before this tick. */
  next: number;
}

export interface BrainState {
  version: 1;
  /** The last day the player did something in this household: gave an order, built, bought, looked after a pet (0 = never). Nothing fills a tank in a house nobody plays. */
  played: number;
  /** Daily and weekly tasks that already counted in this world, newest last: each counts once. */
  tasks: string[];
  /** "Thinks ahead": what was asked and not wanted. The day of the last question, or -1 for never again. Absent until the first one. */
  asked?: Record<string, number>;
  agents: Record<string, Brain>;
}

export const newBrain = (): Brain => ({ spent: 0, points: 0, day: 0, today: 0, did: {}, tried: [], orders: {}, habits: [], log: [], next: 0 });
export const newBrainState = (): BrainState => ({ version: 1, played: 0, tasks: [], agents: {} });

export const tankSize = (b: Pick<Brain, 'spent'>): number => TANK_STEP * (b.spent + 1);
export const isFull = (b: Pick<Brain, 'spent' | 'points'>): boolean => b.points >= tankSize(b);

/** The most a tank can honestly hold: full, or what is left of a head start after the tanks spent from it. */
export function mostPoints(b: Pick<Brain, 'spent'>): number {
  return Math.max(tankSize(b), HEAD_START_MAX - (TANK_STEP * b.spent * (b.spent + 1)) / 2);
}

/** Points this deed is worth before repetition, 0 when it teaches nothing. */
export function deedPoints(def: Pick<InteractionDef, 'tags' | 'hidden'> | undefined): number {
  if (!def || def.hidden) return 0;
  const tags = Array.isArray(def.tags) ? def.tags : [];
  if (tags.some((t) => NO_DEED_TAGS.has(t))) return 0;
  for (const [tag, p] of DEED_TAGS) if (tags.includes(tag)) return p;
  return 4;
}

/** Has the player done something here today or yesterday? */
export const isPlayed = (s: Pick<BrainState, 'played'>, day: number): boolean => s.played > 0 && s.played >= day - 1;

function turnDay(b: Brain, day: number): void {
  if (b.day === day) return;
  b.day = day;
  b.today = 0;
  b.did = {};
}

/** Fill the tank. Returns the points that went in: never past today's limit, never past full. */
export function earn(b: Brain, day: number, what: string, points: number): number {
  turnDay(b, day);
  const room = Math.min(DAY_LIMIT - b.today, tankSize(b) - b.points);
  const got = Math.max(0, Math.min(Math.floor(points), room));
  if (!(got > 0)) return 0;
  b.points += got;
  b.today += got;
  const last = b.log[b.log.length - 1];
  if (last && last.day === day && last.what === what) last.points += got;
  else b.log.push({ day, what, points: got });
  if (b.log.length > MAX_LOG) b.log.splice(0, b.log.length - MAX_LOG);
  return got;
}

/** A deed the player ordered: worth less each time on one day, and a little extra the first time ever. */
export function earnDeed(b: Brain, day: number, id: string, base: number, label: string): number {
  if (!(base > 0)) return 0;
  turnDay(b, day);
  const n = Object.prototype.hasOwnProperty.call(b.did, id) ? b.did[id] : 0;
  b.did[id] = n + 1;
  let got = earn(b, day, label, base * (AGAIN[n] ?? 0));
  if (!b.tried.includes(id) && b.tried.length < MAX_TRIED) {
    b.tried.push(id);
    got += earn(b, day, `First time: ${label}`, FIRST_TRY);
  }
  return got;
}

/** The player ordered this and it was done: remember when, so that it can become a habit. */
export function rememberOrder(b: Brain, day: number, hour: number, id: string): void {
  for (const k of Object.keys(b.orders)) if (day - (b.orders[k].days.at(-1) ?? 0) > ORDER_FORGET_DAYS) delete b.orders[k];
  const own = Object.prototype.hasOwnProperty.call(b.orders, id) ? b.orders[id] : undefined;
  if (own) {
    if (own.days.at(-1) !== day) own.days = [...own.days, day].slice(-ORDER_DAYS);
    own.lo = Math.min(own.lo, hour);
    own.hi = Math.max(own.hi, hour);
    return;
  }
  const keys = Object.keys(b.orders);
  if (keys.length >= MAX_ORDERS) {
    // the one not given for the longest time makes room; ties by name, so that every run agrees
    keys.sort((x, y) => (b.orders[x].days.at(-1) ?? 0) - (b.orders[y].days.at(-1) ?? 0) || (x < y ? -1 : 1));
    delete b.orders[keys[0]];
  }
  b.orders[id] = { days: [day], lo: hour, hi: hour };
}

// ───────────────────────────── what a tank can be spent on ─────────────────────────────

/** A menu label without its blanks: "Chat with {target}" is "Chat with someone". */
export const plainLabel = (label: string): string => label.replace(/\{target\}/g, 'someone').replace(/\{[^}]*\}/g, '').replace(/[….\s]+$/, '').replace(/\s+/g, ' ').slice(0, 80) || 'Something';

export interface HabitDef { id: string; label: string; about: string; icon: string; /** What it does, best first; with `turns` a different one each day. */ ids: readonly string[]; turns?: true; needs: string; from: number; to: number }

/** Habits every zombie can pick from the start. */
export const READY_HABITS: readonly HabitDef[] = [
  { id: AHEAD, label: 'Thinks ahead', about: 'Once a day it looks for what this home will soon be missing, and asks you before anything is bought.', icon: 'bulb', ids: [], needs: '', from: 8, to: 20 },
  { id: 'freshen', label: 'Freshens up in the morning', about: 'Showers before the day starts, or at least washes its hands.', icon: 'hygiene', ids: ['home_shower', 'home_washHands'], needs: 'a shower or a sink', from: 6, to: 11 },
  { id: 'tidy', label: 'Tidies up in the evening', about: 'Looks for one mess a day and clears it: dishes, grime, ash, a full bin.', icon: 'check', ids: ['home_cleanDish', 'home_wipeDown', 'home_cleanStove', 'home_emptyTrash', 'home_cleanAsh', 'home_cleanFridge'], needs: 'something that gets dirty: a table, a stove, a bin', from: 17, to: 22 },
  { id: 'practise', label: 'Practises something every day', about: 'Reads, paints, plays chess, programs or practises a speech: something else each day.', icon: 'skills', ids: ['home_read', 'home_paint', 'home_playChess', 'home_program', 'home_practiceSpeech', 'home_practiceStitch'], turns: true, needs: 'a bookshelf, an easel, a chess table, a computer or a mirror', from: 12, to: 20 },
];

/** Is there anything in this home it could be done at? Thinking needs nothing. */
export const canDoHere = (ix: readonly string[], here: ReadonlySet<string>): boolean => ix.length === 0 || ix.some((id) => here.has(id));

export interface HabitOffer { id: string; label: string; about: string; icon: string; ix: string[]; from: number; to: number; learned: boolean }

/**
 * Nothing of this may become a habit: it costs money without saying so in its definition (recipes, bills), or it destroys or changes what only
 * its player should decide about (a zombie's own limbs, food, the dead, a fire). Free will weighs these case by case; a habit cannot.
 */
const NO_HABIT_TAGS: ReadonlySet<string> = new Set(['cook', 'money', 'food', 'limb', 'reanimate', 'fire', 'mean', 'door', 'gross']);

/** May this be a habit: free of charge, done at an object, and nothing the game keeps from free will. */
export function canBeHabit(content: Pick<ContentRegistry, 'interactions'>, id: string): boolean {
  const d = Object.prototype.hasOwnProperty.call(content.interactions, id) ? content.interactions[id] : undefined;
  return jobInteractionAllowed(d) && d.targetKind === 'object' && d.autonomous !== false && !(d.tags ?? []).some((t) => NO_HABIT_TAGS.has(t));
}

/** What this zombie can learn now: what its player keeps asking for first, then the ready ones. Those it has are left out. */
export function habitOffers(b: Brain, content: Pick<ContentRegistry, 'interactions'>): HabitOffer[] {
  const have = new Set(b.habits.map((h) => h.id));
  const out: HabitOffer[] = [];
  for (const id of Object.keys(b.orders).sort()) {
    const o = b.orders[id];
    const key = `own:${id}`;
    if (have.has(key) || o.days.length < ORDER_DAYS || !canBeHabit(content, id)) continue;
    const from = Math.max(0, Math.min(o.lo - 1, 20));
    const to = Math.min(24, Math.max(o.hi + 2, from + 4));
    const name = plainLabel(content.interactions[id].label);
    out.push({ id: key, label: `${name} by itself`, about: 'You keep asking for this, so it will remember.', icon: 'star', ix: [id], from, to, learned: true });
  }
  for (const d of READY_HABITS) {
    if (have.has(d.id)) continue;
    const ix = d.ids.filter((id) => canBeHabit(content, id));
    if (ix.length || d.id === AHEAD) out.push({ id: d.id, label: d.label, about: d.about, icon: d.icon, ix, from: d.from, to: d.to, learned: false });
  }
  return out;
}

export const habitLabel = (h: Pick<Habit, 'id' | 'ix'>, content: Pick<ContentRegistry, 'interactions'>): string =>
  READY_HABITS.find((d) => d.id === h.id)?.label ?? `${plainLabel(content.interactions[h.ix[0]]?.label ?? '')} by itself`;

/** Spend a full tank on a habit. True, or the reason why not. */
export function learnHabit(b: Brain, content: Pick<ContentRegistry, 'interactions'>, id: unknown): true | string {
  if (typeof id !== 'string') return 'Pick something to learn';
  if (b.habits.length >= MAX_HABITS) return 'It knows as many habits as it can keep';
  if (!isFull(b)) return 'The Brain Tank is not full yet';
  const o = habitOffers(b, content).find((x) => x.id === id);
  if (!o) return 'It cannot learn that now';
  b.points -= tankSize(b);
  b.spent += 1;
  b.habits.push({ id: o.id, ix: o.ix.slice(0, 40), from: o.from, to: o.to, on: true, last: 0, done: 0 });
  b.next = 0;
  return true;
}

// ───────────────────────────── for the screen ─────────────────────────────

export interface BrainView {
  points: number;
  size: number;
  /** 0..1 */
  fill: number;
  full: boolean;
  spent: number;
  today: number;
  dayLimit: number;
  habits: { id: string; label: string; hours: [number, number]; on: boolean; done: number; here: boolean; needs: string | null }[];
  /** What a full tank can be spent on. Shown from the start, so that a player knows what it is for. */
  offers: (HabitOffer & { here: boolean; needs: string | null })[];
  /** Points beyond a full tank (a head start of an older save): they go into the next one. */
  extra: number;
  /** There is still something to spend a tank on. */
  more: boolean;
  log: BrainLog[];
}

export function brainView(b: Brain | undefined, day: number, content: Pick<ContentRegistry, 'interactions'>, here: ReadonlySet<string>): BrainView {
  const needs = (id: string): string | null => READY_HABITS.find((d) => d.id === id)?.needs ?? null;
  const x = b ?? newBrain();
  const offers = x.habits.length >= MAX_HABITS ? [] : habitOffers(x, content);
  return {
    points: Math.min(x.points, tankSize(x)), extra: Math.max(0, x.points - tankSize(x)), size: tankSize(x), fill: Math.min(1, x.points / tankSize(x)), full: isFull(x), spent: x.spent, today: x.day === day ? x.today : 0, dayLimit: DAY_LIMIT,
    habits: x.habits.map((h) => ({ id: h.id, label: habitLabel(h, content), hours: [h.from, h.to], on: h.on, done: h.done, here: canDoHere(h.ix, here), needs: needs(h.id) })),
    offers: offers.map((o) => ({ ...o, here: canDoHere(o.ix, here), needs: needs(o.id) })), more: offers.length > 0, log: x.log.slice().reverse(),
  };
}
