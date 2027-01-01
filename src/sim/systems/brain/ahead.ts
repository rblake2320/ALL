/**
 * "Thinks ahead" at work (rules in src/shared/foresight.ts; docs/systems/brain-tank.md). Once a day a zombie that has learned it looks for the
 * first thing its home will soon be missing and asks the player. Nothing is bought without a yes, and the yes is a journaled `choice` command.
 */
import type { SimContext } from '../../contracts';
import { TICK_MINUTES, type AgentState, type ObjectState } from '../../types';
import { AHEAD, ASK_AGAIN_DAYS, ASK_MINUTES, KEEP, KEEP_NICE, WANTS, findSpot, missingFor, type Spot, type Want } from '../../../shared/foresight';
import { homeRegionIdOf } from '../../../shared/town';

export const AHEAD_EFFECT = 'brain_ahead';

/** What stands in this home, in id order. */
function homeThings(ctx: SimContext): ObjectState[] {
  const home = homeRegionIdOf(ctx.state);
  return Object.values(ctx.state.objects)
    .filter((o) => (o.regionId ?? home) === home)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

const owing = (ctx: SimContext): number => (ctx.state.household.bills ?? []).reduce((n, b) => n + (b.paidTick === null ? Math.max(0, b.amount) : 0), 0);
const priceOf = (ctx: SimContext, ids: readonly string[]): number => ids.reduce((n, id) => n + (ctx.content.objects[id]?.price ?? 0), 0);
const nameOf = (ctx: SimContext, ids: readonly string[]): string => ids.map((id) => ctx.content.objects[id]?.name ?? id).join(' and ');
const membersAtHome = (ctx: SimContext): number => ctx.state.household.memberIds.filter((id) => ctx.agent(id)).length;

/** What may be spent on this want: never the bills that are owed, nor the last money. */
const spareFor = (ctx: SimContext, w: Want): number => ctx.state.household.funds - owing(ctx) - (w.nice ? KEEP_NICE : KEEP);

/** Where everything on the list would stand, or null when one of them fits nowhere. */
function spotsFor(ctx: SimContext, ids: readonly string[], belongs: readonly string[]): Spot[] | null {
  const things = homeThings(ctx);
  const near = things
    .filter((o) => o.placement.kind === 'floor' && (ctx.content.objects[o.defId]?.interactions ?? []).some((i) => belongs.includes(i)))
    .map((o) => ctx.spatial.tileOf(ctx.spatial.objectCenter(o)));
  const taken: { x: number; z: number }[] = [];
  const out: Spot[] = [];
  for (const id of ids) {
    const s = findSpot(ctx.spatial, ctx.content, things, id, taken, near);
    if (!s) return null;
    out.push(s);
    near.push({ x: s.x, z: s.z });
    // the square around it stays free, so that the next one does not stand in front of this one
    for (const dz of [-1, 0, 1]) for (const dx of [-1, 0, 1]) taken.push({ x: s.x + dx, z: s.z + dz });
  }
  return out;
}

/** The job that fits this zombie's best skill, when nobody in the household has one. Ties go by name of the track. */
function jobFor(ctx: SimContext, a: AgentState): { id: string; name: string } | null {
  if (ctx.state.household.memberIds.some((id) => ctx.agent(id)?.career)) return null;
  const level = (c: { skill: string }): number => (a.skills as Record<string, { level: number } | undefined>)[c.skill]?.level ?? 0;
  const all = Object.values(ctx.content.careers).sort((x, y) => level(y) - level(x) || (x.id < y.id ? -1 : 1));
  return all[0] ? { id: all[0].id, name: all[0].name } : null;
}

function remember(ctx: SimContext, want: string, day: number): void {
  const s = ctx.state.brain;
  if (!s) return;
  if (!s.asked) s.asked = {};
  s.asked[want] = day;
}

/** One look a day for the whole household, whoever has learned it. */
export function thinkAhead(ctx: SimContext, a: AgentState): void {
  const s = ctx.state.brain;
  const b = s && Object.prototype.hasOwnProperty.call(s.agents, a.id) ? s.agents[a.id] : null;
  const h = b?.habits.find((x) => x.id === AHEAD);
  if (!s || !b || !h || !h.on || ctx.state.settings?.autonomy !== 'full' || ctx.state.gameOver) return;
  const { day, hour } = ctx.time;
  const home = homeRegionIdOf(ctx.state);
  if (h.last === day || hour < h.from || hour >= h.to || a.presence !== 'onLot' || (a.regionId ?? home) !== home) return;
  const another = Object.values(s.agents).some((x) => x !== b && x.habits.some((y) => y.id === AHEAD && y.on && y.last === day));
  h.last = day;
  if (another || ctx.state.choices.some((c) => c.options.some((o) => o.effect === AHEAD_EFFECT))) return;
  const things = homeThings(ctx);
  for (const w of WANTS) {
    const asked = s.asked && Object.prototype.hasOwnProperty.call(s.asked, w.id) ? s.asked[w.id] : 0;
    if (asked < 0 || (asked > 0 && day - asked < ASK_AGAIN_DAYS)) continue;
    const offered = w.job ? [] : missingFor(w, ctx.content, things, membersAtHome(ctx)) ?? [];
    const option = (label: string, answer: string, tooltip: string | null) => ({ label, effect: AHEAD_EFFECT, params: { want: w.id, answer, agentId: a.id, items: w.job ? '' : offered.join(',') }, tooltip });
    const ask = (text: string, yes: ReturnType<typeof option>): void => {
      ctx.offerChoice({
        title: w.title,
        text,
        agentId: a.id,
        options: [yes, option('Not now', 'later', `Asks again in ${ASK_AGAIN_DAYS} days.`), option('Never ask this again', 'never', null)],
        expiresTick: ctx.state.tick + Math.ceil(ASK_MINUTES / TICK_MINUTES),
        defaultOption: 1,
      });
    };
    const thought = (): void => {
      h.done += 1;
      ctx.emit({ type: 'bubble', agentId: a.id, icon: 'brain', style: 'thought', positive: true });
    };
    if (w.job) {
      const job = jobFor(ctx, a);
      if (!job) continue;
      thought();
      ask(`${w.why} I would look for work in ${job.name}. Shall I?`, option('Find a job', 'buy', 'You can change or quit it at any time.'));
      return;
    }
    const ids = offered;
    if (ids.length === 0) continue;
    const cost = priceOf(ctx, ids);
    const spare = spareFor(ctx, w);
    const room = spotsFor(ctx, ids, w.near) !== null;
    const what = nameOf(ctx, ids);
    thought();
    if (!room || spare < cost) {
      remember(ctx, w.id, day);
      const help = room ? `${what}: $${cost}. We need $${Math.ceil(cost - spare)} more, with the bills kept aside.` : `There is no good place for it yet: ${what}. Make some room in Build mode.`;
      ctx.notify({ kind: 'warning', title: w.title, text: `${w.why} ${help}`, agentId: a.id });
      return;
    }
    ask(`${w.why} I would get this: ${what}, for $${cost}. Shall I?`, option(`Buy for $${cost}`, 'buy', 'You can move or sell it like anything you buy yourself.'));
    return;
  }
}

/** The player's answer. Everything is looked at again: the home may have changed since the question. */
export function answered(ctx: SimContext, _ec: unknown, params: Record<string, unknown>): void {
  const w = WANTS.find((x) => x.id === params?.want);
  if (!ctx.state.brain || !w) return;
  if (params.answer !== 'buy') {
    remember(ctx, w.id, params.answer === 'never' ? -1 : ctx.time.day);
    return;
  }
  const agentId = typeof params.agentId === 'string' ? params.agentId : null;
  const no = (text: string): void => {
    ctx.notify({ kind: 'warning', title: 'That did not work', text, agentId });
  };
  if (w.job) {
    const a = agentId ? ctx.agent(agentId) : null;
    const job = a ? jobFor(ctx, a) : null;
    if (!a || !job) return;
    const r: unknown = ctx.sys('careers').join?.(a.id, job.id);
    if (r !== true) no(typeof r === 'string' ? r : 'There is no work right now.');
    return;
  }
  const ids = missingFor(w, ctx.content, homeThings(ctx), membersAtHome(ctx)) ?? [];
  if (ids.length === 0) return;
  // the yes was for these things at this price: if more is missing by now, ask again another day rather than charge for it
  const agreed = typeof params.items === 'string' ? params.items.split(',') : [];
  if (ids.some((id) => !agreed.includes(id))) return no('The home has changed since I asked. I will look again tomorrow.');
  const what = nameOf(ctx, ids);
  const spots = spotsFor(ctx, ids, w.near);
  if (!spots) return no(`There is no good place any more: ${what}.`);
  if (spareFor(ctx, w) < priceOf(ctx, ids)) return no(`There is not enough money any more, with the bills kept aside: ${what}.`);
  let first: string | null = null;
  for (let i = 0; i < ids.length; i++) {
    const r = ctx.build?.({ type: 'buy', defId: ids[i], x: spots[i].x, z: spots[i].z, rot: spots[i].rot });
    if (!r?.ok) return no(`${nameOf(ctx, [ids[i]])}: ${r?.reason ?? 'not for sale'}`);
    if (first === null) first = r.objectId ?? null;
  }
  ctx.notify({ kind: 'good', title: 'Good thinking', text: `Bought and set up: ${what}, for $${priceOf(ctx, ids)}.`, agentId, objectId: first });
}
