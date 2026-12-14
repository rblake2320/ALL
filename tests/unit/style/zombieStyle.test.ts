/**
 * Style, phase 3 step 1 (src/shared/zombieStyle.ts): the approved lists of zombie-build-system.md §3.6, validation
 * against hostile input, "absent means default", and the text the Style tab shows.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STYLE, IDLE_STYLE_IDS, STANCE_IDS, WALK_STYLE_IDS, isDefaultStyle, isIdleStyleId, isStanceId, isWalkStyleId,
  normalizeStyle, resolveStyle, styleKey,
} from '../../../src/shared/zombieStyle';
import { en } from '../../../src/i18n/en';

const PICK = { walk: 'march', idle: 'scratch', stance: 'lopsided' } as const;

/** Inputs that must never give a stored style. */
function hostile(): unknown[] {
  const getter = {};
  Object.defineProperty(getter, 'walk', { enumerable: true, get: () => 'march' });
  const throwing = new Proxy({}, { getOwnPropertyDescriptor: () => { throw new Error('trap'); }, get: () => { throw new Error('trap'); } });
  const revocable = Proxy.revocable({ walk: 'march' }, {});
  revocable.revoke();
  const protoKey = JSON.parse('{"__proto__": {"walk": "march"}}');
  return [
    null, undefined, 0, 1, true, 'march', Symbol('x'), () => PICK, [], ['march'], [PICK],
    { __proto__: PICK }, Object.create(PICK), getter, throwing, revocable.proxy, protoKey,
    { walk: 'MARCH' }, { walk: ' march' }, { walk: 'limp-foot' }, { walk: 'drag-foot' }, { idle: 'dance' },
    { stance: 'crouched' }, { walk: 1 }, { walk: null }, { walk: {} }, { walk: ['march'] }, { walk: 'toString' },
    { walk: '__proto__' }, { stance: 'constructor' },
    // only defaults: nothing to store
    { ...DEFAULT_STYLE }, {}, { walk: 'shamble' },
  ];
}

describe('the approved lists (zombie-build-system.md §3.6)', () => {
  it('has seven walks, five idles and three stances, in the contract order', () => {
    expect(WALK_STYLE_IDS).toEqual(['shamble', 'limp', 'stagger', 'march', 'sneak', 'sway', 'dragFoot']);
    expect(IDLE_STYLE_IDS).toEqual(['sway', 'twitch', 'headTilt', 'scratch', 'hum']);
    expect(STANCE_IDS).toEqual(['hunched', 'upright', 'lopsided']);
  });
  it('the defaults are the shared clips as they are today: shamble, sway, hunched', () => {
    expect(DEFAULT_STYLE).toEqual({ walk: 'shamble', idle: 'sway', stance: 'hunched' });
    expect(Object.isFrozen(DEFAULT_STYLE)).toBe(true);
  });
  it('every choice has a name and a description; the tab says what comes later and that style changes no number', () => {
    const d = en as Record<string, string>;
    for (const [slot, ids] of [['walk', WALK_STYLE_IDS], ['idle', IDLE_STYLE_IDS], ['stance', STANCE_IDS]] as const) {
      expect(d[`style.${slot}`]).toBeTruthy();
      expect(d[`style.${slot}Hint`]).toBeTruthy();
      for (const id of ids) for (const k of ['', '.desc']) expect(d[`style.${slot}.${id}${k}`], `${slot}.${id}${k}`).toBeTruthy();
    }
    expect(d['caz.tab.style']).toBe('Style');
    expect(d['style.intro']).toMatch(/never changes needs, skills, perks or fights/);
    for (const later of ['groan set', 'expressions', 'emotes', 'signature pose']) expect(d['style.phaseNote']).toContain(later);
    expect(d['style.phaseNote']).toMatch(/later updates/);
  });
});

describe('normalizeStyle', () => {
  it('keeps listed non-default choices, drops unknown keys and folds defaults away', () => {
    expect(normalizeStyle({ ...PICK, extra: 'x', groan: 'howl' })).toEqual(PICK);
    expect(normalizeStyle({ walk: 'shamble', idle: 'hum', stance: 'hunched' })).toEqual({ idle: 'hum' });
    expect(normalizeStyle({ walk: 'march', idle: 'nope' })).toEqual({ walk: 'march' });
  });
  it('gives null for every hostile, inherited, getter, Proxy or default-only input', () => {
    hostile().forEach((v, i) => expect(normalizeStyle(v), `hostile input #${i}`).toBeNull());
  });
  it('returns a fresh plain object (never the input, never a prototype link)', () => {
    const input = { walk: 'sneak' };
    const out = normalizeStyle(input)!;
    expect(out).not.toBe(input);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    input.walk = 'march';
    expect(out.walk).toBe('sneak');
  });
  it('type guards accept exactly the listed ids', () => {
    for (const id of WALK_STYLE_IDS) expect(isWalkStyleId(id)).toBe(true);
    for (const id of IDLE_STYLE_IDS) expect(isIdleStyleId(id)).toBe(true);
    for (const id of STANCE_IDS) expect(isStanceId(id)).toBe(true);
    for (const bad of ['', 'Shamble', 'hunched ', 'dragfoot', 'drag-foot', 'toString', '__proto__', 7, null]) {
      expect(isWalkStyleId(bad) || isIdleStyleId(bad) || isStanceId(bad), String(bad)).toBe(false);
    }
  });
});

describe('absent means default', () => {
  it('resolveStyle fills every slot and never throws', () => {
    for (const v of hostile()) expect(resolveStyle(v)).toEqual(DEFAULT_STYLE);
    expect(resolveStyle({ stance: 'upright' })).toEqual({ walk: 'shamble', idle: 'sway', stance: 'upright' });
    expect(resolveStyle(PICK)).toEqual(PICK);
  });
  it('isDefaultStyle and styleKey agree: the default look has the empty key, any choice a stable one', () => {
    for (const v of hostile()) {
      expect(isDefaultStyle(v)).toBe(true);
      expect(styleKey(v)).toBe('');
    }
    expect(isDefaultStyle(PICK)).toBe(false);
    expect(styleKey(PICK)).toBe('march|scratch|lopsided');
    expect(styleKey({ stance: 'lopsided', idle: 'scratch', walk: 'march' })).toBe(styleKey(PICK));
  });
});
