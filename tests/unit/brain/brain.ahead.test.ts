/** "Thinks ahead" (src/shared/foresight.ts, src/sim/systems/brain/ahead.ts) in real households: the run-down starter house and the furnished one. */
import { describe, expect, it } from 'vitest';
import * as simModule from '../../../src/sim/index';
import { AHEAD, ASK_AGAIN_DAYS, KEEP, WANTS, findSpot, missingFor } from '../../../src/shared/foresight';
import { AHEAD_EFFECT } from '../../../src/sim/systems/brain/ahead';
import { brainSchema } from '../../../src/persistence/validation/brainSchema';
import { INVALID, VCtx } from '../../../src/persistence/validation/core';
import { homeRegionIdOf } from '../../../src/shared/town';
import { timeInfo } from '../../../src/sim/time';
import type { SimulationAPI } from '../../../src/sim/contracts';
import { brain, newSim, run, tank, who } from './world';

const DAY = 5760;
const day = (s: SimulationAPI): number => timeInfo(s.state.tick).day;
const asking = (s: SimulationAPI) => s.state.choices.find((c) => c.options.some((o) => o.effect === AHEAD_EFFECT));
function thinker(seed: number, members: number, lot: 'starter' | 'derelict' | 'empty' = 'derelict'): SimulationAPI {
  const s = newSim(seed, members, lot);
  brain(s, { action: 'begin' });
  tank(s).points = 100;
  expect(brain(s, { action: 'learn', agentId: who(s), habitId: AHEAD }).ok).toBe(true);
  return s;
}
/** Live on, answering every question with this option (null: never answer). Returns what was asked, by day. */
function live(s: SimulationAPI, days: number, option: number | null): { day: number; want: string }[] {
  const asked: { day: number; want: string }[] = [];
  let last = '';
  for (let i = 0; i < days * DAY && !s.state.gameOver; i++) {
    s.step();
    const c = asking(s);
    if (!c || c.id === last) continue;
    last = c.id;
    asked.push({ day: day(s), want: String(c.options[0].params.want) });
    if (option !== null) expect(s.dispatch({ type: 'choice', choiceId: c.id, option }).ok).toBe(true);
  }
  return asked;
}
/** What stands in the home; the rest of the town has fridges too. */
const things = (s: SimulationAPI) => Object.values(s.state.objects).filter((o) => (o.regionId ?? homeRegionIdOf(s.state)) === homeRegionIdOf(s.state));
const reload = (s: SimulationAPI): SimulationAPI => simModule.createSimulation(JSON.parse(JSON.stringify(s.serialize())));

describe('thinks ahead', () => {
  it('a household that says yes outlives the same one that says not now', () => {
    const yes = thinker(3, 3), no = thinker(3, 3);
    live(no, 5.5, 1);
    const asked = live(yes, 5.5, 0);
    expect(no.state.gameOver, 'control: nothing was bought, and it ends').toBeTruthy();
    expect(yes.state.gameOver).toBeFalsy();
    expect(asked.slice(0, 3).map((a) => a.want)).toEqual(['food', 'fresh', 'income']);
    expect(yes.state.household.memberIds.some((id) => yes.state.agents[id].career)).toBe(true);
    expect(yes.state.household.funds).toBeGreaterThan(0);
  }, 240_000);

  it('asks once a day at most, buys nothing without an answer, and asks again after some days', () => {
    const s = thinker(5, 2);
    s.state.household.funds = 9000;
    const before = things(s).length;
    const asked = live(s, 4, null);
    expect(new Set(asked.map((a) => a.day)).size).toBe(asked.length);
    expect(things(s).filter((o) => ['fridge_humming', 'stove_greasefire', 'tub_icebath'].includes(o.defId))).toEqual([]);
    expect(things(s).length).toBeLessThan(before + 12); // mail and mess only
    const food = asked.filter((a) => a.want === 'food').map((a) => a.day);
    for (let i = 1; i < food.length; i++) expect(food[i] - food[i - 1]).toBeGreaterThanOrEqual(ASK_AGAIN_DAYS);
  }, 240_000);

  it('"Never ask this again" is kept, also through a save', () => {
    let s = thinker(5, 1);
    live(s, 0.9, 2);
    expect(s.state.brain!.asked).toEqual({ food: -1 });
    s = reload(s);
    const asked = live(s, 2.5, 1);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.map((a) => a.want)).not.toContain('food');
  }, 240_000);

  it('what it buys costs the price it said, stands where it can be used, blocks nobody, and can be undone', () => {
    for (const seed of [3, 11]) {
      const s = thinker(seed, 1);
      for (let i = 0; i < DAY && !asking(s); i++) s.step();
      const c = asking(s)!;
      const funds = s.state.household.funds;
      const old = new Set(things(s).map((o) => o.id));
      s.dispatch({ type: 'choice', choiceId: c.id, option: 0 });
      const got = things(s).filter((o) => !old.has(o.id));
      expect(got.map((o) => o.defId).sort()).toEqual(['fridge_humming', 'stove_greasefire']);
      expect(c.options[0].label).toBe(`Buy for $${funds - s.state.household.funds}`);
      for (const o of got) {
        expect(s.spatial.resolveSlots(o).some((x) => x.approach.some((t) => s.spatial.findPath(s.state.agents[who(s)].pos, t)))).toBe(true);
        const p = o.placement as { x: number; z: number };
        expect(s.spatial.roomAt(p.x, p.z)).toBeGreaterThan(0);
      }
      const fridge = got.find((o) => o.defId === 'fridge_humming')!;
      expect(s.menu(who(s), { kind: 'object', id: fridge.id }).find((e) => e.interactionId === 'home_cook')?.available).toBe(true);
      expect(s.dispatch({ type: 'undo' }).ok && s.dispatch({ type: 'undo' }).ok).toBe(true);
      expect(s.state.household.funds).toBe(funds);
      expect(things(s).some((o) => o.defId === 'fridge_humming')).toBe(false);
    }
  }, 240_000);

  it('never offers what the home cannot pay with its bills kept aside, and says how much is missing', () => {
    const s = thinker(3, 1);
    s.state.household.funds = 850 + KEEP - 1;
    for (let i = 0; i < DAY; i++) s.step();
    expect(asking(s)).toBeUndefined();
    const n = s.state.notifications.find((x) => x.title === 'Nothing to cook on')!;
    expect(n.text).toContain('We need $1 more');
  }, 120_000);

  it('money that is gone by the time of the answer buys nothing', () => {
    const s = thinker(3, 1);
    for (let i = 0; i < DAY && !asking(s); i++) s.step();
    s.state.household.funds = 500;
    const n = things(s).length;
    s.dispatch({ type: 'choice', choiceId: asking(s)!.id, option: 0 });
    expect([s.state.household.funds, things(s).length]).toEqual([500, n]);
    expect(s.state.notifications.at(-1)!.title).toBe('That did not work');
  }, 120_000);

  it('a yes covers what was offered and no more: a home that changed since is not charged for more', () => {
    const s = thinker(3, 1);
    s.state.household.funds = 5000;
    const stove = s.dispatch({ type: 'build', cmd: { type: 'buy', defId: 'stove_greasefire', ...findSpot(s.spatial, s.content, things(s), 'stove_greasefire')! } });
    for (let i = 0; i < DAY && !asking(s); i++) s.step();
    const c = asking(s)!;
    expect(c.options[0].label).toBe('Buy for $450'); // the fridge alone
    s.dispatch({ type: 'build', cmd: { type: 'sell', objectId: stove.id! } });
    const funds = s.state.household.funds;
    s.dispatch({ type: 'choice', choiceId: c.id, option: 0 });
    expect(s.state.household.funds).toBe(funds);
    expect(things(s).some((o) => o.defId === 'fridge_humming')).toBe(false);
    expect(s.state.notifications.at(-1)!.title).toBe('That did not work');
  }, 120_000);

  it('the money kept aside is still kept aside when the answer comes: a reserve, and a bill that arrived meanwhile', () => {
    for (const bill of [0, 99]) {
      const s = thinker(3, 1);
      for (let i = 0; i < DAY && !asking(s); i++) s.step();
      if (bill) s.state.household.bills.push({ id: 'billx', issuedTick: s.state.tick, dueTick: s.state.tick + 3 * DAY, amount: bill, paidTick: null, stage: 0 });
      const c = asking(s)!;
      s.state.household.funds = 850 + KEEP + bill - 1;
      s.dispatch({ type: 'choice', choiceId: c.id, option: 0 });
      expect(s.state.household.funds, `bill ${bill}`).toBe(850 + KEEP + bill - 1);
    }
  }, 120_000);

  it('a furnished home with a job is left in peace; switched off or with less free will it does not ask', () => {
    const s = thinker(3, 1, 'starter');
    s.state.agents[who(s)].career = { id: 'culinary', level: 1 } as never;
    const home = things(s);
    for (const w of WANTS.filter((x) => !x.job)) expect(missingFor(w, s.content, home, 1), w.id).toEqual([]);
    for (const off of ['habit', 'will'] as const) {
      const d = thinker(3, 1);
      if (off === 'habit') brain(d, { action: 'habit', agentId: who(d), habitId: AHEAD, on: false });
      else d.dispatch({ type: 'setSettings', settings: { autonomy: 'limited' } });
      expect(live(d, 1, 0), off).toEqual([]);
    }
  }, 240_000);

  it('two runs and a saved and reloaded one agree to the last byte', () => {
    const a = thinker(7, 2), b = thinker(7, 2);
    live(a, 2, 0);
    live(b, 1, 0);
    const c = reload(b);
    for (let i = a.state.tick - c.state.tick; i > 0; i--) {
      c.step();
      const q = asking(c);
      if (q) c.dispatch({ type: 'choice', choiceId: q.id, option: 0 });
    }
    expect(JSON.stringify(c.serialize())).toBe(JSON.stringify(a.serialize()));
  }, 240_000);

  it('a forged save can neither invent questions nor break the home with an answer', () => {
    const ctx = new VCtx();
    const r = brainSchema({ version: 1, played: 1, tasks: [], asked: { food: -1, fresh: -5, hack: 3, wash: 'x' }, agents: {} }, ctx);
    expect(r).not.toBe(INVALID);
    expect((r as { asked: unknown }).asked).toEqual({ food: -1 });
    const s = thinker(3, 1);
    const funds = s.state.household.funds;
    for (const params of [{ want: 'gold', answer: 'buy' }, { want: 'food', answer: 'buy', agentId: 'nobody', items: 'fridge_humming,stove_greasefire' }, { want: 'fresh', answer: 'buy' }, {}, { want: 'income', answer: 'buy', agentId: 'nobody' }]) {
      s.state.choices.push({ id: 'cx', tick: 0, title: 'x', text: 'x', agentId: null, options: [{ label: 'x', effect: AHEAD_EFFECT, params, tooltip: null }], expiresTick: 1e9, defaultOption: 0 } as never);
      s.dispatch({ type: 'choice', choiceId: 'cx', option: 0 });
      run(s, 1);
    }
    expect(funds - s.state.household.funds).toBe(850); // the one honest answer among them, paid in full
    expect(s.faults().filter((f) => /brain/.test(JSON.stringify(f)))).toEqual([]);
  }, 120_000);

  it('finds no place in a home that is full, and never one in front of other furniture', () => {
    const s = newSim(3, 1, 'starter');
    const home = things(s);
    const spot = findSpot(s.spatial, s.content, home, 'tub_icebath');
    if (spot) {
      const tiles = s.spatial.checkPlace('tub_icebath', spot.x, spot.z, spot.rot).tiles;
      for (const o of home) if (o.placement.kind === 'floor') for (const sl of s.spatial.resolveSlots(o)) for (const a of sl.approach) expect(tiles.some((t) => t.x === a.x && t.z === a.z)).toBe(false);
    }
    const all = { ...s.spatial, checkPlace: () => ({ ok: false, reason: 'x', tiles: [], blockedSlots: [], cost: 0 }) } as never;
    expect(findSpot(all, s.content, home, 'tub_icebath')).toBeNull();
  });
});
