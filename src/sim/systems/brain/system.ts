/**
 * The Brain Tank at work (docs/systems/brain-tank.md; rules in src/shared/brain.ts).
 *
 * `WorldState.brain` is ABSENT until the game starts it with the journaled `brain begin` command (src/game/lifecycle.ts), and while it
 * is absent this system does nothing at all: test worlds, older saves and their journals run exactly as before.
 *
 *   fills    missions and challenges (every household member), skill levels, promotions and milestones (the zombie itself), and
 *            deeds the PLAYER ordered. What free will, a job or a habit does is not a deed, and nothing at all counts in a house where
 *            the player did nothing today or yesterday (`attention`, called by the engine for every order, building, buying …): a game left running fills no tank.
 *   habits   once a day inside its hours, with free will on Full and no urgent need, right before free will takes its turn: an
 *            ordinary `auto` queue item at the nearest object that will do. It costs nothing, it never leaves home.
 *
 * Deterministic: no ctx.rng, no clock but the world's own.
 */
import { ALL_QUESTS } from '../../content/quests';
import type { BrainCommand, SimContext, SimEvent, SimSystem } from '../../contracts';
import { TICK_MINUTES, type AgentState, type NeedId, type TargetRef } from '../../types';
import { PRIORITY } from '../../vocabulary';
import {
  HEAD_START_MAX, MAX_AGENTS, MAX_HABITS, MAX_TASKS, POINTS, READY_HABITS, TASK_KEY, canBeHabit, deedPoints, earn, earnDeed, habitLabel, isFull, isPlayed, learnHabit, newBrain, plainLabel, newBrainState, rememberOrder, brainView,
  type Brain, type BrainState,
} from '../../../shared/brain';
import { AHEAD } from '../../../shared/foresight';
import { AHEAD_EFFECT, answered, thinkAhead } from './ahead';
import { HABIT_PARAM } from '../../engine/context';
import { resolveActivity } from '../../../shared/questAction';
import { homeRegionIdOf } from '../../../shared/town';
import { URGENT_HELP } from '../home/autonomy';

export const BRAIN_SYSTEM_ID = 'brain';
/** Game minutes between looks when a habit could not be done. */
export const LOOK_AGAIN_MIN = 30;

const STORY = new Set(ALL_QUESTS.filter((q) => q.category === 'story').map((q) => q.id));
const TITLES = new Map(ALL_QUESTS.map((q) => [q.id, q.title]));

const isMember = (ctx: SimContext, id: unknown): id is string => typeof id === 'string' && ctx.state.household.memberIds.includes(id);

/** The zombie's brain, made when first needed. Household members only. */
function brainOf(ctx: SimContext, id: unknown): Brain | null {
  const s = ctx.state.brain;
  if (!s || !isMember(ctx, id) || !ctx.agent(id)) return null;
  if (!Object.prototype.hasOwnProperty.call(s.agents, id)) {
    if (Object.keys(s.agents).length >= MAX_AGENTS) return null;
    s.agents[id] = newBrain();
  }
  return s.agents[id];
}

/** What a zombie did before there was a tank: its skills, its job, its milestones. */
function headStart(a: AgentState): number {
  let p = 0;
  for (const s of Object.values(a.skills ?? {})) p += POINTS.skillUp * Math.max(0, Math.floor(s?.level ?? 0));
  p += POINTS.promotion * Math.max(0, Math.floor(a.career?.level ?? 0));
  p += POINTS.milestone * (Array.isArray(a.aspirationMilestones) ? a.aspirationMilestones.length : 0);
  return Math.min(HEAD_START_MAX, Number.isFinite(p) ? p : 0);
}

function begin(ctx: SimContext): true | string {
  if (ctx.state.brain) return 'The Brain Tanks are already there';
  const s: BrainState = newBrainState();
  ctx.state.brain = s;
  for (const id of ctx.state.household.memberIds) {
    const a = ctx.agent(id);
    const b = a && brainOf(ctx, id);
    if (!a || !b) continue;
    b.points = headStart(a);
    if (isFull(b)) tellFull(ctx, a);
  }
  return true;
}

function tellFull(ctx: SimContext, a: AgentState): void {
  ctx.notify({ kind: 'good', title: 'Brain Tank full', text: `${a.firstName} is ready to learn something new.`, agentId: a.id });
}

/** Run `fill` and say so when that filled the tank up. */
function filling(ctx: SimContext, id: string, fill: (b: Brain, day: number) => void): void {
  const b = brainOf(ctx, id);
  const a = ctx.agent(id);
  if (!b || !a || !isPlayed(ctx.state.brain!, ctx.time.day)) return;
  const was = isFull(b);
  fill(b, ctx.time.day);
  if (!was && isFull(b) && b.habits.length < MAX_HABITS) tellFull(ctx, a);
}

function onEvent(ctx: SimContext, e: SimEvent): void {
  if (!ctx.state.brain || !e) return;
  switch (e.type) {
    case 'questCompleted': {
      const story = STORY.has(e.questId);
      const title = TITLES.get(e.questId) ?? (typeof e.title === 'string' ? e.title.slice(0, 80) : 'A challenge');
      for (const id of ctx.state.household.memberIds) filling(ctx, id, (b, day) => earn(b, day, title, story ? POINTS.story : POINTS.challenge));
      return;
    }
    case 'skillUp':
      return filling(ctx, e.agentId, (b, day) => earn(b, day, `${ctx.content.skills[e.skill]?.name ?? 'Skill'} level ${e.level}`, POINTS.skillUp));
    case 'promotion':
      return filling(ctx, e.agentId, (b, day) => earn(b, day, 'A promotion', POINTS.promotion));
    case 'milestone':
      return filling(ctx, e.agentId, (b, day) => earn(b, day, 'A dream came true', POINTS.milestone));
    case 'interactionCompleted': {
      if (!e.household) return;
      const def = ctx.content.interactions[e.interactionId];
      if (e.source === 'player' && def) {
        filling(ctx, e.agentId, (b, day) => {
          earnDeed(b, day, def.id, deedPoints(def), plainLabel(def.label));
          if (canBeHabit(ctx.content, def.id)) rememberOrder(b, day, ctx.time.hour, def.id);
        });
      }
      const mark = e.params?.[HABIT_PARAM];
      if (typeof mark === 'string') {
        const h = brainOf(ctx, e.agentId)?.habits.find((x) => x.id === mark);
        if (h) {
          h.last = ctx.time.day;
          h.done += 1;
        }
      }
      return;
    }
    default:
  }
}

function taskDone(ctx: SimContext, s: BrainState, c: { key: unknown; title: unknown }): true | string {
  if (typeof c.key !== 'string' || !TASK_KEY.test(c.key)) return 'That is not a task';
  if (s.tasks.includes(c.key)) return 'That task has counted already';
  s.tasks = [...s.tasks, c.key].slice(-MAX_TASKS);
  const weekly = c.key.startsWith('weekly:');
  const title = (typeof c.title === 'string' ? c.title.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80) : '') || (weekly ? 'The challenge of the week' : 'A task of the day');
  for (const id of ctx.state.household.memberIds) filling(ctx, id, (b, day) => earn(b, day, title, weekly ? POINTS.weekly : POINTS.daily));
  return true;
}

function urgent(a: AgentState): boolean {
  if (a.status?.feral || a.status?.passedOut) return true;
  return (Object.keys(URGENT_HELP) as NeedId[]).some((n) => (a.needs?.[n] ?? 100) < URGENT_HELP[n]!);
}

/** A free zombie does the first habit whose hour it is and that it has not done today. */
function runHabits(ctx: SimContext, a: AgentState): void {
  const s = ctx.state.brain;
  const b = s && Object.prototype.hasOwnProperty.call(s.agents, a.id) ? s.agents[a.id] : null;
  if (!b || b.habits.length === 0 || ctx.state.tick < b.next || ctx.state.settings?.autonomy !== 'full') return;
  if (a.active || a.queue.length > 0) return;
  const home = homeRegionIdOf(ctx.state);
  if (a.presence !== 'onLot' || (a.regionId ?? home) !== home) return;
  const { day, hour } = ctx.time;
  const due = b.habits.filter((h) => h.on && h.id !== AHEAD && h.last !== day && hour >= h.from && hour < h.to);
  if (due.length === 0) return;
  b.next = ctx.state.tick + Math.ceil(LOOK_AGAIN_MIN / TICK_MINUTES);
  if (urgent(a)) return;
  const world = { state: ctx.state, content: ctx.content, spatial: ctx.spatial, menu: (id: string, t: TargetRef) => (typeof ctx.menu === 'function' ? ctx.menu(id, t) : []) };
  for (const h of due) {
    // one route per interaction keeps the habit's own order: a shower before a wash at the sink
    const r = resolveActivity({ routes: h.ix.map((id) => ({ ids: [id] })) }, world, a.id, { all: true });
    // something else each day: start with the day's own among those there are
    const can = h.ix.filter((id) => r.candidates.some((c) => c.action.interactionId === id));
    const first = READY_HABITS.find((d) => d.id === h.id)?.turns && can.length > 0 ? can[day % can.length] : null;
    const list = first ? [...r.candidates.filter((c) => c.action.interactionId === first), ...r.candidates.filter((c) => c.action.interactionId !== first)] : r.candidates;
    for (const c of list) {
      const x = c.action;
      if (x.agentId !== a.id || x.already || x.target.kind !== 'object' || !h.ix.includes(x.interactionId) || !canBeHabit(ctx.content, x.interactionId)) continue;
      const q = ctx.queue(a, { interactionId: x.interactionId, target: x.target as TargetRef, params: { ...x.extra, [HABIT_PARAM]: h.id }, source: 'auto', priority: PRIORITY.auto });
      if (!q) continue;
      ctx.emit({ type: 'bubble', agentId: a.id, icon: 'brain', style: 'thought', positive: true });
      return;
    }
  }
}

/** Interactions some object of this home offers. */
function offeredHere(ctx: SimContext): Set<string> {
  const out = new Set<string>();
  const home = homeRegionIdOf(ctx.state);
  for (const o of Object.values(ctx.state.objects)) if ((o.regionId ?? home) === home) for (const id of ctx.content.objects[o.defId]?.interactions ?? []) out.add(id);
  return out;
}

export function command(ctx: SimContext, cmd: unknown): true | string {
  if (!cmd || typeof cmd !== 'object') return "Can't do that";
  const c = cmd as BrainCommand;
  if (c.action === 'begin') return begin(ctx);
  if (!ctx.state.brain) return 'The Brain Tanks are not there yet';
  if (c.action === 'task') return taskDone(ctx, ctx.state.brain, c);
  const b = brainOf(ctx, c.agentId);
  const a = ctx.agent(String(c.agentId));
  if (!b || !a) return 'That zombie is not in the household';
  switch (c.action) {
    case 'learn': {
      const r = learnHabit(b, ctx.content, c.habitId);
      if (r !== true) return r;
      ctx.emit({ type: 'sfx', id: 'milestone', agentId: a.id });
      ctx.notify({ kind: 'good', title: `${a.firstName} has learned something`, text: `${habitLabel(b.habits[b.habits.length - 1], ctx.content)}.`, agentId: a.id });
      return true;
    }
    case 'habit': {
      const h = b.habits.find((x) => x.id === c.habitId);
      if (!h) return 'It does not have that habit';
      if (typeof c.on !== 'boolean') return "Can't do that";
      h.on = c.on;
      b.next = 0;
      return true;
    }
    default:
      return "Can't do that";
  }
}

export const brainSystem: SimSystem = {
  id: BRAIN_SYSTEM_ID,
  onEvent,
  effects: { [AHEAD_EFFECT]: answered },
  beforeAutonomy: (ctx: SimContext, a: AgentState) => {
    thinkAhead(ctx, a);
    runHabits(ctx, a);
  },
  api: {
    command: (cmd: unknown, ctx: SimContext) => command(ctx, cmd),
    view: (agentId: unknown, ctx: SimContext) => (ctx.state.brain && isMember(ctx, agentId) ? brainView(ctx.state.brain.agents[agentId], ctx.time.day, ctx.content, offeredHere(ctx)) : null),
    /** The engine saw the player do something here (src/sim/engine/commands.ts). */
    attention: (ctx: SimContext) => {
      if (ctx.state.brain) ctx.state.brain.played = ctx.time.day;
    },
  },
};
