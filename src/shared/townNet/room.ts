/**
 * One room of the shared town: who is in it and where they stand. PURE and deterministic.
 *
 * The SERVER owns a room and is the only one that moves anybody (docs/CORE_CONCEPT.md: "one server runs the rules and
 * has the final say"). A browser runs the very same `stepWalk` on its own zombie to show the move at once, then
 * checks itself against what the server says.
 *
 * Nobody can walk faster by sending more messages: each tick a player earns one step, may save up at most
 * `INPUT_BURST`, and every step is the same length.
 *
 * Steps arrive several to a message and not evenly, because networks are not even. Taking each batch the moment it
 * lands would make everybody else see the zombie lurch, so the room plays steps out one per tick, starting a moment
 * after the first one lands (`PLAYOUT_WAIT_TICKS`), and two per tick only while too many are waiting.
 */
import { canStand, spawnPoint, type WalkArea } from './street';
import { DIR_SCALE, type InputMsg, type PlayerInfo, type SnapMsg, type StepDir, type TownLook } from './protocol';

/** Server ticks per second. One step = one tick of walking. */
export const TOWN_TICK_HZ = 30;
/** A snapshot is sent every this many ticks. */
export const SNAP_EVERY_TICKS = 2;
/** Walking speed, tiles per second (a tile is one metre). One pace for everyone (fixed rule 1). */
export const WALK_SPEED = 2.4;
/** Players in one room. More players open another room. */
export const ROOM_CAPACITY = 24;
/** Steps a player may save up while their messages are delayed. */
export const INPUT_BURST = 6;
/** Steps kept waiting per player (a second and a half); beyond that the oldest are dropped. */
export const INPUT_QUEUE_MAX = 45;
/** Ticks a player's first steps wait before they are played, so a late message does not show as a stumble. */
export const PLAYOUT_WAIT_TICKS = 3;
/** With more steps waiting than this, the room takes two per tick until it has caught up. */
export const PLAYOUT_HIGH = 8;
/** A zombie still counts as walking for this many ticks after its last step (hides network gaps from the animation). */
export const MOVING_HOLD_TICKS = 5;

export interface Walker {
  x: number;
  z: number;
  facing: number;
}

/**
 * One tick of walking in direction (mx, mz). Uses only + - * / and sqrt, which give the same bits in every engine, so
 * a browser's prediction matches the server exactly. Slides along the edge of the walkable area. Returns whether the
 * zombie moved.
 */
export function stepWalk(w: Walker, mx: number, mz: number, area: WalkArea): boolean {
  if (!Number.isFinite(mx) || !Number.isFinite(mz)) return false;
  let len = Math.sqrt(mx * mx + mz * mz);
  if (len < 0.05) return false;
  if (len > 1) {
    mx /= len;
    mz /= len;
    len = 1;
  }
  const step = WALK_SPEED / TOWN_TICK_HZ;
  const nx = w.x + mx * step;
  const nz = w.z + mz * step;
  w.facing = Math.atan2(mx, mz);
  if (canStand(area, nx, nz)) {
    w.x = nx;
    w.z = nz;
    return true;
  }
  if (mx !== 0 && canStand(area, nx, w.z)) {
    w.x = nx;
    return true;
  }
  if (mz !== 0 && canStand(area, w.x, nz)) {
    w.z = nz;
    return true;
  }
  return false;
}

/** `stepWalk` for a direction as it travels in a message. The page and the server both walk through this one function. */
export const stepWalkDir = (w: Walker, dir: StepDir, area: WalkArea): boolean => stepWalk(w, dir[0] / DIR_SCALE, dir[1] / DIR_SCALE, area);

export interface QueuedStep {
  seq: number;
  dir: StepDir;
}

export interface RoomPlayer extends Walker {
  id: number;
  name: number;
  look: TownLook;
  /** Highest step number applied. */
  lastSeq: number;
  /** Steps this player may take now (0 .. INPUT_BURST). */
  budget: number;
  queue: QueuedStep[];
  /** The first tick at which waiting steps may be played. */
  playFrom: number;
  /** Tick of the last step that moved the zombie; -1 = never. */
  movedTick: number;
}

export interface Room {
  area: WalkArea;
  tick: number;
  nextId: number;
  /** Total players ever admitted (drives the spawn point). */
  admitted: number;
  players: Map<number, RoomPlayer>;
}

export function createRoom(area: WalkArea): Room {
  return { area, tick: 0, nextId: 1, admitted: 0, players: new Map() };
}

export const roomIsFull = (room: Room): boolean => room.players.size >= ROOM_CAPACITY;

/** Admit a player, or null when the room is full. */
export function addPlayer(room: Room, name: number, look: TownLook): RoomPlayer | null {
  if (roomIsFull(room)) return null;
  const at = spawnPoint(room.area, room.admitted);
  const p: RoomPlayer = { id: room.nextId, name, look, x: at.x, z: at.z, facing: 0, lastSeq: 0, budget: 1, queue: [], playFrom: 0, movedTick: -1 };
  room.nextId += 1;
  room.admitted += 1;
  room.players.set(p.id, p);
  return p;
}

export function removePlayer(room: Room, id: number): boolean {
  return room.players.delete(id);
}

/**
 * Queue a player's steps. Steps already seen (same or lower number) are dropped; a full queue drops its oldest.
 * Returns how many steps were taken in.
 */
export function queueInput(room: Room, id: number, msg: InputMsg): number {
  const p = room.players.get(id);
  if (!p) return 0;
  let newest = p.queue.length ? p.queue[p.queue.length - 1].seq : p.lastSeq;
  if (p.queue.length === 0) p.playFrom = room.tick + PLAYOUT_WAIT_TICKS;
  let taken = 0;
  for (let i = 0; i < msg.m.length; i++) {
    const seq = msg.seq + i;
    if (seq <= newest) continue;
    if (p.queue.length >= INPUT_QUEUE_MAX) p.queue.shift();
    p.queue.push({ seq, dir: msg.m[i] });
    newest = seq;
    taken += 1;
  }
  return taken;
}

/** Advance the room one tick: every player, lowest id first, plays out the steps they have earned. */
export function stepRoom(room: Room): void {
  room.tick += 1;
  const ids = [...room.players.keys()].sort((a, b) => a - b);
  for (const id of ids) {
    const p = room.players.get(id)!;
    p.budget = Math.min(INPUT_BURST, p.budget + 1);
    if (room.tick < p.playFrom) continue;
    let due = p.queue.length > PLAYOUT_HIGH ? 2 : 1;
    while (due > 0 && p.budget > 0 && p.queue.length > 0) {
      const step = p.queue.shift()!;
      due -= 1;
      p.budget -= 1;
      p.lastSeq = step.seq;
      if (stepWalkDir(p, step.dir, room.area)) p.movedTick = room.tick;
    }
  }
}

export const isMoving = (room: Room, p: RoomPlayer): boolean => p.movedTick >= 0 && room.tick - p.movedTick <= MOVING_HOLD_TICKS;

const round = (n: number, places: number): number => {
  const k = 10 ** places;
  return Math.round(n * k) / k;
};

export function playerInfo(p: RoomPlayer): PlayerInfo {
  return { id: p.id, name: p.name, look: p.look, x: round(p.x, 2), z: round(p.z, 2), f: round(p.facing, 2) };
}

/** The snapshot for one player: everyone else rounded to a centimetre, their own position exact. */
export function snapshotFor(room: Room, id: number, minute: number): SnapMsg | null {
  const me = room.players.get(id);
  if (!me) return null;
  const rows: SnapMsg['p'] = [];
  for (const p of room.players.values()) {
    if (p.id === id) continue;
    rows.push([p.id, round(p.x, 2), round(p.z, 2), round(p.facing, 2), isMoving(room, p) ? 1 : 0]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  return { t: 'snap', k: room.tick, a: me.lastSeq, minute, you: [me.x, me.z], p: rows };
}
