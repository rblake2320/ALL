/** What the owner page (pages/owner.ts) and the street (src/index.ts, src/street.ts) say to each other. */
import type { Invite, RunInfo, RunRow } from './book';

/** Every question the owner page can ask, with what it sends. The address is /api/owner/<name>, always a POST. */
export interface OwnerCalls {
  /** First time: a setup code makes this browser the owner's and answers with the owner key, once. */
  claim: { code: string };
  signin: { key: string };
  signout: Record<string, never>;
  /** A new owner key; the old one and every other signed-in browser stop working. */
  rekey: Record<string, never>;
  state: Record<string, never>;
  invite: { label: string };
  'invite/set': { id: string; on: boolean };
  'invite/delete': { id: string };
  street: { open: boolean };
  check: Record<string, never>;
  run: { on: boolean };
  'run/read': { id: number };
  'run/delete': { id: number };
}

export interface InviteView extends Invite {
  /** Goes behind "#i=" in the invite link. */
  code: string;
  /** Pages on the street with this invite right now. */
  here: number;
  /** Their screen numbers while a test run is on. */
  spots: number[];
}
export interface OwnerState {
  open: boolean;
  players: number;
  capacity: number;
  invites: InviteView[];
  run: RunInfo | null;
  /** Milliseconds until the test run switches itself off. */
  runLeft: number;
  runs: RunInfo[];
}
/** The answer to `invite`: which one is new. The list can hold others this page has not seen, made on another device. */
export interface InviteMade extends OwnerState {
  made: string;
}
export interface CheckLine {
  name: string;
  ok: boolean;
  detail: string;
}
export interface RunDetail {
  run: RunInfo;
  rows: RunRow[];
}
export interface KeyAnswer {
  key: string;
}
