/**
 * Wild animals and strays never come into a home; only an adopted pet lives inside (owner direction 2026-11-12).
 *  1. Wildlife (pure, render-side): with a building's room tiles known, no critter of any species is ever over a room
 *     tile at any height (the roof is hidden while playing), across seeds, day and night, every minute of a slot. Without the test the old paths
 *     do cross the house (control), so the check is not vacuous.
 *  2. Strays (real simulation, every lot template): over three game days, sampled every game hour, no stray stands
 *     on an indoor tile; a forced goal inside the house is refused at the wall.
 *  3. Walls and objects (real lots): no wild animal passes through or into a wall, a free-standing one included, or
 *     through an object; the same for strays; a stray that a room is built around is let out.
 *  4. Pets live inside, but are drawn along the route they walked, never straight through a wall, at every game speed.
 */
import { describe, expect, it } from 'vitest';
import { createNewWorld, createSimulation } from '../../../src/sim';
import type { EngineSimulation } from '../../../src/sim/engine/simulation';
import { ambientWildlife, crossesWall, touchesWall, WALL_CLEAR_Y, wildlifeLayout, type Critter } from '../../../src/sim/systems/wildlife';
import { TICK_MINUTES } from '../../../src/sim/types';
import { newBody, stepPet, stepStray } from '../../../src/sim/systems/pets/motion';
import { PetLayer } from '../../../src/render/pets/layer';
import { opts } from '../quests/helpers';

const HOUR = Math.round(60 / TICK_MINUTES);

describe('wildlife stays out of buildings', () => {
  const W = 30;
  const D = 30;
  // a house over the middle of the lot (tiles 8..21 x 6..19)
  const indoor = (x: number, z: number) => x >= 8 && x < 22 && z >= 6 && z < 20;
  const inside = (c: { pos: { x: number; y: number; z: number } }) => indoor(c.pos.x, c.pos.z);

  it('no critter is ever inside the house, across seeds, day and night', () => {
    let seen = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const routes = new Map<string, string | null>();
      for (let tick = 0; tick < 2 * 24 * HOUR; tick += 7) {
        for (const c of ambientWildlife(seed, 'home', tick, { width: W, depth: D, indoor, routes })) {
          seen++;
          expect(inside(c), `${c.id} at ${JSON.stringify(c.pos)} tick ${tick}`).toBe(false);
        }
      }
    }
    expect(seen).toBeGreaterThan(1000); // critters still appear: the rule re-routes them, it does not empty the lot
  });

  it('control: without the indoor test the same critters do cross the house', () => {
    let crossings = 0;
    for (let seed = 1; seed <= 40; seed++) {
      for (let tick = 0; tick < 2 * 24 * HOUR; tick += 7) {
        for (const c of ambientWildlife(seed, 'home', tick, { width: W, depth: D })) if (inside(c)) crossings++;
      }
    }
    expect(crossings).toBeGreaterThan(0);
  });

  it('a throwing indoor test counts as inside (never draw a critter where it might be in a home)', () => {
    const boom = () => {
      throw new Error('no spatial');
    };
    expect(ambientWildlife(3, 'home', 600, { width: W, depth: D, indoor: boom })).toEqual([]);
  });
});

describe('strays stay out of buildings (real simulation)', () => {
  function sim(template: 'starter' | 'derelict' | 'empty', seed: number): EngineSimulation {
    const o = { ...opts(seed, 2), lotTemplate: template };
    return createSimulation(createNewWorld(o as never)) as EngineSimulation;
  }
  const strayIndoors = (s: EngineSimulation) =>
    (s.state.pets?.strays ?? []).filter((a) => {
      const x = Math.floor(a.pos.x);
      const z = Math.floor(a.pos.z);
      return s.spatial.inBounds(x, z) && s.spatial.isIndoor(x, z);
    });

  for (const template of ['starter', 'derelict', 'empty'] as const) {
    it(`${template}: three game days, no stray ever indoors`, () => {
      for (const seed of [11, 47]) {
        const s = sim(template, seed);
        for (let h = 0; h < 72; h++) {
          for (let t = 0; t < HOUR; t++) s.step();
          expect(strayIndoors(s).map((a) => `${a.id}@${a.pos.x},${a.pos.z}`), `${template} seed ${seed} hour ${h}`).toEqual([]);
        }
      }
    }, 240_000);
  }

  it('a stray fleeing straight at the house stops at the wall', () => {
    const s = sim('starter', 5);
    const stray = s.state.pets?.strays?.[0];
    expect(stray).toBeDefined();
    // the first indoor tile of the lot
    let target: { x: number; z: number } | null = null;
    for (let z = 0; z < s.state.lot.depth && !target; z++) for (let x = 0; x < s.state.lot.width && !target; x++) if (s.spatial.isIndoor(x, z)) target = { x: x + 0.5, z: z + 0.5 };
    expect(target).not.toBeNull();
    // a chased stray keeps its flee goal (the wander does not replace it): aim the flight straight at the house
    stray!.goal = target;
    stray!.anim = 'flee';
    stray!.busyUntil = s.state.tick + 4 * HOUR;
    for (let t = 0; t < 4 * HOUR; t++) {
      s.step();
      expect(strayIndoors(s), `tick ${t}`).toEqual([]);
    }
  });
});

const TEMPLATES = ['starter', 'derelict', 'empty'] as const;
const world = (template: string, seed: number) => createSimulation(createNewWorld({ ...opts(seed, 2), lotTemplate: template } as never)) as EngineSimulation;

describe('wild animals and walls (real lots)', () => {
  /** Every way an animal breaks the rule over two game days, one sample per tick. */
  function faults(s: EngineSimulation, seed: number, layout: ReturnType<typeof wildlifeLayout>) {
    const walls = s.state.lot.walls;
    const out = { seen: 0, overHouse: 0, throughWall: 0, inWall: 0, inObject: 0 };
    let last = new Map<string, Critter>();
    for (let tick = 0; tick < 2 * 24 * HOUR; tick++) {
      const now = new Map<string, Critter>();
      for (const c of ambientWildlife(seed, 'home', tick, layout)) {
        now.set(c.id, c);
        out.seen++;
        const tx = Math.floor(c.pos.x);
        const tz = Math.floor(c.pos.z);
        if (s.spatial.isIndoor(tx, tz)) out.overHouse++;
        if (c.pos.y >= WALL_CLEAR_Y) continue;
        if (touchesWall(walls, c.pos.x, c.pos.z)) out.inWall++;
        if (s.spatial.inBounds(tx, tz) && !s.spatial.isWalkable(tx, tz)) out.inObject++;
        const p = last.get(c.id);
        // a run that starts over at its first tree is a new run, not a step
        if (p && Math.hypot(p.pos.x - c.pos.x, p.pos.z - c.pos.z) < 3 && crossesWall(walls, p.pos, c.pos)) out.throughWall++;
      }
      last = now;
    }
    return out;
  }

  for (const template of TEMPLATES) {
    it(`${template}: never over the house, into or through a wall, or through an object`, () => {
      for (const seed of [11, 47]) {
        const s = world(template, seed);
        const f = faults(s, seed, wildlifeLayout(s.state.lot, s.spatial));
        expect(f, `seed ${seed}`).toMatchObject({ overHouse: 0, throughWall: 0, inWall: 0, inObject: 0 });
        expect(f.seen).toBeGreaterThan(5000); // still a lively yard
      }
    }, 120_000);
  }

  it('control: the old rule (finished rooms only) does let them through walls and objects', () => {
    const s = world('derelict', 11);
    const old = { width: s.state.lot.width, depth: s.state.lot.depth, indoor: (x: number, z: number) => s.spatial.roomAt(Math.floor(x), Math.floor(z)) > 0, routes: new Map() };
    const f = faults(s, 11, old);
    expect(f.throughWall).toBeGreaterThan(0);
    expect(f.inWall).toBeGreaterThan(0);
    expect(f.inObject).toBeGreaterThan(0);
  });

  it('remembered routes give exactly the same animals as working them out each time', () => {
    const s = world('starter', 5);
    const kept = wildlifeLayout(s.state.lot, s.spatial);
    for (let tick = 0; tick < 24 * HOUR; tick += 97) {
      expect(ambientWildlife(5, 'home', tick, kept)).toEqual(ambientWildlife(5, 'home', tick, wildlifeLayout(s.state.lot, s.spatial)));
    }
  });
});

describe('strays and walls', () => {
  it('a stray does not run through a free-standing wall, but can walk away from one built beside it', () => {
    const s = world('empty', 5);
    const stray = s.state.pets!.strays[0];
    const ctx = { state: s.state, spatial: s.spatial } as never;
    const wall = { paint: ['plain', 'plain'], openingId: null };
    for (let z = 0; z < s.state.lot.depth; z++) s.state.lot.walls[`v:15:${z}`] = wall as never;
    const run = (from: number, to: number) => {
      stray.pos = { x: from, z: 10.5 };
      stray.goal = { x: to, z: 10.5 };
      stray.anim = 'flee';
      stray.busyUntil = s.state.tick + 100;
      for (let i = 0; i < 40; i++) stepStray(ctx, stray);
      return stray.pos.x;
    };
    expect(run(12, 18)).toBeLessThan(15);
    expect(run(14.9, 18)).toBeLessThan(15); // already touching it
    expect(run(14.9, 11)).toBeCloseTo(11);
  });

  it('a stray that ends up inside a home is let out at once', () => {
    const s = world('starter', 5);
    const stray = s.state.pets!.strays[0];
    const { width, depth } = s.state.lot;
    const tile = Array.from({ length: width * depth }, (_, i) => ({ x: i % width, z: Math.floor(i / width) })).find((t) => s.spatial.isIndoor(t.x, t.z))!;
    stray.pos = { x: tile.x + 0.5, z: tile.z + 0.5 };
    stepStray({ state: s.state, spatial: s.spatial } as never, stray);
    expect(s.spatial.isIndoor(Math.floor(stray.pos.x), Math.floor(stray.pos.z))).toBe(false);
  });
});

describe('household pets are drawn on the route they walk', () => {
  it('rounds the end of a wall when the drawing is behind, instead of cutting through it', () => {
    const at = { x: 0, z: 0 };
    const rig = { species: 'dog', variant: 'normal', root: {}, setPose: (x: number, _y: number, z: number) => Object.assign(at, { x, z }), play() {}, update() {}, dispose() {} };
    const layer = new PetLayer({ create: () => rig } as never);
    layer.group.add = () => layer.group;
    const show = (x: number, z: number, dt: number) => layer.sync({ pets: { pets: [{ id: 'p', species: 'dog', pos: { x, z }, facing: 0, anim: 'walk' }], strays: [] } }, dt);
    const wall = { 'v:1:0': true }; // x = 1, from z = 0 to z = 1
    show(0.5, 0.5, 0.016);
    for (const [x, z] of [[0.5, 0.8], [0.5, 1.1], [0.8, 1.1], [1.1, 1.1], [1.2, 1.1]]) show(x, z, 0.001); // the drawing hardly moves
    let through = 0;
    let prev = { ...at };
    for (let i = 0; i < 120; i++) {
      show(1.2, 1.1, 0.016);
      if (crossesWall(wall, prev, at)) through++;
      prev = { ...at };
    }
    expect(through).toBe(0);
    expect(at.x).toBeCloseTo(1.2, 2);
    expect(at.z).toBeCloseTo(1.1, 2);
  });

  for (const [name, ticksPerSec] of [['normal', 4], ['fast', 12], ['faster', 32], ['fastest', 120]] as const) {
    it(`${name} speed: never drawn through a wall`, () => {
      const s = world('starter', 11);
      const walls = Object.fromEntries(Object.entries(s.state.lot.walls).filter(([, w]) => !w.openingId || !/door/i.test(s.state.objects[w.openingId]?.defId ?? '')));
      const ctx = { state: { ...s.state, tick: 1600 }, spatial: s.spatial } as never as { state: { tick: number } };
      const at = { x: 0, z: 0 };
      const rig = { species: 'dog', variant: 'normal', root: {}, setPose: (x: number, _y: number, z: number) => Object.assign(at, { x, z }), play() {}, update() {}, dispose() {} };
      let moved = 0;
      const through: string[] = [];
      for (const id of ['p1', 'p2', 'p3', 'p4']) {
        ctx.state.tick = 1600;
        const layer = new PetLayer({ create: () => rig } as never);
        layer.group.add = () => layer.group;
        const c = s.spatial.nearestWalkable({ x: 15, z: 15 }, 9)!;
        const pet = { id, species: 'dog', ...newBody(ctx as never, id, { x: c.x + 0.5, z: c.z + 0.5 }), guardUntil: 0 };
        let due = 0;
        let prev: { x: number; z: number } | null = null;
        for (let f = 0; f < (5760 / ticksPerSec) * 60; f++) {
          for (due += ticksPerSec / 60; due >= 1; due--) {
            ctx.state.tick++;
            stepPet(ctx as never, pet as never);
          }
          layer.sync({ pets: { pets: [pet], strays: [] } }, 1 / 60);
          if (prev) {
            moved += Math.hypot(at.x - prev.x, at.z - prev.z);
            if (crossesWall(walls, prev, at)) through.push(`${id} frame ${f}: ${JSON.stringify(prev)} to ${JSON.stringify(at)}`);
          }
          prev = { ...at };
        }
        expect(Math.hypot(at.x - pet.pos.x, at.z - pet.pos.z)).toBeLessThan(4); // and it keeps up, even at 36 tiles a second
      }
      expect(through).toEqual([]);
      expect(moved).toBeGreaterThan(50);
    }, 60_000);
  }
});
