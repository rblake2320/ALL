/**
 * "Thinks ahead" (docs/systems/brain-tank.md): what a home needs before its zombies suffer for it, and where a new thing would stand.
 * Pure and deterministic: no randomness, ties go to the first tile. The brain system asks the player; nothing is bought without a yes.
 */
import type { ContentRegistry, SpatialAPI } from '../sim/contracts';
import type { ObjectState } from '../sim/types';
import type { Rot } from './dimensions';

export const AHEAD = 'ahead';
/** After "Not now" the same question waits this many days. */
export const ASK_AGAIN_DAYS = 3;
/** Never propose to spend the last money: what is owed and this much stay, more for what is only nice to have. */
export const KEEP = 50;
export const KEEP_NICE = 400;
/** How long a question stays open, in game minutes. */
export const ASK_MINUTES = 720;

export interface Want {
  id: string;
  /** What the home must offer: every group needs one of its interactions. */
  groups: readonly (readonly string[])[];
  /** What to buy for each group, best first. */
  buy: readonly (readonly string[])[];
  /** What it belongs next to: things that offer one of these. */
  near: readonly string[];
  /** One per member instead of one per home. */
  each?: true;
  /** Nobody suffers without it: leave more money in the house. */
  nice?: true;
  /** Not a thing but a job for the one who asks, when nobody in the household has one. */
  job?: true;
  title: string;
  why: string;
}

/** In the order a home needs them. */
export const WANTS: readonly Want[] = [
  { id: 'food', groups: [['home_cook'], ['home_cookAtStove']], buy: [['fridge_humming'], ['stove_greasefire']], near: ['home_cook', 'home_cookAtStove', 'home_washHands'], title: 'Nothing to cook on', why: 'We have nowhere to cook. In a day or two we will all be starving.' },
  { id: 'fresh', groups: [['home_iceBath', 'home_chillOut', 'home_selfEmbalm']], buy: [['tub_icebath']], near: ['home_shower'], title: 'We are going off', why: 'Nothing here keeps a zombie fresh. In a few days we will start to fall apart.' },
  { id: 'income', groups: [], buy: [], near: [], job: true, title: 'Living on our savings', why: 'None of us has a job. Food and bills will eat up what we have.' },
  { id: 'bills', groups: [['home_payBills', 'home_payBillsOnline']], buy: [['mailbox_crooked']], near: [], title: 'No way to pay a bill', why: 'The bills will come, and we have no mailbox to pay them at. Then the power goes off.' },
  { id: 'beds', groups: [['home_sleep']], buy: [['coffin_pine']], near: ['home_sleep'], each: true, title: 'Too few coffins', why: 'There are more of us than places to sleep. Somebody will be dead tired soon.' },
  { id: 'wash', groups: [['home_shower']], buy: [['shower_drizzle']], near: ['home_iceBath'], nice: true, title: 'We will smell', why: 'A sink only does for hands. Without a shower nobody will want to visit us.' },
  { id: 'fun', groups: [['home_watchTv', 'home_read', 'home_paint', 'home_playChess', 'home_playVideoGames', 'home_playArcade', 'home_listenMusic']], buy: [['tv_crt']], near: [], nice: true, title: 'Nothing to do here', why: 'There is nothing to do in this house. We will be bored to death. Again.' },
];

type Content = Pick<ContentRegistry, 'objects'>;
const offers = (content: Content, o: ObjectState, ix: readonly string[]): boolean => (content.objects[o.defId]?.interactions ?? []).some((i) => ix.includes(i));

/** Groups of this want the home lacks, as the things to buy for them (null when the catalogue has none). */
export function missingFor(w: Want, content: Content, home: readonly ObjectState[], members: number): string[] | null {
  const out: string[] = [];
  for (let g = 0; g < w.groups.length; g++) {
    const own = home.filter((o) => offers(content, o, w.groups[g]));
    const places = w.each ? own.reduce((n, o) => n + Math.max(1, (content.objects[o.defId]?.slots ?? []).filter((s) => s.kind === 'lie').length), 0) : own.length;
    if (places >= (w.each ? members : 1)) continue;
    const id = w.buy[g].find((d) => Object.prototype.hasOwnProperty.call(content.objects, d) && content.objects[d].buyable);
    if (!id) return null;
    out.push(id);
  }
  return out;
}

export interface Spot { x: number; z: number; rot: Rot }

/**
 * A good place for a new thing: in the room and close to what it belongs with (`near`), its back to a wall, every side it is used from free, no other furniture's place to stand taken, and every tile
 * that could be walked to before still can be. Null when the home has no such place.
 */
export function findSpot(S: SpatialAPI, content: Content, home: readonly ObjectState[], defId: string, taken: readonly { x: number; z: number }[] = [], near: readonly { x: number; z: number }[] = []): Spot | null {
  const def = content.objects[defId];
  if (!def) return null;
  const w = S.width(), d = S.depth();
  const key = (x: number, z: number): number => z * w + x;
  const keep = new Set(taken.map((t) => key(t.x, t.z)));
  for (const o of home) {
    if (o.placement.kind !== 'floor') continue;
    for (const s of S.resolveSlots(o)) for (const a of s.approach) keep.add(key(a.x, a.z));
  }
  const outdoors = def.outdoorOnly === true || def.category === 'outdoor';
  const found: (Spot & { score: number; tiles: { x: number; z: number }[] })[] = [];
  for (let z = 0; z < d; z++) {
    for (let x = 0; x < w; x++) {
      if (!S.isBuildable(x, z) || (S.roomAt(x, z) === 0) !== outdoors) continue;
      for (const rot of [0, 1, 2, 3] as Rot[]) {
        const p = S.checkPlace(defId, x, z, rot);
        if (!p.ok || p.blockedSlots.length > 0 || p.tiles.some((t) => keep.has(key(t.x, t.z)))) continue;
        const room = S.roomAt(x, z);
        if (p.tiles.some((t) => S.roomAt(t.x, t.z) !== room)) continue;
        // at rotation 0 a thing is used from +z, so its back is at -z; each turn moves the back a quarter round
        const [bx, bz] = [[0, -1], [-1, 0], [0, 1], [1, 0]][rot];
        const inside = new Set(p.tiles.map((t) => key(t.x, t.z)));
        let back = 0, sides = 0, open = 0;
        for (const t of p.tiles) {
          for (const [dx, dz] of [[0, -1], [-1, 0], [0, 1], [1, 0]]) {
            const nx = t.x + dx, nz = t.z + dz;
            if (inside.has(key(nx, nz))) continue;
            const wall = !S.inBounds(nx, nz) || S.roomAt(nx, nz) !== room;
            if (dx === bx && dz === bz) back += wall ? 1 : -1;
            else if (wall || S.objectsAt(nx, nz).length > 0) sides++;
            else open++;
          }
        }
        const far = near.length ? Math.min(...near.map((t) => Math.hypot(t.x - x, t.z - z))) : 0;
        const mates = near.some((t) => S.inBounds(t.x, t.z) && S.roomAt(t.x, t.z) === room) ? 8 : 0;
        found.push({ x, z, rot, tiles: p.tiles, score: back * 10 + sides * 2 - open * 0.1 + mates - far });
      }
    }
  }
  found.sort((a, b) => b.score - a.score || a.z - b.z || a.x - b.x || a.rot - b.rot);
  for (const f of found.slice(0, 40)) if (staysOpen(S, w, d, f.tiles, taken)) return { x: f.x, z: f.z, rot: f.rot };
  return null;
}

/** Would every tile next to the new thing still be reachable from every other one? Then nothing gets walled off. */
function staysOpen(S: SpatialAPI, w: number, d: number, tiles: readonly { x: number; z: number }[], taken: readonly { x: number; z: number }[]): boolean {
  const shut = new Set([...tiles, ...taken].map((t) => t.z * w + t.x));
  const ring = new Set<number>();
  for (const t of tiles) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const x = t.x + dx, z = t.z + dz, i = z * w + x;
    if (x >= 0 && z >= 0 && x < w && z < d && !shut.has(i) && S.isWalkable(x, z)) ring.add(i);
  }
  const from = ring.values().next().value as number | undefined;
  if (from === undefined) return false;
  const seen = new Set([from]);
  const todo = [from];
  let left = ring.size - 1;
  while (todo.length > 0 && left > 0) {
    const i = todo.pop()!;
    const x = i % w, z = (i - x) / w;
    for (const [dx, dz] of [[0, -1], [-1, 0], [0, 1], [1, 0]]) {
      const nx = x + dx, nz = z + dz, n = nz * w + nx;
      if (nx < 0 || nz < 0 || nx >= w || nz >= d || seen.has(n) || shut.has(n) || !S.canStep(x, z, nx, nz)) continue;
      seen.add(n);
      todo.push(n);
      if (ring.has(n)) left--;
    }
  }
  return left === 0;
}
