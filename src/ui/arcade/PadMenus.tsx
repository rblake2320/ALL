/**
 * Menus with a game controller: the pad or left stick moves the focus, the bottom button presses, the right one goes back
 * and Menu/Options pauses a fight. Works on the main menu, the mode menu, fighter choice and every window over them.
 * Reads the pads only while one is connected.
 */
import { useEffect } from 'preact/hooks';
import { useGame } from '../hooks';
import { connectedPads, nextBox, PAD, padMask, padPressed, type Dir } from './gamepad';
import { BTN } from '../../arcade/moves';

const SCREENS = new Set(['menu', 'modes', 'arcade']);
const TARGETS = 'button:not([disabled]), a[href], summary, select, input:not([disabled]), [role="radio"]:not([aria-disabled="true"])';
const FIRST_REPEAT_MS = 380;
const REPEAT_MS = 130;

function topLayer(): HTMLElement | null {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  return dialogs[dialogs.length - 1] ?? document.querySelector<HTMLElement>('.sh-screen');
}
function targets(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(TARGETS)).filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
  });
}
function go(dir: Dir): void {
  const root = topLayer();
  if (!root) return;
  const list = targets(root);
  const here = document.activeElement as HTMLElement | null;
  const at = here && root.contains(here) && here !== root ? here : null;
  const others = list.filter((e) => e !== at);
  const to = at ? others[nextBox(others.map((e) => e.getBoundingClientRect()), at.getBoundingClientRect(), dir)] : list[0];
  to?.focus();
  to?.scrollIntoView({ block: 'nearest' });
}
function escape(): void {
  const o = { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true };
  const at = document.activeElement ?? document.body;
  at.dispatchEvent(new KeyboardEvent('keydown', o));
  at.dispatchEvent(new KeyboardEvent('keyup', o));
}

export function PadMenus() {
  const game = useGame();
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    let raf = 0;
    let was = { dir: '' as Dir | '', accept: true, back: true, start: true };
    let repeatAt = 0;
    const tick = (now: number) => {
      const pads = connectedPads();
      if (pads.length === 0) {
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(tick);
      const mask = pads.reduce((m, p) => m | padMask(p), 0);
      const dir: Dir | '' = mask & BTN.up ? 'up' : mask & BTN.down ? 'down' : mask & BTN.left ? 'left' : mask & BTN.right ? 'right' : '';
      const any = (i: number) => pads.some((p) => padPressed(p, i));
      const is = { dir, accept: any(PAD.accept), back: any(PAD.back), start: any(PAD.start) };
      const before = was;
      was = is;
      if (!SCREENS.has(game.screen) || !document.hasFocus()) return;
      const fighting = document.querySelector('.ar-fight') !== null && document.querySelector('[role="dialog"], [role="alertdialog"]') === null;
      if (fighting) {
        if (is.start && !before.start) escape(); // the fight's own Escape key pauses it
        return;
      }
      if (is.dir || is.accept || is.back) document.documentElement.classList.add('pad-nav');
      const ready = is.start && !before.start ? topLayer()?.querySelector<HTMLElement>('[data-testid="arcade-start"]') : null;
      if (ready) ready.click(); // Menu/Options starts the fight straight from fighter choice
      else if (is.dir && (is.dir !== before.dir || now >= repeatAt)) {
        repeatAt = now + (is.dir !== before.dir ? FIRST_REPEAT_MS : REPEAT_MS);
        go(is.dir);
      } else if (is.accept && !before.accept) {
        const at = document.activeElement as HTMLElement | null;
        if (at && at !== document.body && topLayer()?.contains(at)) at.click();
        else go('down');
      } else if ((is.back && !before.back) || (is.start && !before.start && document.querySelector('.ar-fight'))) escape();
    };
    const begin = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const mouse = () => document.documentElement.classList.remove('pad-nav');
    begin();
    window.addEventListener('gamepadconnected', begin);
    window.addEventListener('pointerdown', mouse);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('gamepadconnected', begin);
      window.removeEventListener('pointerdown', mouse);
      mouse();
    };
  }, [game]);
  return null;
}
