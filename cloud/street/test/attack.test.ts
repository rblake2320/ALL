/**
 * What somebody with a real invite can do to the street and to the others on it. A bystander stands there the whole
 * time: they must not lose their connection, get anything their page cannot read, or wait long for news.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BURST_SECONDS, DEFAULT_MESSAGES_PER_SECOND } from '../../../src/shared/townNet/host';
import { PAGE_FIELDS } from '../../../src/shared/townNet/report';
import { INPUT_BURST, TOWN_TICK_HZ, WALK_SPEED } from '../../../src/shared/townNet/room';
import { LOOK, newAddress, PagePlayer, sleep, TestStreet, type Player } from './street';

let s: TestStreet;
let bystander: Player;
let code: string;
let stopPing: () => void;
let from = 0;
beforeAll(async () => {
  s = await (await TestStreet.start()).own();
  bystander = await s.join((await s.invite('Bystander')).code);
  stopPing = bystander.keepAlive();
  code = (await s.invite('Attacker')).code;
  from = performance.now();
});
afterAll(async () => {
  stopPing();
  await s.close();
});

const step = { t: 'in', seq: 1, k: 0, m: [[1000, 0]] };
const zeros = PAGE_FIELDS.map(() => 0);

describe('messages that are not in the list', () => {
  const afterHello: [string, string | Buffer][] = [
    ['nothing', ''], ['no JSON', 'x'], ['half a message', '{"t":"ping"'], ['null', 'null'], ['a list', '[]'], ['a number', '1'], ['a text', '"ping"'], ['no kind', '{}'], ['unknown kind', '{"t":"say","text":"hi"}'],
    ['a server message', '{"t":"bye","reason":"full"}'], ['second hello', JSON.stringify({ t: 'hello', v: 2, name: 1, look: LOOK })],
    ['steps without a list', '{"t":"in","seq":1,"k":0}'], ['no steps', JSON.stringify({ ...step, m: [] })], ['nine steps', JSON.stringify({ ...step, m: Array(9).fill([0, 1000]) })],
    ['a step that is too long', JSON.stringify({ ...step, m: [[1001, 0]] })], ['half a thousandth', JSON.stringify({ ...step, m: [[0.5, 0]] })], ['a step as text', JSON.stringify({ ...step, m: [['1000', 0]] })],
    ['a step in three directions', JSON.stringify({ ...step, m: [[0, 0, 0]] })], ['step number 0', JSON.stringify({ ...step, seq: 0 })], ['step number -1', JSON.stringify({ ...step, seq: -1 })], ['step number 1.5', JSON.stringify({ ...step, seq: 1.5 })],
    ['a step number over the limit', JSON.stringify({ ...step, seq: 2 ** 32 })], ['a position', JSON.stringify({ ...step, x: 5, z: 5 })], ['a report from the future', JSON.stringify({ ...step, k: 1e9 })], ['a report number below 0', JSON.stringify({ ...step, k: -1 })],
    ['ping with a text', '{"t":"ping","c":"1","k":0}'], ['ping with something extra', '{"t":"ping","c":1,"k":0,"x":1}'], ['ping with a hidden key', '{"t":"ping","c":1,"k":0,"__proto__":{"x":1}}'],
    ['a test report with a text in it', JSON.stringify({ t: 'rep', run: 1, d: ['a name', ...zeros.slice(1)] })], ['a test report that is too long', JSON.stringify({ t: 'rep', run: 1, d: [...zeros, 0] })], ['a test report below 0', JSON.stringify({ t: 'rep', run: 1, d: [-1, ...zeros.slice(1)] })],
    ['very deep brackets', '['.repeat(600)], ['a good message with spaces up to one over the limit', `{"t":"ping","c":1,"k":0}${' '.repeat(617)}`], ['a good message as bytes', Buffer.from('{"t":"ping","c":1,"k":0}')], ['one million letters', 'x'.repeat(1_000_000)],
  ];
  it.each(afterHello)('%s: the sender is sent away, nobody else notices', async (_what, frame) => {
    const p = await s.join(code);
    p.ws.send(frame);
    expect(await p.bye()).toBe('badMessage');
    expect(bystander.closed).toBeNull();
  });
  const beforeHello: [string, unknown, string][] = [
    ['walking', step, 'badMessage'], ['a test report', { t: 'rep', run: 1, d: zeros }, 'badMessage'], ['an old version', { t: 'hello', v: 1, name: 0, look: LOOK }, 'version'],
    ['a typed name', { t: 'hello', v: 2, name: 'Bob', look: LOOK }, 'badMessage'], ['a name number that is not in the list', { t: 'hello', v: 2, name: 1000, look: LOOK }, 'badMessage'], ['a nickname besides', { t: 'hello', v: 2, name: 0, look: LOOK, nick: 'Bob' }, 'badMessage'],
    ['no look', { t: 'hello', v: 2, name: 0 }, 'badMessage'], ['a text in the look', { t: 'hello', v: 2, name: 0, look: { ...LOOK, note: 'call me' } }, 'badMessage'], ['a colour that is a web address', { t: 'hello', v: 2, name: 0, look: { ...LOOK, topColor: 'url(//evil.example)' } }, 'badMessage'],
    ['a premium body', { t: 'hello', v: 2, name: 0, look: { ...LOOK, body: 'sexton' } }, 'badMessage'],
  ];
  it.each(beforeHello)('instead of a hello, %s', async (_what, m, why) => {
    const p = await s.open(code);
    p.send(m);
    expect(await p.bye()).toBe(why);
    expect(p.id).toBe(0);
  });
  it('control: the same messages done right are taken', async () => {
    const p = await s.join(code);
    p.send(step);
    p.send({ t: 'ping', c: 7, k: p.k });
    p.send(`{"t":"ping","c":8,"k":0}${' '.repeat(616)}`);
    p.send({ t: 'rep', run: 1, d: zeros });
    const standard = await s.open(code);
    standard.send({ t: 'hello', v: 2, name: 0, look: { ...LOOK, body: 'bride' } });
    expect((await standard.next('welcome')).players.some((o) => o.look.body === 'bride')).toBe(true);
    standard.leave();
    expect([(await p.next('pong')).c, (await p.next('pong')).c]).toEqual([7, 8]);
    await p.until('the step to be taken', () => p.last('snap')?.a === 1);
    expect(p.closed).toBeNull();
    p.leave();
  });
});

describe('too much, too fast', () => {
  it('a flood gets one goodbye, however much was already on its way; control: 40 messages a second are fine', async () => {
    const p = await s.join(code);
    for (let i = 0; i < 3000; i++) p.send({ t: 'ping', c: i, k: 0 });
    expect(await p.bye()).toBe('tooFast');
    expect(p.got.filter((m) => m.t === 'bye')).toEqual([]);
    // what a stalled line may deliver at once, and what the seconds since have added
    expect(p.got.filter((m) => m.t === 'pong').length).toBeLessThanOrEqual(DEFAULT_MESSAGES_PER_SECOND * (BURST_SECONDS + 2));
    const ok = await s.join(code);
    const until = performance.now() + 3000;
    let n = 0;
    while (performance.now() < until) {
      ok.send({ t: 'ping', c: (n += 1), k: 0 });
      await sleep(25);
    }
    expect(ok.closed).toBeNull();
    ok.leave();
  });
  it('sending more steps does not make a zombie faster; control: an honest one gets as far', async () => {
    // the longest free way from where a player appears: along the street
    const far = async (send: (p: Player) => Promise<void>): Promise<number> => {
      const p = await s.join(code);
      await bystander.until('to see them', () => bystander.where(p.id));
      const a = bystander.where(p.id)!;
      const t = performance.now();
      await send(p);
      const b = bystander.where(p.id)!;
      const took = (performance.now() - t) / 1000;
      expect(p.closed).toBeNull();
      p.leave();
      await bystander.until('them to be gone', () => bystander.last('snap')!.p.every((r) => r[0] !== p.id));
      return Math.hypot(b[0] - a[0], b[1] - a[1]) / took;
    };
    const honest = await far((p) => p.stroll(3000, () => [1000, 0]));
    const cheat = await far(async (p) => {
      for (let i = 0; i < 120; i++) {
        p.walk(Array.from({ length: 8 }, () => [1000, 0]));
        await sleep(25);
      }
    });
    const most = WALK_SPEED + (INPUT_BURST * WALK_SPEED) / TOWN_TICK_HZ / 3;
    expect(honest).toBeGreaterThan(WALK_SPEED * 0.85);
    expect(cheat).toBeGreaterThan(WALK_SPEED * 0.85);
    expect(cheat, `tiles a second, ${WALK_SPEED} is the walking speed`).toBeLessThan(most);
  });
  it('walking against the end of the street for good stays on the street', async () => {
    const p = await PagePlayer.join(s, code);
    const { townStreetArea, canStand } = await import('../../../src/shared/townNet/street');
    await PagePlayer.walkAll([p], 4000, () => [0, 1]);
    await sleep(400);
    const me = p.core.self(performance.now())!;
    expect(canStand(townStreetArea(), me.x, me.z)).toBe(true);
    expect(p.core.corrections).toBe(0);
    p.link.leave();
  });
  it.each([['at once', 0], ['when 28 of them have already been sent away', 500]])('one invite cannot fill the street: of 30 connections two stay (they say hello %s)', async (_, wait) => {
    const all = await Promise.all(Array.from({ length: 30 }, () => s.open(code, { address: newAddress() })));
    await sleep(wait);
    await Promise.all(all.map((p) => p.hello()));
    await sleep(300);
    expect(all.filter((p) => p.ws.readyState === p.ws.OPEN)).toHaveLength(2);
    expect((await s.state()).players).toBe(3);
    for (const p of all) p.leave();
  });
});

describe('a program that takes no notice when it is shown out', () => {
  let own: TestStreet;
  beforeAll(async () => {
    own = await (await TestStreet.start()).own();
  });
  afterAll(() => own.close());
  const inviteOn = async (id: string): Promise<boolean | undefined> => (await own.state()).invites.find((i) => i.id === id)?.on;

  it('goes on sending past every limit: its line is cut, its invite is off, and everybody else gets back in', async () => {
    const [good, bad] = [await own.invite('Good'), await own.invite('Bad')];
    const other = await own.join(good.code);
    const p = (await own.join(bad.code)).ignoreGoodbyes();
    const t = performance.now();
    for (let n = 0; performance.now() - t < 20_000 && p.ws.readyState === p.ws.OPEN; ) {
      for (let i = 0; i < 10; i++) p.send({ t: 'ping', c: (n += 1), k: 0 });
      await sleep(20);
    }
    await p.until('its line to be cut', () => p.closed);
    expect(p.closed!.code, 'cut, not closed by the program').toBe(1006);
    expect(performance.now() - t, 'ms it could go on').toBeLessThan(14_000);
    expect(own.logged().filter((l) => l.event === 'unwanted')).toEqual([{ event: 'unwanted', messages: 200 }]);
    expect(await inviteOn(bad.id)).toBe(false);
    expect(await (await own.open(bad.code)).bye()).toBe('invite');
    await other.until('the restart', () => other.closed);
    const back = await own.join(good.code);
    expect(back.id).toBeGreaterThan(0);
    back.leave();
  });
  it('control: a flood that was on its way when its sender was shown out, however big, sends nobody else away', async () => {
    const [good, late] = [await own.invite('Good'), await own.invite('Late')];
    const other = await own.join(good.code);
    const p = (await own.join(late.code)).ignoreGoodbyes();
    for (let n = 0; n < 20_000; n++) p.send({ t: 'ping', c: n, k: 0 });
    expect((await p.next('bye')).reason).toBe('tooFast');
    // the street has taken all of it in once somebody who asks after it gets an answer
    other.send({ t: 'ping', c: 77, k: other.k });
    await other.until('an answer', () => other.got.some((m) => m.t === 'pong' && m.c === 77));
    await sleep(500);
    expect(other.closed).toBeNull();
    expect(await inviteOn(late.id)).toBe(true);
    p.ws.terminate();
    other.leave();
  });
});

it('after all of that the bystander has missed nothing, and the street has caught no error', async () => {
  expect(bystander.closed).toBeNull();
  expect(bystander.unreadable).toEqual([]);
  const wait = bystander.longestWait(from);
  expect(wait, 'longest wait for a position report (ms)').toBeLessThan(1000);
  expect(s.logged().filter((l) => l.event === 'fault')).toEqual([]);
  console.info(`[data] under attack for ${Math.round((performance.now() - from) / 1000)} s: the bystander's longest wait for news was ${Math.round(wait)} ms`);
});
