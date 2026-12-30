/** Arcade Fight controls: keys and on-screen buttons to the engine's button mask. Pure. */
import { BTN, type ButtonName } from '../../arcade/moves';

/** Every key works by position (KeyboardEvent.code), so other keyboard layouts keep the same hand shape. */
export const ARCADE_KEYS: Readonly<Record<string, ButtonName>> = {
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyJ: 'punch', KeyK: 'kick', KeyL: 'heavy', KeyU: 'grab', KeyI: 'power',
  Space: 'block',
};

/** What the help shows, one row each. */
export const CONTROL_ROWS: readonly { id: string; keys: readonly string[] }[] = [
  { id: 'move', keys: ['A', 'D'] },
  { id: 'jump', keys: ['W'] },
  { id: 'duck', keys: ['S'] },
  { id: 'block', keys: ['Space'] },
  { id: 'punch', keys: ['J'] },
  { id: 'kick', keys: ['K'] },
  { id: 'heavy', keys: ['L'] },
  { id: 'grab', keys: ['U'] },
  { id: 'power', keys: ['I'] },
  { id: 'power2', keys: ['S', 'I'] },
];

/** Collects what is held from every source, so letting go on the screen never lets go of a key. */
export class HeldButtons {
  private readonly held = new Map<string, number>();

  press(source: string, button: ButtonName): void {
    this.held.set(source, BTN[button]);
  }
  release(source: string): void {
    this.held.delete(source);
  }
  clear(): void {
    this.held.clear();
  }
  get mask(): number {
    let m = 0;
    for (const b of this.held.values()) m |= b;
    return m;
  }
}
