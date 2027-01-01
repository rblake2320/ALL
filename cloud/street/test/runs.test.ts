/** Test runs and the owner's check, on Cloudflare's own server software: what is written down, for whom, and what is not. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PAGE_FIELDS, REPORT_EVERY_MS, SERVER_FIELDS, serverValue } from '../../../src/shared/townNet/report';
import type { CheckLine, OwnerState, RunDetail } from '../src/api';
import { RUN_LIMIT_MS } from '../src/book';
import { newWindow, ROOM, sleep, TestStreet, type Player } from './street';

const report = (first: number): number[] => PAGE_FIELDS.map((f, i) => (i === 0 ? first : Math.min(i, f.max)));

describe('a test run', () => {
  let s: TestStreet;
  let codes: string[];
  beforeAll(async () => {
    s = await (await TestStreet.start()).own();
    codes = [(await s.invite('A')).code, (await s.invite('B')).code, (await s.invite('C')).code];
  });
  afterAll(() => s.close());
  const start = async (): Promise<number> => ((await s.ask('run', { on: true })) as OwnerState).run!.id;
  const read = (id: number): Promise<RunDetail> => s.ask('run/read', { id });

  it('tells everybody it is on, gives each window a screen number, and tells them when it is off', async () => {
    const early = await s.join(codes[0]);
    const id = await start();
    expect(await early.next('run')).toEqual({ t: 'run', run: id, spot: 1 });
    const [b, a2] = [await s.join(codes[1]), await s.join(codes[0])];
    expect((await b.next('run')).spot).toBe(2);
    expect((await a2.next('run')).spot).toBe(3);
    expect((await s.state()).invites.map((i) => i.spots)).toEqual([[1, 3], [2], []]);
    expect(await start(), 'starting twice starts one').toBe(id);
    await s.ask('run', { on: false });
    for (const p of [early, b, a2]) expect(await p.next('run')).toEqual({ t: 'run', run: 0, spot: 0 });
    for (const p of [early, b, a2]) p.leave();
    expect((await read(id)).run).toMatchObject({ screens: 3, restarts: 0 });
  });

  it('writes down what pages report: only the run that is on, only every few seconds, only numbers', async () => {
    const p = await s.join(codes[0]);
    p.send({ t: 'rep', run: 1, d: report(111) }); // none is on
    const id = await start();
    p.send({ t: 'rep', run: id - 1, d: report(222) }); // the one before
    p.send({ t: 'rep', run: id, d: report(333) });
    for (let i = 0; i < 20; i++) p.send({ t: 'rep', run: id, d: report(444) }); // far too often
    p.send({ t: 'ping', c: 1, k: 0 });
    await p.next('pong');
    await s.ask('run', { on: false });
    p.send({ t: 'rep', run: id, d: report(555) }); // it is over
    p.send({ t: 'ping', c: 2, k: 0 });
    await p.next('pong');
    expect(p.closed).toBeNull();
    const { rows } = await read(id);
    expect(rows.flatMap((r) => r.pages)).toEqual([[1, ...report(333)]]);
    for (const r of rows) {
      expect(r.street).toHaveLength(SERVER_FIELDS.length);
      expect([r.at, ...r.street].every((n) => Number.isInteger(n) && n >= 0)).toBe(true);
    }
    expect(serverValue(rows.at(-1)!.street, 'players')).toBe(1);
    p.leave();
  });

  it('a window that loses its line comes back as the same screen, whichever of the two on its invite it is', async () => {
    const id = await start();
    const words = [newWindow(), newWindow()];
    let here = [await s.join(codes[0], { window: words[0] }), await s.join(codes[0], { window: words[1] })];
    expect([(await here[0].next('run')).spot, (await here[1].next('run')).spot]).toEqual([1, 2]);
    for (const n of [1, 0]) { // the newer one first: making room by age alone would throw out the one that works
      here[n].line.pause(); // the street is not told
      const back = await s.join(codes[0], { window: words[n] });
      expect((await back.next('run')).spot, `window ${n + 1}`).toBe(n + 1);
      here[n].line.resume();
      expect(await here[n].bye()).toBe('replaced');
      here = here.with(n, back);
    }
    expect(here.map((p) => p.closed)).toEqual([null, null]);
    await s.ask('run', { on: false });
    expect((await read(id)).run.screens).toBe(2);
    for (const p of here) p.leave();
  });

  it('a report that a stalled line held back is kept, although the next one comes in right behind it; a third is not', async () => {
    const p = await s.join(codes[0]);
    const stop = p.keepAlive();
    const id = await start();
    await p.next('run');
    await sleep(REPORT_EVERY_MS);
    for (const n of [111, 222, 333]) p.send({ t: 'rep', run: id, d: report(n) });
    p.send({ t: 'ping', c: 9, k: p.k });
    await p.until('the last pong', () => p.got.some((m) => m.t === 'pong' && m.c === 9));
    await s.ask('run', { on: false });
    expect((await read(id)).rows.flatMap((r) => r.pages)).toEqual([[1, ...report(111)], [1, ...report(222)]]);
    stop();
    p.leave();
  });

  it('goes on after a restart of the street: counted once, every screen keeps its number, what was written stays', async () => {
    const [a, b] = [await s.join(codes[0]), await s.join(codes[1])];
    const id = await start();
    expect([(await a.next('run')).spot, (await b.next('run')).spot]).toEqual([1, 2]);
    await s.sql('INSERT INTO run_rows (run, n, at, street, pages) VALUES (?, 1, 5, ?, ?)', id, JSON.stringify(SERVER_FIELDS.map(() => 1)), '[]');
    await s.restart();
    // they come back in the other order, with somebody new between them
    const back: Player[] = [];
    for (const c of [codes[1], codes[2], codes[0]]) back.push(await s.join(c));
    const spots: number[] = [];
    for (const p of back) spots.push((await p.next('run')).spot);
    expect(spots).toEqual([2, 3, 1]);
    expect((await s.state()).run).toMatchObject({ id, restarts: 1, screens: 3 });
    for (const p of back) p.leave();
    await sleep(300);
    // asleep is not restarted
    await s.worker.evictDurableObject('Street', { ...ROOM, webSockets: 'hibernate' });
    expect((await s.state()).run).toMatchObject({ id, restarts: 1 });
    await s.ask('run', { on: false });
    const { rows, run } = await read(id);
    expect(rows[0]).toEqual({ at: 5, street: SERVER_FIELDS.map(() => 1), pages: [] });
    expect(rows.length).toBeGreaterThan(1);
    expect(run.restarts).toBe(1);
  });

  it('switches itself off after two hours, with people there and without', async () => {
    const id = await start();
    await s.sql('UPDATE runs SET started = started - ? WHERE id = ?', RUN_LIMIT_MS - 2500, id);
    await s.restart(); // the room reads the time again
    const p = await s.join(codes[0]);
    expect((await p.next('run')).run).toBe(id);
    expect(await p.next('run', 5000)).toEqual({ t: 'run', run: 0, spot: 0 });
    expect((await s.state()).run).toBeNull();
    p.leave();
    const forgotten = await start();
    await s.sql('UPDATE runs SET started = started - ? WHERE id = ?', RUN_LIMIT_MS + 5000, forgotten);
    await s.restart();
    const st = await s.state();
    expect(st.run).toBeNull();
    const r = st.runs.find((x) => x.id === forgotten)!;
    expect(r.ended! - r.started).toBe(RUN_LIMIT_MS);
  });

  it('can be deleted when it is over, not while it is on; its number is not used again', async () => {
    const id = await start();
    expect((await s.post('run/delete', { id })).status).toBe(404);
    await s.ask('run', { on: false });
    await s.ask('run/delete', { id });
    expect((await s.post('run/read', { id })).status).toBe(404);
    expect(await s.sql('SELECT n FROM run_rows WHERE run = ?', id)).toEqual([]);
    expect(await start()).toBe(id + 1);
    await s.ask('run', { on: false });
  });

  it('the whole store after all of this: the lists that docs/ONLINE_STREET.md names, and nothing about anybody', async () => {
    const tables = await s.sql<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_*' ORDER BY name");
    expect(tables.map((t) => t.name)).toEqual(['invites', 'meta', 'run_rows', 'runs']);
    const columns = async (t: string): Promise<string[]> => (await s.sql<{ name: string }>(`SELECT name FROM pragma_table_info('${t}')`)).map((c) => c.name);
    expect(await columns('invites')).toEqual(['id', 'label', 'is_on', 'created']);
    expect(await columns('runs')).toEqual(['id', 'started', 'ended', 'layout', 'restarts', 'screens', 'busy', 'spots']);
    expect(await columns('run_rows')).toEqual(['run', 'n', 'at', 'street', 'pages']);
    expect((await s.sql<{ k: string }>('SELECT k FROM meta ORDER BY k')).map((r) => r.k)).toEqual(['lastRun', 'owner', 'schema', 'setup']);
    expect(await s.sql("SELECT id FROM runs WHERE spots <> '{}'"), 'which invite had which screen is forgotten when a run ends').toEqual([]);
    const all = JSON.stringify(await Promise.all(tables.map((t) => s.sql(`SELECT * FROM ${t.name}`))));
    expect(all).not.toMatch(/198\.51|203\.0\.113|127\.0\.0\.1|#[0-9a-f]{6}|Mozilla|messy/);
    for (const secret of [s.ownerKey, s.setup, s.key, ...codes]) expect(all).not.toContain(secret);
  });
});

describe("the owner's check", () => {
  let s: TestStreet;
  beforeAll(async () => {
    s = await (await TestStreet.start()).own();
  });
  afterAll(() => s.close());

  it('passes with people there, who see two zombies come and go; it leaves nothing behind', async () => {
    const p = await s.join((await s.invite('Here')).code);
    const { run } = (await s.ask('run', { on: true })) as OwnerState;
    expect((await p.next('run')).spot).toBe(1);
    const lines = (await s.ask('check', {})) as CheckLine[];
    expect(lines.map((l) => [l.name, l.ok])).toEqual([
      ['The street can save', true], ['A made-up invite is refused', true], ['Two test zombies get in with a real one', true], ['One sees the other walk', true],
      ['The street keeps its pace', true], ['It answers', true], ['Switching an invite off sends its visitors away', true],
    ]);
    await p.next('join');
    await p.next('join');
    await p.next('leave');
    await p.next('leave');
    expect(p.closed).toBeNull();
    const st = await s.state();
    expect([st.players, st.invites.length, st.run!.screens]).toEqual([1, 1, 1]);
    expect(run!.id).toBe(st.run!.id);
    p.leave();
    await s.ask('run', { on: false });
  });
  it('passes on a closed street too, which stays closed to everybody else while it goes on', async () => {
    const { code } = await s.invite('Outside');
    await s.ask('street', { open: false });
    const going = s.ask('check', {}) as Promise<CheckLine[]>;
    await sleep(500);
    expect(await (await s.open(code)).bye()).toBe('closed');
    expect((await s.post('check', {})).status, 'one at a time').toBe(409);
    expect((await going).every((l) => l.ok)).toBe(true);
    await s.ask('street', { open: true });
  });
  it('control: it says so when something is wrong', async () => {
    await s.sql('DROP TABLE meta');
    const r = await s.post('check', {});
    expect(r.status === 503 || (r.body as CheckLine[]).some((l) => !l.ok)).toBe(true);
  });
});

it('a store that fails during a run stops the notes, not the street', async () => {
  const s = await (await TestStreet.start()).own();
  try {
    const { code } = await s.invite('Here');
    const [p, q] = [await s.join(code), await s.join(code)];
    const { run } = (await s.ask('run', { on: true })) as OwnerState;
    await s.sql('DROP TABLE run_rows');
    const from = performance.now();
    await p.stroll(11_000, () => [0, 1000]); // the first note is due after ten seconds
    expect(p.longestWait(from)).toBeLessThan(1000);
    expect([p.closed, q.closed]).toEqual([null, null]);
    expect(s.logged().filter((l) => l.event === 'fault')).toEqual([{ event: 'fault', where: 'note', reason: expect.stringContaining('run_rows') }]);
    expect((await s.post('run/read', { id: run!.id })).status).toBe(503);
    expect((await s.state()).players).toBe(2);
  } finally {
    await s.close();
  }
});
