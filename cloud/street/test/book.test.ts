/**
 * What the street stores (src/book.ts), on Node's own SQLite and a clock the test owns. The same code on Cloudflare's
 * storage is exercised by runtime.test.ts.
 */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { REPORT_LAYOUT } from '../../../src/shared/townNet/report';
import { pageRowsOf } from '../pages/results';
import { cleanLabel, MAX_INVITES, MAX_LABEL, RUN_LIMIT_MS, RUNS_KEPT, StreetBook, type Sql, type SqlValue } from '../src/book';

function sqlOf(db: DatabaseSync, failOn?: RegExp): Sql {
  return {
    all: <T extends Record<string, SqlValue>>(q: string, ...v: SqlValue[]) => {
      if (failOn?.test(q)) throw new Error('disk trouble');
      return db.prepare(q).all(...v).map((r) => ({ ...r })) as T[];
    },
    whole(work) {
      db.exec('BEGIN');
      try {
        const out = work();
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
function setup() {
  const db = new DatabaseSync(':memory:');
  const time = { now: 1_000_000 };
  const open = (failOn?: RegExp) => new StreetBook(sqlOf(db, failOn), () => time.now);
  return { db, time, open, book: open() };
}

describe('invites', () => {
  it('a new invite works, switched off it does not, switched on it does again, deleted it is gone', () => {
    const { book } = setup();
    expect(book.addInvite('id-one', 'Sam')).toEqual({ id: 'id-one', label: 'Sam', on: true, created: 1_000_000 });
    expect(book.inviteWorks('id-one')).toBe(true);
    expect(book.switchInvite('id-one', false)).toBe(true);
    expect(book.inviteWorks('id-one')).toBe(false);
    expect(book.switchInvite('id-one', true)).toBe(true);
    expect(book.inviteWorks('id-one')).toBe(true);
    expect(book.deleteInvite('id-one')).toBe(true);
    expect(book.inviteWorks('id-one')).toBe(false);
    expect(book.invites()).toEqual([]);
  });
  it('an invite nobody made never works, and changing it says so', () => {
    const { book } = setup();
    book.addInvite('id-one', 'Sam');
    for (const id of ['id-two', '', "' OR 1=1 --", 'ID-ONE']) {
      expect(book.inviteWorks(id)).toBe(false);
      expect(book.switchInvite(id, true)).toBe(false);
      expect(book.deleteInvite(id)).toBe(false);
    }
    expect(book.invites()).toHaveLength(1);
  });
  it('the list has a limit, and room again after a delete', () => {
    const { book } = setup();
    for (let i = 0; i < MAX_INVITES; i++) expect(book.addInvite(`id-${i}`, `n${i}`)).not.toBeNull();
    expect(book.addInvite('one-more', 'x')).toBeNull();
    book.deleteInvite('id-7');
    expect(book.addInvite('one-more', 'x')).not.toBeNull();
  });
  it('labels are one clean line of at most 40 letters', () => {
    expect(cleanLabel('  Sam \n the\tMan ')).toBe('Sam the Man');
    expect(cleanLabel('a'.repeat(500))).toBe('a'.repeat(MAX_LABEL));
    expect([...cleanLabel('🧟'.repeat(50))!]).toHaveLength(MAX_LABEL); // whole signs, never half of one
    expect(cleanLabel('Sam\u202Egnp.exe')).toBe('Sam gnp.exe'); // no text that runs backwards
    expect(cleanLabel('<b>Sam</b>')).toBe('<b>Sam</b>'); // kept as text; the page never reads it as HTML
    for (const bad of ['', '   ', '\n\t', '\u200B', 42, null, undefined, {}]) expect(cleanLabel(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('the owner', () => {
  it('a setup code works once; a new one takes over', () => {
    const { book } = setup();
    expect(book.owner).toBeNull();
    expect(book.claim('setup-1', 'key-1')).toBe(true);
    expect(book.owner).toBe('key-1');
    expect(book.claim('setup-1', 'thief')).toBe(false);
    expect(book.owner).toBe('key-1');
    expect(book.claim('setup-2', 'key-2')).toBe(true);
    expect(book.owner).toBe('key-2');
  });
  it('a used setup code stays used after the owner changed the key', () => {
    const { book } = setup();
    book.claim('setup-1', 'key-1');
    book.setOwner('key-9');
    expect(book.claim('setup-1', 'thief')).toBe(false);
    expect(book.owner).toBe('key-9');
  });
});

describe('everything survives a restart', () => {
  it('open or closed, owner, invites, a run that is on and its rows', () => {
    const { book, open } = setup();
    book.setOpen(false);
    book.claim('setup-1', 'key-1');
    book.addInvite('id-one', 'Sam');
    book.switchInvite('id-one', false);
    const run = book.startRun();
    book.addRow(run.id, { at: 10, street: [1, 2], pages: [[1, 5, 6]] });
    expect(book.spotsOf(run.id, 'id-one', 1)).toEqual([1]);
    const again = open();
    expect(again.open).toBe(false);
    expect(again.owner).toBe('key-1');
    expect(again.claim('setup-1', 'thief')).toBe(false);
    expect(again.invites()).toEqual([{ id: 'id-one', label: 'Sam', on: false, created: 1_000_000 }]);
    expect(again.currentRun()?.id).toBe(run.id);
    expect(again.spotsOf(run.id, 'id-one', 1)).toEqual([1]);
    expect(again.rows(run.id)).toEqual([{ at: 10, street: [1, 2], pages: [[1, 5, 6]] }]);
  });
  it('a setup that breaks half way leaves nothing behind, and the next start finishes it', () => {
    const db = new DatabaseSync(':memory:');
    expect(() => new StreetBook(sqlOf(db, /CREATE TABLE run_rows/), () => 0)).toThrow(/disk trouble/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name)).toEqual(['meta']);
    const book = new StreetBook(sqlOf(db), () => 0);
    expect(book.addInvite('a', 'A')).not.toBeNull();
  });
  it('refuses to touch lists written by a newer version', () => {
    const { db, open } = setup();
    db.exec("UPDATE meta SET v = '99' WHERE k = 'schema'");
    expect(() => open()).toThrow(/newer version/);
  });
});

describe('test runs', () => {
  it('one run at a time; numbers are never used twice, also after a delete', () => {
    const { book, time } = setup();
    const a = book.startRun();
    expect(a).toEqual({ id: 1, started: time.now, ended: null, layout: REPORT_LAYOUT, restarts: 0, screens: 0 });
    expect(book.startRun().id).toBe(1);
    expect(book.deleteRun(1)).toBe(false); // not while it is on
    time.now += 5000;
    book.endRun();
    expect(book.runs()[0]).toMatchObject({ id: 1, ended: time.now });
    expect(book.deleteRun(1)).toBe(true);
    expect(book.startRun().id).toBe(2);
  });
  it('switches itself off after two hours, at the moment it should have', () => {
    const { book, time } = setup();
    const run = book.startRun();
    time.now += RUN_LIMIT_MS - 1;
    expect(book.currentRun()?.id).toBe(run.id);
    time.now += 50_000_000;
    expect(book.currentRun()).toBeNull();
    expect(book.runs()[0].ended).toBe(run.started + RUN_LIMIT_MS);
  });
  it('an invite keeps its screen numbers through the run; a second window gets its own', () => {
    const { book } = setup();
    const { id } = book.startRun();
    expect(book.spotsOf(id, 'left', 1)).toEqual([1]);
    expect(book.spotsOf(id, 'right', 1)).toEqual([2]);
    expect(book.spotsOf(id, 'left', 2)).toEqual([1, 3]);
    expect(book.spotsOf(id, 'left', 1)).toEqual([1]);
    expect(book.spotsOf(id, 'right', 2)).toEqual([2, 4]);
    expect(book.runs()[0].screens).toBe(4);
  });
  it('after the run nothing says which invite had which number', () => {
    const { db, book } = setup();
    const { id } = book.startRun();
    book.addInvite('secret-invite', 'Sam');
    book.spotsOf(id, 'secret-invite', 1);
    book.addRow(id, { at: 10, street: [1], pages: [[1, 2]] });
    const dump = (): string => JSON.stringify([db.prepare('SELECT * FROM runs').all(), db.prepare('SELECT * FROM run_rows').all()]);
    expect(dump()).toContain('secret-invite'); // control: it does while the run is on
    book.endRun();
    expect(dump()).not.toContain('secret-invite');
    expect(book.spotsOf(id, 'secret-invite', 1)).toEqual([]);
  });
  it('keeps the newest twenty and all their rows, and drops the rest whole', () => {
    const { db, book } = setup();
    for (let i = 0; i < RUNS_KEPT + 5; i++) {
      const { id } = book.startRun();
      book.addRow(id, { at: 10, street: [i], pages: [] });
      book.addRow(id, { at: 20, street: [i], pages: [] });
      book.endRun();
    }
    book.startRun();
    expect(book.runs().map((r) => r.id)).toEqual(Array.from({ length: RUNS_KEPT }, (_, i) => RUNS_KEPT + 6 - i));
    expect(db.prepare('SELECT COUNT(*) AS n FROM run_rows').get()?.n).toBe((RUNS_KEPT - 1) * 2);
  });
  it('rows come back in the order they were written, and read as the summary wants them', () => {
    const { book } = setup();
    const { id } = book.startRun();
    book.addRow(id, { at: 10, street: [1], pages: [[2, 20, 21], [1, 10, 11]] });
    book.addRow(id, { at: 10, street: [2], pages: [] }); // two rows in the same second
    book.addRow(id, { at: 20, street: [3], pages: [[1, 12, 13]] });
    const rows = book.rows(id);
    expect(rows.map((r) => r.street[0])).toEqual([1, 2, 3]);
    expect(book.rows(99)).toEqual([]);
    expect(pageRowsOf(rows)).toEqual([{ at: 10, spot: 2, d: [20, 21] }, { at: 10, spot: 1, d: [10, 11] }, { at: 20, spot: 1, d: [12, 13] }]);
  });
  it('counts a restart only when people were there, and once each', () => {
    const { book, open } = setup();
    const { id } = book.startRun();
    const wakeUp = (): number => {
      const b = open();
      b.noteRestart(id);
      return b.runs()[0].restarts;
    };
    expect(wakeUp()).toBe(0); // nobody was there: the room had only been asleep
    book.setBusy(id, true);
    expect([wakeUp(), wakeUp()]).toEqual([1, 1]);
    book.setBusy(id, true);
    book.setBusy(id, false);
    expect(wakeUp()).toBe(1);
    book.setBusy(id, true);
    expect(wakeUp()).toBe(2);
    book.setBusy(id, true);
    book.endRun();
    expect(wakeUp()).toBe(2);
  });
});
