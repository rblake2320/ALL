/** Game controllers: the standard layout, sticks that rest off centre, broken pads, and finding the next menu button. */
import { describe, expect, it } from 'vitest';
import { BTN } from '../../../src/arcade/moves';
import { CONTROL_ROWS, HOLD } from '../../../src/ui/arcade/controls';
import { HoldRepeat, allPadsMask, nextBox, PAD_BUTTONS, PAD_LABELS, PadGate, padMask, padStyle, type PadLike } from '../../../src/ui/arcade/gamepad';

const pad = (down: number[] = [], axes: number[] = [0, 0, 0, 0], id = 'Xbox Wireless Controller'): PadLike => ({
  id, connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })),
});

describe('game controllers', () => {
  it('reaches every fight button, and names each one in the help', () => {
    expect(new Set(Object.values(PAD_BUTTONS))).toEqual(new Set(Object.keys(HOLD)));
    for (const [i, name] of Object.entries(PAD_BUTTONS)) expect(padMask(pad([Number(i)]))).toBe(HOLD[name]);
    for (const l of Object.values(PAD_LABELS)) for (const r of CONTROL_ROWS) expect(l[r.id]).toBeTruthy();
  });
  it('a worn stick at rest does nothing; a push walks, ducks or jumps', () => {
    for (const drift of [0.2, -0.35, 0.49]) expect(padMask(pad([], [drift, drift]))).toBe(0);
    expect(padMask(pad([], [1, 0]))).toBe(BTN.right);
    expect(padMask(pad([], [-0.9, 0.9]))).toBe(BTN.left | BTN.down);
    expect(padMask(pad([], [0.8, -0.55]))).toBe(BTN.right); // slightly up while walking is not a jump
    expect(padMask(pad([], [0, -1]))).toBe(BTN.up);
  });
  it('triggers that only report a value count when pulled past half', () => {
    const p = pad();
    (p.buttons as { pressed: boolean; value: number }[])[7] = { pressed: false, value: 0.8 };
    expect(padMask(p)).toBe(BTN.power);
    (p.buttons as { pressed: boolean; value: number }[])[7] = { pressed: false, value: 0.3 };
    expect(padMask(p)).toBe(0);
  });
  it('a broken pad reads as nothing pressed', () => {
    for (const p of [{ id: 'x', connected: true, axes: [NaN, Infinity], buttons: [] }, { id: '', connected: true }, { id: 'x', connected: true, axes: ['1'], buttons: [null, {}] }]) expect(padMask(p as never)).toBe(0);
    expect(allPadsMask([pad([2]), pad([0])])).toBe(BTN.punch | BTN.kick);
    expect(allPadsMask()).toBe(0); // no Gamepad API here
  });
  it('the press that closed a menu does not come out as a move until it is let go', () => {
    const g = new PadGate();
    g.hold(BTN.grab);
    expect(g.read(BTN.grab)).toBe(0);
    expect(g.read(BTN.grab | BTN.punch)).toBe(BTN.punch);
    expect(g.read(0)).toBe(0);
    expect(g.read(BTN.grab)).toBe(BTN.grab);
  });
  it('knows a PlayStation pad from its name or maker number', () => {
    expect(padStyle('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('playstation');
    expect(padStyle('Xbox 360 Controller')).toBe('xbox');
    expect(padStyle(null)).toBe('xbox');
  });
  it('menus: goes to the nearest button that way, across uneven rows, and stops at the edge', () => {
    const b = (left: number, top: number, width = 80, height = 40) => ({ left, top, width, height });
    const grid = [b(0, 0), b(100, 0), b(200, 0), b(0, 60), b(100, 60), b(0, 200, 300)];
    expect(nextBox(grid, grid[0], 'right')).toBe(1);
    expect(nextBox(grid, grid[1], 'down')).toBe(4);
    expect(nextBox(grid, grid[2], 'down')).toBe(4); // the next row, not the one after it that lies straight below
    expect(nextBox(grid, grid[5], 'up')).toBeGreaterThanOrEqual(3);
    expect(nextBox(grid, grid[0], 'left')).toBe(-1);
    expect(nextBox([], grid[0], 'up')).toBe(-1);
    // the far button in the same row, not a wide row just above it (Fight, past Controls and tips)
    expect(nextBox([b(250, 640, 770, 24), b(920, 684, 100)], b(255, 684, 176), 'right')).toBe(1);
  });
});

describe('holding a direction in a menu', () => {
  const count = (frames: number, ms: number): number => {
    const h = new HoldRepeat();
    let n = 0;
    for (let i = 0; i < frames; i++) if (h.moves('down', i * ms)) n++;
    return n;
  };
  it('a short press moves once, even when every frame takes half a second', () => {
    expect(count(3, 16)).toBe(1);
    expect(count(3, 500)).toBe(1);
  });
  it('a held one repeats, and letting go or changing direction starts again', () => {
    expect(count(60, 16)).toBeGreaterThan(4);
    const h = new HoldRepeat();
    expect([h.moves('down', 0), h.moves('', 16), h.moves('down', 32), h.moves('up', 48), h.moves('', 64)]).toEqual([true, false, true, true, false]);
  });
});
