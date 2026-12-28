/**
 * Hands with fingers (W-192). The bodies of the game, and most of the ones players bring, move a hand as one piece: a
 * paddle that cannot relax, close or take hold of anything. The fingers are there in the shape, though. This finds them
 * and gives each three joints, on any body on the game's skeleton, before its first zombie is drawn.
 *
 * How: walk over the skin from the wrist and note how far every place is. Fingertips are the places from which every
 * way leads back. Going down from the tips, two fingers meet at the web between them, so what lies beyond the web is a
 * finger. A knuckle sits a little deeper in the palm than the web, the other joints where fingers have them. Skin near
 * a joint is shared between the two bones, and only inside its own finger. Nothing here is set for one body.
 *
 * A pose is given in true angles (0 = straight on from the palm), whatever curl the sculptor gave the hand: what a finger
 * already bends at rest is taken off. A hand in which no fingers can be told apart stays in one piece.
 */
import * as THREE from 'three';

const { Vector3, Quaternion } = THREE;
type V = THREE.Vector3;

export type HandSide = 'L' | 'R';
export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
export type FingerName = (typeof FINGERS)[number];
/** Name of a finger's joint, 1 at the palm to 3 near the tip. */
export const fingerBone = (finger: FingerName, joint: 1 | 2 | 3, side: HandSide): string => `${finger}${joint}_${side}`;
export const FINGER_BONE = /^(thumb|index|middle|ring|pinky)[123]_([LR])$/;

/** Bend of the three joints of every finger (rad), and how far the fingers are spread. */
export interface HandPose {
  bend: Readonly<Record<FingerName, readonly [number, number, number]>>;
  spread: number;
}

/** One finger as it was found, in the space of the hand bone (m, rad). */
export interface Finger {
  name: FingerName;
  /** Knuckle, the two joints after it, and the tip. */
  joints: [V, V, V, V];
  /** The axis its two outer joints bend about; a positive turn closes the hand. */
  axis: V;
  /** The same for the knuckle: the thumb's swings it round in front of the palm, the way a thumb takes hold. */
  swing: V;
  /** How far each joint is bent already. */
  rest: [number, number, number];
  /** Skin that moves with the finger, for finding out what it touches: the place, how much of it follows the hand and each of the three joints, and which joint it is counted to (-1: the palm). */
  skin: { at: V; by: readonly number[]; joint: number }[];
}
export interface Hand {
  side: HandSide;
  fingers: Finger[];
  /** Where the fingers point, where the thumb is, and where the palm looks. */
  along: V;
  thumbward: V;
  palm: V;
  /** The middle of the row of knuckles. */
  knuckles: V;
  /** Skin on the front of the palm, for what lies in it. */
  pad: V[];
}

/** A finger is told from a bump by standing out this much of the hand's length (m at least). */
const STANDS_OUT = 0.13;
const STANDS_OUT_MIN = 0.012;
/** Knuckles lie this part of the free finger's length below the web. */
const BELOW_WEB = { finger: 0.34, thumb: 0.55 };
/** The two joints after the knuckle, as parts of the length from knuckle to tip. */
const JOINTS = [0.44, 0.72] as const;
/** Half the length over which skin goes from one bone to the next, as a part of the finger. */
const BLEND = 0.075;

interface Web { nodes: number[]; at: number; peak: number }

/** Skin of one hand as a graph: welded places in the hand bone's space, their neighbours, and how far each is from the wrist along the skin. */
function skinOf(mesh: THREE.SkinnedMesh, bone: number): { at: V[]; vertices: number[][]; next: number[][]; far: Float64Array; whole: Float32Array } | null {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const index = mesh.geometry.index;
  if (!position || !skinIndex || !skinWeight) return null;
  const n = position.count;
  const whole = new Float32Array(n); // how much of a vertex follows the hand
  for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) if (skinIndex.getComponent(i, k) === bone) whole[i] += skinWeight.getComponent(i, k);
  const toHand = new THREE.Matrix4().multiplyMatrices(mesh.skeleton.boneInverses[bone], mesh.bindMatrix);
  const node = new Int32Array(n).fill(-1);
  const at: V[] = [];
  const vertices: number[][] = [];
  const cells = new Map<string, number>();
  const v = new Vector3();
  for (let i = 0; i < n; i++) {
    if (whole[i] < 0.5) continue;
    v.fromBufferAttribute(position as THREE.BufferAttribute, i);
    const key = `${Math.round(v.x * 1e4)} ${Math.round(v.y * 1e4)} ${Math.round(v.z * 1e4)}`;
    let c = cells.get(key);
    if (c === undefined) {
      cells.set(key, (c = at.length));
      at.push(v.clone().applyMatrix4(toHand));
      vertices.push([]);
    }
    vertices[c].push(i);
    node[i] = c;
  }
  if (at.length < 24) return null;
  const sets = at.map(() => new Set<number>());
  const wrist = new Set<number>();
  const count = index ? index.count : n;
  for (let t = 0; t + 2 < count; t += 3) {
    const three = [0, 1, 2].map((k) => (index ? index.getX(t + k) : t + k));
    const nodes = three.map((i) => node[i]);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [nodes[k], nodes[(k + 1) % 3]];
      if (a >= 0 && b >= 0 && a !== b) {
        sets[a].add(b);
        sets[b].add(a);
      } else if (a >= 0 && b < 0) wrist.add(a);
      else if (b >= 0 && a < 0) wrist.add(b);
    }
  }
  // the largest piece: a ring or a loose nail is not a hand
  const piece = new Int32Array(at.length).fill(-1);
  let [best, most] = [-1, 0];
  for (let s = 0, p = 0; s < at.length; s++) {
    if (piece[s] >= 0) continue;
    const stack = [s];
    piece[s] = p;
    let size = 0;
    while (stack.length) {
      const a = stack.pop()!;
      size++;
      for (const b of sets[a]) if (piece[b] < 0) {
        piece[b] = p;
        stack.push(b);
      }
    }
    if (size > most) [best, most] = [p, size];
    p++;
  }
  const next = sets.map((s, i) => (piece[i] === best ? [...s] : []));
  // how far along the skin from the wrist: shortest ways over the edges
  const far = new Float64Array(at.length).fill(Infinity);
  let start = [...wrist].filter((i) => piece[i] === best);
  if (start.length < 3) {
    const ys = at.map((p, i) => [p.y, i] as const).filter(([, i]) => piece[i] === best).sort((a, b) => a[0] - b[0]);
    start = ys.slice(0, Math.max(3, Math.floor(ys.length * 0.05))).map(([, i]) => i);
  }
  const heap: [number, number][] = [];
  const push = (d: number, i: number): void => {
    let k = heap.push([d, i]) - 1;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (heap[up][0] <= heap[k][0]) break;
      [heap[up], heap[k]] = [heap[k], heap[up]];
      k = up;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ; ) {
        const [l, r] = [2 * k + 1, 2 * k + 2];
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  for (const s of start) {
    far[s] = 0;
    push(0, s);
  }
  while (heap.length) {
    const [d, a] = pop();
    if (d > far[a]) continue;
    for (const b of next[a]) {
      const w = d + at[a].distanceTo(at[b]);
      if (w < far[b] - 1e-9) {
        far[b] = w;
        push(w, b);
      }
    }
  }
  return { at, vertices, next, far, whole };
}

/** What stands out of the hand: every part beyond the place where it meets the rest, far enough out to be a finger. */
function standsOut(next: number[][], far: Float64Array): Web[] {
  const order = [...far.keys()].filter((i) => Number.isFinite(far[i]) && next[i].length > 0).sort((a, b) => far[b] - far[a]);
  if (!order.length) return [];
  const need = Math.max(STANDS_OUT_MIN, STANDS_OUT * far[order[0]]);
  const parent = new Map<number, number>();
  const find = (i: number): number => {
    let r = i;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(i) !== r) {
      const up = parent.get(i)!;
      parent.set(i, r);
      i = up;
    }
    return r;
  };
  const part = new Map<number, { peak: number; nodes: number[]; closed: boolean }>();
  const out: Web[] = [];
  for (const i of order) {
    const roots = [...new Set(next[i].filter((j) => parent.has(j)).map(find))].sort((a, b) => part.get(b)!.peak - part.get(a)!.peak);
    parent.set(i, i);
    if (!roots.length) {
      part.set(i, { peak: far[i], nodes: [i], closed: false });
      continue;
    }
    const main = part.get(roots[0])!;
    for (const r of roots.slice(1)) {
      const other = part.get(r)!;
      if (other.closed || other.peak - far[i] >= need) {
        if (!other.closed) out.push({ nodes: other.nodes, at: far[i], peak: other.peak });
        if (!main.closed && main.peak - far[i] >= need) out.push({ nodes: [...main.nodes], at: far[i], peak: main.peak });
        main.closed = true;
      } else for (const x of other.nodes) main.nodes.push(x);
      parent.set(r, roots[0]);
    }
    parent.set(i, roots[0]);
    if (!main.closed) main.nodes.push(i);
  }
  return out.sort((a, b) => b.peak - b.at - (a.peak - a.at)).slice(0, 5);
}

const mean = (list: readonly V[]): V => list.reduce((s, p) => s.add(p), new Vector3()).divideScalar(Math.max(1, list.length));
const smooth = (a: number, b: number, x: number): number => THREE.MathUtils.smoothstep(x, a, b);
/** Lengths of the fingers from knuckle to tip beside each other, the middle one = 1. */
const LENGTHS: Readonly<Record<Exclude<FingerName, 'thumb'>, number>> = { index: 0.91, middle: 1, ring: 0.94, pinky: 0.74 };

/** How far along a line of points this place is (0 at the first, 1 at the last, below 0 before it) and how far from it. */
function alongLine(points: readonly V[], p: V): { t: number; off: number } {
  const len = points.slice(1).map((q, k) => q.distanceTo(points[k]));
  const all = len.reduce((x, l) => x + l, 0) || 1e-6;
  let best = { t: 0, off: Infinity };
  let before = 0;
  for (let k = 0; k < len.length; k++) {
    const d = points[k + 1].clone().sub(points[k]);
    let u = p.clone().sub(points[k]).dot(d) / Math.max(1e-12, d.lengthSq());
    if (k > 0) u = Math.max(0, u); // only the first piece goes on backwards
    if (k < len.length - 1 || u < 1) u = Math.min(1, u);
    const off = points[k].clone().addScaledVector(d, u).distanceTo(p);
    if (off < best.off) best = { t: (before + u * len[k]) / all, off };
    before += len[k];
  }
  return best;
}

/** Find the fingers of one hand and share its skin out over them. Null: they cannot be told apart. */
function findHand(mesh: THREE.SkinnedMesh, side: HandSide): { hand: Hand; weights: Map<number, [number, number][]> } | null {
  const bone = mesh.skeleton.bones.findIndex((b) => b?.name === `hand_${side}`);
  const s = bone < 0 ? null : skinOf(mesh, bone);
  if (!s) return null;
  const webs = standsOut(s.next, s.far);
  if (webs.length < 3) return null;
  /** The middle of a finger's skin between two parts of its free length. */
  const centre = (w: Web, a: number, b: number): V => {
    const [lo, hi] = [w.at + a * (w.peak - w.at), w.at + b * (w.peak - w.at)];
    const list = w.nodes.filter((i) => s.far[i] >= lo && s.far[i] <= hi).map((i) => s.at[i]);
    return mean(list.length ? list : w.nodes.map((i) => s.at[i]));
  };
  const line = new Map(webs.map((w) => [w, [centre(w, 0, 0.25), centre(w, 0.35, 0.65), centre(w, 0.88, 1)] as const]));
  const beyond = new Set(webs.flatMap((w) => w.nodes));
  const palmNodes = [...s.far.keys()].filter((i) => Number.isFinite(s.far[i]) && !beyond.has(i));
  // ---- which one is the thumb: one of the two at the ends, the one that points another way, sits further back, and
  // leaves the palm looking where palms look (inward: along -x on the left hand, +x on the right)
  const base = (w: Web): V => line.get(w)![0];
  const heading = (w: Web): V => line.get(w)![1].clone().sub(base(w)).normalize();
  const frame = (four: Web[], t: Web | null): { along: V; thumbward: V; palm: V } => {
    const along = mean(four.map(base)).normalize(); // the hand bone starts at the wrist: straight on is from there to the row of webs, whatever the fingers do
    const thumbward = farthest(four.map(base));
    thumbward.addScaledVector(along, -thumbward.dot(along)).normalize();
    if (t && base(t).clone().sub(mean(four.map(base))).dot(thumbward) < 0) thumbward.negate();
    const palm = new Vector3().crossVectors(along, thumbward).multiplyScalar(side === 'L' ? 1 : -1).normalize();
    if (!t && palm.x * (side === 'L' ? 1 : -1) > 0) return { along, thumbward: thumbward.negate(), palm: palm.negate() };
    return { along, thumbward, palm };
  };
  const reach = farthest(webs.map(base)).normalize();
  const order = [...webs].sort((a, b) => base(a).dot(reach) - base(b).dot(reach));
  let thumb: Web | null = null;
  let most = -Infinity;
  if (webs.length > 3) for (const t of [order[0], order[order.length - 1]]) {
    const four = order.filter((w) => w !== t);
    const f = frame(four, t);
    const gap = Math.abs(farthest(four.map(base)).length()) / (four.length - 1);
    const behind = (mean(four.map(base)).dot(f.along) - base(t).dot(f.along)) / Math.max(1e-4, gap);
    const turned = heading(t).angleTo(mean(four.map(heading)));
    const apart = 1.2 * turned + 0.6 * THREE.MathUtils.clamp(behind, -1, 1.5);
    if (webs.length === 4 && apart < 0.6) continue; // four of a kind: a hand without a thumb
    const score = apart + 0.9 * f.palm.x * (side === 'L' ? -1 : 1);
    if (score > most) [most, thumb] = [score, t];
  }
  const fours = order.filter((w) => w !== thumb).slice(0, 4);
  if (fours.length < 3) return null;
  const { along, thumbward, palm } = frame(fours, thumb);
  const middle = mean(palmNodes.map((i) => s.at[i]));
  const place = (p: V): [number, number, number] => {
    const d = p.clone().sub(middle);
    return [d.dot(along), d.dot(thumbward), d.dot(palm)];
  };
  const point = (a: number, t: number, p: number): V => middle.clone().addScaledVector(along, a).addScaledVector(thumbward, t).addScaledVector(palm, p);
  const palmPlaces = palmNodes.map((i) => place(s.at[i]));
  fours.sort((a, b) => line.get(b)![0].dot(thumbward) - line.get(a)![0].dot(thumbward));
  const names = fours.length === 3 ? (['index', 'middle', 'pinky'] as const) : (['index', 'middle', 'ring', 'pinky'] as const);
  const row = fours.map((w) => place(line.get(w)![0]));
  const pitch = Math.abs(row[0][1] - row[row.length - 1][1]) / (row.length - 1);
  if (!(pitch > 0.004)) return null;
  // ---- the row of knuckles: each finger says where its own would be, and they stand in one line
  const own = fours.map((w, k) => row[k][0] - (0.125 + BELOW_WEB.finger) * (w.peak - w.at));
  const [mt, mo] = [row.reduce((x, r) => x + r[1], 0) / row.length, own.reduce((x, o) => x + o, 0) / own.length];
  const slope = THREE.MathUtils.clamp(row.reduce((x, r, k) => x + (r[1] - mt) * (own[k] - mo), 0) / Math.max(1e-9, row.reduce((x, r) => x + (r[1] - mt) ** 2, 0)), -0.45, 0.45);
  /** Skin of the palm around a place across the hand: how far it reaches to the back and to the front there. */
  const depth = (a: number, t: number): [number, number] => {
    let [lo, hi] = [Infinity, -Infinity];
    for (const q of palmPlaces) if (Math.abs(q[0] - a) < pitch && Math.abs(q[1] - t) < 0.55 * pitch) {
      lo = Math.min(lo, q[2]);
      hi = Math.max(hi, q[2]);
    }
    return lo < hi ? [lo, hi] : [-0.35 * pitch, 0.35 * pitch];
  };
  const weights = new Map<number, [number, number][]>();
  const fingers: Finger[] = [];
  const levels: { line: V[]; reach: number }[] = [];
  /** `step`: how much of a place is past the first, second and third joint of finger `f`. */
  const share = (i: number, f: number, step: readonly number[], joint: number): void => {
    const by = [1 - step[0], step[0] * (1 - step[1]), step[1] * (1 - step[2]), step[2]];
    const kept = by.flatMap((x, k): [number, number][] => (x > 1e-3 ? [[k === 0 ? -1 : f * 3 + k - 1, x]] : []));
    for (const v of s.vertices[i]) weights.set(v, kept);
    fingers[f].skin.push({ at: s.at[i], by, joint });
  };
  const add = (name: FingerName, w: Web, knuckle: V): void => {
    const [a, b, tip] = line.get(w)!;
    const spine = [knuckle, a, b, tip];
    const len = [0, 1, 2].map((k) => spine[k + 1].distanceTo(spine[k]));
    const total = len[0] + len[1] + len[2];
    const on = (t: number): V => {
      let d = t * total;
      for (let k = 0; k < 3; k++) {
        if (d <= len[k] || k === 2) return spine[k].clone().lerp(spine[k + 1], Math.min(1, d / Math.max(1e-6, len[k])));
        d -= len[k];
      }
      return tip.clone();
    };
    const joints: Finger['joints'] = [knuckle, on(JOINTS[0]), on(JOINTS[1]), tip.clone()];
    const reach = joints[3].clone().sub(joints[0]).normalize();
    // fingers close toward the palm; the thumb closes across it
    const toward = name === 'thumb' ? palm.clone().multiplyScalar(0.55).addScaledVector(thumbward, -0.83) : palm.clone();
    if (name !== 'thumb') reach.addScaledVector(palm, -reach.dot(palm)).normalize();
    toward.addScaledVector(reach, -toward.dot(reach)).normalize();
    const axis = new Vector3().crossVectors(reach, toward).normalize();
    const angle = (p: V, q: V): number => {
      const [u, v] = [p, q].map((x) => x.clone().addScaledVector(axis, -x.dot(axis)).normalize());
      return Math.atan2(new Vector3().crossVectors(u, v).dot(axis), u.dot(v));
    };
    const seg = [0, 1, 2].map((k) => joints[k + 1].clone().sub(joints[k]));
    const f = fingers.length;
    // a thumb has no straight-on: how it stands to the palm is its own
    const swing = axis.clone();
    if (name === 'thumb') {
      const front = along.clone().multiplyScalar(0.6).addScaledVector(palm, 0.72).addScaledVector(thumbward, -0.4).normalize();
      swing.crossVectors(joints[3].clone().sub(joints[0]).normalize(), front);
      if (swing.lengthSq() > 1e-4) swing.normalize();
      else swing.copy(axis);
    }
    const finger: Finger = { name, joints, axis, swing, rest: [name === 'thumb' ? 0 : angle(along, seg[0]), angle(seg[0], seg[1]), angle(seg[1], seg[2])], skin: [] };
    fingers.push(finger);
    levels.push({ line: [joints[0], joints[1]], reach: total });
    for (const i of w.nodes) {
      const { t } = alongLine(joints, s.at[i]);
      share(i, f, [smooth(-0.08, 0.2, t), smooth(JOINTS[0] - BLEND, JOINTS[0] + BLEND, t), smooth(JOINTS[1] - BLEND, JOINTS[1] + BLEND, t)], t < JOINTS[0] ? 0 : t < JOINTS[1] ? 1 : 2);
    }
  };
  if (thumb) {
    const [a, b] = line.get(thumb)!;
    const free = thumb.peak - thumb.at;
    add('thumb', thumb, a.clone().addScaledVector(b.clone().sub(a).normalize(), -(0.125 + BELOW_WEB.thumb) * free));
  }
  fours.forEach((w, k) => {
    const a = 0.3 * own[k] + 0.7 * (mo + slope * (row[k][1] - mt));
    // across the hand the knuckles stand a little closer together than the webs
    const t = mt + (row[k][1] - mt) * 0.92;
    const [lo, hi] = depth(a, t);
    add(names[k], w, point(a, t, lo + 0.44 * (hi - lo)));
  });
  // ---- are these fingers at all? A dumbbell, a phone or a crystal ball in the hand stands out as well
  const size = fingers.filter((f) => f.name !== 'thumb').map((f) => reachOf(f) / LENGTHS[f.name as keyof typeof LENGTHS]);
  const usual = [...size].sort((a, b) => a - b)[size.length >> 1];
  const wide = pitch * (fours.length - 1);
  if (size.some((x) => x < 0.5 * usual || x > 1.7 * usual) || usual > 3.6 * wide || usual < 0.5 * wide) return null;
  // the longest real fingers of the cast are as long as the forearm behind them
  if (usual > 1.3 * mesh.skeleton.bones[bone].position.length()) return null;
  if (fingers.some((f) => f.name !== 'thumb' && f.joints[1].clone().sub(f.joints[0]).normalize().dot(along) < 0.35)) return null;
  // the palm just below the webs goes a little with the finger above it
  for (const i of palmNodes) {
    let best: { f: number; t: number; off: number } | null = null;
    for (const [f, l] of levels.entries()) {
      const d = alongLine(l.line, s.at[i]);
      if (!best || d.off < best.off) best = { f, t: (d.t * l.line[0].distanceTo(l.line[1])) / l.reach, off: d.off };
    }
    if (!best) continue;
    const first = smooth(-0.08, 0.2, best.t) * (1 - smooth(0.6, 1.05, best.off / Math.max(0.008, pitch)));
    if (first > 1e-3) share(i, best.f, [first, 0, 0], -1);
  }
  const knuckles = point(mo, mt, 0);
  const pad = palmNodes.filter((_, k) => palmPlaces[k][2] > 0 && Math.abs(palmPlaces[k][0] - mo) < 2.2 * pitch).map((i) => s.at[i]);
  return { hand: { side, fingers, along, thumbward, palm, knuckles, pad: thin(pad, 240) }, weights };
}

/** From knuckle to tip along the joints. */
const reachOf = (f: Finger): number => [0, 1, 2].reduce((x, k) => x + f.joints[k + 1].distanceTo(f.joints[k]), 0);

/** The line through a row of places: from one end of it to the other. */
function farthest(points: readonly V[]): V {
  let best = new Vector3(0, 0, 1);
  let d = -1;
  for (const a of points) for (const b of points) if (a.distanceTo(b) > d) {
    d = a.distanceTo(b);
    best = b.clone().sub(a);
  }
  return best;
}

/**
 * Give a body its finger bones: changes the mesh's skeleton and weights once, before zombies are made from it. Returns
 * the hands whose fingers were found (none, one or both).
 */
export function growFingers(mesh: THREE.SkinnedMesh): Hand[] {
  const have = grown.get(mesh);
  if (have) return have;
  const found = (['L', 'R'] as const).flatMap((side) => {
    if (mesh.skeleton.bones.some((b) => b && FINGER_BONE.test(b.name) && b.name.endsWith(side))) return []; // has them already
    const f = findHand(mesh, side);
    return f ? [f] : [];
  });
  const hands = found.map((f) => f.hand);
  grown.set(mesh, hands);
  if (!found.length) return hands;
  const old = mesh.skeleton;
  const bones = [...old.bones];
  const inverses = old.boneInverses.map((m) => m.clone());
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const n = skinIndex.count;
  const index = new Uint16Array(n * 4);
  const weight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
    index[i * 4 + k] = skinIndex.getComponent(i, k);
    weight[i * 4 + k] = skinWeight.getComponent(i, k);
  }
  for (const { hand, weights } of found) {
    const h = old.bones.findIndex((b) => b?.name === `hand_${hand.side}`);
    const first = bones.length;
    for (const f of hand.fingers) {
      let parent: THREE.Object3D = old.bones[h];
      for (const j of [1, 2, 3] as const) {
        const b = new THREE.Bone();
        b.name = fingerBone(f.name, j, hand.side);
        b.position.copy(f.joints[j - 1]);
        if (j > 1) b.position.sub(f.joints[j - 2]);
        parent.add(b);
        parent = b;
        bones.push(b);
        const { x, y, z } = f.joints[j - 1];
        inverses.push(new THREE.Matrix4().makeTranslation(-x, -y, -z).multiply(old.boneInverses[h]));
      }
    }
    for (const [v, list] of weights) {
      const slot = [0, 1, 2, 3].find((k) => index[v * 4 + k] === h && weight[v * 4 + k] > 0);
      if (slot === undefined) continue;
      const all = [0, 1, 2, 3].filter((k) => k !== slot).map((k) => [index[v * 4 + k], weight[v * 4 + k]] as [number, number]);
      for (const [b, w] of list) all.push([b < 0 ? h : first + b, w * weight[v * 4 + slot]]);
      all.sort((a, b) => b[1] - a[1]);
      const kept = all.slice(0, 4);
      const sum = kept.reduce((x, [, w]) => x + w, 0) || 1;
      for (let k = 0; k < 4; k++) {
        index[v * 4 + k] = kept[k]?.[0] ?? 0;
        weight[v * 4 + k] = (kept[k]?.[1] ?? 0) / sum;
      }
    }
  }
  mesh.geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
  mesh.geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
  const skeleton = new THREE.Skeleton(bones, inverses);
  old.dispose();
  mesh.bind(skeleton, mesh.bindMatrix);
  return hands;
}
/** What was found, for a body that is asked for again. */
const grown = new WeakMap<THREE.SkinnedMesh, Hand[]>();

// ───────────────────────────── poses ─────────────────────────────

const pose = (spread: number, thumb: [number, number, number], index: [number, number, number], step: [number, number, number]): HandPose => {
  const row = (k: number): [number, number, number] => [index[0] + k * step[0], index[1] + k * step[1], index[2] + k * step[2]];
  return { spread, bend: { thumb, index: row(0), middle: row(1), ring: row(2), pinky: row(3) } };
};
export const HAND_POSES = {
  /** Hanging free: every finger a little more bent than the one before. */
  relaxed: pose(0.04, [0.1, 0.18, 0.2], [0.24, 0.36, 0.2], [0.06, 0.05, 0.03]),
  /** Laid flat on something, or waving. */
  open: pose(0.13, [0, 0.03, 0.03], [0.02, 0.06, 0.04], [0, 0.01, 0.01]),
  /** Talking with the hands: loose, nearly open. */
  gesture: pose(0.1, [0.05, 0.1, 0.1], [0.1, 0.2, 0.12], [0.05, 0.04, 0.02]),
  fist: pose(0, [0.75, 0.55, 0.6], [1.42, 1.62, 1.05], [0.02, 0.02, 0.02]),
  /** Round something thin: a fork, a brush, a needle. */
  pinch: pose(0, [0.6, 0.35, 0.3], [0.85, 0.95, 0.5], [0.12, 0.12, 0.05]),
  /** Round something the size of a phone, a can, a glass. */
  hold: pose(0.02, [0.55, 0.3, 0.25], [0.55, 0.75, 0.45], [0.03, 0.03, 0.02]),
  /** Round something wide, or full of water. */
  cup: pose(0.07, [0.12, 0.2, 0.2], [0.3, 0.55, 0.3], [0.03, 0.03, 0.02]),
  /** Over keys: the fingers press them, one after the other. */
  keys: pose(0.08, [0.15, 0.2, 0.15], [0.22, 0.62, 0.42], [0.02, 0.03, 0.02]),
  /** Stiff and hooked. */
  claw: pose(0.16, [0.2, 0.45, 0.45], [0.02, 0.85, 0.7], [0.01, 0.02, 0.02]),
} as const satisfies Record<string, HandPose>;
export type HandPoseName = keyof typeof HAND_POSES;

/** How far a joint may turn from how it was sculpted (rad): back a little, and to a fist. */
const [BACK, CLOSED] = [-0.8, 1.9];

/** Turns of one finger's joints for a pose, from how the hand was sculpted. */
export function turnsFor(finger: Finger, p: HandPose): [number, number, number] {
  const want = p.bend[finger.name];
  return [0, 1, 2].map((k) => THREE.MathUtils.clamp(want[k] - finger.rest[k], BACK, CLOSED)) as [number, number, number];
}

/** Which way a finger goes when the hand is spread: from the thumb, index first (parts of `spread`). */
const FAN: Readonly<Record<FingerName, number>> = { thumb: 0.8, index: 1, middle: 0.2, ring: -0.6, pinky: -1.4 };

/** The fingers of one zombie: eases from pose to pose, and closes round what the hand holds. */
export class HandRig {
  private readonly bones: THREE.Object3D[][];
  /** How far every joint is turned now, and the spread. */
  private readonly now: Float32Array;
  private spread = 0;
  private clock = 0;
  private started = false;

  constructor(
    readonly hand: Hand,
    find: (name: string) => THREE.Object3D | null | undefined,
  ) {
    this.bones = hand.fingers.map((f) => ([1, 2, 3] as const).flatMap((j) => find(fingerBone(f.name, j, hand.side)) ?? []));
    this.now = new Float32Array(hand.fingers.length * 3);
  }

  /**
   * One frame. `grip`: the turns of a hand closed round something (gripOf), which count by `held` (0..1) over the pose.
   * `keys`: the fingers type.
   */
  update(dt: number, p: HandPose, grip: Grip | null, held: number, keys = false): void {
    const k = this.started ? 1 - Math.exp(-Math.max(0, dt) * EASE) : 1;
    this.started = true;
    this.clock += dt;
    const spread = this.spread + (p.spread * (1 - held) - this.spread) * k;
    const fanned = Math.abs(spread - this.spread) > STILL;
    this.spread = spread;
    for (const [f, finger] of this.hand.fingers.entries()) {
      if (this.bones[f].length < 3) continue;
      const turns = turnsFor(finger, p);
      // a key goes down fast and comes up slowly; every finger has its own beat
      if (keys && finger.name !== 'thumb') turns[0] += 0.24 * Math.max(0, Math.sin(this.clock * (7.3 + f) + f * 2.1)) ** 3;
      for (let j = 0; j < 3; j++) {
        const n = f * 3 + j;
        const want = grip ? turns[j] + (grip[f][j] - turns[j]) * held : turns[j];
        const to = this.now[n] + (want - this.now[n]) * k;
        if (Math.abs(to - this.now[n]) <= STILL && !(j === 0 && fanned) && k < 1) continue;
        this.now[n] = to;
        turnJoint(this.bones[f][j], this.hand, finger, j, to, this.spread);
      }
    }
  }
}
/** How fast fingers follow (1/s), and the smallest turn worth making (rad). */
const EASE = 9;
const STILL = 2e-4;

const Q = new Quaternion();
function turnJoint(bone: THREE.Object3D, hand: Hand, finger: Finger, joint: number, angle: number, spread: number): void {
  bone.quaternion.setFromAxisAngle(joint === 0 ? finger.swing : finger.axis, angle);
  if (joint === 0 && spread !== 0) bone.quaternion.premultiply(Q.setFromAxisAngle(hand.palm, FAN[finger.name] * spread * (hand.side === 'L' ? 1 : -1)));
}

/** Put the fingers of a body into a pose at once (a template, before it is measured). */
export function poseHand(hand: Hand, find: (name: string) => THREE.Object3D | null | undefined, p: HandPose, grip: Grip | null = null): void {
  for (const [f, finger] of hand.fingers.entries()) {
    const turns = grip ? grip[f] : turnsFor(finger, p);
    for (const j of [0, 1, 2]) {
      const b = find(fingerBone(finger.name, (j + 1) as 1 | 2 | 3, hand.side));
      if (b) turnJoint(b, hand, finger, j, turns[j], grip ? 0 : p.spread);
    }
  }
}

/**
 * Where a stick lies in a closed hand (hand bone's space): its middle, and the way it points out past the thumb. It crosses
 * the palm aslant just below the roots of the fingers, and lies on the highest skin there, tilted to lie on all of it.
 */
export function fistFrame(hand: Hand, radius: number): { at: V; up: V } {
  const { along, thumbward, palm, knuckles } = hand;
  const across = thumbward.clone().addScaledVector(along, 0.2).normalize();
  const aside = new Vector3().crossVectors(across, palm).normalize();
  const middle = knuckles.clone().addScaledVector(along, -0.9 * radius);
  const row = hand.fingers.filter((f) => f.name !== 'thumb').map((f) => f.joints[0].clone().sub(middle).dot(across));
  const [from, to] = [Math.min(...row) - 0.012, Math.max(...row) + 0.012];
  // the lowest the stick's middle line may be over every place under it
  const over: [number, number][] = [];
  for (const p of [...hand.pad, ...hand.fingers.flatMap((f) => (f.name === 'thumb' ? [] : f.skin.filter((s) => s.joint === 0).map((s) => s.at)))]) {
    const d = p.clone().sub(middle);
    const [h, c] = [d.dot(across), d.dot(aside)];
    if (h > from && h < to && Math.abs(c) < radius) over.push([h, d.dot(palm) + Math.sqrt(radius * radius - c * c)]);
  }
  let best = { tilt: 0, high: radius, room: Infinity };
  for (let tilt = -0.35; tilt <= 0.351; tilt += 0.05) {
    const high = over.reduce((x, [h, y]) => Math.max(x, y - tilt * h), -Infinity);
    if (!Number.isFinite(high)) break;
    const room = high + (tilt * (from + to)) / 2 + 0.004 * Math.abs(tilt); // the middle of the hand is where it should lie closest
    if (room < best.room) best = { tilt, high, room };
  }
  return { at: middle.addScaledVector(palm, best.high), up: across.addScaledVector(palm, best.tilt).normalize() };
}

/**
 * How far every joint turns so that the hand holds a stick of this radius (see fistFrame). The fingers close joint after
 * joint until their skin lies on it. The thumb goes round the other way: of all its positions that touch neither the
 * stick nor the fingers, the one that brings its tip nearest to where a thumb lies, over the first two fingers.
 */
export type Grip = readonly (readonly [number, number, number])[];
export function gripOf(hand: Hand, radius: number): [number, number, number][] {
  const { at, up } = fistFrame(hand, radius);
  const p = new Vector3();
  const part = new Vector3();
  const q = new Quaternion();
  const step = new THREE.Matrix4();
  // where each joint takes what follows it
  const to = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
  const bend = (f: Finger, turn: readonly number[]): void => turn.forEach((a, j) => {
    q.setFromAxisAngle(j === 0 ? f.swing : f.axis, a);
    const o = f.joints[j];
    step.makeRotationFromQuaternion(q).setPosition(part.copy(o).applyQuaternion(q).negate().add(o));
    to[j + 1].multiplyMatrices(to[j], step);
  });
  /** A place on the skin once the finger is bent, as it is drawn. */
  const move = ({ at: x, by }: Finger['skin'][number]): V => {
    p.set(0, 0, 0);
    for (let k = 0; k < 4; k++) if (by[k] > 0) p.addScaledVector(part.copy(x).applyMatrix4(to[k]), by[k]);
    return p;
  };
  /** How far a place is from the stick's surface (below 0: inside it). */
  const off = (x: V): number => {
    x.sub(at);
    const h = x.dot(up);
    return Math.sqrt(Math.max(0, x.lengthSq() - h * h)) - radius;
  };
  const turns = new Map<Finger, [number, number, number]>();
  const fingers = hand.fingers.filter((f) => f.name !== 'thumb');
  for (const f of fingers) {
    // the outermost skin of each piece is enough to tell where it touches
    const skin = [0, 1, 2, -1].map((j) => thin(f.skin.filter((s) => s.joint === j), 70));
    const try_ = (turn: [number, number, number]): number => {
      bend(f, turn);
      let cost = 0;
      for (let j = 0; j < 4; j++) {
        let touch = Infinity;
        for (const s of skin[j]) touch = Math.min(touch, off(move(s)));
        cost += touch < 0 ? -8 * touch : j < 3 ? touch : 0;
      }
      return cost;
    };
    let best: [number, number, number] = [0, 0, 0];
    let least = Infinity;
    const look = (from: readonly number[], step: number, n: number): void => {
      const [a0, b0, c0] = from;
      for (let i = -n; i <= n; i++) for (let k = -n; k <= n; k++) for (let m = -n; m <= n; m++) {
        const turn: [number, number, number] = [a0 + i * step, b0 + k * step, c0 + m * step];
        if (turn.some((x, j) => x < BACK || x + f.rest[j] > [1.6, 1.9, 1.3][j] || x + f.rest[j] < [-0.1, 0.2, 0.1][j])) continue;
        const cost = try_(turn);
        if (cost < least) [least, best] = [cost, turn];
      }
    };
    look([0.8 - f.rest[0], 1.1 - f.rest[1], 0.7 - f.rest[2]], 0.2, 4);
    look(best, 0.07, 2);
    look(best, 0.025, 2);
    turns.set(f, best);
  }
  const thumb = hand.fingers.find((f) => f.name === 'thumb');
  if (thumb) {
    // the closed fingers as a row of pills, for the thumb to lie on
    const pills = fingers.map((f) => {
      bend(f, turns.get(f)!);
      const bones = f.joints.map((x, k) => x.clone().applyMatrix4(to[k]));
      return { bones, thick: thickness(f) };
    });
    const own = thickness(thumb);
    const first = fingers.find((f) => f.name === 'index') ?? fingers[0];
    const goal = at.clone().addScaledVector(up, first.joints[0].clone().sub(at).dot(up) * 0.55).addScaledVector(hand.palm, radius + own).addScaledVector(hand.along, -0.3 * own);
    const skin = thin(thumb.skin.filter((s) => s.joint > 0), 120);
    let best: [number, number, number] = [0, 0, 0];
    let least = Infinity;
    const seg = new THREE.Line3();
    const c = new Vector3();
    for (let a = -0.2; a <= 1.35; a += 0.09) for (let b = 0; b <= 1.1; b += 0.1) {
      const turn: [number, number, number] = [a, b, b * 0.8];
      bend(thumb, turn);
      let deep = 0;
      let gap = Infinity;
      for (const s of skin) {
        const x = off(move(s));
        deep = Math.max(deep, -x);
        if (s.joint === 2) gap = Math.min(gap, x);
      }
      const bones = [1, 2, 3].map((k) => thumb.joints[k].clone().applyMatrix4(to[k]));
      for (const { bones: o, thick } of pills) for (let k = 0; k < 3; k++) for (const x of bones) {
        seg.set(o[k], o[k + 1]).closestPointToPoint(x, true, c);
        deep = Math.max(deep, 0.85 * (thick + own) - c.distanceTo(x));
      }
      // on the stick first of all; a thumb that is long enough goes round it
      const cost = Math.max(0, gap) + 0.35 * bones[2].distanceTo(goal) + 6 * Math.max(0, deep - 0.001) + 0.002 * Math.abs(a) + 0.002 * b;
      if (cost < least) [least, best] = [cost, turn];
    }
    turns.set(thumb, best);
  }
  return hand.fingers.map((f) => turns.get(f)!);
}

/** At most `n` of these places, evenly taken. */
const thin = <T>(list: readonly T[], n: number): T[] => (list.length <= n ? [...list] : Array.from({ length: n }, (_, k) => list[Math.floor((k * list.length) / n)]));

/** Half the width of a finger. */
function thickness(f: Finger): number {
  const all = f.skin.filter((s) => s.joint > 0).map((s) => alongLine(f.joints, s.at).off).sort((a, b) => a - b);
  return all.length ? all[Math.floor(all.length * 0.6)] : 0.01;
}
