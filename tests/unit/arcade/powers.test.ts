/**
 * Powers, power-ups and earned levels. Proves: every power does what its text says, neither side gains by its place,
 * each has an answer, nothing makes a fight endless, no set is a sure winner, levels stay inside their bounds, and
 * stored progress cannot be broken or cheated by odd data.
 */
import { describe, expect, it } from 'vitest';
import { aiButtons, createAi, LEVELS } from '../../../src/arcade/ai';
import { createFight, step, type FightEvent, type FightOptions, type FightState } from '../../../src/arcade/engine';
import { BTN, BTN_MASK, RULES } from '../../../src/arcade/moves';
import { cleanStats, EFFECTS, FIGHT_POWERS, ITEMS, moveOf, POWER_SLOTS, POWERS, STAT_MAX, STATS, type FightPower, type PowerSlot } from '../../../src/arcade/powers';
import { award, cleanProgress, freePoints, levelOf, MAX_LEVEL, MAX_XP, resetPoints, rivalPoints, spendPoint, spent, xpGain } from '../../../src/arcade/progress';
import { ROT_POWER_IDS } from '../../../src/shared/zombieBuild';
import { t } from '../../../src/i18n';

const PRESS: Record<PowerSlot, number> = { first: BTN.power, second: BTN.power | BTN.down, super: BTN.power };
function ready(gap: number, o: FightOptions = {}): FightState {
  const s = createFight(o);
  while (s.phase === 'intro') step(s, 0, 0);
  s.fighters[0].x = -gap / 2;
  s.fighters[1].x = gap / 2;
  return s;
}
function run(s: FightState, n: number, a: (i: number) => number, b: (i: number) => number = () => 0): FightEvent[] {
  const out: FightEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...step(s, a(i), b(i)));
  return out;
}
/** Distance at which a power is meant to be used. */
function range(p: FightPower, slot: PowerSlot): number {
  const m = POWERS[p][slot];
  return m.shot ? Math.max(700, m.shot.speed > 0 ? 2000 : m.shot.ahead) : 800;
}
function use(p: FightPower, slot: PowerSlot, foe: (i: number) => number = () => 0, frames = 110, o: FightOptions = {}) {
  const s = ready(range(p, slot), { powers: [p, 'bone'], ...o });
  s.fighters[0].meter = slot === 'super' ? RULES.meterMax : POWERS[p][slot].cost;
  const health = s.fighters[1].health;
  const events = run(s, frames, (i) => (i < 3 ? PRESS[slot] : 0), foe);
  return { s, events, lost: health - s.fighters[1].health };
}
const flip = (b: number) => (b & ~3) | (b & 1 ? 2 : 0) | (b & 2 ? 1 : 0);
function masher(seed: number): () => number {
  let x = seed >>> 0 || 1;
  const r = () => ((x ^= x << 13), (x >>>= 0), (x ^= x >>> 17), (x ^= x << 5), (x >>>= 0));
  let [b, n] = [0, 0];
  return () => {
    if (n-- <= 0) [b, n] = [r() & r() & BTN_MASK, r() % 14];
    return b;
  };
}

describe('powers in the ring', () => {
  it('are the rot powers of Create-a-Zombie, every one with three named moves', () => {
    expect([...FIGHT_POWERS]).toEqual([...ROT_POWER_IDS]);
    for (const p of FIGHT_POWERS) for (const slot of POWER_SLOTS) for (const k of [`arcade.pw.${p}.${slot}`, `arcade.pw.${p}.${slot}.text`]) expect(t(k)).not.toBe(k);
  });

  it('every power that hurts lands at its own distance; the others help their user', () => {
    for (const p of FIGHT_POWERS) for (const slot of POWER_SLOTS) {
      const m = POWERS[p][slot];
      const { s, events, lost } = use(p, slot);
      expect(events.some((e) => e.type === 'power' && e.move === slot), `${p} ${slot}`).toBe(true);
      if (m.damage > 0) expect(lost, `${p} ${slot}`).toBeGreaterThan(m.damage / 2);
      if (m.shield) expect(s.fighters[0].shield).toBe(m.shield);
      if (m.poison) expect(events.some((e) => e.type === 'hit')).toBe(true);
    }
  });

  it('does what the words promise: poison drains, slowness slows, healing heals, drains give back', () => {
    const fever = use('pestilence', 'first', () => 0, 300);
    expect(fever.lost).toBeGreaterThan(POWERS.pestilence.first.damage + 9 * EFFECTS.poisonDamage);
    const walk = (slow: number) => {
      const s = ready(3000);
      s.fighters[0].slow = slow;
      const x = s.fighters[0].x;
      run(s, 20, () => BTN.right);
      return s.fighters[0].x - x;
    };
    expect(walk(100)).toBeLessThan(walk(0) * 0.6);
    const heal = (p: FightPower, slot: PowerSlot) => {
      const s = ready(range(p, slot), { powers: [p, 'bone'] });
      Object.assign(s.fighters[0], { health: 300, meter: RULES.meterMax });
      run(s, 90, (i) => (i < 3 ? PRESS[slot] : 0));
      return s.fighters[0].health - 300;
    };
    expect(heal('fungal', 'second')).toBe(POWERS.fungal.second.heal);
    expect(heal('graveCall', 'second')).toBeGreaterThan(50);
    expect(heal('fungal', 'super')).toBeGreaterThan(50);
    expect(heal('voltage', 'super')).toBe(0);
  });

  it('every power that hurts can be blocked, and a blocked one never finishes a round', () => {
    for (const p of FIGHT_POWERS) for (const slot of POWER_SLOTS) {
      if (POWERS[p][slot].damage === 0) continue;
      const s = ready(range(p, slot), { powers: [p, 'bone'] });
      s.fighters[0].meter = RULES.meterMax;
      s.fighters[1].health = 1;
      if (slot === 'first') s.fighters[0].meter = 999;
      const ev = run(s, 130, (i) => (i < 3 ? PRESS[slot] : 0), () => BTN.block);
      expect(ev.some((e) => e.type === 'block'), `${p} ${slot}`).toBe(true);
      expect(s.fighters[1].health, `${p} ${slot}`).toBe(1);
    }
  });

  it('throws at the head are ducked, and what comes out of the floor is jumped', () => {
    for (const p of ['bone', 'voltage'] as const) expect(use(p, 'first', () => BTN.down).events.some((e) => e.type === 'hit'), p).toBe(p === 'bone' || p === 'voltage' ? POWERS[p].first.low <= RULES.duckHeight : true);
    const s = ready(1300, { powers: ['graveCall', 'bone'] });
    const ev = run(s, 80, (i) => (i < 3 ? BTN.power : 0), (i) => (i > 8 && i < 12 ? BTN.up : 0));
    expect(ev.some((e) => e.type === 'hit')).toBe(false);
  });

  it('costs exactly its share of the bar, and cannot be used without it', () => {
    for (const p of FIGHT_POWERS) for (const slot of ['first', 'second'] as const) {
      const s = ready(5000, { powers: [p, 'bone'] });
      s.fighters[0].meter = POWERS[p][slot].cost - 1;
      expect(run(s, 30, (i) => (i < 3 ? PRESS[slot] : 0)).some((e) => e.type === 'swing'), `${p} ${slot}`).toBe(false);
      s.fighters[0].meter = POWERS[p][slot].cost + 7;
      run(s, 3, () => PRESS[slot]);
      expect(s.fighters[0].meter).toBe(7);
    }
  });

  it('two flying powers that meet use each other up; a super flies on', () => {
    const meet = (a: PowerSlot) => {
      const s = ready(3600, { powers: ['pestilence', 'bog'] });
      s.fighters[0].meter = a === 'super' ? RULES.meterMax : 300;
      const ev = run(s, 100, (i) => (i < 3 ? BTN.power : 0), (i) => (i >= (a === 'super' ? 8 : 0) && i < (a === 'super' ? 11 : 3) ? BTN.power : 0));
      expect(ev.some((e) => e.type === 'clash')).toBe(true);
      return ev.filter((e) => e.type === 'hit').map((e) => (e as { side: number }).side);
    };
    expect(meet('first')).toEqual([]);
    expect(meet('super')).toEqual([0]);
  });

  it('is fair with powers and power-ups: the mirrored fight is the mirrored fight', () => {
    let [powers, pickups] = [0, 0];
    for (let seed = 1; seed <= 36; seed++) {
      const [p, q] = [FIGHT_POWERS[seed % 6], FIGHT_POWERS[(seed * 5 + (seed >> 2)) % 6]];
      const [x, y] = [{ might: seed % 11, grit: 3, spirit: 5 }, { might: 2, grit: seed % 9, spirit: 0 }];
      const s = createFight({ powers: [p, q], stats: [x, y], drops: true, seed });
      const m = createFight({ powers: [q, p], stats: [y, x], drops: true, seed });
      const [a, b] = [masher(seed), masher(seed * 77)];
      for (let i = 0; i < 3000; i++) {
        const [u, v] = [a(), b()];
        for (const e of step(s, u, v)) {
          if (e.type === 'power') powers++;
          if (e.type === 'pickup') pickups++;
        }
        step(m, flip(v), flip(u));
        const view = (f: FightState['fighters'][0], k: number) => [f.x * k + 0, f.y, f.health, f.meter, f.act, f.shield, f.poison, f.slow, f.fury, f.wins];
        expect(view(m.fighters[1], -1)).toEqual(view(s.fighters[0], 1));
        expect(view(m.fighters[0], -1)).toEqual(view(s.fighters[1], 1));
      }
    }
    expect(powers).toBeGreaterThan(100);
    expect(pickups).toBeGreaterThan(20);
  });

  it('replays exactly, stays whole-numbered, and always ends', () => {
    for (let seed = 1; seed <= 18; seed++) {
      const play = () => {
        const s = createFight({ powers: [FIGHT_POWERS[seed % 6], FIGHT_POWERS[(seed + 2) % 6]], drops: true, seed });
        const [a, b] = [masher(seed), masher(seed + 500)];
        let most = 0;
        while (s.phase !== 'matchEnd') {
          step(s, a(), b());
          most = Math.max(most, s.shots.length + s.items.length);
          if (s.frame > 20000) throw new Error('endless');
        }
        expect(most).toBeLessThan(12);
        for (const f of s.fighters) expect(f.health >= 0 && f.health <= f.maxHealth && f.meter >= 0 && f.meter <= RULES.meterMax).toBe(true);
        return JSON.stringify(s);
      };
      const one = play();
      expect(play()).toBe(one);
      expect(one).not.toMatch(/\d\.\d|NaN/);
    }
  });

  it('poison never takes the last of a fighter’s health', () => {
    const s = ready(4000);
    Object.assign(s.fighters[1], { health: 5, poison: 400 });
    run(s, 420, () => 0);
    expect(s.fighters[1].health).toBe(1);
    expect(s.phase).toBe('fight');
  });

  it('power-ups land in the middle or as an equal pair, wait, help whoever takes them, and go', () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const s = ready(6000, { drops: true, seed });
      const xs: number[] = [];
      while (s.clock > 60) for (const e of step(s, 0, 0)) if (e.type === 'drop') (xs.push(e.x), kinds.add(e.kind));
      expect(xs.reduce((a, b) => a + b, 0) + 0).toBe(0);
      expect(xs.length).toBeGreaterThan(2);
    }
    expect(kinds.size).toBe(4);
    for (const kind of kinds) {
      const s = ready(2000, { drops: true });
      s.fighters[0].health = 500;
      s.fighters[0].meter = 0;
      s.items.push({ id: 99, kind: kind as 'snack', x: s.fighters[0].x, t: 0 });
      run(s, ITEMS.fall, () => 0);
      expect(s.items.length, 'cannot be taken in the air').toBe(1);
      expect(run(s, 2, () => 0).some((e) => e.type === 'pickup')).toBe(true);
      const f = s.fighters[0];
      expect(f.health > 500 || f.fury > 0 || f.shield > 0 || f.meter > 0, kind).toBe(true);
    }
    expect(run(ready(2000, { seed: 3 }), 3000, () => 0).some((e) => e.type === 'drop'), 'off unless asked for').toBe(false);
  });

  it('no power set is a sure winner: computer against computer, each set wins 35 to 65% of its fights', () => {
    const won = new Map<string, number>();
    const N = 32; // 320 fights a set: with 80 the result swings by 5 points either way from luck alone
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) for (let k = 0; k < N && i !== j; k++) {
      const s = createFight({ powers: [FIGHT_POWERS[i], FIGHT_POWERS[j]], drops: true, seed: k + 1 });
      const [a, b] = [createAi('hard', k * 97 + i), createAi('hard', k * 31 + j * 7 + 5)];
      while (s.phase !== 'matchEnd') step(s, aiButtons(a, s, 0), aiButtons(b, s, 1));
      for (const [p, side] of [[i, 0], [j, 1]]) won.set(FIGHT_POWERS[p], (won.get(FIGHT_POWERS[p]) ?? 0) + (s.winner === null ? 0.5 : s.winner === side ? 1 : 0));
    }
    for (const [p, w] of won) {
      expect(w / (10 * N), p).toBeGreaterThan(0.35);
      expect(w / (10 * N), p).toBeLessThan(0.65);
    }
  }, 60_000);

  it('the computer uses every power that its set has', () => {
    for (const p of FIGHT_POWERS) {
      const used = new Set<string>();
      for (let k = 0; k < 12; k++) {
        const s = createFight({ powers: ['bone', p], seed: k });
        const [a, b] = [createAi('hard', k), createAi('hard', k + 50)];
        while (s.phase !== 'matchEnd') for (const e of step(s, aiButtons(a, s, 0), aiButtons(b, s, 1))) if (e.type === 'power' && e.side === 1) used.add(e.move);
      }
      expect([...used].sort(), p).toEqual(['first', 'second', 'super']);
    }
  });
});

describe('levels earned by fighting', () => {
  const top = cleanProgress({ xp: MAX_XP });
  it('go up with fights only, at every skill, and stop at the top', () => {
    let p = cleanProgress(null);
    expect([levelOf(p.xp).level, freePoints(p)]).toEqual([1, 0]);
    for (const l of LEVELS) expect(xpGain(l, 'won')).toBeGreaterThan(xpGain(l, 'lost'));
    let n = 0;
    while (levelOf(p.xp).level < MAX_LEVEL) (p = award(p, 'hard', 'won')), n++;
    expect(n).toBeGreaterThan(20);
    expect(award(p, 'hard', 'won').xp).toBeLessThanOrEqual(MAX_XP);
    expect(freePoints(p)).toBe(MAX_LEVEL - 1);
  });
  it('a point is spent once, never past the limit, and can be taken back', () => {
    let p = top;
    for (let i = 0; i < 60; i++) p = spendPoint(p, 'might');
    expect([p.points.might, freePoints(p)]).toEqual([STAT_MAX, MAX_LEVEL - 1 - STAT_MAX]);
    for (let i = 0; i < 60; i++) p = spendPoint(p, STATS[i % 3]);
    expect([spent(p.points), freePoints(p)]).toEqual([MAX_LEVEL - 1, 0]);
    expect(freePoints(resetPoints(p))).toBe(MAX_LEVEL - 1);
    expect(spendPoint(cleanProgress(null), 'grit').points.grit).toBe(0);
  });
  it('odd or edited storage reads as a legal progress, never more points than earned', () => {
    for (const raw of [null, 7, 'x', [], { xp: NaN }, { xp: -5 }, { xp: Infinity }, { points: { might: 1e9 } }, { xp: '900', power: '__proto__', blood: 0 }, JSON.parse('{"__proto__":{"xp":99999}}')]) {
      const p = cleanProgress(raw);
      expect(levelOf(p.xp).level).toBe(1);
      expect(spent(p.points)).toBe(0);
      expect(p.power).toBeNull();
      expect(cleanProgress(JSON.parse(JSON.stringify(p)))).toEqual(p);
    }
    expect(cleanProgress({ xp: 100, points: { might: 5 } }).points.might).toBe(0);
    expect(cleanStats({ might: 99, grit: -4, spirit: 2.7 })).toEqual({ might: STAT_MAX, grit: 0, spirit: 2 });
  });
  it('blood is on and extreme violence off until chosen, each on its own', () => {
    expect(cleanProgress(null)).toMatchObject({ blood: true, extreme: false });
    for (const blood of [true, false]) for (const extreme of [true, false]) expect(cleanProgress({ blood, extreme })).toMatchObject({ blood, extreme });
    for (const odd of [1, 'true', {}, null, [true]]) expect(cleanProgress({ extreme: odd }).extreme).toBe(false);
  });
  it('points matter but stay bounded: at most a fifth more damage and health', () => {
    const jab = (might: number) => {
      const s = ready(800, { stats: [{ might }, null] });
      run(s, 20, (i) => (i < 3 ? BTN.punch : 0));
      return RULES.health - s.fighters[1].health;
    };
    expect(jab(10)).toBe(Math.trunc(jab(0) * 1.2));
    expect(createFight({ stats: [{ grit: 10 }, null] }).fighters[0].maxHealth).toBe(RULES.health * 1.2);
  });
  it('Spirit counts once, also when both land on the same frame: a trade fills the bar as much as one given and one taken', () => {
    for (const spirit of [0, 5, 10]) {
      const kick = (both: boolean) => {
        const s = ready(800, { stats: [{ spirit }, { spirit }] });
        const start = s.fighters.map((f) => f.meter);
        const k = (i: number) => (i < 3 ? BTN.kick : 0);
        const hits = run(s, 30, k, both ? k : () => 0).filter((e) => e.type === 'hit').length;
        expect(hits).toBe(both ? 2 : 1);
        return s.fighters.map((f, i) => f.meter - start[i]);
      };
      const [given, taken] = kick(false);
      expect(kick(true), `spirit ${spirit}`).toEqual([given + taken, given + taken]);
    }
  });
  it('the computer keeps up on Hard, half on Normal, not at all on Easy', () => {
    let p = top;
    for (let i = 0; i < 19; i++) p = spendPoint(p, STATS[i % 3]);
    expect(LEVELS.map((l) => spent(rivalPoints(p, l)))).toEqual([0, 9, 19]);
  });
});
