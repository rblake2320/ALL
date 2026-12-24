/**
 * Arcade Fight rules (docs/ARCADE_FIGHT.md). Proves: the same buttons give the same fight, neither side has an
 * advantage, junk input is harmless, no combo runs forever and every match ends, and hit / throw / block beat each
 * other the way the help says.
 */
import { describe, expect, it } from 'vitest';
import { airborne, cleanButtons, createFight, scaledDamage, step, type FightEvent, type FightState } from '../../../src/arcade/engine';
import { BTN, BTN_MASK, MOVES, MOVE_IDS, RULES } from '../../../src/arcade/moves';

function rng(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>>= 0);
  };
}
/** Buttons held for a few frames at a time, like a hand would. */
function masher(seed: number): () => number {
  const r = rng(seed);
  let b = 0;
  let n = 0;
  return () => {
    if (n-- <= 0) {
      b = r() & r() & BTN_MASK;
      n = r() % 14;
    }
    return b;
  };
}
/** A fight past the bell, fighters `gap` apart. */
function ready(gap = 800): FightState {
  const s = createFight();
  while (s.phase === 'intro') step(s, 0, 0);
  s.fighters[0].x = -gap / 2;
  s.fighters[1].x = gap / 2;
  return s;
}
function run(s: FightState, frames: number, a: number | ((i: number) => number), b: number | ((i: number) => number)): FightEvent[] {
  const out: FightEvent[] = [];
  for (let i = 0; i < frames; i++) out.push(...step(s, typeof a === 'function' ? a(i) : a, typeof b === 'function' ? b(i) : b));
  return out;
}
const tap = (btn: number, hold = 3) => (i: number) => (i < hold ? btn : 0);

describe('arcade engine', () => {
  it('replays exactly: same buttons, same fight, every number an integer', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const play = () => {
        const s = createFight();
        const [a, b] = [masher(seed), masher(seed + 999)];
        const log: FightEvent[] = [];
        for (let i = 0; i < 4000; i++) log.push(...step(s, a(), b()));
        return JSON.stringify([s, log]);
      };
      const one = play();
      expect(play()).toBe(one);
      expect(one).not.toMatch(/\d\.\d|null,"y"|NaN/);
    }
  });

  it('control: one different press changes the fight (the replay check can fail)', () => {
    const end = (extra: number) => {
      const s = ready();
      run(s, 40, tap(BTN.punch | extra), 0);
      return JSON.stringify(s);
    };
    expect(end(BTN.heavy)).not.toBe(end(0));
  });

  it('is fair: swapping the fighters and mirroring the buttons gives the mirrored fight', () => {
    const flip = (b: number) => (b & ~3) | (b & 1 ? 2 : 0) | (b & 2 ? 1 : 0);
    let hits = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = createFight();
      const m = createFight();
      const [a, b] = [masher(seed), masher(seed * 77)];
      for (let i = 0; i < 2500; i++) {
        const [x, y] = [a(), b()];
        hits += step(s, x, y).filter((e) => e.type === 'hit').length;
        step(m, flip(y), flip(x));
        const [p, q] = s.fighters;
        const [q2, p2] = m.fighters;
        expect([p2.x, p2.y, p2.health, p2.meter, p2.act, p2.wins]).toEqual([p.x === 0 ? p2.x : -p.x, p.y, p.health, p.meter, p.act, p.wins]);
        expect([q2.x, q2.y, q2.health, q2.meter, q2.act, q2.wins]).toEqual([q.x === 0 ? q2.x : -q.x, q.y, q.health, q.meter, q.act, q.wins]);
      }
    }
    expect(hits).toBeGreaterThan(200);
  });

  it('survives junk buttons and keeps every value in range', () => {
    const junk = [NaN, Infinity, -1, 1.5, 2 ** 40, '16', null, undefined, {}, [], () => 1, BTN_MASK, 0x7fffffff];
    for (const j of [NaN, -1, 1.5, '16', null, undefined, {}]) expect(cleanButtons(j)).toBe(0);
    expect(cleanButtons(BTN.left | BTN.right)).toBe(0);
    expect(cleanButtons(BTN.up | BTN.down | BTN.punch)).toBe(BTN.punch);
    const r = rng(5);
    const s = createFight();
    for (let i = 0; i < 20_000 && s.phase !== 'matchEnd'; i++) {
      step(s, junk[r() % junk.length], junk[r() % junk.length]);
      for (const f of s.fighters) {
        expect(Math.abs(f.x)).toBeLessThanOrEqual(RULES.wall);
        expect(f.y).toBeGreaterThanOrEqual(0);
        expect(f.health).toBeGreaterThanOrEqual(0);
        expect(f.health).toBeLessThanOrEqual(RULES.health);
        expect(f.meter).toBeLessThanOrEqual(RULES.meterMax);
      }
    }
  });

  it('every match ends, played or not', () => {
    const longest = 3 * (RULES.introFrames + RULES.roundFrames * 2 + RULES.roundEndFrames);
    for (let seed = 0; seed < 25; seed++) {
      const s = createFight();
      const [a, b] = seed === 0 ? [() => 0, () => 0] : [masher(seed), masher(seed + 50)];
      let n = 0;
      while (s.phase !== 'matchEnd' && n < longest) {
        step(s, a(), b());
        n++;
      }
      expect(s.phase).toBe('matchEnd');
      expect(s.round).toBeLessThanOrEqual(3);
      if (seed === 0) expect(s.winner).toBeNull(); // nobody moved: a draw, not a win for one side
    }
  });

  it('no combo lasts: a defender who only ever holds block always gets out, whatever the attacker does', () => {
    let longest = 0;
    let most = 0;
    for (const gap of [660, 800, 950]) {
      for (const corner of [false, true]) {
        for (let seed = 1; seed <= 150; seed++) {
          const s = ready(gap);
          if (corner) {
            s.fighters[1].x = RULES.wall;
            s.fighters[0].x = RULES.wall - gap;
          }
          s.fighters[0].meter = RULES.meterMax;
          // the first hit lands on an open defender; from then on they block as soon as the rules let them
          const r = rng(seed);
          const keys = [BTN.punch, BTN.kick, BTN.heavy, BTN.power, BTN.down | BTN.kick, BTN.down | BTN.heavy, BTN.punch, BTN.punch];
          let hold = keys[r() % keys.length];
          let left = 3;
          let started = false;
          for (let i = 0; i < 400; i++) {
            if (left-- <= 0) {
              hold = hold === 0 ? keys[r() % keys.length] : 0;
              left = hold === 0 ? 1 + (r() % 4) : 2 + (r() % 3);
            }
            const ev = step(s, hold, started ? BTN.block : 0);
            for (const e of ev) {
              if (e.type !== 'hit' || e.side !== 0) continue;
              started = true;
              longest = Math.max(longest, e.combo);
              most = Math.max(most, s.fighters[1].comboDamage);
            }
          }
        }
      }
    }
    expect(longest).toBeGreaterThanOrEqual(4); // combos exist
    expect(longest).toBeLessThanOrEqual(RULES.comboCap);
    expect(most).toBeLessThan(RULES.health * 0.6); // and none of them is a whole round
  });

  it('a chain only climbs: no move can be cut short by itself or a weaker one', () => {
    const s = ready(700);
    const seen: string[] = [];
    // punch as fast as the engine reads it
    for (let i = 0; i < 60; i++) for (const e of step(s, i % 2 ? BTN.punch : 0, 0)) if (e.type === 'hit') seen.push(e.move);
    expect(seen.slice(0, 3)).toEqual(['jab', 'cross', 'hook']);
    expect(seen[3] ?? 'jab').toBe('jab');
    // a kick that landed is not cut short by a punch, but is by a heavy
    for (const [next, chains] of [[BTN.punch, false], [BTN.kick, false], [BTN.heavy, true]] as const) {
      const k = ready(700);
      while (k.fighters[0].contact === 0) step(k, k.fighters[0].act === 'free' ? BTN.kick : 0, 0);
      const swings = run(k, MOVES.kick.hitstop + 6, (i) => (i > 1 ? next : 0), 0).filter((e) => e.type === 'swing');
      expect(swings.length, String(next)).toBe(chains ? 1 : 0);
    }
  });

  it('the seventh hit of a combo knocks down, whatever it was', () => {
    for (const [before, falls] of [[RULES.comboCap - 2, false], [RULES.comboCap - 1, true]] as const) {
      const s = ready(700);
      Object.assign(s.fighters[1], { act: 'hitstun', len: 60, t: 0, comboTaken: before });
      while (s.fighters[1].comboTaken === before) step(s, s.fighters[0].act === 'free' ? BTN.punch : 0, 0);
      expect(s.fighters[1].falling).toBe(falls);
    }
  });

  it('hits beat throws, throws beat blocks, blocks beat hits', () => {
    const blocked = run(ready(), 60, tap(BTN.heavy), BTN.block);
    expect(blocked.some((e) => e.type === 'block')).toBe(true);
    expect(blocked.some((e) => e.type === 'hit')).toBe(false);
    const thrown = ready();
    expect(run(thrown, 60, tap(BTN.grab), BTN.block).some((e) => e.type === 'throw')).toBe(true);
    expect(thrown.fighters[1].health).toBe(RULES.health - MOVES.grab.damage);
    const both = run(ready(), 60, tap(BTN.grab), tap(BTN.punch));
    expect(both.some((e) => e.type === 'hit' && e.side === 1)).toBe(true);
    expect(both.some((e) => e.type === 'throw')).toBe(false);
    expect(run(ready(), 60, tap(BTN.grab), tap(BTN.grab)).map((e) => e.type)).toContain('throwBreak');
  });

  it('a throw holds before it hurls: pulled in, kept on the feet for the whole hold, then thrown and floored', () => {
    for (const side of [0, 1] as const) for (const at of [0, 3300, -3300]) {
      const s = ready(700);
      s.fighters[0].x += at;
      s.fighters[1].x += at;
      // the held one mashes everything: there is no way out, and no way to be hit again
      const mash = (i: number) => (i > 14 ? BTN_MASK : 0);
      while (!step(s, side === 0 ? BTN.grab : 0, side === 1 ? BTN.grab : 0).some((e) => e.type === 'throw')) if (s.phase !== 'fight') throw new Error('no throw');
      const [me, foe] = [s.fighters[side], s.fighters[side === 0 ? 1 : 0]];
      const health = foe.health;
      while (s.hitstop > 0) step(s, 0, 0);
      while (foe.act === 'thrown' && foe.t < RULES.holdFrames - 1) {
        run(s, 1, side === 0 ? 0 : mash, side === 1 ? 0 : mash);
        expect(foe.y).toBe(0);
        if (foe.t > RULES.holdPull && Math.abs(at) < 3000) expect(Math.abs(Math.abs(foe.x - me.x) - RULES.holdGap), `side ${side} at ${foe.t}`).toBeLessThan(30);
        expect(Math.abs(foe.x)).toBeLessThanOrEqual(RULES.wall);
      }
      expect(foe.t).toBe(RULES.holdFrames - 1);
      run(s, 2, 0, 0);
      expect(foe.y).toBeGreaterThan(0);
      run(s, 60, 0, 0);
      expect(foe.y).toBe(0);
      expect(['down', 'getUp', 'free']).toContain(foe.act);
      expect(foe.health).toBe(health);
    }
  });

  it('a throw that beats the other hurls at once: the round does not wait for the hold', () => {
    const s = ready(700);
    s.fighters[1].health = 1;
    const ev = run(s, 30, tap(BTN.grab), 0);
    expect(ev.some((e) => e.type === 'roundEnd')).toBe(true);
    expect(s.fighters[1].y).toBeGreaterThan(0);
  });

  it('ducking slips punches and throws, not sweeps', () => {
    for (const [btn, lands] of [[BTN.punch, false], [BTN.grab, false], [BTN.down | BTN.kick, true]] as const) {
      const s = ready();
      run(s, 60, tap(btn), BTN.down);
      expect(s.fighters[1].health < RULES.health).toBe(lands);
    }
  });

  it('two hits on the same frame both count', () => {
    const s = ready();
    const ev = run(s, 30, tap(BTN.kick), tap(BTN.kick)).filter((e) => e.type === 'hit');
    expect(ev).toHaveLength(2);
    expect(s.fighters[0].health).toBe(s.fighters[1].health);
    expect(s.fighters[0].meter).toBe(s.fighters[1].meter);
    expect(s.fighters[0].meter).toBeGreaterThan(60); // for hitting and for being hit
  });

  it('a blocked power move never finishes a round, and the power bar is spent', () => {
    const s = ready();
    s.fighters[1].health = 5;
    s.fighters[0].meter = RULES.meterMax;
    const ev = run(s, 60, tap(BTN.power), BTN.block);
    expect(ev.some((e) => e.type === 'block' && e.move === 'super')).toBe(true);
    expect(s.fighters[1].health).toBe(1);
    expect(s.fighters[0].meter).toBeLessThan(100);
    const empty = ready();
    empty.fighters[0].meter = 299;
    expect(run(empty, 60, tap(BTN.power), 0).some((e) => e.type === 'swing')).toBe(false);
  });

  it('nothing pressed before the bell comes out after it', () => {
    const s = createFight();
    const ev = run(s, RULES.introFrames + 30, (i) => (i < RULES.introFrames ? (i % 2 ? BTN.heavy : 0) : BTN.heavy), 0);
    expect(ev.filter((e) => e.type === 'swing').length).toBeLessThanOrEqual(1);
    const held = createFight();
    expect(run(held, RULES.introFrames + 30, BTN.heavy, 0).some((e) => e.type === 'swing')).toBe(false);
  });

  it('a fighter on the floor or getting up cannot be hit', () => {
    const s = ready();
    run(s, 40, tap(BTN.down | BTN.kick), 0);
    while (s.fighters[1].act !== 'down') step(s, 0, 0);
    const health = s.fighters[1].health;
    while (s.fighters[1].act === 'down' || s.fighters[1].act === 'getUp') {
      s.fighters[0].x = s.fighters[1].x - 700 * s.fighters[0].facing;
      step(s, s.frame % 4 < 2 ? BTN.heavy : 0, 0);
      expect(s.fighters[1].health).toBe(health);
    }
  });

  it('time up: more health wins the round; the clock stops at zero', () => {
    const s = ready();
    s.clock = 3;
    s.fighters[0].health = 500;
    const ev = run(s, 5, 0, 0);
    expect(ev).toContainEqual({ type: 'roundEnd', winner: 1, ending: 'time' });
    expect(s.fighters.map((f) => f.wins)).toEqual([0, 1]);
    expect(s.clock).toBe(0);
  });

  it('damage shrinks along a combo, never to nothing', () => {
    expect(scaledDamage(100, 0)).toBe(100);
    expect(scaledDamage(100, 1)).toBe(88);
    expect(scaledDamage(100, 50)).toBe(RULES.comboFloor);
    expect(scaledDamage(1, 50)).toBe(1);
  });

  it('every move can be done and lands on a standing fighter', () => {
    const how: Record<string, (i: number) => number> = {
      jab: tap(BTN.punch), kick: tap(BTN.kick), sweep: tap(BTN.down | BTN.kick), heavy: tap(BTN.heavy), uppercut: tap(BTN.down | BTN.heavy), grab: tap(BTN.grab), power: tap(BTN.power),
      cross: (i) => (i % 2 ? BTN.punch : 0), hook: (i) => (i % 2 ? BTN.punch : 0),
      airKick: (i) => (i < 2 ? BTN.up : i > 24 && i < 28 ? BTN.kick : 0),
    };
    for (const id of MOVE_IDS) {
      const s = ready(700);
      s.fighters[0].meter = RULES.meterMax;
      const ev = run(s, 70, how[id], 0);
      expect(ev.some((e) => (e.type === 'hit' && e.move === id) || (id === 'grab' && e.type === 'throw')), id).toBe(true);
    }
    expect(airborne(ready().fighters[0])).toBe(false);
  });
});
