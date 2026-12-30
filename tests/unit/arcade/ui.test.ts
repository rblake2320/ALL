/** Arcade Fight screens without a browser: keys, health bars, and who may enter the ring. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createFight, step } from '../../../src/arcade/engine';
import { BTN, RULES } from '../../../src/arcade/moves';
import { en } from '../../../src/i18n/en';
import { bodyFighter, fighterBodies, homeFighters, surpriseFighter, tellApart } from '../../../src/ui/arcade/fighters';
import { ARCADE_KEYS, CONTROL_ROWS, HeldButtons, HOLD } from '../../../src/ui/arcade/controls';
import { hudState, sameHud } from '../../../src/ui/arcade/hudState';
import { SCULPTED_BODIES } from '../../../src/shared/cast';

describe('arcade controls', () => {
  it('every button has a key, and the help names them all', () => {
    expect(new Set(Object.values(ARCADE_KEYS))).toEqual(new Set(Object.keys(HOLD)));
    for (const r of CONTROL_ROWS) expect((en as Record<string, string>)[`arcade.key.${r.id}`]).toBeTruthy();
    for (const b of Object.keys(HOLD)) expect((en as Record<string, string>)[`arcade.button.${b}`]).toBeTruthy();
  });
  it('letting go of one source keeps the other: two fingers, or a finger and a key', () => {
    const h = new HeldButtons();
    h.press('KeyJ', 'punch');
    h.press('p1', 'punch');
    h.release('p1');
    expect(h.mask).toBe(BTN.punch);
    h.release('nobody');
    h.clear();
    expect(h.mask).toBe(0);
  });
});

describe('arcade bars', () => {
  it('a standing fighter never shows an empty bar, a beaten one always does', () => {
    const s = createFight();
    s.fighters[0].health = 1;
    s.fighters[1].health = 0;
    expect(hudState(s).health).toEqual([1, 0]);
  });
  it('announces the rounds, the bell, the ending and the winner', () => {
    const s = createFight();
    expect(hudState(s).banner).toBe('round');
    s.fighters.forEach((f) => (f.wins = 1));
    expect(hudState(s).banner).toBe('final');
    s.fighters.forEach((f) => (f.wins = 0));
    while (s.phase === 'intro') step(s, 0, 0);
    expect(hudState(s).banner).toBe('fight');
    s.fighters[1].health = 0;
    step(s, 0, 0);
    expect(hudState(s).banner).toBe('ko');
    for (let i = 0; i < 90; i++) step(s, 0, 0);
    expect(hudState(s)).toMatchObject({ banner: 'wins', who: 0, wins: [1, 0], done: false });
    s.fighters[0].wins = RULES.winsNeeded;
    while (s.phase !== 'matchEnd') step(s, 0, 0);
    for (let i = 0; i < 60; i++) step(s, 0, 0);
    expect(hudState(s).done).toBe(true);
    expect(sameHud(hudState(s), hudState(s))).toBe(true);
  });
});

describe('who can enter the ring', () => {
  it('never offers a locked premium body', () => {
    const none = fighterBodies([], null);
    expect(none.length).toBeGreaterThan(20);
    expect(none).toContain('crimson');
    const locked = SCULPTED_BODIES.filter((b) => b.category === 'premium');
    expect(locked.length).toBeGreaterThan(0);
    for (const p of locked) expect(none).not.toContain(p.id);
  });
  it('a surprise is somebody else, for any number', () => {
    const list = fighterBodies([], null);
    for (const u of [0, 0.5, 0.9999, 1, -3, NaN]) expect(surpriseFighter(list, 'body:crimson', u).id).not.toBe('body:crimson');
    expect(surpriseFighter([], 'x', 0.4).id).toBe('body:classic');
  });
  it('two plain fighters can be told apart; others are left alone', () => {
    const c = bodyFighter('classic');
    expect(tellApart(c, bodyFighter('classic')).appearance.topColor).not.toBe(c.appearance.topColor);
    const x = bodyFighter('crimson');
    expect(tellApart(x, x)).toBe(x);
  });
  it('household fighters are copies: a fight cannot change the home, and a broken home offers none', () => {
    const look = bodyFighter('classic').appearance;
    const sim = { state: { household: { memberIds: ['a', 'gone'] }, agents: { a: { id: 'a', firstName: 'Mort', appearance: look } } } };
    const [f, ...rest] = homeFighters({ sim } as never, null);
    expect(rest).toEqual([]);
    expect(f.name).toBe('Mort');
    f.appearance.topColor = '#000000';
    expect(look.topColor).not.toBe('#000000');
    expect(homeFighters({ sim: {} } as never, null)).toEqual([]);
    expect(homeFighters({ sim: null } as never, null)).toEqual([]);
  });
});

describe('arcade source rules', () => {
  it('the rules import nothing from the home simulation, saves or the network', () => {
    for (const f of ['engine', 'moves', 'powers', 'progress', 'ai', 'match', 'access']) {
      const src = readFileSync(new URL(`../../../src/arcade/${f}.ts`, import.meta.url), 'utf8');
      for (const [, from] of src.matchAll(/from '([^']+)'/g)) expect(from, f).toMatch(/^\.\/(engine|moves|powers|ai|kit|bosses)$/);
      expect(src, f).not.toMatch(/Math\.random|Date\.now|performance\.|localStorage|fetch\(/);
    }
  });
});
