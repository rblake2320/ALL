/**
 * The computer opponent and the match clock. Proves: it cannot see buttons, it reacts late on every level, the levels
 * really differ, a fight can be replayed from its seed, and a slow screen plays the same fight as a fast one.
 */
import { describe, expect, it } from 'vitest';
import { aiButtons, createAi, LEVEL_DEFS, LEVELS, look, type Level } from '../../../src/arcade/ai';
import { createFight, step, type FightState } from '../../../src/arcade/engine';
import { ArcadeMatch } from '../../../src/arcade/match';
import { BTN, RULES } from '../../../src/arcade/moves';

function versus(a: Level, b: Level, seed: number): 0 | 1 | null {
  const s = createFight();
  const [x, y] = [createAi(a, seed), createAi(b, seed * 31 + 7)];
  while (s.phase !== 'matchEnd') {
    const p = aiButtons(x, s, 0);
    const q = aiButtons(y, s, 1);
    step(s, p, q);
  }
  return s.winner;
}

describe('arcade computer', () => {
  it('never sees what the player presses: hidden buttons and plans do not change its choice', () => {
    expect(Object.keys(look(createFight().fighters[0])).sort()).toEqual(['act', 'air', 'blocking', 'ducking', 'move', 't', 'x']);
    for (const level of LEVELS) {
      const s = createFight();
      const [a, b] = [createAi(level, 9), createAi(level, 9)];
      const spoof: FightState = JSON.parse(JSON.stringify(s));
      for (let i = 0; i < 1500; i++) {
        Object.assign(spoof, JSON.parse(JSON.stringify(s)));
        Object.assign(spoof.fighters[0], { buttons: (i * 37) & 1023, wish: 'heavy', wishLeft: 5 });
        const honest = aiButtons(a, s, 1);
        expect(aiButtons(b, spoof, 1)).toBe(honest);
        step(s, i % 40 < 3 ? BTN.punch : i % 9 < 4 ? BTN.right : 0, honest);
      }
    }
  });

  it('reacts no sooner than its delay, and never faster than a quarter of a second', () => {
    for (const level of LEVELS) {
      const { delay } = LEVEL_DEFS[level];
      expect(delay).toBeGreaterThanOrEqual(15);
      // two worlds that part ways at frame N: its buttons must be equal until N + delay
      for (let seed = 1; seed <= 30; seed++) {
        const [s, u] = [createFight(), createFight()];
        const [a, b] = [createAi(level, seed), createAi(level, seed)];
        while (s.phase !== 'fight') {
          step(s, 0, aiButtons(a, s, 1));
          step(u, 0, aiButtons(b, u, 1));
        }
        const N = 60;
        for (let i = 0; i < N + delay; i++) {
          const [p, q] = [aiButtons(a, s, 1), aiButtons(b, u, 1)];
          expect(q, `${level} seed ${seed} frame ${i}`).toBe(p);
          step(s, 0, 0);
          step(u, i >= N ? BTN.heavy : 0, 0);
        }
      }
    }
  });

  it('the levels are really harder in order', () => {
    const wins = (a: Level, b: Level) => Array.from({ length: 12 }, (_, i) => versus(a, b, i + 1)).filter((w) => w === 0).length;
    expect(wins('hard', 'normal')).toBeGreaterThanOrEqual(10);
    expect(wins('normal', 'easy')).toBeGreaterThanOrEqual(10);
    expect(wins('easy', 'hard')).toBe(0);
  });

  it('a level or seed that is not one still makes a fair opponent', () => {
    for (const [l, s] of [['boss', NaN], [null, 'x'], [undefined, Infinity], [{}, -5]] as const) {
      const ai = createAi(l, s);
      expect(LEVELS).toContain(ai.level);
      expect(ai.rng).toBeGreaterThan(0);
    }
  });
});

describe('arcade match clock', () => {
  const play = (fps: number, seconds: number, seed = 3): FightState => {
    const m = new ArcadeMatch('hard', seed, false);
    for (let i = 0; i < Math.round(fps * seconds); i++) m.advance(1 / fps, BTN.right);
    return m.state;
  };

  it('30, 60, 144 and 240 pictures a second play the same fight', () => {
    const at60 = JSON.stringify(play(60, 12));
    for (const fps of [30, 144, 240]) expect(JSON.stringify(play(fps, 12)), `${fps}`).toBe(at60);
    expect(JSON.stringify(play(60, 12, 4))).not.toBe(at60); // control: another seed is another fight
  });

  it('a stalled or broken clock never fast-forwards the fight', () => {
    const m = new ArcadeMatch('easy', 1);
    for (const dt of [NaN, -1, 0, -Infinity]) m.advance(dt, 0);
    expect(m.state.frame).toBe(0);
    m.advance(9999, 0);
    expect(m.state.frame).toBeLessThanOrEqual(4);
    m.advance(Infinity, 0);
    expect(m.state.frame).toBeLessThanOrEqual(8);
  });

  it('a knock-out is shown slowly, and at full speed with Reduce motion', () => {
    const frames = (slow: boolean) => {
      const m = new ArcadeMatch('easy', 2, slow);
      while (m.state.phase !== 'fight') m.advance(1 / 60, 0);
      Object.assign(m.state.fighters[0], { x: -400 });
      Object.assign(m.state.fighters[1], { x: 400, health: 1 });
      while (m.state.phase === 'fight') m.advance(1 / 60, m.state.frame % 6 < 3 ? BTN.punch : 0);
      const from = m.state.frame;
      for (let i = 0; i < 60; i++) m.advance(1 / 60, 0);
      return m.state.frame - from;
    };
    expect(frames(false)).toBe(60);
    expect(frames(true)).toBeLessThan(25);
    expect(RULES.winsNeeded).toBe(2);
  });
});
