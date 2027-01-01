/**
 * Shared town, step 1: the pure rules (messages, walkable street, room, town clock, the browser's prediction).
 * Adversarial by design: most cases feed the code something it must refuse.
 */
import { describe, expect, it } from 'vitest';
import { defaultAppearance } from '../../../src/shared/appearance';
import { buildWorldMap, MILDEW_LANE_GEN_VERSION, WORLD_CONTENT_VERSION } from '../../../src/shared/mildewLane';
import { PREMIUM_BODY_IDS } from '../../../src/shared/premiumBodies';
import { BYE_REASONS, DIR_SCALE, lookOf, MAX_CLIENT_MESSAGE_BYTES, MAX_STEPS_PER_MESSAGE, parseClientMessage, parseLook, parseServerMessage, TOWN_NAMES, TOWN_PROTOCOL_VERSION, TOWN_SUBPROTOCOL, type InputMsg, type StepDir } from '../../../src/shared/townNet/protocol';
import { canStand, PLAYER_RADIUS, regionIndexAt, spawnPoint, townStreetArea, TOWN_SEED } from '../../../src/shared/townNet/street';
import { addPlayer, createRoom, INPUT_BURST, INPUT_QUEUE_MAX, isMoving, MOVING_HOLD_TICKS, PLAYOUT_HIGH, PLAYOUT_WAIT_TICKS, queueInput, removePlayer, ROOM_CAPACITY, snapshotFor, SNAP_EVERY_TICKS, stepRoom, stepWalk, TOWN_TICK_HZ, WALK_SPEED } from '../../../src/shared/townNet/room';
import { townClockAt, TOWN_DAY_REAL_MINUTES } from '../../../src/shared/townNet/clock';
import { INTERP_DELAY_MS, lerpAngle, PENDING_MAX, STEPS_PER_MESSAGE, toStepDir, TownClientCore } from '../../../src/shared/townNet/client';

const LOOK = lookOf(defaultAppearance());
const hello = (over: Record<string, unknown> = {}) => JSON.stringify({ t: 'hello', v: TOWN_PROTOCOL_VERSION, name: 3, look: LOOK, ...over });
const area = townStreetArea();
const STEP = WALK_SPEED / TOWN_TICK_HZ;

describe('messages from a browser: only the known shapes get through', () => {
  it('accepts a correct hello, walking message and ping', () => {
    expect(parseClientMessage(hello())).toEqual({ t: 'hello', v: 2, name: 3, look: LOOK });
    expect(parseClientMessage('{"t":"in","seq":1,"k":0,"m":[[1000,-500]]}')).toEqual({ t: 'in', seq: 1, k: 0, m: [[1000, -500]] });
    expect(parseClientMessage('{"t":"ping","c":7,"k":40}')).toEqual({ t: 'ping', c: 7, k: 40 });
    expect(TOWN_SUBPROTOCOL).toBe('street.v2');
  });

  it('version 2 keeps the chosen avatar stature from main and rejects invalid stature', () => {
    const look = lookOf({ ...defaultAppearance(), stature: 1.245 });
    expect(parseClientMessage(hello({ look }))).toEqual({ t: 'hello', v: 2, name: 3, look });
    expect(look.stature).toBe(1.245);
    for (const invalid of [0, 8, 1.23456, '1.245', null]) {
      expect(parseClientMessage(hello({ look: { ...look, stature: invalid } }))).toBeNull();
    }
  });
  it('the longest walking message a page can send fits the size limit', () => {
    const m: StepDir[] = Array.from({ length: MAX_STEPS_PER_MESSAGE }, () => [-DIR_SCALE, -DIR_SCALE]);
    const text = JSON.stringify({ t: 'in', seq: 0xffffffff - m.length, k: Number.MAX_SAFE_INTEGER, m });
    expect(parseClientMessage(text)).not.toBeNull();
    expect(text.length).toBeLessThan(MAX_CLIENT_MESSAGE_BYTES);
  });

  it('a correct hello fits the size limit with room to spare', () => {
    const biggest = lookOf({ ...defaultAppearance(), hairStyle: 'mohawk', topStyle: 'cardigan', accessory: 'eyepatch', body: 'ringmaster', height: 0.123456789, build: 0.987654321 });
    expect(JSON.stringify({ t: 'hello', v: 1, name: TOWN_NAMES.length - 1, look: biggest }).length).toBeLessThan(MAX_CLIENT_MESSAGE_BYTES - 150);
  });

  const bad: [string, unknown][] = [
    ['not a string', 42],
    ['empty', ''],
    ['not JSON', '{t:in}'],
    ['an array', '[]'],
    ['null', 'null'],
    ['unknown type', '{"t":"chat","text":"hi"}'],
    ['too long', `{"t":"ping","c":1,"pad":"${'x'.repeat(MAX_CLIENT_MESSAGE_BYTES)}"}`],
    ['walking with an extra field', '{"t":"in","seq":1,"k":0,"m":[[0,0]],"speed":9}'],
    ['walking with a missing field', '{"t":"in","seq":1,"m":[[0,0]]}'],
    ['walking as version 1 sent it', '{"t":"in","seq":1,"mx":0,"mz":0}'],
    ['walking with no steps', '{"t":"in","seq":1,"k":0,"m":[]}'],
    ['walking with too many steps', JSON.stringify({ t: 'in', seq: 1, k: 0, m: Array.from({ length: MAX_STEPS_PER_MESSAGE + 1 }, () => [0, 0]) })],
    ['steps that are not a list', '{"t":"in","seq":1,"k":0,"m":"[[0,0]]"}'],
    ['a step with one number', '{"t":"in","seq":1,"k":0,"m":[[0]]}'],
    ['a step with three numbers', '{"t":"in","seq":1,"k":0,"m":[[0,0,0]]}'],
    ['a good step beside a bad one', '{"t":"in","seq":1,"k":0,"m":[[0,0],[1001,0]]}'],
    ['a step past full speed', '{"t":"in","seq":1,"k":0,"m":[[0,-1001]]}'],
    ['a step that is not whole', '{"t":"in","seq":1,"k":0,"m":[[0.5,0]]}'],
    ['a step as text', '{"t":"in","seq":1,"k":0,"m":[["1",0]]}'],
    ['a step that is null', '{"t":"in","seq":1,"k":0,"m":[[null,0]]}'],
    ['a step of 1e999 (infinity after parsing)', '{"t":"in","seq":1,"k":0,"m":[[1e999,0]]}'],
    ['step number 0', '{"t":"in","seq":0,"k":0,"m":[[0,0]]}'],
    ['a negative step number', '{"t":"in","seq":-1,"k":0,"m":[[0,0]]}'],
    ['a step number that is not whole', '{"t":"in","seq":1.5,"k":0,"m":[[0,0]]}'],
    ['a step number whose later steps would pass the limit', '{"t":"in","seq":4294967295,"k":0,"m":[[0,0]]}'],
    ['a negative report number', '{"t":"in","seq":1,"k":-1,"m":[[0,0]]}'],
    ['a report number as text', '{"t":"ping","c":1,"k":"9"}'],
    ['ping with text', '{"t":"ping","c":"1","k":0}'],
    ['ping as version 1 sent it', '{"t":"ping","c":1}'],
    ['hello with a typed name', hello({ name: 'Robert' })],
    ['hello with a name index past the list', hello({ name: TOWN_NAMES.length })],
    ['hello with a negative name index', hello({ name: -1 })],
    ['hello with an extra field', hello({ email: 'a@b.c' })],
    ['hello without a look', '{"t":"hello","v":2,"name":0}'],
    ['hello with a look that is a string', hello({ look: 'tall' })],
  ];
  for (const [what, text] of bad) it(`refuses: ${what}`, () => expect(parseClientMessage(text)).toBeNull());

  it('control: the refusals above are about content, not about hello or input being broken', () => {
    expect(parseClientMessage(hello({ name: TOWN_NAMES.length - 1 }))).not.toBeNull();
    expect(parseClientMessage('{"t":"in","seq":4294967294,"k":0,"m":[[-1000,1000]]}')).not.toBeNull();
  });
});

describe('a look is made only of listed options', () => {
  it('accepts every standard cast body and the classic body', () => {
    expect(parseLook({ ...LOOK, body: 'classic' })).not.toBeNull();
    expect(parseLook({ ...LOOK, body: 'bride' })).not.toBeNull();
  });
  const bad: [string, Record<string, unknown>][] = [
    ['free text in a colour', { hairColor: 'call me on 555-0100' }],
    ['upper-case colour', { topColor: '#AABBCC' }],
    ['short colour', { eyeColor: '#abc' }],
    ['unknown hair style', { hairStyle: '<script>' }],
    ['unknown accessory', { accessory: 'crown' }],
    ['height above 1', { height: 1.5 }],
    ['height not a number', { height: '0.5' }],
    ['skin tone past the list', { skinTone: 99 }],
    ['skin tone fraction', { skinTone: 1.5 }],
    ['stitches not a boolean', { stitches: 1 }],
    ['a voice setting (not part of a town look)', { voicePitch: 0.5 }],
    ['an unknown extra field', { nickname: 'x' }],
    ['a premium body, which the server cannot check the player owns', { body: PREMIUM_BODY_IDS[0] }],
    ['a made-up body', { body: 'dragon' }],
  ];
  for (const [what, over] of bad) it(`refuses: ${what}`, () => expect(parseLook({ ...LOOK, ...over })).toBeNull());
  it('refuses a look with a field missing', () => {
    const { shoeColor: _drop, ...rest } = LOOK;
    expect(parseLook(rest)).toBeNull();
  });
  it('lookOf turns any game appearance into a look the parser accepts, and hides premium bodies', () => {
    const odd = { ...defaultAppearance(), hairColor: '#AABBCC', height: 7, build: Number.NaN, skinTone: -3, body: PREMIUM_BODY_IDS[0] };
    const look = lookOf(odd as never);
    expect(parseLook(look)).toEqual(look);
    expect(look.body).toBeUndefined();
    expect(look.hairColor).toBe('#aabbcc');
    expect('voicePitch' in look).toBe(false);
  });
});

describe('messages from the server: a browser refuses malformed ones', () => {
  const info = { id: 1, name: 0, look: LOOK, x: 50, z: 35, f: 0 };
  it('accepts welcome, join, leave, snap, pong, bye', () => {
    expect(parseServerMessage(JSON.stringify({ t: 'welcome', v: 1, id: 1, tickHz: 30, minute: 600, day: 2, players: [info] }))?.t).toBe('welcome');
    expect(parseServerMessage(JSON.stringify({ t: 'join', p: info }))?.t).toBe('join');
    expect(parseServerMessage('{"t":"leave","id":4}')).toEqual({ t: 'leave', id: 4 });
    expect(parseServerMessage('{"t":"snap","k":9,"a":3,"minute":0,"you":[1,2],"p":[[2,50.1,35,1.57,1]]}')?.t).toBe('snap');
    expect(parseServerMessage('{"t":"pong","c":1}')).toEqual({ t: 'pong', c: 1 });
    for (const reason of BYE_REASONS) expect(parseServerMessage(JSON.stringify({ t: 'bye', reason }))).toEqual({ t: 'bye', reason });
    expect(parseServerMessage('{"t":"run","run":3,"spot":2}')).toEqual({ t: 'run', run: 3, spot: 2 });
    expect(parseServerMessage('{"t":"run","run":0,"spot":0}')).toEqual({ t: 'run', run: 0, spot: 0 });
  });
  const bad: string[] = [
    '{"t":"snap","k":9,"a":3,"minute":0,"you":[1,null],"p":[]}',
    '{"t":"snap","k":9,"a":3,"minute":0,"you":[1,2],"p":[[2,50.1,35,1.57,2]]}',
    '{"t":"snap","k":9,"a":3,"minute":1440,"you":[1,2],"p":[]}',
    '{"t":"snap","k":9,"a":3,"minute":0,"you":[1,2],"p":[[2,"50",35,0,0]]}',
    '{"t":"bye","reason":"<b>visit example.org</b>"}',
    '{"t":"run","run":3,"spot":0}',
    '{"t":"run","run":0,"spot":4}',
    '{"t":"run","run":"3","spot":1}',
    '{"t":"leave","id":-1}',
    JSON.stringify({ t: 'join', p: { ...info, name: 'Bob' } }),
    JSON.stringify({ t: 'join', p: { ...info, look: { ...LOOK, hairColor: 'red' } } }),
    JSON.stringify({ t: 'welcome', v: 1, id: 1, tickHz: 0, minute: 0, day: 0, players: [info] }),
    '{"t":"announce","text":"hello"}',
  ];
  for (const text of bad) it(`refuses ${text.slice(0, 70)}`, () => expect(parseServerMessage(text)).toBeNull());
});

describe('the walkable street', () => {
  it('is exactly the six street regions of the map the game draws, joined edge to edge', () => {
    const map = buildWorldMap({ genVersion: MILDEW_LANE_GEN_VERSION, contentVersion: WORLD_CONTENT_VERSION, seed: TOWN_SEED }, { regionId: 'wormwood:mildew_n2', templateId: 'starter' });
    expect(area.regions.map((r) => r.id)).toEqual(map.regions.filter((r) => r.kind === 'street').map((r) => r.id).sort());
    expect(area.rects).toHaveLength(6);
    for (let i = 1; i < area.rects.length; i++) {
      expect(area.rects[i].x0).toBe(area.rects[i - 1].x1);
      expect(area.rects[i].z0).toBe(area.rects[0].z0);
      expect(area.rects[i].z1).toBe(area.rects[0].z1);
    }
  });
  it('a zombie can stand in the middle and across a join between two regions, never outside, never on not-a-number', () => {
    const a = area.rects[0];
    const b = area.rects[1];
    const midZ = (a.z0 + a.z1) / 2;
    expect(canStand(area, (a.x0 + a.x1) / 2, midZ)).toBe(true);
    expect(canStand(area, b.x0, midZ)).toBe(true); // exactly on the join
    expect(canStand(area, a.x0 + PLAYER_RADIUS / 2, midZ)).toBe(false); // body would stick out of the west end
    expect(canStand(area, b.x0, a.z0 - 1)).toBe(false); // a front yard
    expect(canStand(area, b.x0, a.z1 + 5)).toBe(false);
    expect(canStand(area, Number.NaN, midZ)).toBe(false);
    expect(canStand(area, Number.POSITIVE_INFINITY, midZ)).toBe(false);
  });
  it('every spawn point for the first 500 players is a place a zombie can stand', () => {
    for (let n = 0; n < 500; n++) {
      const p = spawnPoint(area, n);
      expect(canStand(area, p.x, p.z), `player ${n} at ${p.x},${p.z}`).toBe(true);
      expect(regionIndexAt(area, p.x, p.z)).toBeGreaterThanOrEqual(0);
    }
  });
  it('a full room of players all start at different places', () => {
    const seen = new Set<string>();
    for (let n = 0; n < ROOM_CAPACITY; n++) {
      const p = spawnPoint(area, n);
      seen.add(`${p.x.toFixed(2)},${p.z.toFixed(2)}`);
    }
    expect(seen.size).toBe(ROOM_CAPACITY);
  });
});

describe('walking: one pace for everyone, never off the street', () => {
  const start = () => ({ x: 100, z: 35, facing: 0 });
  it('one step covers exactly the walking speed for one tick, whatever the length of the direction', () => {
    const a = start();
    expect(stepWalk(a, 1, 0, area)).toBe(true);
    expect(a.x - 100).toBeCloseTo(STEP, 12);
    const b = start();
    stepWalk(b, 1, 1, area); // a diagonal is not faster
    expect(Math.hypot(b.x - 100, b.z - 35)).toBeCloseTo(STEP, 12);
  });
  it('a half-pushed stick walks at half pace; a barely-touched one does not move', () => {
    const a = start();
    stepWalk(a, 0.5, 0, area);
    expect(a.x - 100).toBeCloseTo(STEP / 2, 12);
    const b = start();
    expect(stepWalk(b, 0.01, 0.01, area)).toBe(false);
    expect(b).toEqual(start());
  });
  it('not-a-number and infinite directions do nothing', () => {
    for (const [mx, mz] of [[Number.NaN, 0], [0, Number.POSITIVE_INFINITY], [Number.NEGATIVE_INFINITY, Number.NaN]]) {
      const w = start();
      expect(stepWalk(w, mx, mz, area)).toBe(false);
      expect(w).toEqual(start());
    }
  });
  it('walking into the edge slides along it and never leaves', () => {
    const w = { x: 100, z: area.rects[0].z0 + PLAYER_RADIUS + 0.01, facing: 0 };
    for (let i = 0; i < 200; i++) stepWalk(w, 1, -1, area); // push north-east into the north edge
    expect(canStand(area, w.x, w.z)).toBe(true);
    expect(w.x).toBeGreaterThan(105); // kept moving east
    expect(w.z).toBeGreaterThanOrEqual(area.rects[0].z0 + PLAYER_RADIUS);
  });
  it('10,000 random steps from random starts never end outside the street', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
    for (let n = 0; n < 50; n++) {
      const at = spawnPoint(area, n);
      const w = { x: at.x, z: at.z, facing: 0 };
      for (let i = 0; i < 200; i++) {
        stepWalk(w, rnd() * 2 - 1, rnd() * 2 - 1, area);
        expect(canStand(area, w.x, w.z)).toBe(true);
      }
    }
  });
});

describe('the room: the server decides, and nobody can cheat the pace', () => {
  const EAST: StepDir = [DIR_SCALE, 0];
  /** `n` steps in one direction, numbered from `seq`. */
  const input = (seq: number, n = 1, dir: StepDir = EAST): InputMsg => ({ t: 'in', seq, k: 0, m: Array.from({ length: n }, () => dir) });
  const steps = (room: ReturnType<typeof createRoom>, n: number): void => {
    for (let i = 0; i < n; i++) stepRoom(room);
  };
  it('admits players up to capacity, each with their own id, and refuses the next', () => {
    const room = createRoom(area);
    const ids = new Set<number>();
    for (let i = 0; i < ROOM_CAPACITY; i++) ids.add(addPlayer(room, i % TOWN_NAMES.length, LOOK)!.id);
    expect(ids.size).toBe(ROOM_CAPACITY);
    expect(addPlayer(room, 0, LOOK)).toBeNull();
    expect(removePlayer(room, [...ids][0])).toBe(true);
    const again = addPlayer(room, 0, LOOK)!;
    expect(ids.has(again.id)).toBe(false); // an id is never handed out twice in a room
  });
  it('one step moves a player one step, once its short wait is over, and never before', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    const x0 = p.x;
    queueInput(room, p.id, input(1));
    steps(room, PLAYOUT_WAIT_TICKS - 1);
    expect(p.x).toBe(x0);
    stepRoom(room);
    expect(p.x - x0).toBeCloseTo(STEP, 12);
    expect(p.lastSeq).toBe(1);
  });
  it('a message of several steps is walked one step per tick, in order', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    const x0 = p.x;
    const z0 = p.z;
    queueInput(room, p.id, { t: 'in', seq: 1, k: 0, m: [EAST, [0, DIR_SCALE], [-DIR_SCALE, 0]] });
    steps(room, PLAYOUT_WAIT_TICKS);
    expect([p.x - x0, p.z - z0].map((v) => Math.round(v / STEP))).toEqual([1, 0]);
    stepRoom(room);
    expect([p.x - x0, p.z - z0].map((v) => Math.round(v / STEP))).toEqual([1, 1]);
    stepRoom(room);
    expect([p.x - x0, p.z - z0].map((v) => Math.round(v / STEP))).toEqual([0, 1]);
    expect(p.lastSeq).toBe(3);
  });
  it('SPEED CHEAT: 1,000 steps sent at once never move a player more than two steps a tick, or past the saved-up allowance', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    for (let s = 1; s <= 1000; s += MAX_STEPS_PER_MESSAGE) queueInput(room, p.id, input(s, MAX_STEPS_PER_MESSAGE));
    expect(p.queue.length).toBe(INPUT_QUEUE_MAX);
    const x0 = p.x;
    let most = 0;
    for (let t = 1; t <= 30; t++) {
      const before = p.x;
      stepRoom(room);
      most = Math.max(most, (p.x - before) / STEP);
      expect((p.x - x0) / STEP).toBeLessThanOrEqual(t + INPUT_BURST + 1e-9);
    }
    expect(most).toBeLessThanOrEqual(2 + 1e-9);
  });
  it('SPEED CHEAT: over 10 seconds of flooding, distance stays at the walking speed (plus the allowance)', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    p.x = area.rects[0].x0 + 1;
    const x0 = p.x;
    let seq = 1;
    for (let tick = 0; tick < TOWN_TICK_HZ * 10; tick++) {
      for (let k = 0; k < 5; k++) {
        queueInput(room, p.id, input(seq, MAX_STEPS_PER_MESSAGE));
        seq += MAX_STEPS_PER_MESSAGE;
      }
      stepRoom(room);
    }
    expect(p.x - x0).toBeLessThanOrEqual(WALK_SPEED * 10 + INPUT_BURST * STEP + 1e-9);
    expect(p.x - x0).toBeGreaterThan(WALK_SPEED * 10 - 1); // control: an honest walker does cover the distance
  });
  it('repeated, overlapping and out-of-order steps are dropped, and only those', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    expect(queueInput(room, p.id, input(5, 3))).toBe(3); // 5, 6, 7
    expect(queueInput(room, p.id, input(5, 3))).toBe(0);
    expect(queueInput(room, p.id, input(4))).toBe(0);
    expect(queueInput(room, p.id, input(6, 3))).toBe(1); // only 8 is new
    expect(p.queue.map((q) => q.seq)).toEqual([5, 6, 7, 8]);
    steps(room, PLAYOUT_WAIT_TICKS + 4);
    expect(p.lastSeq).toBe(8);
    expect(queueInput(room, p.id, input(8))).toBe(0); // already walked
    expect(queueInput(room, p.id, input(9))).toBe(1);
    expect(queueInput(room, 999, input(1))).toBe(0); // nobody with that id
  });
  it('a player who stops sending stops moving, and "walking" switches off shortly after', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    queueInput(room, p.id, input(1));
    steps(room, PLAYOUT_WAIT_TICKS);
    expect(isMoving(room, p)).toBe(true);
    const x = p.x;
    steps(room, MOVING_HOLD_TICKS + 1);
    expect(p.x).toBe(x);
    expect(isMoving(room, p)).toBe(false);
  });
  it('the same messages give the same room, bit for bit (two runs)', () => {
    const run = () => {
      const room = createRoom(area);
      const a = addPlayer(room, 0, LOOK)!;
      const b = addPlayer(room, 1, LOOK)!;
      for (let t = 1; t <= 300; t++) {
        queueInput(room, a.id, { t: 'in', seq: t, k: 0, m: [toStepDir(Math.sin(t / 7), Math.cos(t / 11))] });
        if (t % 3) queueInput(room, b.id, { t: 'in', seq: t, k: 0, m: [toStepDir(-Math.cos(t / 5), Math.sin(t / 13))] });
        stepRoom(room);
      }
      return JSON.stringify([...room.players.values()].map((p) => [p.id, p.x, p.z, p.facing, p.lastSeq]));
    };
    expect(run()).toBe(run());
  });
  it('a snapshot gives a player their own exact position and everyone else rounded, never themselves twice', () => {
    const room = createRoom(area);
    const a = addPlayer(room, 0, LOOK)!;
    const b = addPlayer(room, 1, LOOK)!;
    queueInput(room, a.id, input(1, 1, [337, 211]));
    steps(room, PLAYOUT_WAIT_TICKS);
    const snap = snapshotFor(room, a.id, 600)!;
    expect(snap.you).toEqual([a.x, a.z]);
    expect(snap.a).toBe(1);
    expect(snap.p.map((r) => r[0])).toEqual([b.id]);
    expect(snapshotFor(room, 999, 0)).toBeNull();
    expect(parseServerMessage(JSON.stringify(snap))).toEqual(snap);
  });
});

/**
 * What everybody else sees of one walker. A page makes one step per tick and sends them in threes; the network delays
 * each message by a different amount but never swaps two (a WebSocket keeps order). Returns how many steps each
 * position report moved the walker by, from the middle of the walk.
 */
function reportsOfAWalk(jitterTicks: number, takeAllAtOnce: boolean): { moved: number[]; behind: number } {
  const room = createRoom(area);
  const p = addPlayer(room, 0, LOOK)!;
  p.x = area.rects[0].x0 + 1;
  const wire: { due: number; msg: InputMsg }[] = [];
  const moved: number[] = [];
  let seq = 1;
  let gathered: StepDir[] = [];
  let lastDue = 0;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
  let lastX = p.x;
  let sent = 0;
  for (let tick = 1; tick <= 900; tick++) {
    gathered.push([DIR_SCALE, 0]);
    sent += 1;
    if (gathered.length === STEPS_PER_MESSAGE) {
      lastDue = Math.max(lastDue, tick + 2 + Math.floor(rnd() * (jitterTicks + 1)));
      wire.push({ due: lastDue, msg: { t: 'in', seq, k: 0, m: gathered } });
      seq += gathered.length;
      gathered = [];
    }
    while (wire.length && wire[0].due <= tick) queueInput(room, p.id, wire.shift()!.msg);
    if (takeAllAtOnce) {
      // the rule of version 1, as the control: every step that has arrived is walked in the same tick
      p.playFrom = 0;
      while (p.queue.length) stepRoom(room);
    } else stepRoom(room);
    if (tick % SNAP_EVERY_TICKS === 0) {
      if (tick > 60) moved.push(Math.round((p.x - lastX) / STEP));
      lastX = p.x;
    }
  }
  return { moved, behind: sent - p.lastSeq };
}

describe('others see an even walk although steps arrive in lumps', () => {
  const even = (moved: number[]): number => moved.filter((n) => n === SNAP_EVERY_TICKS).length / moved.length;
  it('on a steady connection every report moves the walker by the same amount', () => {
    expect(even(reportsOfAWalk(0, false).moved)).toBe(1);
  });
  it('with up to 100 ms of unevenness, 95 of 100 reports are even, and the walker is never more than a third of a second behind', () => {
    const r = reportsOfAWalk(3, false);
    expect(even(r.moved)).toBeGreaterThanOrEqual(0.95);
    expect(r.behind).toBeLessThanOrEqual(10);
  });
  it('control: walking every step the moment it arrives is uneven even on a steady connection', () => {
    expect(even(reportsOfAWalk(0, true).moved)).toBeLessThan(0.5);
  });
  it('after a stall the room catches up at two steps a tick, and loses none of the steps that were on their way', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    p.x = area.rects[0].x0 + 1;
    const x0 = p.x;
    let seq = 1;
    const msg = (): InputMsg => {
      const m: InputMsg = { t: 'in', seq, k: 0, m: [[DIR_SCALE, 0], [DIR_SCALE, 0], [DIR_SCALE, 0]] };
      seq += 3;
      return m;
    };
    for (let t = 1; t <= 30; t++) {
      if (t % 3 === 0) queueInput(room, p.id, msg());
      stepRoom(room);
    }
    const held: InputMsg[] = [];
    for (let t = 31; t <= 60; t++) {
      if (t % 3 === 0) held.push(msg()); // one second in which nothing gets through
      stepRoom(room);
    }
    for (const m of held) queueInput(room, p.id, m);
    expect(p.queue.length).toBeGreaterThan(PLAYOUT_HIGH);
    for (let t = 61; t <= 120; t++) stepRoom(room);
    expect(p.lastSeq).toBe(60);
    expect((p.x - x0) / STEP).toBeCloseTo(60, 6);
  });
});

describe('the town clock is the same for everyone and needs no storage', () => {
  const t0 = Date.UTC(2026, 10, 19, 12, 0, 0);
  it('is a pure function of real time', () => expect(townClockAt(t0)).toEqual(townClockAt(t0)));
  it('one town day lasts the configured real time and has 1,440 minutes', () => {
    const a = townClockAt(t0);
    const b = townClockAt(t0 + TOWN_DAY_REAL_MINUTES * 60_000);
    expect(b.day).toBe(a.day + 1);
    expect(b.minute).toBe(a.minute);
    for (let i = 0; i < 5000; i++) {
      const c = townClockAt(t0 + i * 7919);
      expect(Number.isInteger(c.minute) && c.minute >= 0 && c.minute <= 1439).toBe(true);
    }
  });
  it('never runs backwards', () => {
    let last = -1;
    for (let i = 0; i < 3000; i++) {
      const c = townClockAt(t0 + i * 5000);
      const abs = c.day * 1440 + c.minute;
      expect(abs).toBeGreaterThanOrEqual(last);
      last = abs;
    }
  });
  it('broken or ancient times read as day 0, midnight', () => {
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0]) expect(townClockAt(v)).toEqual({ day: 0, minute: 0 });
  });
});

describe("the browser's prediction agrees with the server", () => {
  const welcome = (id: number, players: { id: number; x: number; z: number }[]) => ({ t: 'welcome' as const, v: 2, id, tickHz: 30, minute: 0, day: 0, players: players.map((p) => ({ ...p, name: 0, look: LOOK, f: 0 })) });

  it('with a delayed connection the page never has to be corrected, and ends exactly where the server has it', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    const core = new TownClientCore(area);
    core.welcome(welcome(p.id, [p]), 0);
    const inFlight: { due: number; msg: InputMsg }[] = [];
    const snaps: { due: number; snap: NonNullable<ReturnType<typeof snapshotFor>> }[] = [];
    const DELAY = 4; // ticks each way
    let messages = 0;
    for (let tick = 1; tick <= 400; tick++) {
      const msg = core.localInput(Math.sin(tick / 9), Math.cos(tick / 17), tick * 33);
      if (msg) {
        messages += 1;
        expect(parseClientMessage(JSON.stringify(msg))).toEqual(msg);
        inFlight.push({ due: tick + DELAY, msg });
      }
      while (inFlight.length && inFlight[0].due <= tick) queueInput(room, p.id, inFlight.shift()!.msg);
      stepRoom(room);
      if (tick % 2 === 0) snaps.push({ due: tick + DELAY, snap: snapshotFor(room, p.id, 0)! });
      while (snaps.length && snaps[0].due <= tick) core.onSnap(snaps.shift()!.snap, tick * 33);
    }
    expect(core.corrections).toBe(0);
    expect(messages).toBe(Math.floor(400 / STEPS_PER_MESSAGE));
    // let everything arrive
    const last = core.flush();
    expect(last?.m).toHaveLength(400 % STEPS_PER_MESSAGE);
    for (const f of [...inFlight.map((i) => i.msg), last!]) queueInput(room, p.id, f);
    for (let i = 0; i < 40; i++) stepRoom(room);
    core.onSnap(snapshotFor(room, p.id, 0)!, 99999);
    const me = core.self(99999)!;
    expect([me.x, me.z]).toEqual([p.x, p.z]);
  });

  it('when the server disagrees (it never got some steps), the server wins, and the pull back is measured', () => {
    const room = createRoom(area);
    const p = addPlayer(room, 0, LOOK)!;
    const core = new TownClientCore(area);
    core.welcome(welcome(p.id, [p]), 0);
    const sent: InputMsg[] = [];
    for (let s = 0; s < 60; s++) {
      const m = core.localInput(1, 0, s * 33);
      if (m) sent.push(m);
    }
    // the server only ever saw the last two messages
    for (const m of sent.slice(-2)) queueInput(room, p.id, m);
    for (let i = 0; i < 12; i++) stepRoom(room);
    core.onSnap(snapshotFor(room, p.id, 0)!, 3000);
    const me = core.self(3000)!;
    expect(me.x).toBe(p.x);
    expect(core.corrections).toBe(1);
    expect(core.takeBiggestPull()).toBeCloseTo(54 * STEP, 6);
    expect(core.takeBiggestPull()).toBe(0); // asked once, then starts again
  });

  it('a page walks exactly the direction it sends: rounded first, then walked and sent', () => {
    expect(toStepDir(0.70710678, -0.70710678)).toEqual([707, -707]);
    expect(toStepDir(5, -5)).toEqual([DIR_SCALE, -DIR_SCALE]);
    expect(toStepDir(Number.NaN, Number.POSITIVE_INFINITY)).toEqual([0, 0]);
    expect(Object.is(toStepDir(-0.0001, 0)[0], 0)).toBe(true); // never "-0", which JSON would turn into 0
  });

  it('steps wait until three have gathered; stopping sends the rest at once and nothing twice', () => {
    const core = new TownClientCore(area);
    core.welcome(welcome(1, [{ id: 1, x: 100, z: 35 }]), 0);
    core.onSnap({ t: 'snap', k: 88, a: 0, minute: 0, you: [100, 35], p: [] }, 5);
    expect(core.localInput(1, 0, 10)).toBeNull();
    expect(core.localInput(1, 0, 20)).toBeNull();
    expect(core.localInput(1, 0, 30)).toEqual({ t: 'in', seq: 1, k: 88, m: [[1000, 0], [1000, 0], [1000, 0]] });
    expect(core.flush()).toBeNull();
    expect(core.localInput(0, 1, 40)).toBeNull();
    expect(core.flush()).toEqual({ t: 'in', seq: 4, k: 88, m: [[0, 1000]] });
    expect(core.stepsWalked).toBe(4);
  });

  it('a new connection starts from nothing: no old steps, no old report number', () => {
    const core = new TownClientCore(area);
    core.welcome(welcome(1, [{ id: 1, x: 100, z: 35 }]), 0);
    core.onSnap({ t: 'snap', k: 900, a: 0, minute: 0, you: [100, 35], p: [] }, 5);
    core.localInput(1, 0, 10);
    core.reset();
    expect(core.flush()).toBeNull();
    expect(core.newestSnap).toBe(0);
    core.welcome(welcome(2, [{ id: 2, x: 100, z: 35 }]), 20);
    core.localInput(1, 0, 30);
    expect(core.flush()).toMatchObject({ seq: 1, k: 0 });
  });

  it('keeps at most four seconds of unconfirmed steps', () => {
    const core = new TownClientCore(area);
    core.welcome(welcome(1, [{ id: 1, x: 100, z: 35 }]), 0);
    for (let s = 0; s < PENDING_MAX * 3; s++) core.localInput(0, 0, s);
    expect((core as unknown as { pending: unknown[] }).pending.length).toBe(PENDING_MAX);
  });

  it('does nothing before the welcome, and refuses a welcome that does not include the player', () => {
    const core = new TownClientCore(area);
    expect(core.localInput(1, 0, 0)).toBeNull();
    expect(core.self(0)).toBeNull();
    expect(core.welcome(welcome(7, [{ id: 1, x: 100, z: 35 }]), 0)).toBe(false);
    expect(core.joined).toBe(false);
  });

  it('other zombies slide between reports instead of jumping', () => {
    const core = new TownClientCore(area);
    core.welcome(welcome(1, [{ id: 1, x: 100, z: 35 }, { id: 2, x: 50, z: 35 }]), 0);
    core.onSnap({ t: 'snap', k: 2, a: 0, minute: 0, you: [100, 35], p: [[2, 50, 35, 0, 1]] }, 1000);
    core.onSnap({ t: 'snap', k: 4, a: 0, minute: 0, you: [100, 35], p: [[2, 51, 35, 0, 1]] }, 1100);
    const mid = core.others(1050 + INTERP_DELAY_MS)[0];
    expect(mid.x).toBeCloseTo(50.5, 9);
    expect(mid.moving).toBe(true);
    expect(core.others(1100 + INTERP_DELAY_MS)[0].x).toBe(51);
    // reports stop: the zombie stays where it was last seen and stops walking
    const later = core.others(5000)[0];
    expect(later.x).toBe(51);
    expect(later.moving).toBe(false);
  });

  it('a zombie that leaves is gone; a report about a stranger is ignored until they are introduced', () => {
    const core = new TownClientCore(area);
    core.welcome(welcome(1, [{ id: 1, x: 100, z: 35 }, { id: 2, x: 50, z: 35 }]), 0);
    core.onSnap({ t: 'snap', k: 2, a: 0, minute: 0, you: [100, 35], p: [[9, 60, 35, 0, 0]] }, 100);
    expect(core.others(500).map((o) => o.id)).toEqual([2]);
    core.leave(2);
    expect(core.others(500)).toEqual([]);
    expect(core.playerCount).toBe(1);
  });

  it('turning takes the short way round', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0, 1, 0.5)).toBeCloseTo(0.5, 12);
  });
});
