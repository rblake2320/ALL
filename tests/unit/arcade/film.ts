/** Throws one blow in the real arcade stage, with real character files, and measures the drawn bodies while it runs. */
import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createFight, step, type FightState } from '../../../src/arcade/engine';
import { BTN, RULES } from '../../../src/arcade/moves';
import { createArcadeStage } from '../../../src/render/arcade/arcadeStage';
import { deepest, gapBetween, skinned } from './meshDepth';

/** The bodies that can fight, by name; a test fills it. */
export const files = new Map<string, THREE.Object3D>();
export const BLOWS = { jab: BTN.punch, kick: BTN.kick, sweep: BTN.down | BTN.kick, heavy: BTN.heavy, uppercut: BTN.down | BTN.heavy, grab: BTN.grab } as const;

export interface Look {
  depth: number;
  where: string;
  /** Gap between each gripping hand and an arm in the middle of a hold; null when nobody was held. */
  grip: number[] | null;
  /** Largest jump of a body from one frame to the next that the fight itself does not explain (metres). */
  jump: number;
  fight: string;
}
export interface Shot {
  gap?: number;
  /** Middle between the fighters (mm). */
  at?: number;
  side?: 0 | 1;
  frames?: number;
  /** Frames the button is held. */
  hold?: number;
  every?: number;
  measure?: boolean;
  level?: 'low' | 'medium';
  /** Called with both drawn bodies after every frame. */
  each?: (bodies: THREE.Object3D[], frame: number) => void;
}
/** The body on the right of the last film. */
export let victim: THREE.Object3D | null = null;
/** Throw one blow in the real stage and measure the drawn bodies while it runs. */
export async function film(a: string, b: string, press: number, { gap = 700, at = 0, side = 0, frames = 45, hold = 2, every = 2, measure = true, level = 'medium', each }: Shot = {}): Promise<Look> {
  const roots: THREE.Object3D[] = [];
  const characters = {
    create: () => {
      const root = new THREE.Group();
      // the first two are the fighters, the rest is the crowd
      if (roots.length < 2) {
        root.add(clone(files.get(roots.length === 0 ? a : b)!));
        roots.push(root);
      }
      return { root, update: () => undefined, setAnim: () => undefined, setExpression: () => undefined, setHighlight: () => undefined, dispose: () => undefined };
    },
  };
  // no WebGL in Node: everything runs but the drawing
  const warn = (k: string, m: string, e: unknown): void => {
    if (k !== 'arcade-gl') throw e ?? new Error(`${k} ${m}`);
  };
  const stage = createArcadeStage({} as HTMLCanvasElement, { characters: characters as never, models: null, warn: { warn } as never, quality: { level, shadows: false, environment: false } as never, pixelRatio: 1, reduceMotion: false });
  try {
    stage.setFighters({} as never, {} as never);
    await new Promise((r) => setTimeout(r, 0));
    stage.setBlood(true);
    victim = roots[1];
    const s: FightState = createFight();
    const places = (): [{ x: number; y: number }, { x: number; y: number }] => s.fighters.map(({ x, y }) => ({ x, y })) as never;
    while (s.phase !== 'fight') step(s, 0, 0);
    [s.fighters[0].x, s.fighters[1].x] = [at - gap / 2, at + gap / 2];
    for (let i = 0; i < 40; i++) stage.frame({ state: s, before: places(), alpha: 1, events: [] }, 1 / 60);
    const look: Look = { depth: 0, where: '', grip: null, jump: 0, fight: '' };
    const drawn = () => roots.map((r) => r.getWorldPosition(new THREE.Vector3()).x);
    let was = drawn();
    for (let i = 0; i < frames; i++) {
      const before = places();
      const buttons = i < hold ? press : 0;
      const events = step(s, side === 0 ? buttons : 0, side === 1 ? buttons : 0);
      stage.frame({ state: s, before, alpha: 1, events }, 1 / 60);
      const now = drawn();
      // the shake of a held blow is meant
      const flying = s.fighters.some((f) => f.y > 0);
      if (s.hitstop === 0) now.forEach((x, k) => (look.jump = Math.max(look.jump, Math.abs(x - was[k] - (s.fighters[k].x - before[k].x) / 1000) / (flying ? 1.7 : 1))));
      was = now;
      each?.(roots, i);
      if (!measure || i % every) continue;
      const [A, B] = roots.map(skinned);
      for (const [x, y] of [[A, B], [B, A]]) {
        const d = deepest(x, y, look.depth);
        if (d.from) Object.assign(look, { depth: d.depth, where: `${d.from} in ${d.into}, frame ${i}` });
      }
      const other = s.fighters[side === 0 ? 1 : 0];
      if (!look.grip && other.act === 'thrown' && other.t >= 9 && other.t < RULES.holdFrames) {
        const [me, foe] = side === 0 ? [A, B] : [B, A];
        look.grip = ['L', 'R'].map((h) => gapBetween(me, foe, new RegExp(`^(hand|fingers\\d)_${h}`), /^(upperarm|forearm|shoulder)/));
      }
    }
    look.fight = JSON.stringify(s);
    return look;
  } finally {
    stage.dispose();
  }
}
