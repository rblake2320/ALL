/** Habits in the real simulation: when a zombie does them, when it does not, and how it gets them from its player. */
import { describe, expect, it } from 'vitest';
import { tankSize } from '../../../src/shared/brain';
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

