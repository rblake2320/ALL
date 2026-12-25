/**
 * Fighters move like fighters, not like dolls. Proves, on the numbers that are drawn: every blow is where it hits when
 * it hits, hips start before hands, nothing ever freezes, limbs overshoot, every power has its own stance and casts,
 * the picture is the same at any frame rate, and turns never unwind.
 */
import { describe, expect, it } from 'vitest';
import { createFight, type Fighter } from '../../../src/arcade/engine';
import { MOVE_IDS, RULES } from '../../../src/arcade/moves';
import { FIGHT_POWERS, moveOf, POWER_SLOTS, type AnyMove, type FightPower } from '../../../src/arcade/powers';
import { Joints } from '../../../src/render/arcade/motion';
import { fighterPose, P, POSE_SIZE, STANCE, strikeOf, STYLES, type HurtKind, type PoseContext } from '../../../src/render/arcade/poses';

const CTX: PoseContext = { time: 0, hurt: 'head', life: 1 };
const fighter = (power: FightPower, f: Partial<Fighter> = {}): Fighter => ({ ...createFight({ powers: [power, 'bone'] }).fighters[0], ...f });
const run = (f: Fighter, frames: number, j: Joints, each?: (t: number, at: Float32Array) => void, life = 1): void => {
  const out = new Float32Array(POSE_SIZE);
  for (let t = 0; t < frames; t++) {
    f.t = t;
    const { blend } = fighterPose(f, { ...CTX, time: t / 60, life }, out);
    each?.(t, j.update(out, blend, 1 / 60));
  }
};
const TIP = { handL: P.handL, handR: P.handR, footR: P.footR };
const dist = (a: ArrayLike<number>, b: ArrayLike<number>, at: number): number => Math.hypot(a[at] - b[at], a[at + 1] - b[at + 1], a[at + 2] - b[at + 2]);
/** How far apart two whole poses are, angles brought to the size of lengths. */
const apart = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let s = 0;
  for (let i = 0; i < POSE_SIZE; i++) s += Math.abs(a[i] - b[i]) / ((i >= P.pitch && i <= P.headRoll) || i === P.toeL || i === P.toeR || i === P.tumble || i >= P.hipYaw ? 60 : 1);
  return s;
};
const ALL: [FightPower, AnyMove][] = [...MOVE_IDS.map((m) => ['bone', m] as [FightPower, AnyMove]), ...FIGHT_POWERS.flatMap((p) => POWER_SLOTS.map((s) => [p, s] as [FightPower, AnyMove]))];

describe('fighting motion', () => {
  it('the fist or foot is where it should be on the frame the engine lands the blow', () => {
    for (const [power, move] of ALL) {
      const f = fighter(power, { act: 'attack', move });
      const s = strikeOf(f, move);
      if (s.limb === 'none') continue;
      const at = TIP[s.limb];
      const m = moveOf(power, move);
      let gap = 9;
      run(f, m.startup + 3, new Joints(STYLES[power].stance), (t, now) => {
        if (t >= m.startup) gap = Math.min(gap, dist(now, s.hit, at));
      });
      expect(gap, `${power} ${move}`).toBeLessThan(0.3 * dist(s.wind, s.hit, at));
    }
  });

  it('hips go first, the hand follows, and carries on past the target', () => {
    const f = fighter('bone', { act: 'attack', move: 'cross' });
    const s = strikeOf(f, 'cross');
    const half = (at: number): number => {
      const j = new Joints(s.wind);
      let when = 99;
      run(f, 20, j, (t, now) => {
        if (t > 2 && (now[at] - s.wind[at]) / (s.hit[at] - s.wind[at]) > 0.5) when = Math.min(when, t);
      });
      return when;
    };
    expect(half(P.hipYaw)).toBeLessThan(half(P.handR + 2));
    const j = new Joints(STANCE);
    const target = Float32Array.from(STANCE);
    target[P.handR + 2] += 0.5;
    let most = 0;
    for (let i = 0; i < 60; i++) most = Math.max(most, j.update(target, 60, 1 / 60)[P.handR + 2]);
    expect(most).toBeGreaterThan(target[P.handR + 2] + 0.01);
    expect(j.at[P.handR + 2]).toBeCloseTo(target[P.handR + 2], 3);
  });

  it('no blow, hurt or stance ever freezes for a tenth of a second', () => {
    const check = (name: string, f: Fighter, frames: number, hurt: HurtKind = 'head'): void => {
      const j = new Joints(STYLES[f.power].stance);
      let last = Float32Array.from(j.at);
      let still = 0;
      const out = new Float32Array(POSE_SIZE);
      for (let t = 0; t < frames; t++) {
        f.t = t;
        const { blend } = fighterPose(f, { time: t / 60, hurt, life: 1 }, out);
        const now = Float32Array.from(j.update(out, blend, 1 / 60));
        still = apart(now, last) < 0.004 ? still + 1 : 0;
        expect(still, `${name} frame ${t}`).toBeLessThan(6);
        last = now;
      }
    };
    for (const [power, move] of ALL) check(`${power} ${move}`, fighter(power, { act: 'attack', move }), moveOf(power, move).startup + moveOf(power, move).active + moveOf(power, move).recovery);
    for (const p of FIGHT_POWERS) check(`${p} stance`, fighter(p), 400);
    for (const h of ['head', 'side', 'gut', 'up'] as const) check(h, fighter('bone', { act: 'hitstun', len: 20 }), 20, h);
    check('walk', fighter('bone', { walking: 1 }), 60);
  });

  it('a jump swings the arms, tucks and reaches for the floor, and never hangs like a doll', () => {
    for (const power of FIGHT_POWERS) {
      const f = fighter(power, { y: 1, vy: RULES.jumpSpeed });
      const j = new Joints(STYLES[power].stance);
      const seen: Float32Array[] = [];
      const out = new Float32Array(POSE_SIZE);
      while (f.y > 0) {
        fighterPose(f, CTX, out);
        seen.push(j.update(out, fighterPose(f, CTX, out).blend, 1 / 60).slice());
        f.y += f.vy;
        f.vy -= RULES.gravity;
      }
      const range = (i: number): number => Math.max(...seen.map((x) => x[i])) - Math.min(...seen.map((x) => x[i]));
      expect(range(P.pitch), `${power} body`).toBeGreaterThan(45);
      expect(range(P.handL + 1), `${power} left hand`).toBeGreaterThan(0.8);
      expect(range(P.handR + 1), `${power} right hand`).toBeGreaterThan(0.8);
      expect(range(P.footL + 1), `${power} foot`).toBeGreaterThan(0.4);
      for (let t = 6; t < seen.length; t++) expect(apart(seen[t], seen[t - 6]), `${power} frame ${t}`).toBeGreaterThan(0.3);
    }
  });

  it('standing still, hips, head and both hands all travel, and every power stands its own way', () => {
    for (const p of FIGHT_POWERS) {
      const lo = new Float32Array(POSE_SIZE).fill(1e9);
      const hi = new Float32Array(POSE_SIZE).fill(-1e9);
      run(fighter(p), 240, new Joints(STYLES[p].stance), (t, now) => {
        if (t > 30) now.forEach((v, i) => ((lo[i] = Math.min(lo[i], v)), (hi[i] = Math.max(hi[i], v))));
      });
      const range = (i: number): number => hi[i] - lo[i];
      expect(range(P.hipY), p).toBeGreaterThan(0.03);
      expect(range(P.yaw), p).toBeGreaterThan(8);
      expect(range(P.handL + 1), p).toBeGreaterThan(0.08);
      expect(range(P.handR + 1), p).toBeGreaterThan(0.08);
      expect(range(P.footL + 1), p).toBeGreaterThan(0.03);
      for (const q of FIGHT_POWERS) if (q !== p) expect(apart(STYLES[p].stance, STYLES[q].stance), `${p} ${q}`).toBeGreaterThan(1.2);
    }
  });

  it('eighteen powers are eighteen different motions', () => {
    const casts = ALL.slice(MOVE_IDS.length).map(([p, m]) => [`${p} ${m}`, strikeOf({ power: p }, m)] as const);
    expect(casts.length).toBe(18);
    for (const [a, x] of casts) for (const [b, y] of casts) if (a < b) expect(apart(x.wind, y.wind) + apart(x.hit, y.hit), `${a} / ${b}`).toBeGreaterThan(2.5);
  });

  it('each kind of blow throws the body its own way, harder for a harder one, and it comes back', () => {
    const after = (kind: HurtKind, power: number, calm = false): Float32Array => {
      const j = new Joints(STANCE, calm);
      j.jolt(kind, 1, power);
      for (let i = 0; i < 4; i++) j.update(STANCE, 17, 1 / 60);
      const now = Float32Array.from(j.at);
      for (let i = 0; i < 240; i++) j.update(STANCE, 17, 1 / 60);
      expect(apart(j.at, STANCE)).toBeLessThan(0.02);
      return now;
    };
    expect(after('gut', 0.5)[P.pitch]).toBeGreaterThan(STANCE[P.pitch] + 8);
    expect(after('head', 0.5)[P.headPitch]).toBeLessThan(STANCE[P.headPitch] - 8);
    expect(after('side', 0.5)[P.yaw]).toBeGreaterThan(STANCE[P.yaw] + 8);
    expect(apart(after('head', 1), STANCE)).toBeGreaterThan(apart(after('head', 0.2), STANCE) * 1.3);
    expect(apart(after('head', 1, true), STANCE)).toBeLessThan(apart(after('head', 1), STANCE) * 0.4);
  });

  it('is the same at 30, 60 and 144 pictures a second, and survives a long stall', () => {
    const end = (fps: number): Float32Array => {
      const j = new Joints(STANCE);
      const hit = strikeOf({ power: 'bone' }, 'hook').hit;
      for (let i = 0; i < Math.round(fps * 0.1); i++) j.update(hit, 60, 1 / fps);
      return j.at;
    };
    expect(apart(end(30), end(60))).toBeLessThan(0.3);
    expect(apart(end(144), end(60))).toBeLessThan(0.3);
    const j = new Joints(STANCE);
    for (const dt of [0.1, 5, 0, NaN, -1, 0.1]) j.update(strikeOf({ power: 'bone' }, 'heavy').over, 150, dt);
    expect(j.at.every((v) => Number.isFinite(v) && Math.abs(v) < 400)).toBe(true);
  });

  it('a spinning sweep turns once and never winds back', () => {
    const j = new Joints(STANCE);
    let last = 0;
    let turned = 0;
    let back = 0;
    const see = (now: Float32Array): void => {
      let d = now[P.spin] - last;
      d -= Math.round(d / 360) * 360;
      last = now[P.spin];
      turned += d;
      if (turned > 60) back = Math.min(back, d);
    };
    const m = moveOf('bone', 'sweep');
    run(fighter('bone', { act: 'attack', move: 'sweep' }), m.startup + m.active + m.recovery, j, (_, now) => see(now));
    run(fighter('bone'), 60, j, (_, now) => see(now));
    expect(turned).toBeGreaterThan(330);
    expect(turned).toBeLessThan(380);
    expect(back).toBeGreaterThan(-3);
  });

  it('a tired fighter hangs its guard; Reduce motion keeps the stance nearly still', () => {
    const mean = (health: number): number => {
      let s = 0;
      run(fighter('bone', { health }), 240, new Joints(STANCE), (_, now) => (s += now[P.handR + 1] / 240));
      return s;
    };
    expect(mean(60)).toBeLessThan(mean(RULES.health) - 0.12);
    let most = 0;
    run(fighter('bone'), 240, new Joints(STANCE, true), (_, now) => (most = Math.max(most, Math.abs(now[P.hipY] - STANCE[P.hipY]))), 0.3);
    expect(most).toBeLessThan(0.05);
  });
});
