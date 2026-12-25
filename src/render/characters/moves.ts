/**
 * A body's movements at the size the player chose (W-191).
 *
 * Most movements grow and shrink with the body. Some meet a world that stays as it is: a seat is as high for everybody, a
 * counter too, a bed is as long. Those are fitted again for each size (clipFit.ts), when they are first played. What a
 * small zombie cannot reach from the floor it reaches from a stool, or on a cushion.
 */
import type * as THREE from 'three';
import { DIM } from '../../shared/dimensions';
import type { AnyAnimState } from '../../shared/appearance';
import { atSize, GAITS, IN_BED, paceOf, roomToCarry, shoulderHeight, STRIDES, WORK_CLIPS, type FitBody, type Size } from './clipFit';
import { seatContactHeight } from './plan';

/** Something a body stands or sits on besides the floor or its seat. */
export interface Support {
  /** 'none': under water, nobody sees it. */
  kind: 'stool' | 'cushion' | 'none';
  height: number;
}

export interface Moves {
  /** So many times as tall as the model. */
  readonly by: number;
  /** The movements are made for this size; else the body as it is, scaled as it plays them. */
  readonly sized: boolean;
  clip(name: AnyAnimState): THREE.AnimationClip | null;
  readonly mirrored: Map<string, THREE.AnimationClip>;
  readonly carryPose: Map<string, THREE.Quaternion>;
  support(name: AnyAnimState): Support | null;
  /** How fast the body walks when it plays this clip as it is (m/s, model size: the scale comes on top). */
  pace(name: AnyAnimState): number;
}

/** What makes the movements of one body. */
export interface MovesSource {
  clip(name: AnyAnimState): THREE.AnimationClip | null;
  readonly mirrored: Map<string, THREE.AnimationClip>;
  readonly carryPose: Map<string, THREE.Quaternion>;
  /** The body as it is during a clip; null when it cannot be measured. */
  fit(name: AnyAnimState): FitBody | null;
  /** The body the clips were made on. */
  readonly made: FitBody | null;
  /** The clip fitted to `body`, this body at another size. */
  refit(name: AnyAnimState, body: FitBody, seat: number, size: Size): THREE.AnimationClip | null;
}

/** Work that is done standing, on something as high as a counter. */
const AT_COUNTER: ReadonlySet<string> = new Set(['cook', 'washHands', 'stitch', 'embalm', 'paint']);
/** What is done sitting, at a table. */
const AT_TABLE: ReadonlySet<string> = new Set(['sitEat', 'sitComputer', 'sitChess']);
/** A stool or a cushion lower than this is not worth it (m). */
const [LOWEST_STOOL, LOWEST_CUSHION] = [0.15, 0.04];
/** Sizes this near to the model's own share its movements. */
const SAME = 0.02;
/** Sizes of one body kept ready: a household has at most a few of the same body. */
const KEPT = 8;

/** What a body with these shoulders needs for a movement, `made` being the body the movement was made on. */
export function supportFor(name: string, body: FitBody, made: FitBody): Support | null {
  const [mine, theirs] = [shoulderHeight(body), shoulderHeight(made)];
  const round = (m: number, step: number): number => Math.round(m / step) * step;
  if (AT_COUNTER.has(name)) {
    const height = round(DIM.COUNTER_HEIGHT * (1 - mine.standing / theirs.standing), 0.05);
    return height >= LOWEST_STOOL ? { kind: 'stool', height } : null;
  }
  if (AT_TABLE.has(name)) {
    const height = round((DIM.TABLE_HEIGHT - DIM.SEAT_HEIGHT) * (1 - mine.seated / theirs.seated), 0.01);
    return height >= LOWEST_CUSHION ? { kind: 'cushion', height } : null;
  }
  if (name === 'bath') {
    const height = round(theirs.seated - mine.seated, 0.01);
    return height >= LOWEST_CUSHION ? { kind: 'none', height } : null;
  }
  return null;
}

/** Whether a movement has to be made again for another size. */
export const meetsWorld = (name: AnyAnimState): boolean => seatContactHeight(name) > 0 || WORK_CLIPS.has(name) || IN_BED.has(name) || STRIDES.has(name);

/** Fast forward plays a walk at most this many times as fast as it was made: legs beyond that are a blur. */
const FASTEST = 3.4;

/** How fast a walk plays so that the feet cover the ground. `speed`: the body's, in units of the plain walk (ZombieRig.setMoveSpeed); `pace`: Moves.pace at the body's size. */
export function walkRate(speed: number, pace: number): number {
  return pace > 0 ? Math.min(FASTEST, (speed * GAITS.walk) / pace) : speed;
}

/** The movements of a body at any size. */
export class SizedMoves {
  readonly own: Moves;
  private readonly sizes = new Map<number, Moves>();

  constructor(private readonly src: MovesSource) {
    const paces = new Map<string, number>();
    this.own = {
      by: 1,
      sized: false,
      clip: (name) => src.clip(name),
      mirrored: src.mirrored,
      get carryPose() {
        return src.carryPose;
      },
      support: () => null,
      pace: (name) => this.pace(paces, name, src.clip(name)),
    };
  }

  /** The body `by` times as tall as its model. */
  at(by: number): Moves {
    if (!(Math.abs(by - 1) > SAME) || !this.src.made || !this.src.fit('idle')) return this.own;
    const key = Math.round(by * 1000);
    let have = this.sizes.get(key);
    if (have) this.sizes.delete(key); // to the end: the one asked for last goes last
    else have = this.make(by);
    this.sizes.set(key, have);
    if (this.sizes.size > KEPT) this.sizes.delete(this.sizes.keys().next().value!);
    return have;
  }

  private make(by: number): Moves {
    const { src } = this;
    const bodies = new Map<FitBody, FitBody>();
    const bodyFor = (name: AnyAnimState): FitBody => {
      const fit = src.fit(name)!;
      let b = bodies.get(fit);
      if (!b) bodies.set(fit, (b = atSize(fit, by)));
      return b;
    };
    const clips = new Map<string, THREE.AnimationClip | null>();
    const supports = new Map<string, Support | null>();
    const paces = new Map<string, number>();
    let carrying: Map<string, THREE.Quaternion> | null = null;
    const moves: Moves = {
      by,
      sized: true,
      mirrored: new Map(),
      support: (name) => {
        let s = supports.get(name);
        if (s === undefined) supports.set(name, (s = supportFor(name, bodyFor('idle'), src.made!)));
        return s;
      },
      clip: (name) => {
        let c = clips.get(name);
        if (c !== undefined) return c;
        const own = src.clip(name);
        if (!own || !meetsWorld(name)) c = own;
        else {
          const on = moves.support(name);
          const seat = seatContactHeight(name);
          c = src.refit(name, bodyFor(name), seat > 0 ? seat + (on?.height ?? 0) : 0, { by, up: seat > 0 ? 0 : on?.height ?? 0 }) ?? own;
        }
        clips.set(name, c);
        return c;
      },
      get carryPose() {
        return (carrying ??= roomToCarry(src.carryPose, bodyFor('idle'), [moves.clip('idle'), moves.clip('walk')]));
      },
      pace: (name) => this.pace(paces, name, moves.clip(name)),
    };
    return moves;
  }

  private pace(known: Map<string, number>, name: AnyAnimState, clip: THREE.AnimationClip | null): number {
    let p = known.get(name);
    if (p === undefined) {
      const fit = this.src.fit(name);
      known.set(name, (p = clip && fit ? paceOf(clip, fit) : NaN));
    }
    return p;
  }
}

/** A height that has stood for this long is chosen (ms): its movements are made then. */
export const SETTLED = 600;

/** What a body does most, first. */
const FIRST: readonly AnyAnimState[] = ['idle', 'walk', 'talk', 'listen', 'sit', 'sitTV', 'sitEat', 'sleep', 'cook', 'standEat', 'shower', 'washHands', 'pickup'];

/**
 * Fit a body's movements before they are needed, one at a time, whenever the page has nothing better to do: fitting one
 * takes 5 to 50 ms, which would be seen as a stutter if it happened when a zombie sits down. One that is needed sooner is
 * fitted on the spot. Outside a browser nothing is done ahead. `after`: not before this many ms, for a height that is
 * still being chosen.
 */
export function fitAhead(tpl: { clip(name: AnyAnimState): unknown }, names: Iterable<string>, wanted: () => boolean, after = 0): void {
  if (typeof window === 'undefined') return;
  if (after > 0) {
    window.setTimeout(() => wanted() && fitAhead(tpl, names, wanted), after);
    return;
  }
  const rest = new Set<AnyAnimState>([...FIRST, ...(names as Iterable<AnyAnimState>)]);
  const soon = (work: (left: () => number) => void): void => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback((d) => work(() => d.timeRemaining()), { timeout: 4000 });
    else window.setTimeout(() => work(() => 0), 120);
  };
  const next = (left: () => number): void => {
    if (!wanted()) return;
    do {
      const name = rest.values().next().value;
      if (name === undefined) return;
      rest.delete(name);
      tpl.clip(name);
    } while (left() > 12);
    soon(next);
  };
  soon(next);
}
