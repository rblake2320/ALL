/**
 * Walks a zombie up and down the street by itself, for test runs on screens nobody is sitting at. It behaves like a
 * player: it heads for a place, stands a moment, and sets off again. PURE and repeatable (its own number sequence).
 */
import { PLAYER_RADIUS, type WalkArea } from '../shared/townNet/street';

const ARRIVED = 0.4;
/** A walk that takes longer than this is given up (somebody else moved the zombie, or it cannot get there). */
const GIVE_UP_MS = 12_000;
/** How far it heads at most, in tiles, so that it stays near the others. */
const REACH = 9;

export class AutoWalk {
  private seed: number;
  private target: { x: number; z: number } | null = null;
  private since = 0;
  private restUntil = 0;

  constructor(private readonly area: WalkArea, seed: number) {
    this.seed = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5bf03635) >>> 0;
  }
  private rnd(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 0x100000000;
  }

  /** The direction (world axes) for the next step of a zombie standing at (x, z). */
  next(x: number, z: number, now: number): { mx: number; mz: number } {
    const still = { mx: 0, mz: 0 };
    if (now < this.restUntil) return still;
    if (this.target && now - this.since > GIVE_UP_MS) this.target = null;
    if (!this.target) {
      const r = this.area.rects;
      const x0 = r[0].x0 + PLAYER_RADIUS;
      const x1 = r[r.length - 1].x1 - PLAYER_RADIUS;
      const z0 = r[0].z0 + PLAYER_RADIUS;
      const z1 = r[0].z1 - PLAYER_RADIUS;
      const middle = (x0 + x1) / 2;
      // stays within REACH of the middle of the street, where everybody arrives
      const lo = Math.max(x0, middle - REACH);
      const hi = Math.min(x1, middle + REACH);
      this.target = { x: lo + this.rnd() * (hi - lo), z: z0 + this.rnd() * (z1 - z0) };
      this.since = now;
    }
    const dx = this.target.x - x;
    const dz = this.target.z - z;
    const d = Math.hypot(dx, dz);
    if (!(d > ARRIVED)) {
      this.target = null;
      this.restUntil = now + 300 + this.rnd() * 1500;
      return still;
    }
    return { mx: dx / d, mz: dz / d };
  }
}
