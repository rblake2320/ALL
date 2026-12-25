/**
 * Two bodies in one ring must touch, not merge. After both fighters are posed, this moves what would run into the other
 * body back to its surface: a fist stops on the jaw, a guard gives way, trunks are kept apart, and a grab closes both
 * hands round the victim's arms. Picture only: where fighters stand and what hits is the engine's business.
 */
import * as THREE from 'three';
import type { BodyShape, Part } from './bodyShape';
import type { FightRig, Limb4 } from './fightRig';
import type { Hands, HandSide } from './hands';

export interface Body {
  /** Holds the rig; moved sideways when trunks would overlap. */
  spot: THREE.Object3D;
  fight: FightRig;
  shape: BodyShape;
  hands: Hands | null;
}

const LIMBS: readonly { limb: Limb4; tip: string; parts: readonly string[] }[] = (['L', 'R'] as const).flatMap((s) => [
  { limb: `hand${s}` as Limb4, tip: `hand_${s}`, parts: [`hand_${s}`, `forearm_${s}`, `upperarm_${s}`] },
  { limb: `foot${s}` as Limb4, tip: `foot_${s}`, parts: [`foot_${s}`, `shin_${s}`] },
]);
/** Skin gives this much (metres) before it counts as running into each other. */
const GIVE = 0.004;
/** ... and an arm may press this far into its own chest or sleeve. */
const SNUG = 0.012;
const TRUNK = /^(pelvis|spine|chest)$/;
const PASSES = 6;
/** The same on a low-quality setting, for phones. */
const ROUNDS_LIGHT = 3;
const PASSES_LIGHT = 3;
const ROUNDS = 6;
const LIMB = /^(forearm|hand|shin|foot)_/;
/** The most a fighter leaves the middle line (metres), and when one is down or in the air. */
const LINE = 0.13;
const LINE_LOW = 0.3;
/** The most a body is moved away from the other (metres). */
const MOST = 0.45;
/** The fastest a body is moved aside (metres a second): faster shows as a jump. What is left over, the limbs take. */
const PACE = 3.3;
/** The most the one who holds pulls the other in, beyond where the rules put them, until both hands get there (metres). */
const PULL = 0.3;
/** Trunks start to part this far before they touch (metres), so that nobody has to be moved in one jump. */
const ROOM = 0.12;
/** How fast a limb that was held back reaches out again (metres a second). */
const BACK = 1.5;
/** How fast the correction of a striking limb may change (metres a second). */
const SHIFT = 6;
/** ... as long as the limb is no deeper in the other body than this (metres). */
const DEEP = 0.02;
/** A landed blow is drawn on to the skin when it stops this close to it (metres). */
const REACH = 0.32;

const [P1, P2, N, D1, D2, R, T1, T2, T3] = Array.from({ length: 9 }, () => new THREE.Vector3());
const [M, Q] = [new THREE.Matrix4(), new THREE.Quaternion()];

/** Closest points of two bones; the places along them (0..1). */
function closest(p: Part, q: Part): [number, number] {
  D1.copy(p.b).sub(p.a);
  D2.copy(q.b).sub(q.a);
  R.copy(p.a).sub(q.a);
  const [a, e, f, b, c] = [D1.lengthSq(), D2.lengthSq(), D2.dot(R), D1.dot(D2), D1.dot(R)];
  const den = a * e - b * b;
  const clamp = THREE.MathUtils.clamp;
  let s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0.5;
  const t = clamp((b * s + f) / Math.max(e, 1e-9), 0, 1);
  s = clamp((b * t - c) / Math.max(a, 1e-9), 0, 1);
  P1.copy(p.a).addScaledVector(D1, s);
  P2.copy(q.a).addScaledVector(D2, t);
  return [s, t];
}

/** How far `p` runs into `q` (metres, negative = clear). Leaves the way out for `p` in N and its place along `p` in the result. */
function overlap(p: Part, q: Part): { depth: number; at: number } {
  const [s, t] = closest(p, q);
  N.copy(P1).sub(P2);
  const d = N.length();
  if (d > 0.6) return { depth: -1, at: s };
  if (d < 1e-5) N.set(0, 1, 0);
  else N.multiplyScalar(1 / d);
  const rq = q.radius(t, N);
  const rp = p.radius(s, T1.copy(N).negate());
  return { depth: rp + rq - d, at: s };
}

/** One place where the bodies run into each other. */
interface Dig {
  /** Parts of the first and the second body. */
  a: Part;
  b: Part;
  depth: number;
  /** Way out for the first body. */
  out: THREE.Vector3;
  /** Where along the part the skin that is inside sits (0..1), for each body. */
  atA: number;
  atB: number;
}

/** Skin that several bones carry may lie this far outside the measured part (metres). */
const LOOSE = 0.06;
const NEAR: Part[] = [];

/** The skin points of `me` that are inside `foe`: the deepest per pair of parts. */
function digs(me: BodyShape, foe: BodyShape, flip: boolean, room: number, found: Map<string, Dig>): void {
  const { points } = me;
  for (const p of me.parts) {
    // most parts are nowhere near each other
    NEAR.length = 0;
    for (const q of foe.parts) {
      closest(p, q);
      if (P1.distanceTo(P2) < p.reach + q.reach + LOOSE + room) NEAR.push(q);
    }
    if (NEAR.length === 0) continue;
    for (let i = p.from; i < p.to; i++) {
      P1.fromArray(points, i * 3);
      // a point is as deep in a body as in the part that holds it most tightly inside
      let depth = GIVE;
      let into: Part | null = null;
      let at = 0;
      for (const q of NEAR) {
        const more = p.kind === 'core' && q.kind === 'core' ? room : 0;
        D2.copy(q.b).sub(q.a);
        const t = THREE.MathUtils.clamp(R.copy(P1).sub(q.a).dot(D2) / D2.lengthSq(), 0, 1);
        R.copy(P1).sub(P2.copy(q.a).addScaledVector(D2, t));
        const d = R.length();
        if (q.reach - d + more <= depth) continue;
        if (d < 1e-5) R.set(0, 1, 0);
        else R.multiplyScalar(1 / d);
        const deep = q.radius(t, R) - d + more;
        if (deep <= depth) continue;
        depth = deep;
        into = q;
        at = t;
        N.copy(R);
      }
      if (foe.skirt > 0 && NEAR.some((q) => q.name.startsWith('thigh'))) {
        const cloth = foe.between(P1, R);
        if (cloth && cloth.depth > depth) {
          depth = cloth.depth;
          into = cloth.near;
          at = cloth.t;
          N.copy(R);
        }
      }
      if (!into) continue;
      const key = flip ? `${into.name} ${p.name}` : `${p.name} ${into.name}`;
      const was = found.get(key);
      if (was && was.depth >= depth) continue;
      D1.copy(p.b).sub(p.a);
      const mine = THREE.MathUtils.clamp(R.copy(P1).sub(p.a).dot(D1) / D1.lengthSq(), 0, 1);
      found.set(key, { a: flip ? into : p, b: flip ? p : into, depth, out: N.clone().multiplyScalar(flip ? -1 : 1), atA: flip ? at : mine, atB: flip ? mine : at });
    }
  }
}

/** How deep the skin of part `p` is inside `q`; `fingers`: only what is beyond the knuckles. */
function into(me: BodyShape, p: Part, q: Part, fingers: boolean): number {
  let worst = 0;
  const { points, finger } = me;
  D2.copy(q.b).sub(q.a);
  for (let i = p.from; i < p.to; i++) {
    if (fingers && !finger[i]) continue;
    P1.fromArray(points, i * 3);
    const t = THREE.MathUtils.clamp(R.copy(P1).sub(q.a).dot(D2) / D2.lengthSq(), 0, 1);
    R.copy(P1).sub(P2.copy(q.a).addScaledVector(D2, t));
    const d = R.length();
    if (d < 1e-5 || q.reach - d <= worst) continue;
    worst = Math.max(worst, q.radius(t, R.multiplyScalar(1 / d)) - d);
  }
  return worst;
}

export class Contact {
  /** How far each body is moved away from the other at the moment, and how far to its side of the ring (metres). */
  private readonly aside = [0, 0];
  private past = 0;
  /** 0..1 per body: how far the landed blow is drawn on to the skin it hit. */
  private readonly landed = [0, 0];
  /** How far the striking limb of each body is held back from going through the other (metres). */
  private readonly back = [0, 0];
  /** How far from its shoulder or hip that limb was last time (metres). */
  private readonly reached = [0, 0];
  /** Where the striking limb of each body was before it was moved out of the other, and by how much it was moved. */
  private readonly pose: (THREE.Vector3 | null)[] = [null, null];
  private readonly off = [new THREE.Vector3(), new THREE.Vector3()];
  /** 0..1: how firmly the hands hold. */
  private hold = 0;
  /** How far the hands were from where they want to hold, last time (metres). */
  private short = 0;
  /** Trunks or thighs were pressed together last time: no pulling closer. */
  private tight = false;
  private readonly holding: [HandSide, Part][] = [];
  /** Deepest place left after the last solve, by the measured shapes (tests). */
  left = 0;

  constructor(private readonly light = false) {}

  reset(): void {
    this.aside.fill(0);
    this.landed.fill(0);
    this.back.fill(0);
    this.reached.fill(0);
    for (const o of this.off) o.set(0, 0, 0);
    this.past = 0;
    this.hold = 0;
    this.short = 0;
    this.tight = false;
  }

  /** `holder`: which body has the other in its hands (null = nobody). `up`: both are on their feet.
   *  `blows`: the limb of each body that has just landed a blow; `strikes`: the one it is striking with, landed or not. */
  solve(bodies: readonly [Body, Body], holder: 0 | 1 | null, up: boolean, blows: readonly [Limb4 | null, Limb4 | null], strikes: readonly [Limb4 | null, Limb4 | null], dt: number): void {
    const [a, b] = bodies;
    const dir = a.spot.position.x <= b.spot.position.x ? -1 : 1;
    this.left = 0;
    bodies.forEach((x, i) => {
      x.spot.updateMatrixWorld(true);
      x.shape.update();
      // a hand that strikes or holds is led by that
      if (holder !== i) this.own(x, strikes[i]);
    });
    if (Math.abs(a.spot.position.x - b.spot.position.x) > 2.6) return this.reset();
    // someone flying across the ring moves fast anyway
    const pace = PACE * dt * (up ? 1 : 1.7);
    const most = [0, 1].map((i) => Math.min(MOST, this.aside[i] + pace));
    const [least, last] = [this.past - pace, this.past + pace];
    for (let i = 0; i < 2; i++) this.aside[i] *= Math.exp(-dt * 5);
    this.past *= Math.exp(-dt * 4);
    const floor = [0, 1].map((i) => Math.max(-PULL, most[i] - 2 * pace));
    if (holder !== null && this.short > 0.005 && !this.tight) this.aside[1 - holder] = Math.max(floor[1 - holder], this.aside[1 - holder] - Math.min(pace, this.short));
    this.short = 0;
    const [xa, xb] = [a.spot.position.x, b.spot.position.x];
    const place = (): void => {
      this.move(a, xa + dir * this.aside[0], this.past);
      this.move(b, xb - dir * this.aside[1], -this.past);
    };
    place();
    this.hold = holder === null ? 0 : Math.min(1, this.hold + dt * 14);
    const share = holder === 0 ? 0.35 : holder === 1 ? 0.65 : 0.5;
    const held = new Set<Part>();
    const palms = new Set<Part>();
    const line = up ? LINE : LINE_LOW;
    for (let round = 0; round < (this.light ? ROUNDS_LIGHT : ROUNDS); round++) {
      // whole bodies give way: legs step past each other on different lines through the ring (a side view hardly shows
      // it), trunks part along it, and so does whatever the limbs could not clear in the round before
      for (let pass = 0; pass < 3; pass++) {
        let [x, z] = [0, 0];
        for (const d of this.find(a, b, palms, holder === null ? ROOM : 0)) {
          const legs = d.a.kind === 'leg' && d.b.kind === 'leg';
          const soft = LIMB.test(d.a.name) || LIMB.test(d.b.name);
          if (soft && round === 0 && !legs) continue;
          const more = (d.depth - GIVE) * (soft && !legs && up ? 0.6 : 1);
          if ((legs || !up) && Math.abs(this.past) < line && this.past > least + 1e-4 && this.past < last - 1e-4) {
            if (more > 0.012) x = Math.max(x, more);
            if (more > Math.abs(z)) z = more * (Math.sign(this.past) || Math.sign(d.out.z) || 1);
          } else x = Math.max(x, Math.min(0.2, more / Math.max(0.5, Math.abs(d.out.x))));
        }
        if (x < 1e-3 && Math.abs(z) < 1e-3) break;
        this.past = THREE.MathUtils.clamp(this.past + z / 2, Math.max(-line, least), Math.min(line, last));
        this.aside[0] = Math.min(most[0], this.aside[0] + x * share);
        this.aside[1] = Math.min(most[1], this.aside[1] + x * (1 - share));
        place();
      }
      if (round === 0) {
        this.stop(a, b, strikes[0], 0, dt);
        this.stop(b, a, strikes[1], 1, dt);
      }
      if (round === 0) {
        this.land(a, b, blows[0], 0, dt);
        this.land(b, a, blows[1], 1, dt);
        this.resume(a, strikes[0], 0);
        this.resume(b, strikes[1], 1);
      }
      held.clear();
      if (holder !== null && (round === 0 || this.hold === 1)) this.grip(bodies[holder], bodies[1 - holder], held);
      palms.clear();
      for (const p of held) if (!p.name.startsWith('forearm')) palms.add(p);
      let moved = false;
      for (let pass = 0; pass < (this.light ? PASSES_LIGHT : PASSES); pass++) {
        const now = this.find(a, b, held);
        const one = this.clear(a, now, true);
        const two = this.clear(b, now, false);
        if (!one && !two) break;
        moved = true;
      }
      if (!moved && round > 0) break;
    }
    if (holder !== null && this.hold === 1) this.fingers(bodies[holder]); // whatever moved since, they touch and no more
    this.settle(a, b, strikes[0], 0, held, dt);
    this.settle(b, a, strikes[1], 1, held, dt);
    this.tight = false;
    for (const d of this.find(a, b, held)) {
      this.left = Math.max(this.left, d.depth);
      this.tight ||= d.depth > 0.008 && d.a.kind !== 'arm' && d.b.kind !== 'arm';
    }
  }

  /** One pose fits no two chests: take each forearm and hand out of the fighter's own trunk. */
  private own(me: Body, strike: Limb4 | null): void {
    const trunk = me.shape.parts.filter((q) => TRUNK.test(q.name));
    for (const s of ['L', 'R'] as const) {
      for (let pass = 0; pass < (this.light ? 2 : 4); pass++) {
        let worst = SNUG;
        let by = 0;
        for (const name of [`forearm_${s}`, `hand_${s}`]) {
          const p = me.shape.part(name);
          if (!p) continue;
          D1.copy(p.b).sub(p.a);
          for (let i = p.from; i < p.to; i++) {
            P1.fromArray(me.shape.points, i * 3);
            const along = p.kind === 'arm' && name.startsWith('hand') ? 1 : THREE.MathUtils.clamp(R.copy(P1).sub(p.a).dot(D1) / D1.lengthSq(), 0, 1);
            if (along < 0.25) continue; // the elbow rests on the ribs
            for (const q of trunk) {
              D2.copy(q.b).sub(q.a);
              const t = R.copy(P1).sub(q.a).dot(D2) / D2.lengthSq();
              if (t < 0 || t > 1) continue;
              R.copy(P1).sub(P2.copy(q.a).addScaledVector(D2, t));
              const d = R.length();
              if (d < 1e-5) continue;
              const deep = q.radius(t, R.multiplyScalar(1 / d)) - d;
              if (deep <= worst) continue;
              worst = deep;
              by = (deep - SNUG * 0.5) / Math.max(0.4, along);
              T2.copy(R);
            }
          }
        }
        if (by <= 0) break;
        const limb = `hand${s}` as Limb4;
        me.fight.moveTip(limb, T3.setFromMatrixPosition(me.shape.part(`hand_${s}`)!.bone.matrixWorld).addScaledVector(T2, Math.min(0.2, by)));
        me.shape.moved(limb);
      }
    }
  }

  private find(a: Body, b: Body, held: ReadonlySet<Part>, room = 0): Dig[] {
    const found = new Map<string, Dig>();
    digs(a.shape, b.shape, false, room, found);
    digs(b.shape, a.shape, true, room, found);
    return [...found.values()].filter((d) => !(held.has(d.a) && held.has(d.b)));
  }

  /** A blow stops at the first skin in its way. Pushed out by the nearest way instead, a fast fist or foot that is through
   *  already would come out at the back. */
  private stop(me: Body, foe: Body, limb: Limb4 | null, i: 0 | 1, dt: number): void {
    const [was, reached] = [this.back[i], this.reached[i]];
    this.back[i] = 0;
    this.reached[i] = 0;
    const p = limb && me.shape.part(limb.replace('hand', 'hand_').replace('foot', 'foot_'));
    const root = limb && me.shape.part(limb.replace('hand', 'upperarm_').replace('foot', 'thigh_'));
    if (!limb || !p || !root) return;
    // aimed at the middle of the body, not past its side: the nearer it comes, the more
    const [low, high] = [foe.shape.part('pelvis'), foe.shape.part('head')];
    if (low && high) {
      const up = THREE.MathUtils.clamp((p.b.y - low.a.y) / Math.max(0.1, high.a.y - low.a.y), 0, 1);
      T2.copy(low.a).lerp(high.a, up);
      const near = 1 - THREE.MathUtils.smoothstep(Math.sign(T2.x - root.a.x) * (T2.x - p.b.x), 0.1, 0.55);
      const aim = near * (1 - THREE.MathUtils.smoothstep(Math.abs(T2.y - p.b.y), 0.15, 0.5));
      if (aim > 0.01) {
        T3.setFromMatrixPosition(p.bone.matrixWorld);
        T3.z += (T2.z - p.b.z) * aim * 0.8;
        me.fight.moveTip(limb, T3);
        me.shape.moved(limb);
      }
    }
    const [from, to] = [T1.copy(root.a), T3.copy(p.b)];
    const far = from.distanceTo(to);
    const size = p.reach * 0.5;
    let want = 0;
    for (let s = 0.6; s <= 1 && want === 0; s += 0.04) {
      const at = T2.copy(from).lerp(to, s);
      for (const q of foe.shape.parts) {
        if (q.kind !== 'core') continue;
        D2.copy(q.b).sub(q.a);
        const t = THREE.MathUtils.clamp(R.copy(at).sub(q.a).dot(D2) / D2.lengthSq(), 0, 1);
        R.copy(at).sub(P2.copy(q.a).addScaledVector(D2, t));
        const d = R.length();
        if (d < 1e-5 || q.reach + size < d || q.radius(t, R.multiplyScalar(1 / d)) + size < d) continue;
        want = (1 - s) * far;
        break;
      }
    }
    // a head that nods into the way of a leg already there must not throw the foot back, nor let it spring out again:
    // held back as far as needed only while it is still reaching out, and let go bit by bit
    const back = Math.max(Math.min(want, Math.max(0, far - (reached - BACK * dt))), was - BACK * dt);
    this.back[i] = back < 0.002 ? 0 : back;
    this.reached[i] = far - this.back[i];
    if (this.back[i] === 0) return;
    // the whole hand or foot moves back by what is too much
    me.fight.moveTip(limb, N.setFromMatrixPosition(p.bone.matrixWorld).addScaledVector(D1.copy(from).sub(to).normalize(), this.back[i]));
    me.shape.moved(limb);
  }

  private tipOf(me: Body, limb: Limb4): THREE.Vector3 | null {
    const p = me.shape.part(limb.replace('hand', 'hand_').replace('foot', 'foot_'));
    return p ? new THREE.Vector3().setFromMatrixPosition(p.bone.matrixWorld) : null;
  }

  /** The striking limb starts where it was put last time. Begun afresh inside the other body, the nearest way out is a
   *  different one every frame, and the foot flickers. */
  private resume(me: Body, limb: Limb4 | null, i: 0 | 1): void {
    const tip = limb && this.tipOf(me, limb);
    this.pose[i] = tip;
    if (!limb || !tip) {
      this.off[i].set(0, 0, 0);
      return;
    }
    if (this.off[i].lengthSq() < 1e-6) return;
    me.fight.moveTip(limb, T3.copy(tip).addScaledVector(this.off[i], 0.92));
    me.shape.moved(limb);
  }

  /** ... and its correction changes only so fast, unless that would leave it inside the other. */
  private settle(me: Body, foe: Body, limb: Limb4 | null, i: 0 | 1, held: ReadonlySet<Part>, dt: number): void {
    const [pose, tip] = [this.pose[i], limb && this.tipOf(me, limb)];
    if (!limb || !pose || !tip) return;
    const now = tip.sub(pose);
    const far = now.distanceTo(this.off[i]);
    if (far > SHIFT * dt) {
      const slow = this.off[i].clone().lerp(now, (SHIFT * dt) / far);
      const { parts } = LIMBS.find((l) => l.limb === limb)!;
      const inside = (): number => Math.max(0, ...this.find(me, foe, held).filter((d) => parts.includes(d.a.name)).map((d) => d.depth));
      const put = (by: THREE.Vector3): void => {
        me.fight.moveTip(limb, T3.copy(pose).add(by));
        me.shape.moved(limb);
      };
      const least = inside();
      put(slow);
      if (inside() > Math.max(DEEP, least)) put(now);
      else now.copy(slow);
    }
    this.off[i].copy(now);
  }

  /** A blow that counts is seen to land: the fist goes on to the skin of whatever is nearest in its way. */
  private land(me: Body, foe: Body, limb: Limb4 | null, i: 0 | 1, dt: number): void {
    this.landed[i] = limb === null ? 0 : Math.min(1, this.landed[i] + dt * 30);
    const p = limb && me.shape.part(limb.replace('hand', 'hand_').replace('foot', 'foot_'));
    if (!limb || !p || this.back[i] > 0) return; // held back: it is on the skin already
    let gap = REACH;
    for (const q of foe.shape.parts) {
      if (q.kind !== 'core') continue;
      const { depth } = overlap(p, q);
      if (-depth >= gap || P1.distanceTo(P2) > 0.6) continue;
      gap = -depth;
      T2.copy(N);
    }
    if (gap <= 0 || gap >= REACH) return;
    me.fight.moveTip(limb, T3.setFromMatrixPosition(p.bone.matrixWorld).addScaledVector(T2, -gap * this.landed[i]));
    me.shape.moved(limb);
  }

  private move({ spot, shape }: Body, x: number, z: number): void {
    const by = [x - spot.position.x, z - spot.position.z];
    if (Math.abs(by[0]) + Math.abs(by[1]) < 1e-6) return;
    spot.position.x = x;
    spot.position.z = z;
    spot.updateMatrixWorld(true);
    shape.shift(by[0], by[1]);
  }

  /** Move each hand and foot of `me`, with the bone behind it, out of the other body; limb against limb, both give way. */
  private clear(me: Body, found: readonly Dig[], first: boolean): boolean {
    let moved = false;
    for (const { limb, tip, parts } of LIMBS) {
      let worst = GIVE;
      let by = 0;
      for (const d of found) {
        const [mine, its, at] = first ? [d.a, d.b, d.atA] : [d.b, d.a, d.atB];
        if (d.depth <= worst || !parts.includes(mine.name)) continue;
        worst = d.depth;
        // moving the end of the limb moves a place further up by less
        by = ((d.depth - GIVE * 0.5) * (LIMB.test(its.name) ? 0.55 : 1)) / (mine.name === tip ? 1 : mine.name.startsWith('upper') ? Math.max(0.3, at * 0.6) : Math.max(0.4, at));
        T2.copy(d.out).multiplyScalar(first ? 1 : -1);
      }
      if (by <= 0) continue;
      moved = true;
      T3.setFromMatrixPosition(me.shape.part(tip)!.bone.matrixWorld).addScaledVector(T2, Math.min(0.2, by));
      // feet do not go through the floor
      if (limb.startsWith('foot')) T3.y = Math.max(T3.y, Math.min(0.09, me.shape.part(tip)!.a.y));
      me.fight.moveTip(limb, T3);
      me.shape.moved(limb);
    }
    return moved;
  }

  /** Both hands of `me` round the arms of `foe`: palm on the skin, fingers round the far side. */
  private grip(me: Body, foe: Body, held: Set<Part>): void {
    this.holding.length = 0;
    const toward = Math.sign(foe.spot.position.x - me.spot.position.x) || 1;
    const mine = (['L', 'R'] as const).map((s) => ({ s, z: me.shape.part(`upperarm_${s}`)?.a.z ?? 0 })).sort((p, q) => p.z - q.z);
    const its = (['L', 'R'] as const).map((s) => ({ s, z: foe.shape.part(`upperarm_${s}`)?.a.z ?? 0 })).sort((p, q) => p.z - q.z);
    for (let i = 0; i < 2; i++) {
      const s = mine[i].s;
      const arm = foe.shape.part(`upperarm_${its[i].s}`);
      const hand = me.shape.part(`hand_${s}`);
      if (!arm || !hand) continue;
      const along = D1.copy(arm.b).sub(arm.a).normalize().clone();
      // from the outside and a little from the front
      const out = new THREE.Vector3(-toward * 0.55, 0.1, i === 0 ? -1 : 1);
      out.addScaledVector(along, -out.dot(along)).normalize();
      // the middle of the arm, or where along it the hand can get to
      const root = me.shape.part(`upperarm_${s}`)?.a ?? hand.a;
      const span = (me.shape.part(`upperarm_${s}`)?.length ?? 1) * hand.bone.matrixWorld.getMaxScaleOnAxis() * 1.9;
      let at = 0.5;
      const far = (x: number): number => T1.copy(arm.a).lerp(arm.b, x).distanceTo(root);
      if (far(at) > span) for (const x of [0.6, 0.7, 0.8, 0.35]) if (far(x) < far(at)) at = x;
      const palm = new THREE.Vector3().copy(arm.a).lerp(arm.b, at).addScaledVector(out, arm.radius(at, out));
      const fingers = new THREE.Vector3().crossVectors(along, out).normalize();
      if (fingers.x * toward < 0) fingers.negate();
      // hand space: y to the fingertips, the palm looks along -x on the left hand and +x on the right (the prop bones)
      const side = s === 'L' ? -1 : 1;
      const x = new THREE.Vector3().copy(out).multiplyScalar(-side);
      M.makeBasis(x, fingers, new THREE.Vector3().crossVectors(x, fingers));
      Q.setFromRotationMatrix(M);
      me.hands?.close(s, 0);
      const reach = hand.length * hand.bone.matrixWorld.getMaxScaleOnAxis();
      const thick = hand.radius(0.45, T1.copy(x).multiplyScalar(side));
      const wrist = palm.addScaledVector(out, thick).addScaledVector(fingers, -reach * 0.3);
      const now = hand.bone.getWorldQuaternion(new THREE.Quaternion());
      // on the way there the hand goes round the outside, not through the chest
      wrist.lerpVectors(hand.a, wrist, this.hold).addScaledVector(out, Math.sin(Math.PI * this.hold) * 0.16);
      me.fight.moveTip(`hand${s}`, wrist, now.slerp(Q, this.hold));
      const miss = T1.setFromMatrixPosition(hand.bone.matrixWorld).distanceTo(wrist);
      // set down on the skin: whatever of the palm is still inside comes out
      for (let step = 0; step < 6; step++) {
        me.shape.moved(`hand${s}`);
        const deep = into(me.shape, hand, arm, false);
        if (deep <= GIVE) break;
        me.fight.moveTip(`hand${s}`, T3.setFromMatrixPosition(hand.bone.matrixWorld).addScaledVector(out, deep - GIVE / 2));
      }
      this.short = i === 0 ? miss : Math.max(this.short, miss);
      this.holding.push([s, arm]);
      if (this.hold < 1) continue; // still on its way: kept out like any other limb
      held.add(hand);
      held.add(arm);
      const fore = me.shape.part(`forearm_${s}`);
      if (fore) held.add(fore);
    }
    this.fingers(me);
  }

  /** The fingers close round the arms held until they touch them. */
  private fingers(me: Body): void {
    if (me.hands) for (const [s, arm] of this.holding) this.wrap(me, s, arm);
  }

  private wrap(me: Body, s: HandSide, arm: Part): void {
    const hand = me.shape.part(`hand_${s}`);
    if (!hand) return;
    let [open, shut] = [0, this.hold];
    for (let step = 0; step < 6; step++) {
      const amount = step === 0 ? shut : (open + shut) / 2;
      me.hands!.close(s, amount);
      me.shape.moved(`hand${s}`);
      if (into(me.shape, hand, arm, true) <= GIVE) {
        open = amount;
        if (step === 0) return;
      } else shut = amount;
    }
    me.hands!.close(s, open);
    me.shape.moved(`hand${s}`);
  }
}
