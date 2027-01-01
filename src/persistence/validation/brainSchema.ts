/**
 * Structural schema for WorldState.brain (src/shared/brain.ts BrainState). OPTIONAL: a save without it validates with NO issue and stays
 * without the key until the game starts the tanks. A broken brain, habit or memory is dropped on its own with a note; every
 * number is range-checked and every list bounded, so a hostile file can neither fill a tank past full nor grow without end.
 */
import { DAY_LIMIT, MAX_AGENTS, MAX_HABITS, MAX_LOG, MAX_ORDERS, MAX_TASKS, MAX_TRIED, TASK_KEY, ORDER_DAYS, mostPoints, type Brain, type BrainLog, type BrainState, type Habit, type OrderMemory } from '../../shared/brain';
import { AHEAD, WANTS } from '../../shared/foresight';
import { type Check, INVALID, arr, bool, lit, num, obj, rec, str } from './core';

const day = num({ int: true, min: 0, max: 1e9, def: 0 });
const hour = num({ int: true, min: 0, max: 24, strict: true });
const id = str({ nonEmpty: true, max: 80 });

const task: Check<string> = (v, ctx) => (typeof v === 'string' && TASK_KEY.test(v) ? v : ctx.fail('not a task'));

const habit = obj<Habit>(
  { id, ix: arr(id, { max: 40 }), from: hour, to: hour, on: bool(true), last: day, done: num({ int: true, min: 0, max: 1e9, def: 0 }) },
  { keepExtra: false },
);
const order = obj<OrderMemory>({ days: arr(num({ int: true, min: 0, max: 1e9, strict: true }), { max: ORDER_DAYS, keep: 'last' }), lo: hour, hi: hour }, { keepExtra: false });
const log = obj<BrainLog>({ day, what: str({ nonEmpty: true, max: 120 }), points: num({ int: true, min: 0, max: DAY_LIMIT, def: 0 }) }, { keepExtra: false });

const plain = obj<Brain>(
  {
    spent: num({ int: true, min: 0, max: MAX_HABITS, def: 0 }),
    points: num({ int: true, min: 0, max: 1e6, def: 0 }),
    day,
    today: num({ int: true, min: 0, max: DAY_LIMIT, def: 0 }),
    did: rec(num({ int: true, min: 0, max: 1e6, def: 0 }), { def: () => ({}), maxKeys: MAX_TRIED, dropInvalid: true }),
    tried: arr(id, { def: () => [], max: MAX_TRIED, unique: true }),
    orders: rec(order, { def: () => ({}), maxKeys: MAX_ORDERS, dropInvalid: true }),
    habits: arr(habit, { def: () => [], max: MAX_HABITS }),
    log: arr(log, { def: () => [], max: MAX_LOG, keep: 'last' }),
    next: num({ int: true, min: 0, max: 1e12, def: 0 }),
  },
  { keepExtra: false },
);

/** What the parts cannot see of each other: habits without a twin, orders with a day, and no more in the tank than a head start leaves. */
const brain: Check<Brain> = (v, ctx) => {
  const b = plain(v, ctx);
  if (b === INVALID) return b;
  const seen = new Set<string>();
  const habits = b.habits.filter((h) => (h.ix.length > 0 || h.id === AHEAD) && h.from < h.to && !seen.has(h.id) && (seen.add(h.id), true));
  const orders = Object.fromEntries(Object.entries(b.orders).filter(([, o]) => o.days.length > 0 && o.lo <= o.hi));
  return { ...b, habits, orders, points: Math.min(b.points, mostPoints(b)) };
};

/** Absent stays absent; only questions the game knows, with a day or -1 for never. */
const asked: Check<Record<string, number> | undefined> = (v, ctx) => {
  if (v === undefined) return undefined;
  const r = rec(num({ int: true, min: -1, max: 1e9, strict: true }), { def: () => ({}), maxKeys: 32, dropInvalid: true })(v, ctx);
  return r === INVALID ? undefined : Object.fromEntries(Object.entries(r).filter(([k]) => WANTS.some((w) => w.id === k)));
};

const state: Check<BrainState> = obj<BrainState>({ version: lit([1] as const), played: day, tasks: arr(task, { def: () => [], max: MAX_TASKS, keep: 'last', unique: true }), asked: asked as Check<BrainState['asked']>, agents: rec(brain, { def: () => ({}), maxKeys: MAX_AGENTS, dropInvalid: true }) }, { keepExtra: false });

/** OPTIONAL: absent stays absent silently; a broken block is dropped with a note (the game starts the tanks again). */
export const brainSchema: Check<BrainState | undefined> = (v, ctx) => {
  if (v === undefined) return undefined;
  const r = state(v, ctx);
  if (r !== INVALID) return r;
  ctx.report('dropped', `${ctx.lastError.message}; Brain Tanks reset`);
  return undefined;
};
