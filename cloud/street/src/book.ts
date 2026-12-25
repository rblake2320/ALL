/**
 * What the street remembers when nobody is on it: whether it is open, who its owner is, the invites, and the numbers of
 * past test runs. Nothing about who played, when, or from where.
 *
 * Works on any SQLite that runs statements one after the other: Cloudflare's inside the live room (street.ts), Node's
 * in the unit tests (test/book.test.ts). Every method writes all it has to write without waiting in between, so a crash
 * leaves either all of it or none.
 */
import { REPORT_LAYOUT } from '../../../src/shared/townNet/report';

export type SqlValue = string | number | null;
export interface Sql {
  all<T extends Record<string, SqlValue>>(query: string, ...values: SqlValue[]): T[];
  /** Run `work` so that either everything in it is kept or nothing. */
  whole<T>(work: () => T): T;
}

export interface Invite {
  id: string;
  label: string;
  on: boolean;
  created: number;
}
export interface RunInfo {
  id: number;
  started: number;
  ended: number | null;
  layout: number;
  /** Times the street itself was restarted while people were on it. */
  restarts: number;
  /** Screens that took part. */
  screens: number;
}
export interface RunRow {
  /** Seconds since the run began. */
  at: number;
  /** One number per SERVER_FIELDS entry. */
  street: number[];
  /** One entry per page that reported since the last row: its screen number, then one number per PAGE_FIELDS entry. */
  pages: number[][];
}

export const MAX_INVITES = 200;
export const MAX_LABEL = 40;
export const RUNS_KEPT = 20;
/** A test run switches itself off after this long, so a forgotten one does not write for ever. */
export const RUN_LIMIT_MS = 2 * 3_600_000;

/** Applied in order, each one whole. Add to the end; never change one that has been deployed. */
const MIGRATIONS: readonly string[][] = [
  [
    'CREATE TABLE invites (id TEXT PRIMARY KEY, label TEXT NOT NULL, is_on INTEGER NOT NULL, created INTEGER NOT NULL) WITHOUT ROWID',
    // spots: which invite has which screen number, only while the run is on. busy: people are on the street during it
    'CREATE TABLE runs (id INTEGER PRIMARY KEY, started INTEGER NOT NULL, ended INTEGER, layout INTEGER NOT NULL, restarts INTEGER NOT NULL, screens INTEGER NOT NULL, busy INTEGER NOT NULL, spots TEXT NOT NULL)',
    'CREATE TABLE run_rows (run INTEGER NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, street TEXT NOT NULL, pages TEXT NOT NULL, PRIMARY KEY (run, n)) WITHOUT ROWID',
  ],
];

/** A nickname the owner typed, made fit to store and show: one line, no control characters, at most 40 letters. */
export function cleanLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // letters and signs only: control, direction-changing and other invisible characters would garble the owner's list
  const s = raw.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}]/gu, ' ').replace(/\s+/g, ' ').trim();
  const cut = [...s].slice(0, MAX_LABEL).join('').trim();
  return cut === '' ? null : cut;
}

export class StreetBook {
  constructor(private readonly sql: Sql, private readonly now: () => number) {
    sql.all('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID');
    const done = Number(this.meta('schema') ?? 0);
    if (done > MIGRATIONS.length) throw new Error(`the stored lists are from a newer version (${done}) of the street`);
    for (let i = done; i < MIGRATIONS.length; i++) {
      sql.whole(() => {
        for (const q of MIGRATIONS[i]) sql.all(q);
        this.setMeta('schema', String(i + 1));
      });
    }
  }

  private meta(k: string): string | null {
    return this.sql.all<{ v: string }>('SELECT v FROM meta WHERE k = ?', k)[0]?.v ?? null;
  }
  private setMeta(k: string, v: string): void {
    this.sql.all('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, v);
  }

  // ── open or closed ──
  get open(): boolean {
    return this.meta('open') !== '0';
  }
  setOpen(open: boolean): void {
    this.setMeta('open', open ? '1' : '0');
  }

  /** A mark the owner's check writes and reads back: it shows that the street can still save. */
  get mark(): string | null {
    return this.meta('mark');
  }
  setMark(v: string): void {
    this.setMeta('mark', v);
  }

  // ── the owner ──
  /** Hash of the owner's key, or null while nobody has set the street up. */
  get owner(): string | null {
    return this.meta('owner');
  }
  /** Make this key the owner's. Each setup code works once, and a new one takes the street over from the old key. */
  claim(setupHash: string, keyHash: string): boolean {
    if (this.meta('setup') === setupHash) return false;
    this.sql.whole(() => {
      this.setMeta('setup', setupHash);
      this.setMeta('owner', keyHash);
    });
    return true;
  }
  setOwner(keyHash: string): void {
    this.setMeta('owner', keyHash);
  }

  // ── invites ──
  invites(): Invite[] {
    return this.sql
      .all<{ id: string; label: string; is_on: number; created: number }>('SELECT id, label, is_on, created FROM invites ORDER BY created, id')
      .map((r) => ({ id: r.id, label: r.label, on: r.is_on === 1, created: r.created }));
  }
  inviteWorks(id: string): boolean {
    return this.sql.all('SELECT 1 AS yes FROM invites WHERE id = ? AND is_on = 1', id).length === 1;
  }
  /** Null when the list is full or the label is empty. */
  addInvite(id: string, rawLabel: unknown): Invite | null {
    const label = cleanLabel(rawLabel);
    const n = this.sql.all<{ n: number }>('SELECT COUNT(*) AS n FROM invites')[0].n;
    if (label === null || n >= MAX_INVITES) return null;
    const created = this.now();
    this.sql.all('INSERT INTO invites (id, label, is_on, created) VALUES (?, ?, 1, ?)', id, label, created);
    return { id, label, on: true, created };
  }
  switchInvite(id: string, on: boolean): boolean {
    return this.sql.all('UPDATE invites SET is_on = ? WHERE id = ? RETURNING id', on ? 1 : 0, id).length === 1;
  }
  deleteInvite(id: string): boolean {
    return this.sql.all('DELETE FROM invites WHERE id = ? RETURNING id', id).length === 1;
  }

  // ── test runs ──
  runs(): RunInfo[] {
    return this.sql.all<{ id: number; started: number; ended: number | null; layout: number; restarts: number; screens: number }>('SELECT id, started, ended, layout, restarts, screens FROM runs ORDER BY id DESC');
  }
  /** The run that is on, or null. One that has been on too long is switched off here, whoever asks first. */
  currentRun(): RunInfo | null {
    const r = this.runs().find((x) => x.ended === null);
    if (!r) return null;
    if (this.now() - r.started < RUN_LIMIT_MS) return r;
    this.endRun(r.started + RUN_LIMIT_MS);
    return null;
  }
  startRun(): RunInfo {
    const on = this.currentRun();
    if (on) return on;
    const id = Number(this.meta('lastRun') ?? 0) + 1; // a deleted run's number is never used again
    const started = this.now();
    this.sql.whole(() => {
      this.setMeta('lastRun', String(id));
      this.sql.all("INSERT INTO runs (id, started, ended, layout, restarts, screens, busy, spots) VALUES (?, ?, NULL, ?, 0, 0, 0, '{}')", id, started, REPORT_LAYOUT);
      for (const old of this.runs().slice(RUNS_KEPT)) this.dropRun(old.id);
    });
    return { id, started, ended: null, layout: REPORT_LAYOUT, restarts: 0, screens: 0 };
  }
  /** Ends the run that is on and forgets which invite had which screen number. */
  endRun(at = this.now()): void {
    this.sql.all("UPDATE runs SET ended = ?, busy = 0, spots = '{}' WHERE ended IS NULL", at);
  }
  /** The screen numbers of an invite in the run that is on; `count` of them, the same ones every time. */
  spotsOf(run: number, invite: string, count: number): number[] {
    const r = this.sql.all<{ spots: string; screens: number }>('SELECT spots, screens FROM runs WHERE id = ? AND ended IS NULL', run)[0];
    if (!r) return [];
    const spots = JSON.parse(r.spots) as Record<string, number[]>;
    const mine = spots[invite] ?? [];
    let screens = r.screens;
    if (mine.length < count) {
      while (mine.length < count) mine.push((screens += 1));
      spots[invite] = mine;
      this.sql.all('UPDATE runs SET spots = ?, screens = ? WHERE id = ?', JSON.stringify(spots), screens, run);
    }
    return mine.slice(0, count);
  }
  addRow(run: number, row: RunRow): void {
    this.sql.all('INSERT INTO run_rows (run, n, at, street, pages) SELECT ?, COALESCE(MAX(n), 0) + 1, ?, ?, ? FROM run_rows WHERE run = ?', run, row.at, JSON.stringify(row.street), JSON.stringify(row.pages), run);
  }
  /** People are on the street during this run (true), or the last one has left (false). */
  setBusy(run: number, busy: boolean): void {
    this.sql.all('UPDATE runs SET busy = ? WHERE id = ?', busy ? 1 : 0, run);
  }
  /** Asked when the street wakes up: a run that was busy when its street vanished went through a restart. Counted once. */
  noteRestart(run: number): void {
    this.sql.all('UPDATE runs SET restarts = restarts + 1, busy = 0 WHERE id = ? AND busy = 1', run);
  }
  rows(run: number): RunRow[] {
    return this.sql
      .all<{ at: number; street: string; pages: string }>('SELECT at, street, pages FROM run_rows WHERE run = ? ORDER BY n', run)
      .map((r) => ({ at: r.at, street: JSON.parse(r.street) as number[], pages: JSON.parse(r.pages) as number[][] }));
  }
  deleteRun(id: number): boolean {
    const r = this.runs().find((x) => x.id === id);
    if (!r || r.ended === null) return false;
    this.sql.whole(() => this.dropRun(id));
    return true;
  }
  private dropRun(id: number): void {
    this.sql.all('DELETE FROM run_rows WHERE run = ?', id);
    this.sql.all('DELETE FROM runs WHERE id = ?', id);
  }
}
