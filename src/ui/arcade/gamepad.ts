/**
 * Game controllers (docs/ARCADE_FIGHT.md): reads any connected pad with the browser's standard button layout. Pure
 * except `connectedPads`; a pad that reports nonsense reads as nothing pressed.
 */
import { BTN } from '../../arcade/moves';
import { HOLD, type HoldName } from './controls';

export type PadLike = Pick<Gamepad, 'id' | 'connected' | 'axes'> & { buttons: readonly { pressed: boolean; value?: number }[] };

/** Standard layout index → fight button. Both shoulder buttons block; the left trigger is the special power. */
export const PAD_BUTTONS: Readonly<Record<number, HoldName>> = {
  0: 'kick', 1: 'grab', 2: 'punch', 3: 'heavy', 4: 'block', 5: 'block', 6: 'special', 7: 'power', 12: 'up', 13: 'down', 14: 'left', 15: 'right',
};
export const PAD = { accept: 0, back: 1, start: 9 } as const;
/** A stick must be pushed past half way: worn sticks rest off centre. */
const DEAD = 0.5;

const on = (p: PadLike, i: number): boolean => {
  const b = p.buttons?.[i];
  return !!b && (b.pressed === true || (typeof b.value === 'number' && b.value > 0.5));
};
const axis = (p: PadLike, i: number): number => {
  const v = p.axes?.[i];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

/** The fight buttons a pad holds. */
export function padMask(p: PadLike): number {
  let m = 0;
  for (const [i, name] of Object.entries(PAD_BUTTONS)) if (on(p, Number(i))) m |= HOLD[name];
  const [x, y] = [axis(p, 0), axis(p, 1)];
  if (x > DEAD) m |= BTN.right;
  else if (x < -DEAD) m |= BTN.left;
  // up needs a clearer push than sideways, or walking turns into jumping
  if (y < -0.65) m |= BTN.up;
  else if (y > DEAD) m |= BTN.down;
  return m;
}

export const padPressed = (p: PadLike, index: number): boolean => on(p, index);

export function connectedPads(): PadLike[] {
  try {
    return Array.from(navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p && p.connected);
  } catch {
    return []; // blocked by the page's permissions
  }
}

/** Everything held on any pad. */
export function allPadsMask(pads: readonly PadLike[] = connectedPads()): number {
  let m = 0;
  for (const p of pads) m |= padMask(p);
  return m;
}

/**
 * Buttons that count for the fight: what was already held when the fight went on (the press that closed a menu) is
 * ignored until it is let go.
 */
export class PadGate {
  private ignore = 0;
  hold(mask: number): void {
    this.ignore = mask;
  }
  read(mask: number): number {
    this.ignore &= mask;
    return mask & ~this.ignore;
  }
}

/** What is printed on the pad's buttons. */
export type PadStyle = 'xbox' | 'playstation';
export function padStyle(id: unknown): PadStyle {
  return typeof id === 'string' && /054c|sony|playstation|dualshock|dualsense/i.test(id) ? 'playstation' : 'xbox';
}
export const PAD_LABELS: Readonly<Record<PadStyle, Readonly<Record<string, string>>>> = {
  xbox: { move: '←  →', jump: '↑', duck: '↓', block: 'LB / RB', punch: 'X', kick: 'A', heavy: 'Y', grab: 'B', power: 'RT', power2: '↓ + RT', special: 'LT', pause: 'Menu' },
  playstation: { move: '←  →', jump: '↑', duck: '↓', block: 'L1 / R1', punch: '□', kick: '✕', heavy: '△', grab: '○', power: 'R2', power2: '↓ + R2', special: 'L2', pause: 'Options' },
};

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export type Dir = 'left' | 'right' | 'up' | 'down';

/** The box to go to from `from` in a direction: the nearest one that way, sideways distance counting double. -1 = none. */
export function nextBox(boxes: readonly Box[], from: Box, dir: Dir): number {
  const mid = (b: Box): [number, number] => [b.left + b.width / 2, b.top + b.height / 2];
  const [x, y] = mid(from);
  let best = -1;
  let score = Infinity;
  boxes.forEach((b, i) => {
    const [bx, by] = mid(b);
    const [dx, dy] = [bx - x, by - y];
    const along = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
    if (along <= 2) return;
    const vertical = dir === 'up' || dir === 'down';
    // side by side boxes that overlap on the other axis have no sideways distance at all
    const gap = vertical ? Math.max(0, Math.abs(dx) - (b.width + from.width) / 2) : Math.max(0, Math.abs(dy) - (b.height + from.height) / 2);
    // left and right stay in the row while the row has anything that way
    const s = along + gap * 2 + (!vertical && gap > 0 ? 1e6 : 0) + (vertical ? Math.abs(dx) : Math.abs(dy)) * 0.15;
    if (s < score) {
      score = s;
      best = i;
    }
  });
  return best;
}

/**
 * When a held direction moves the focus: at once, then again and again while it stays down. Time alone is not enough:
 * on a machine that stalls, one short press can span the whole delay, so it must also have been seen held for some frames.
 */
export class HoldRepeat {
  private dir: Dir | '' = '';
  private at = 0;
  private seen = 0;
  constructor(
    private readonly first = 380,
    private readonly next = 130,
    private readonly frames = 6,
  ) {}
  moves(dir: Dir | '', now: number): boolean {
    if (dir !== this.dir) {
      this.dir = dir;
      this.seen = 0;
      this.at = now + this.first;
      return dir !== '';
    }
    if (dir === '' || ++this.seen < this.frames || now < this.at) return false;
    this.at = now + this.next;
    return true;
  }
}
