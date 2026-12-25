/**
 * The invite this page was opened with. It arrives in the part of the address after "#", which browsers never send to
 * a server and never put in a log, and is taken out of the address bar at once. The page remembers it on this device,
 * so the plain address works next time.
 */
import { INVITE, isCode } from '../shared/townNet/seal';

const KEY = 'street.invite';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface InvitePlace {
  hash: string;
  /** Take the part after "#" out of the address bar and out of the history. */
  clearHash(): void;
  /** This window's own memory: two windows with different invites keep them when they are reloaded. */
  session: Store | null;
  /** This device's memory. */
  device: Store | null;
}

const read = (s: Store | null): string | null => {
  try {
    const v = s?.getItem(KEY);
    return isCode(INVITE, v) ? v : null;
  } catch {
    return null;
  }
};
const write = (s: Store | null, v: string | null): void => {
  try {
    if (v === null) s?.removeItem(KEY);
    else s?.setItem(KEY, v);
  } catch {
    /* a browser that keeps nothing: the invite works for this visit */
  }
};

/** The invite in the address, else the one remembered; null when there is none, '' when the address holds a broken one. */
export function takeInvite(p: InvitePlace): string | null {
  let code: string | null = null;
  if (p.hash.length > 1) {
    const v = new URLSearchParams(p.hash.slice(1)).get('i');
    if (isCode(INVITE, v)) code = v;
    p.clearHash();
    if (v !== null && code === null) return '';
  }
  code ??= read(p.session) ?? read(p.device);
  if (code) {
    write(p.session, code);
    write(p.device, code);
  }
  return code;
}

export function forgetInvite(p: Pick<InvitePlace, 'session' | 'device'>): void {
  write(p.session, null);
  write(p.device, null);
}
