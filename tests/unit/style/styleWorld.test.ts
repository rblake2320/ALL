/**
 * A Create-a-Zombie Style reaches the game and survives a real save (canonical save text -> sanitizing parse ->
 * migration -> validateWorld), while worlds without a style are byte-for-byte what they were. Style is cosmetic
 * (ZBS-6): a household with styles steps byte-identically to one without, apart from the stored field itself.
 */
import { describe, expect, it } from 'vitest';
import * as simModule from '../../../src/sim/index';
import { createNewWorld } from '../../../src/sim';
import { validateWorld } from '../../../src/persistence/validation';
import { canonicalJson } from '../../../src/persistence/canonicalJson';
import { savePayloadText } from '../../../src/persistence/saveManager';
import { sanitizeParse } from '../../../src/persistence/sanitize';
import { migratePayload } from '../../../src/persistence/migrations';
import { sha256HexSync } from '../../../src/persistence/sha256';
import { defaultAppearance } from '../../../src/shared/appearance';
import { TICKS_PER_HOUR } from '../../../src/sim/types';
import type { NewGameOptions, SimulationAPI } from '../../../src/sim/contracts';
import type { WorldState } from '../../../src/sim/types';
import type { ZombieStyle } from '../../../src/shared/zombieStyle';
import { AC1_MEMBERS, ac1Command, ac1SaveHash } from '../world/ac1Harness';

const PICK = { walk: 'stagger', idle: 'twitch', stance: 'lopsided' } as const;
const opts = (styles: (unknown | undefined)[]): NewGameOptions => ({
  seed: 4242,
  householdName: 'Style House',
  lotTemplate: 'starter',
  difficulty: 'normal',
  members: styles.map((st, i) => ({ firstName: `M${i}`, lastName: 'House', appearance: defaultAppearance(), traits: [], aspiration: null, ...(st === undefined ? {} : { style: st }) })) as never,
});
const household = (w: WorldState) => Object.values(w.agents).filter((a) => a.role === 'household').sort((a, b) => a.firstName.localeCompare(b.firstName));
const stripStyle = (w: WorldState): WorldState => {
  const c = JSON.parse(JSON.stringify(w)) as WorldState;
  for (const a of Object.values(c.agents) as unknown as Record<string, unknown>[]) delete a.style;
  return c;
};

/** The real load path for the payload part of a save: canonical save text, sanitizing parse, migration, validation. */
function saveAndLoad(world: unknown) {
  const text = savePayloadText(world as WorldState);
  const parsed = sanitizeParse(text) as Record<string, unknown>;
  const m = migratePayload(parsed as never, Number(parsed.schemaVersion));
  if (!m.ok) throw new Error(m.error);
  return validateWorld(m.payload);
}

describe('style -> game -> save', () => {
  it('a chosen style is on the agent and survives a save; defaults and junk are not stored', () => {
    const w = createNewWorld(opts([PICK, { walk: 'shamble', idle: 'hum' }, { walk: 'moonwalk' }, { ...{ walk: 'shamble', idle: 'sway', stance: 'hunched' } }]));
    const [a, b, c, d] = household(w);
    expect(a.style).toEqual(PICK);
    expect(b.style).toEqual({ idle: 'hum' });
    expect('style' in c).toBe(false);
    expect('style' in d).toBe(false);
    const v = saveAndLoad(w);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.warnings).toEqual([]);
    expect(household(v.world)[0].style).toEqual(PICK);
    expect(household(v.world)[1].style).toEqual({ idle: 'hum' });
    // a second round trip is a fixed point (the stored form is canonical)
    const again = saveAndLoad(v.world);
    expect(again.ok && savePayloadText(again.world)).toBe(savePayloadText(v.world));
  });

  it('a world without styles is identical to one made before styles existed (no field, no rng drawn)', () => {
    const none = createNewWorld(opts([undefined, undefined]));
    const withOne = createNewWorld(opts([PICK, undefined]));
    for (const a of household(none)) expect('style' in a).toBe(false);
    expect(canonicalJson(stripStyle(withOne))).toBe(canonicalJson(JSON.parse(JSON.stringify(none))));
  });

  it('an old save with no style field loads unchanged, with no note and no field added (fixture)', () => {
    const old = JSON.parse(JSON.stringify(createNewWorld(opts([undefined]))));
    const before = savePayloadText(old);
    const v = saveAndLoad(old);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.warnings).toEqual([]);
    for (const a of Object.values(v.world.agents)) expect('style' in a).toBe(false);
    expect(savePayloadText(v.world)).toBe(before);
  });

  it('a hand-edited save with a broken style loads with the bad slots dropped and a note, never fails', () => {
    const w = JSON.parse(JSON.stringify(createNewWorld(opts([PICK]))));
    const id = Object.keys(w.agents).find((k) => w.agents[k].role === 'household')!;
    const cases: [unknown, unknown][] = [
      [{ walk: 'x' }, undefined],
      ['march', undefined],
      [7, undefined],
      [[], undefined],
      [null, undefined],
      [{ ...PICK, stance: 'crouched' }, { walk: 'stagger', idle: 'twitch' }],
      [{ ...PICK, emote: 'bow' }, PICK],
      [{ face: 'smug', groan: 'yodel' }, { face: 'smug' }],
      [{ face: 'happy', groan: 'howl' }, { groan: 'howl' }],
      [JSON.parse('{"__proto__":{"walk":"march"},"idle":"hum"}'), { idle: 'hum' }],
    ];
    for (const [bad, want] of cases) {
      w.agents[id].style = bad;
      const v = validateWorld(JSON.parse(JSON.stringify(w)));
      expect(v.ok, JSON.stringify(bad)).toBe(true);
      if (!v.ok) continue;
      if (want === undefined) expect('style' in v.world.agents[id], JSON.stringify(bad)).toBe(false);
      else expect(v.world.agents[id].style).toEqual(want);
      expect(v.warnings.some((m) => /zombie style/.test(m)), JSON.stringify(bad)).toBe(true);
    }
    // control: a valid style is kept with no note; explicit defaults are folded away with no note
    w.agents[id].style = { walk: 'march', idle: 'sway', stance: 'hunched', face: 'mood', groan: 'mumble' };
    const v = validateWorld(JSON.parse(JSON.stringify(w)));
    expect(v.ok && v.world.agents[id].style).toEqual({ walk: 'march' });
    expect(v.ok && v.warnings).toEqual([]);
  });
});

describe('style changes no number (ZBS-6, cosmetic only)', () => {
  function newSim(styled: boolean): SimulationAPI {
    const m = simModule;
    const styles: ZombieStyle[] = [PICK, { walk: 'march', idle: 'scratch', stance: 'upright' }, { walk: 'dragFoot', idle: 'headTilt' }];
    const members = AC1_MEMBERS.map((x, i) => ({ ...x, traits: [...x.traits], ...(styled ? { style: styles[i] } : {}) }));
    return m.createSimulation(m.createNewWorld({ seed: 77, householdName: 'The Graves', members, lotTemplate: 'starter', difficulty: 'normal' }));
  }
  /** Step with the AC-1 scripted player; fingerprint of the world (style stripped) and of every event, per hour. */
  function run(sim: SimulationAPI, hours: number): string[] {
    const prints: string[] = [];
    let events: string[] = [];
    const end = hours * TICKS_PER_HOUR;
    while (sim.state.tick < end) {
      const c = ac1Command(sim, sim.state.tick);
      if (c) events.push(`#cmd ${sim.state.tick} ${c.type} ${sim.dispatch(c).ok ? 1 : 0}`);
      sim.step();
      const ev = sim.drainEvents();
      if (ev.length) events.push(JSON.stringify(ev));
      if (sim.state.tick % TICKS_PER_HOUR === 0) {
        prints.push(`${ac1SaveHash(stripStyle(sim.state))} ${sha256HexSync(events.join('\n'))}`);
        events = [];
      }
    }
    return prints;
  }

  it('a household with styles steps byte-identically to one without, apart from the stored field', () => {
    const plain = newSim(false);
    const styled = newSim(true);
    expect(household(styled.state).every((a) => a.style !== undefined)).toBe(true);
    const a = run(plain, 6);
    const b = run(styled, 6);
    expect(a.length).toBe(6);
    expect(b).toEqual(a);
    // the field itself is still there, untouched by six hours of play
    const byName = Object.fromEntries(household(styled.state).map((x) => [x.firstName, x.style]));
    expect(byName).toEqual({ Mort: PICK, Ghoulia: { walk: 'march', idle: 'scratch', stance: 'upright' }, Rotney: { walk: 'dragFoot', idle: 'headTilt' } });
    expect(styled.faults()).toEqual(plain.faults());
  }, 120_000);
});
