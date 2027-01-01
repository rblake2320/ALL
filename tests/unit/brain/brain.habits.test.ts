/** Habits in the real simulation: when a zombie does them, when it does not, and how it gets them from its player. */
import { describe, expect, it } from 'vitest';
import { tankSize } from '../../../src/shared/brain';
import { DATA, ITEM } from '../../../src/sim/content/home/ids';
import { timeInfo } from '../../../src/sim/time';
import { HABIT_PARAM } from '../../../src/sim/engine/context';
import { brain, comfy, counting, learned, newSim, order, run, tank, until, who } from './world';

describe('habits', () => {
  it('it freshens up in the morning by itself, once a day, in its hours; a habit is no deed', () => {
    const s = learned('freshen');
    const { seen, look } = counting(s);
    until(s, 0, () => { comfy(s); look(); });
    const tried = tank(s).tried.length;
    run(s, 2.5 * 1440, () => { comfy(s); look(); });
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(new Set(seen.map((x) => x.day)).size).toBe(seen.length);
    for (const x of seen) { expect(x.hour).toBeGreaterThanOrEqual(6); expect(x.hour).toBeLessThanOrEqual(12); }
    expect(tank(s).habits[0].done).toBe(seen.length);
    expect(tank(s).tried.length).toBe(tried);
  }, 240_000);
  it.each(['off', 'limited'] as const)('with free will %s it keeps its habits to itself', (autonomy) => {
    const s = learned('practise');
    s.dispatch({ type: 'setSettings', settings: { autonomy } });
    const { seen, look } = counting(s);
    run(s, 1.5 * 1440, () => { comfy(s); look(); });
    expect(seen).toEqual([]);
  }, 240_000);
  it('switched off it stops, switched on it starts again', () => {
    const s = learned('practise');
    const { seen, look } = counting(s);
    expect(brain(s, { action: 'habit', agentId: who(s), habitId: 'practise', on: false }).ok).toBe(true);
    run(s, 1440, () => { comfy(s); look(); });
    expect(seen).toEqual([]);
    brain(s, { action: 'habit', agentId: who(s), habitId: 'practise', on: true });
    run(s, 1.5 * 1440, () => { comfy(s); look(); });
    expect(seen.length).toBeGreaterThan(0);
  }, 240_000);
  it('leaves a fresh arm on the floor alone while it tidies up, and tidies what is dirty', () => {
    const s = learned('tidy');
    const { seen, look } = counting(s);
    const a = s.state.agents[who(s)];
    // what loseLimb leaves behind (src/sim/systems/home/decay/limbs.ts)
    a.limbs.armL = 'missing';
    const id = 'o99001';
    s.state.objects[id] = { id, defId: ITEM.limbArm, placement: { kind: 'loose', x: a.pos.x, z: a.pos.z, y: 0 } as never, value: 0, purchasedTick: 0, tint: null, condition: { broken: false, dirt: 0, burning: false, burnMinutes: 0 }, data: { [DATA.limbId]: 'armL', [DATA.ownerId]: a.id, [DATA.ownerName]: a.firstName, [DATA.createdTick]: s.state.tick, [DATA.rotten]: false }, reservedBy: {}, inUseBy: [], rev: 0 };
    expect(s.menu(a.id, { kind: 'object', id }).some((e) => e.interactionId === 'home_throwAwayLimb' && e.available), 'control: it could be thrown away').toBe(true);
    run(s, 1440, () => {
      comfy(s);
      look();
      if (timeInfo(s.state.tick).hour === 17) for (const o of Object.values(s.state.objects)) if (s.content.objects[o.defId]?.interactions.includes('home_wipeDown')) o.condition.dirt = Math.max(o.condition.dirt, 0.6);
    });
    expect(s.state.objects[id], 'the arm is still there').toBeDefined();
    expect(seen.length).toBeGreaterThan(0);
    for (const x of seen) expect(x.ix).not.toMatch(/throwAway/);
  }, 240_000);
  it('practises something else from day to day, and reads although there is a mirror', () => {
    const s = learned('practise');
    const { seen, look } = counting(s);
    run(s, 3.6 * 1440, () => { comfy(s); look(); });
    expect(seen.length).toBeGreaterThanOrEqual(3);
    expect(new Set(seen.map((x) => x.ix)).size).toBeGreaterThan(1);
  }, 240_000);
  it('a habit cannot spend a cent, whatever it runs: the engine refuses', () => {
    const s = newSim();
    comfy(s);
    const fridge = Object.values(s.state.objects).find((o) => s.content.objects[o.defId]?.interactions.includes('home_cook'))!;
    const e = s.menu(who(s), { kind: 'object', id: fridge.id }).find((x) => x.interactionId === 'home_cook')!;
    const params = { ...(e.children?.find((c) => c.available)?.params ?? e.params) };
    const before = s.state.household.funds;
    const cook = (extra: object) => { s.dispatch({ type: 'queue', actorId: who(s), interactionId: 'home_cook', target: { kind: 'object', id: fridge.id }, params: { ...params, ...extra } }); run(s, 60); };
    cook({ [HABIT_PARAM]: 'x' });
    expect(s.state.household.funds).toBe(before);
    cook({}); // control: the same order without the mark does cost money
    expect(s.state.household.funds).toBeLessThan(before);
  }, 240_000);
  it('says what this home has nothing for, and marks its runs as a habit', () => {
    const s = learned('freshen');
    for (const o of Object.values(s.state.objects)) if (s.content.objects[o.defId]?.interactions.some((i) => ['home_read', 'home_paint', 'home_playChess', 'home_program', 'home_practiceSpeech', 'home_practiceStitch'].includes(i))) s.dispatch({ type: 'build', cmd: { type: 'sell', objectId: o.id } });
    const v = s.brain!(who(s))!;
    expect(v.habits[0].here).toBe(true);
    const p = v.offers.find((o) => o.id === 'practise')!;
    expect([p.here, p.needs]).toEqual([false, 'a bookshelf, an easel, a chess table, a computer or a mirror']);
    let marked = false;
    run(s, 1440, () => { comfy(s); s.state.agents[who(s)].needs.hygiene = Math.min(s.state.agents[who(s)].needs.hygiene, 99); marked ||= s.queueView(who(s)).some((q) => q.habit === true); });
    expect(marked).toBe(true);
  }, 240_000);
  it('a starving zombie eats first', () => {
    const s = learned('practise');
    const { seen, look } = counting(s);
    run(s, 1440, () => { comfy(s); s.state.agents[who(s)].needs.hunger = 20; look(); });
    expect(seen).toEqual([]);
  }, 240_000);
  it('what it was asked for on three days it can learn, and then does it unasked', () => {
    const s = newSim();
    brain(s, { action: 'begin' });
    for (let d = 0; d < 3; d++) {
      until(s, 9, () => comfy(s));
      s.state.agents[who(s)].needs.hygiene = 50;
      expect(order(s, 'home_shower').ok).toBe(true);
      run(s, 100);
    }
    tank(s).points = tankSize(tank(s));
    const own = s.brain!(who(s))!.offers.find((o) => o.learned)!;
    expect(own.id).toBe('own:home_shower');
    expect(brain(s, { action: 'learn', agentId: who(s), habitId: own.id }).ok).toBe(true);
    const { seen, look } = counting(s);
    run(s, 1.3 * 1440, () => { comfy(s); look(); });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0].ix).toBe('home_shower');
  }, 240_000);
  it.each([{ agentId: 'nobody' }, { agentId: '__proto__' }, { agentId: 5 }, { habitId: null }, { action: 'explode' }])('refuses %j and changes nothing', (over) => {
    const s = newSim();
    brain(s, { action: 'begin' });
    tank(s).points = 100;
    const was = JSON.stringify(s.state.brain);
    expect(brain(s, { action: 'learn', agentId: who(s), habitId: 'tidy', ...over }).ok).toBe(false);
    expect(JSON.stringify(s.state.brain)).toBe(was);
  });
});

