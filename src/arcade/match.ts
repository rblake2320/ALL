/**
 * One Arcade Fight match on the clock: turns real time into whole engine frames, asks the computer for its buttons and
 * collects what happened for the picture and the sound. No drawing, no DOM.
 */
import { aiButtons, createAi, type AiState } from './ai';
import { cleanButtons, createFight, step, type FightOptions, type FightEvent, type FightState } from './engine';
import { FPS } from './moves';

/** Engine frames one drawn frame may run. More is dropped: a long stall slows the fight, it never skips ahead. */
export const MAX_STEPS = 4;
/** After a knock-out the last hit plays in slow motion (real seconds, and the speed). */
export const KO_SLOW_SECONDS = 1.1;
export const KO_SLOW_RATE = 0.3;

export interface FighterView {
  x: number;
  y: number;
}

export class ArcadeMatch {
  readonly state: FightState;
  readonly ai: AiState;
  /** Positions one engine frame ago, for smooth drawing between frames. */
  readonly before: [FighterView, FighterView] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  /** 0..1 between the last two engine frames. */
  alpha = 0;
  /** Set to hold the second fighter's buttons from outside instead of the computer (browser checks). */
  rival: (() => number) | null = null;
  private acc = 0;
  private slow = 0;

  constructor(
    level: unknown,
    seed: unknown,
    /** False = no slow motion (Reduce motion). */
    private readonly slowMotion = true,
    options: FightOptions = {},
  ) {
    this.state = createFight({ seed, ...options });
    this.ai = createAi(level, seed);
    this.remember();
  }

  private remember(): void {
    this.state.fighters.forEach((f, i) => {
      this.before[i].x = f.x;
      this.before[i].y = f.y;
    });
  }

  /** One engine frame with both sides' buttons given (browser checks drive a fight by hand with it). */
  drive(a: unknown, b: unknown): FightEvent[] {
    this.remember();
    return step(this.state, cleanButtons(a), cleanButtons(b));
  }

  /** Advance by `dt` real seconds with the player's buttons held. Returns what happened. */
  advance(dt: number, buttons: unknown): FightEvent[] {
    const t = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    const rate = this.slow > 0 ? KO_SLOW_RATE : 1;
    this.slow = Math.max(0, this.slow - t);
    this.acc += t * FPS * rate;
    let n = Math.floor(this.acc + 1e-6);
    this.acc = Math.max(0, this.acc - n);
    n = Math.min(n, MAX_STEPS);
    const out: FightEvent[] = [];
    const held = cleanButtons(buttons);
    for (let i = 0; i < n; i++) {
      this.remember();
      const round = this.state.round;
      const cpu = this.rival ? cleanButtons(this.rival()) : aiButtons(this.ai, this.state, 1);
      const ev = step(this.state, held, cpu);
      if (this.state.round !== round) this.remember(); // a new round starts in place, nobody slides there
      for (const e of ev) {
        out.push(e);
        if (e.type === 'roundEnd' && e.ending === 'ko' && this.slowMotion) this.slow = KO_SLOW_SECONDS;
      }
    }
    this.alpha = Math.min(1, this.acc);
    return out;
  }
}
