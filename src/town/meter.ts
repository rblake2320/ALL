/**
 * What this page measures about itself while a test run is on. The list of numbers and their limits is
 * src/shared/townNet/report.ts; nothing else is ever reported. PURE: the time is passed in, so it is tested without a
 * browser.
 */
import { median, p95, packReport, type RunReport } from '../shared/townNet/report';

/** A picture that took longer than this is counted as slow. */
export const SLOW_FRAME_MS = 50;
/** Frame times kept for the 95th value (over a minute at 240 pictures a second); the counters go on beyond it. */
const FRAMES_KEPT = 20_000;

/** What the page knows at the moment of a report. The three running totals only ever grow. */
export interface PageFacts {
  pullsTotal: number;
  stepsTotal: number;
  biggestPullTiles: number;
  memMb: number;
  kpx: number;
  /** Whether a graphics chip draws the pictures. Some browsers do not say which one there is. */
  chip: 'used' | 'none' | 'unknown';
  /** 1 low, 2 medium, 3 high, 4 ultra, 0 unknown. */
  level: number;
  zombies: number;
}

export class RunMeter {
  /** Connections made since the page opened. */
  private connects = 0;
  private from = 0;
  private lastFrame = -1;
  private lastUpdate = -1;
  private hiddenFrom = -1;
  private frames: number[] = [];
  private frameCount = 0;
  private slow = 0;
  private frameMax = 0;
  private hidden = 0;
  private delays: number[] = [];
  private updates = 0;
  private gapMax = 0;
  private chars = 0;
  private pullsBefore = 0;
  private stepsBefore = 0;

  /** Forget what was measured and start a new window. */
  restart(now: number, facts: Pick<PageFacts, 'pullsTotal' | 'stepsTotal'>): void {
    this.from = now;
    this.frames = [];
    this.frameCount = 0;
    this.slow = 0;
    this.frameMax = 0;
    this.hidden = 0;
    if (this.hiddenFrom >= 0) this.hiddenFrom = now;
    this.delays = [];
    this.updates = 0;
    this.gapMax = 0;
    this.chars = 0;
    this.pullsBefore = facts.pullsTotal;
    this.stepsBefore = facts.stepsTotal;
  }

  /** A picture was drawn. */
  frame(now: number): void {
    if (this.lastFrame >= 0) {
      const ms = now - this.lastFrame;
      this.frameCount += 1;
      if (this.frames.length < FRAMES_KEPT) this.frames.push(ms);
      if (ms > SLOW_FRAME_MS) this.slow += 1;
      this.frameMax = Math.max(this.frameMax, ms);
    }
    this.lastFrame = now;
  }
  /** A position report arrived. A lost connection counts as waiting: that is what the player sees. */
  update(now: number): void {
    this.updates += 1;
    if (this.lastUpdate >= 0) this.gapMax = Math.max(this.gapMax, now - this.lastUpdate);
    this.lastUpdate = now;
  }
  delay(ms: number): void {
    this.delays.push(ms);
  }
  received(chars: number): void {
    this.chars += chars;
  }
  connected(): void {
    this.connects += 1;
  }
  /** The tab went to the background or came back. Time spent there is neither a slow picture nor a wait. */
  setHidden(hidden: boolean, now: number): void {
    if (hidden) {
      if (this.hiddenFrom < 0) this.hiddenFrom = now;
      return;
    }
    if (this.hiddenFrom >= 0) this.hidden += now - this.hiddenFrom;
    this.hiddenFrom = -1;
    this.lastFrame = -1;
    this.lastUpdate = -1;
  }

  /** The report for the time since the last one, and a new window. */
  take(now: number, f: PageFacts): RunReport {
    const hiddenMs = this.hidden + (this.hiddenFrom >= 0 ? now - this.hiddenFrom : 0);
    const waiting = this.lastUpdate >= 0 && this.hiddenFrom < 0 ? now - this.lastUpdate : 0;
    const d = packReport({
      ms: now - this.from, hiddenMs,
      frames: this.frameCount, frameP95: p95(this.frames), frameMax: this.frameMax, slowFrames: this.slow,
      delay: median(this.delays), delayMax: Math.max(0, ...this.delays),
      updates: this.updates, gapMax: Math.max(this.gapMax, waiting),
      pulls: f.pullsTotal - this.pullsBefore, pullCm: f.biggestPullTiles * 100, steps: f.stepsTotal - this.stepsBefore,
      connects: this.connects, kb: this.chars / 1024,
      memMb: f.memMb, kpx: f.kpx, noGpu: { used: 0, none: 1, unknown: 2 }[f.chip], zombies: f.zombies, level: f.level,
    });
    this.restart(now, f);
    return d;
  }
}
