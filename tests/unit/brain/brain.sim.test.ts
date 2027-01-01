/** The Brain Tank in the real simulation: starting, filling, and the same world every time. */
import { describe, expect, it } from 'vitest';
import * as simModule from '../../../src/sim/index';
import { validateWorld } from '../../../src/persistence/validation';
import { DAY_LIMIT, isFull } from '../../../src/shared/brain';
import { timeInfo } from '../../../src/sim/time';
import { brain, comfy, newSim, order, run, tank, who } from './world';

describe('starting', () => {
  it('a world has no tank and changes nothing until the game starts it; starting twice is refused', () => {
    const s = newSim();
    run(s, 600);
    expect(s.state.brain).toBeUndefined();
    expect(s.brain!(who(s))).toBeNull();
    expect(brain(s, { action: 'learn', agentId: who(s), habitId: 'tidy' }).ok).toBe(false);
    expect(brain(s, { action: 'begin' }).ok).toBe(true);
    expect(brain(s, { action: 'begin' }).ok).toBe(false);
    expect(s.brain!(who(s))!.size).toBe(100);
  });
  it('a zombie that lived before gets a head start, and not without end', () => {
    const s = newSim();
    for (const k of Object.values(s.state.agents[who(s)].skills)) k.level = 10;
    brain(s, { action: 'begin' });
    expect(tank(s).points).toBe(600);
    const v = s.brain!(who(s))!;
    expect([v.points, v.size, v.extra, v.full]).toEqual([100, 100, 500, true]);
    expect(s.state.notifications.some((n) => n.title === 'Brain Tank full')).toBe(true);
  });
});

describe('filling', () => {
  it('an order that is carried out fills the tank; what free will does on its own does not', () => {
    const s = newSim();
    brain(s, { action: 'begin' });
    comfy(s);
    s.state.agents[who(s)].needs.hygiene = 40;
    expect(order(s, 'home_shower').ok).toBe(true);
    run(s, 90);
    expect(tank(s).log.map((l) => l.what).join()).toMatch(/shower/i);
    const got = tank(s).points;
    expect(got).toBeGreaterThan(0);
    const deeds = () => tank(s).tried.length;
    const before = deeds();
    run(s, 1440);
    expect(deeds()).toBe(before);
  });
  it('a player who orders everything there is, all day long, does not pass the limit of a day', () => {
    const s = newSim(11);
    brain(s, { action: 'begin' });
    let day = 0, best = 0, start = 0, orders = 0;
    run(s, 1.4 * 1440, () => {
      const a = s.state.agents[who(s)];
      const t = timeInfo(s.state.tick);
      if (t.day !== day) { day = t.day; start = tank(s).points; }
      best = Math.max(best, tank(s).points - start);
      if (s.state.tick % 60 || a.queue.length > 2) return;
      comfy(s);
      const list = Object.values(s.state.objects).flatMap((o) => s.menu(a.id, { kind: 'object', id: o.id }).filter((e) => e.available && !e.children?.length).map((e) => ({ o, e })));
      const p = list[(s.state.tick / 60) % Math.max(1, list.length)];
      if (p && s.dispatch({ type: 'queue', actorId: a.id, interactionId: p.e.interactionId, target: { kind: 'object', id: p.o.id }, params: p.e.params }).ok) orders++;
    });
    expect(orders).toBeGreaterThan(60);
    expect(best).toBeGreaterThan(20);
    expect(best).toBeLessThanOrEqual(DAY_LIMIT);
  }, 240_000);
  it('a house nobody plays fills no tank, whatever happens in it; the first order opens it', () => {
    const s = newSim();
    brain(s, { action: 'begin' });
    run(s, 1.2 * 1440);
    expect(tank(s).points).toBe(0);
    // control: the same world, were it played, earns something in that time all by itself (a mission, a skill level)
    const c = newSim();
    brain(c, { action: 'begin' });
    run(c, 1.2 * 1440, () => { c.state.brain!.played = timeInfo(c.state.tick).day; });
    expect(tank(c).points).toBeGreaterThan(0);
    comfy(s);
    s.state.agents[who(s)].needs.hygiene = 40;
    order(s, 'home_shower');
    run(s, 120);
    expect(tank(s).points).toBeGreaterThan(0);
  }, 240_000);
  it('building counts as playing, what the game sends by itself does not', () => {
    const s = newSim();
    brain(s, { action: 'begin' });
    s.dispatch({ type: 'setSettings', settings: { autonomy: 'limited' } });
    brain(s, { action: 'task', key: 'daily:2026-12-30:a', title: 'x' });
    expect(s.state.brain!.played).toBe(0);
    const sold = Object.values(s.state.objects).find((o) => s.dispatch({ type: 'build', cmd: { type: 'sell', objectId: o.id } }).ok);
    expect(sold).toBeDefined();
    expect(s.state.brain!.played).toBe(timeInfo(s.state.tick).day);
  });
  it('a task of the day or the week counts for everybody, once, and only where somebody plays', () => {
    const s = newSim(4, 2);
    brain(s, { action: 'begin' });
    const all = () => s.state.household.memberIds.map((id) => s.brain!(id)!.points);
    const task = (key: unknown, title: unknown = 'Cook twice') => brain(s, { action: 'task', key, title }).ok;
    expect(task('daily:2026-12-29:early')).toBe(true);
    expect(all()).toEqual([0, 0]);
    s.state.brain!.played = timeInfo(s.state.tick).day;
    expect(task('daily:2026-12-30:cook')).toBe(true);
    expect(all()).toEqual([25, 25]);
    expect(task('daily:2026-12-30:cook')).toBe(false);
    expect(task('weekly:2026-W53:chat', '<img onerror=x>' + 'y'.repeat(500))).toBe(true);
    expect(all()).toEqual([65, 65]);
    expect(s.brain!(who(s))!.log[0].what).not.toMatch(/[<>]/);
    expect(s.brain!(who(s))!.log[0].what.length).toBeLessThanOrEqual(80);
    for (const bad of [undefined, 7, '', 'daily:', 'streak:1:2', 'daily:x:y z', '__proto__', `daily:${'9'.repeat(400)}:a`]) expect(task(bad), String(bad)).toBe(false);
    for (let i = 0; i < 50; i++) task(`daily:2027-01-01:t${i}`);
    expect(Math.max(...all())).toBeLessThanOrEqual(DAY_LIMIT);
    expect(s.state.brain!.tasks.length).toBeLessThanOrEqual(24);
  });
  it('says so once when a tank gets full', () => {
    const s = newSim();
    brain(s, { action: 'begin' });
    tank(s).points = 99;
    comfy(s);
    order(s, 'home_shower');
    run(s, 120);
    expect(isFull(tank(s))).toBe(true);
    expect(s.state.notifications.filter((n) => n.title === 'Brain Tank full')).toHaveLength(1);
  });
});

describe('the same world every time', () => {
  it('two runs agree, and so does one that was saved and loaded in the middle', () => {
    const play = (reload: boolean): string => {
      let s = newSim(21, 2);
      brain(s, { action: 'begin' });
      tank(s).points = 100;
      brain(s, { action: 'learn', agentId: who(s), habitId: 'freshen' });
      order(s, 'home_shower');
      run(s, 700);
      if (reload) {
        const v = validateWorld(JSON.parse(JSON.stringify(s.serialize())));
        if (!v.ok) throw new Error(v.errors.join());
        expect(v.issues.filter((i) => /brain/.test(i.path))).toEqual([]);
        s = simModule.createSimulation(v.world);
      }
      run(s, 1000);
      return JSON.stringify(s.state.brain);
    };
    const one = play(false);
    expect(play(false)).toBe(one);
    expect(play(true)).toBe(one);
  }, 240_000);
});
