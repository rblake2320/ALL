/** The rules of the Brain Tank (src/shared/brain.ts) on their own, and the save check of its state. */
import { describe, expect, it } from 'vitest';
import * as simModule from '../../../src/sim/index';
import { AGAIN, DAY_LIMIT, FIRST_TRY, HEAD_START_MAX, MAX_HABITS, MAX_LOG, MAX_ORDERS, ORDER_FORGET_DAYS, canBeHabit, deedPoints, earn, earnDeed, habitOffers, isFull, learnHabit, mostPoints, newBrain, plainLabel, rememberOrder, tankSize, type Brain } from '../../../src/shared/brain';
import { validateWorld } from '../../../src/persistence/validation';

const content = simModule.loadContent();
const full = (over: Partial<Brain> = {}): Brain => { const b = { ...newBrain(), ...over }; b.points = tankSize(b); return b; };

describe('filling', () => {
  it('takes no more than the limit of one day, whatever is thrown at it, and goes on the next day', () => {
    const b = { ...newBrain(), spent: 4 };
    for (let i = 0; i < 500; i++) earn(b, 3, `mission ${i}`, 40);
    expect(b.points).toBe(DAY_LIMIT);
    earn(b, 4, 'mission', 40);
    expect(b.points).toBe(DAY_LIMIT + 40);
  });
  it('the same deed again on one day is worth half, a quarter, then nothing; the next day it counts again', () => {
    const b = newBrain();
    const got = [1, 2, 3, 4, 5].map(() => earnDeed(b, 1, 'x', 4, 'Cook'));
    expect(got).toEqual([4 + FIRST_TRY, 2, 1, 0, 0]);
    expect(earnDeed(b, 2, 'x', 4, 'Cook')).toBe(4);
    expect(AGAIN.length).toBe(3);
  });
  it('stops at full and waits: nothing is lost, nothing runs over', () => {
    const b = newBrain();
    earn(b, 1, 'a', 1000);
    expect(isFull(b)).toBe(true);
    for (let d = 2; d < 60; d++) earn(b, d, 'a', 100);
    expect(b.points).toBe(100);
  });
  it('nobody has the tenth tank before day 55', () => {
    const b = newBrain();
    let day = 0;
    while (b.spent < 9 || !isFull(b)) {
      day++;
      for (let i = 0; i < 20; i++) earn(b, day, `m${i}`, 40);
      if (isFull(b) && b.spent < 9) { b.points -= tankSize(b); b.spent++; }
      expect(day).toBeLessThan(200);
    }
    expect(day).toBe(55);
  });
  it.each([NaN, Infinity, -5, 0, 0.4])('%s points: never a broken number, never less than before', (p) => {
    const b = newBrain();
    earn(b, 1, 'x', p);
    expect(Number.isInteger(b.points)).toBe(true);
    expect(b.points).toBeGreaterThanOrEqual(0);
    expect(b.points).toBeLessThanOrEqual(DAY_LIMIT);
  });
  it('names from the object prototype are ordinary names', () => {
    const b = newBrain();
    for (const id of ['constructor', 'toString', 'hasOwnProperty']) {
      expect(earnDeed(b, 1, id, 4, id)).toBe(4 + FIRST_TRY);
      rememberOrder(b, 1, 9, id);
    }
    expect(b.points).toBe(3 * (4 + FIRST_TRY));
    expect(habitOffers(b, content).every((o) => !o.learned)).toBe(true);
  });
  it('mean, silly and hidden things teach nothing; repairs are worth the most', () => {
    const d = (tags: string[], hidden = false) => deedPoints({ tags, hidden });
    expect([d(['social', 'mean']), d(['door']), d(['repair'], true), deedPoints(undefined)]).toEqual([0, 0, 0, 0]);
    expect(d(['repair'])).toBe(12);
    expect(d(['tv'])).toBe(4);
    expect(d(['social', 'knock'])).toBe(0);
  });
  it('the diary stays short and adds up what is the same', () => {
    const b = { ...newBrain(), spent: 5 };
    for (let i = 0; i < 40; i++) earn(b, 1 + i, `x${i}`, 1);
    expect(b.log).toHaveLength(MAX_LOG);
    earn(b, 50, 'y', 2); earn(b, 50, 'y', 3);
    expect(b.log.at(-1)).toEqual({ day: 50, what: 'y', points: 5 });
  });
});

describe('spending', () => {
  it('needs a full tank, takes exactly its size, makes the next one bigger, and is refused twice', () => {
    const b = newBrain();
    expect(learnHabit(b, content, 'freshen')).toMatch(/not full/);
    b.points = 130;
    expect(learnHabit(b, content, 'freshen')).toBe(true);
    expect([b.points, b.spent, tankSize(b), b.habits.length]).toEqual([30, 1, 200, 1]);
    b.points = 200;
    expect(learnHabit(b, content, 'freshen')).toMatch(/cannot learn/);
    expect(b.points).toBe(200);
  });
  it.each([null, 7, {}, '', '__proto__', 'own:home_cook', 'own:nothing'])('refuses %j and changes nothing', (id) => {
    const b = full();
    const was = JSON.stringify(b);
    expect(learnHabit(b, content, id)).not.toBe(true);
    expect(JSON.stringify(b)).toBe(was);
  });
  it('every ready habit has something to do in the real game, free of charge', () => {
    const o = habitOffers(newBrain(), content);
    expect(o.map((x) => x.id)).toEqual(['ahead', 'freshen', 'tidy', 'practise']);
    expect(o[0].ix, 'thinking ahead needs no object').toEqual([]);
    for (const x of o.slice(1)) { expect(x.ix.length).toBeGreaterThan(0); for (const id of x.ix) expect(content.interactions[id].cost ?? 0).toBe(0); }
    expect(o[1].ix[0]).toBe('home_shower');
  });
  it('what the player asked for on three days is offered, at the hours it was asked for; twice is not enough', () => {
    const b = full();
    rememberOrder(b, 1, 7, 'home_read'); rememberOrder(b, 1, 8, 'home_read'); rememberOrder(b, 2, 8, 'home_read');
    expect(habitOffers(b, content).some((o) => o.learned)).toBe(false);
    rememberOrder(b, 4, 7, 'home_read');
    const o = habitOffers(b, content)[0];
    expect([o.id, o.learned, o.from, o.to]).toEqual(['own:home_read', true, 6, 10]);
    expect(o.label).not.toMatch(/[{}]/);
  });
  it('an order forgotten for a week is forgotten; the memory never grows past its size', () => {
    const b = newBrain();
    rememberOrder(b, 1, 7, 'home_read');
    rememberOrder(b, 2 + ORDER_FORGET_DAYS, 7, 'home_paint');
    expect(Object.keys(b.orders)).toEqual(['home_paint']);
    for (let i = 0; i < 100; i++) rememberOrder(b, 10, 7, `i${i}`);
    expect(Object.keys(b.orders)).toHaveLength(MAX_ORDERS);
  });
  it('nothing that costs money, needs somebody else, or free will may not do can become a habit', () => {
    for (const id of Object.keys(content.interactions)) {
      const d = content.interactions[id];
      if (canBeHabit(content, id)) expect([d.targetKind, d.cost ?? 0, d.autonomous === false, d.hidden === true]).toEqual(['object', 0, false, false]);
    }
    expect(canBeHabit(content, 'constructor')).toBe(false);
  });
  it('a habit never cooks, pays, throws away food or limbs, reanimates or fights fires', () => {
    for (const id of ['home_cook', 'home_cookAtStove', 'home_payBills', 'home_payBillsOnline', 'home_throwAwayLimb', 'home_throwAwayFood', 'home_putAwayLeftovers', 'home_limbStitch', 'home_reanimate', 'home_fightFire', 'home_sellPainting', 'home_slamDoor']) {
      expect(content.interactions[id], id).toBeDefined();
      expect(canBeHabit(content, id), id).toBe(false);
    }
    expect(canBeHabit(content, 'home_read')).toBe(true);
  });
  it('every smallest deed is still worth something the second and third time on one day', () => {
    const worth = new Set(Object.values(content.interactions).map((d) => deedPoints(d)).filter((p) => p > 0));
    for (const p of worth) { const b = newBrain(); expect([1, 2, 3, 4].map(() => earnDeed(b, 1, 'x', p, 'x')), String(p)).toEqual([p + FIRST_TRY, p / 2, p / 4, 0]); }
  });
  it('labels lose their blanks', () => {
    expect([plainLabel('Chat with {target}'), plainLabel('Cook…'), plainLabel('{param:x}')]).toEqual(['Chat with someone', 'Cook', 'Something']);
  });
  it('a head start is spent like any other points and never comes back', () => {
    expect([0, 1, 2, 3, 4].map((spent) => mostPoints({ spent }))).toEqual([HEAD_START_MAX, 500, 300, 400, 500]);
  });
});

describe('the save check', () => {
  const world = (brain: unknown) => {
    const w = simModule.createNewWorld({ seed: 5, householdName: 'X', members: [{ firstName: 'A', lastName: 'B', traits: [], aspiration: null, appearance: undefined as never }], lotTemplate: 'empty', difficulty: 'normal' });
    const id = w.household.memberIds[0];
    const raw = JSON.parse(JSON.stringify(w)) as Record<string, unknown>;
    if (brain !== undefined) raw.brain = typeof brain === 'function' ? (brain as (id: string) => unknown)(id) : brain;
    const v = validateWorld(raw);
    if (!v.ok) throw new Error(v.errors.join('; '));
    return { world: v.world, id, issues: v.issues.filter((i) => /brain/.test(i.path)) };
  };
  it('no tank: no issue, and none is made up', () => {
    const v = world(undefined);
    expect([v.issues.length, 'brain' in v.world && v.world.brain !== undefined]).toEqual([0, false]);
  });
  it('an honest brain comes back exactly, with no issue', () => {
    const b = full({ day: 3, today: 20 });
    earnDeed(b, 4, 'home_read', 4, 'Read'); rememberOrder(b, 4, 9, 'home_read'); learnHabit(b, content, 'tidy');
    const v = world((id: string) => ({ version: 1, played: 4, tasks: ['daily:2026-12-30:d_cook'], agents: { [id]: b } }));
    expect(v.issues).toEqual([]);
    expect(v.world.brain!.agents[v.id]).toEqual(b);
  });
  it('a forged one is cut to what is possible', () => {
    const h = { id: 'tidy', ix: ['home_shower'], from: 1, to: 5, on: true, last: 0, done: 0 };
    const v = world((id: string) => ({ version: 1, played: -3, agents: { [id]: { ...newBrain(), spent: 2, points: 999999, today: -5, habits: [h, h, { ...h, id: 'b', from: 9, to: 3 }, ...Array(50).fill(h)], log: Array(500).fill({ day: 1, what: 'x', points: 1 }), extra: 'no' } } }));
    const b = v.world.brain!.agents[v.id];
    expect(b.points).toBe(mostPoints({ spent: 2 }));
    expect(b.habits).toHaveLength(1);
    expect(b.log).toHaveLength(MAX_LOG);
    expect(b).not.toHaveProperty('extra');
    expect(b.spent).toBeLessThanOrEqual(MAX_HABITS);
    expect(v.issues.length).toBeGreaterThan(0);
  });
  it('keeps only real task keys, each once, and not without end', () => {
    const v = world((id: string) => ({ version: 1, played: 1, tasks: ['daily:2026-12-30:a', 'daily:2026-12-30:a', 5, '<b>', 'daily::', ...Array.from({ length: 60 }, (_, i) => `weekly:w${i}:x`)], agents: { [id]: newBrain() } }));
    const t = v.world.brain!.tasks;
    expect(t.length).toBeLessThanOrEqual(24);
    expect(new Set(t).size).toBe(t.length);
    for (const k of t) expect(k).toMatch(/^(daily|weekly):[\w-]+:[\w-]+$/);
  });
  it.each([5, 'x', [], { version: 2, agents: {} }, null])('%j is dropped with a note', (x) => {
    const v = world(x);
    expect(v.world.brain).toBeUndefined();
    expect(v.issues.length).toBeGreaterThan(0);
  });
});
