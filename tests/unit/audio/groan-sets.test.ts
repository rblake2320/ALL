/**
 * The Style's groan sets (shared/zombieStyle.ts) over the Groanish planner: the default is the voice exactly as it was,
 * each set keeps the zombie's words and timing, and no input breaks a plan or the renderer.
 */
import { describe, expect, it } from 'vitest';
import { createRng } from '../../../src/audio/prng';
import { planVoice, VOWELS } from '../../../src/audio/voice/groanish';
import { renderVoice } from '../../../src/audio/voice/render';
import { VOICE_EMOTIONS } from '../../../src/shared/audioIds';
import { GROAN_SET_IDS } from '../../../src/shared/zombieStyle';
import { FakeContext, FakeParam, asCtx } from './fakeAudio';

const SETS = GROAN_SET_IDS.filter((g) => g !== 'mumble');

describe('groan sets', () => {
  it('mumble, a missing set and anything unknown are the voice exactly as it was', () => {
    for (const e of VOICE_EMOTIONS) {
      const plain = planVoice(17, 0.4, e, 1200, 2);
      for (const g of ['mumble', undefined, null, 'HOWL', 'toString', '__proto__', 7, {}, ['howl'], NaN]) {
        expect(planVoice(17, 0.4, e, 1200, 2, g), String(g)).toEqual(plain);
      }
    }
  });
  it('every other set sounds different from mumble and from each other, for every emotion', () => {
    for (const e of VOICE_EMOTIONS) {
      const all = GROAN_SET_IDS.map((g) => JSON.stringify(planVoice(17, 0.4, e, 1200, 2, g)));
      expect(new Set(all).size, e).toBe(GROAN_SET_IDS.length);
    }
  });
  it('keeps the words: same syllable count, timing, onsets and loudness shape; the source wave never switches', () => {
    for (const g of SETS) for (const e of VOICE_EMOTIONS) for (let seed = 1; seed < 9; seed++) {
      const a = planVoice(seed, 0.5, e, 1300, seed);
      const b = planVoice(seed, 0.5, e, 1300, seed, g);
      const words = (p: typeof a) => p.syllables.map((s) => [s.start, s.dur, s.onset, s.amp]);
      expect(words(b)).toEqual(words(a));
      expect(b.duration).toBe(a.duration);
      expect(b.timbre.buzz).toBe(a.timbre.buzz); // render.ts swaps saw for pulse at 0.3: about 6 dB for some zombies
    }
  });
  it('each set has its character: rasp is airy and rough, gurgle bubbles slowly, howl swoops up and is clean', () => {
    const plain = planVoice(5, 0.5, 'neutral', 1300, 1);
    const [rasp, gurgle, howl] = SETS.map((g) => planVoice(5, 0.5, 'neutral', 1300, 1, g));
    expect(rasp.breath).toBeGreaterThan(plain.breath + 0.2);
    expect(rasp.roughness).toBeGreaterThan(plain.roughness);
    expect(rasp.timbre.roughRate).toBeGreaterThan(60);
    expect(gurgle.timbre.roughRate).toBeLessThan(17);
    expect(gurgle.roughness).toBe(0.9);
    expect(howl.roughness).toBeLessThan(plain.roughness);
    for (const s of howl.syllables) expect(s.f0Mid!).toBeGreaterThan(Math.max(s.f0Start, s.f0End) * 1.2);
  });
  it('junk seeds, pitches and lengths stay finite and bounded in every set', () => {
    const junk: unknown[] = [NaN, Infinity, -5, 1e9, 'x', null, undefined];
    for (const g of SETS) for (const e of VOICE_EMOTIONS) for (const seed of junk) for (const v of junk) {
      const p = planVoice(seed, v, e, v, NaN, g);
      for (const n of [p.level, p.drive, p.breath, p.roughness, p.vibRate, p.vibDepth, p.nasal, ...Object.values(p.timbre)]) expect(Number.isFinite(n) && n >= 0).toBe(true);
      for (const n of [p.drive, p.breath, p.roughness, p.nasal]) expect(n).toBeLessThanOrEqual(1);
      for (const s of p.syllables) {
        for (const f of [s.f0Start, s.f0End, s.f0Mid ?? 100]) expect(f >= 45 && f <= 1000).toBe(true);
        expect(VOWELS[s.vowel] && VOWELS[s.vowelEnd]).toBeDefined();
      }
    }
  });
  it('renders with ordered automation, a bounded node count and no source left running', () => {
    for (const g of SETS) for (const e of VOICE_EMOTIONS) for (const ms of [150, 320, 6000]) {
      const ctx = new FakeContext();
      const sx = { ctx: asCtx(ctx), out: ctx.createGain() as unknown as AudioNode, t: 0.05, rng: createRng(3), pitch: 1, vol: 1 };
      const h = renderVoice(sx, planVoice(9, 0.6, e, ms, 1, g), 1);
      expect(ctx.liveSources(h.end + 0.1)).toEqual([]);
      expect(ctx.nodesCreated).toBeLessThanOrEqual(45);
      for (const n of ctx.nodes) for (const p of Object.values(n)) {
        if (p instanceof FakeParam) for (let i = 1; i < p.events.length; i++) expect(p.events[i].time).toBeGreaterThanOrEqual(p.events[i - 1].time - 1e-12);
      }
    }
  });
});
