/**
 * Clearance layer: keeps a body's own hands and forearms out of its head, and its hands and soles out of the floor,
 * whatever that body's proportions are.
 *
 * The 45 clips are shared by every body and authored on one set of proportions. Each is fitted to the body that plays it
 * before it is first played (clipFit.ts); this layer works on the finished pose of every frame and takes care of what is
 * known only then: an item in the hand, a partner to hug, the posture and style on top of the clip.
 *
 * Nothing here is tuned to one body: `measureClearance` reads the head surface, the hands and the soles from the skinned
 * meshes by bone (any body on the game skeleton, imported ones included), and `ClearanceLayer` turns the shoulder and
 * elbow (or the ankle) by the least that clears the deepest contact. A pose that is already clear is not touched.
 *
 * A hug wraps the arms round someone else's head: the partner stands face to face in the same clip, so its head
 * and trunk are these mirrored at the distance the renderer keeps (a partner of another shape is approximated by this body's own).
 *
 * Like the hold and posture layers the edit must be undone (restore()) before the AnimationMixer runs.
 */
import * as THREE from 'three';
import { places, skinCount } from './clipFit';

export type ClearSide = 'L' | 'R';
const SIDES: readonly ClearSide[] = ['L', 'R'];

/** Head surface: radius per direction from the centre, in head-bone space. */
const COLS = 32;
const ROWS = 16;
/** Contact points kept per hand / forearm / sole / carried item. */
const HAND_POINTS = 28;
const FOREARM_POINTS = 12;
const SOLE_POINTS = 10;
const ITEM_POINTS = 26;
/** Contacts are left this far apart (m): touching, never sunk. */
const SKIN_GAP = 0.002;
/** Solver passes per arm and the most one joint may turn away from the clip (rad). */
const PASSES = 8;
const MAX_ARM_TURN = 0.9;
const MAX_ANKLE_TURN = 0.7;

export interface ClearanceShape {
  /** Head centre and per-direction radius (COLS x ROWS, longitude about +y, latitude from -y), head-bone space. */
  centre: THREE.Vector3;
  radius: Float32Array;
  maxRadius: number;
  /** Contact points in the space of the bone they follow. */
  hand: Record<ClearSide, THREE.Vector3[]>;
  forearm: Record<ClearSide, THREE.Vector3[]>;
  sole: Record<ClearSide, THREE.Vector3[]>;
  /** Upper body as ellipsoids in the space of their bones: what a hugging partner's hands rest on. */
  trunk: Ellipsoid[];
}

export interface Ellipsoid { bone: string; centre: THREE.Vector3; half: THREE.Vector3 }

const TRUNK = ['chest', 'spine', 'upperarm_L', 'upperarm_R'];
/** Clothes worn over the measured skin (m). */
const CLOTH = 0.012;

/** Deterministic farthest-point subset: spreads `n` points over the cloud, extremes first. */
export function spread(points: readonly THREE.Vector3[], n: number): THREE.Vector3[] {
  if (points.length <= n) return points.map((p) => p.clone());
  const mid = new THREE.Vector3();
  for (const p of points) mid.add(p);
  mid.multiplyScalar(1 / points.length);
  const dist = points.map((p) => p.distanceToSquared(mid));
  const out: THREE.Vector3[] = [];
  for (let k = 0; k < n; k++) {
    let best = 0;
    for (let i = 1; i < dist.length; i++) if (dist[i] > dist[best]) best = i;
    const c = points[best];
    out.push(c.clone());
    for (let i = 0; i < dist.length; i++) {
      const d = points[i].distanceToSquared(c);
      if (k === 0 || d < dist[i]) dist[i] = d;
    }
  }
  return out;
}

const lon = (v: THREE.Vector3): number => (Math.atan2(v.x, v.z) / (Math.PI * 2) + 0.5) * COLS;
const lat = (v: THREE.Vector3, len: number): number => (Math.asin(Math.max(-1, Math.min(1, v.y / len))) / Math.PI + 0.5) * ROWS;

/** Head surface radius in the direction of `v` (length `len`), bilinear. */
export function headRadius(s: ClearanceShape, v: THREE.Vector3, len: number): number {
  const u = lon(v) - 0.5;
  const w = Math.max(0, Math.min(ROWS - 1, lat(v, len) - 0.5));
  const c0 = Math.floor(u);
  const r0 = Math.min(ROWS - 2, Math.floor(w));
  const fu = u - c0;
  const fw = w - r0;
  const at = (r: number, c: number): number => s.radius[r * COLS + (((c % COLS) + COLS) % COLS)];
  return (at(r0, c0) * (1 - fu) + at(r0, c0 + 1) * fu) * (1 - fw) + (at(r0 + 1, c0) * (1 - fu) + at(r0 + 1, c0 + 1) * fu) * fw;
}

/**
 * Measure a rig in its REST pose. `use` names the meshes that are the bare body (a hat or a skirt is not skin).
 * Returns null when the body has no measurable head: the layer is then simply absent.
 */
export function measureClearance(root: THREE.Object3D, bone: (name: string) => THREE.Object3D | null | undefined, use: (mesh: THREE.Mesh) => boolean): ClearanceShape | null {
  root.updateMatrixWorld(true);
  const inv = new Map<string, THREE.Matrix4>();
  const cloud = new Map<string, THREE.Vector3[]>();
  for (const n of ['head', ...TRUNK, ...SIDES.flatMap((s) => [`hand_${s}`, `forearm_${s}`, `foot_${s}`])]) {
    const b = bone(n);
    if (b) inv.set(n, b.matrixWorld.clone().invert());
    cloud.set(n, []);
  }
  const headInv = inv.get('head');
  if (!headInv) return null;
  const headTris: THREE.Vector3[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh || !use(mesh)) return;
    const g = mesh.geometry;
    const pos = g.getAttribute('position');
    const si = g.getAttribute('skinIndex');
    const sw = g.getAttribute('skinWeight');
    const names = mesh.skeleton.bones.map((b) => b.name);
    const owner: string[] = [];
    const world: THREE.Vector3[] = [];
    for (let i = 0; i < pos.count; i++) {
      let k = 0;
      for (let j = 1; j < 4; j++) if (sw.getComponent(i, j) > sw.getComponent(i, k)) k = j;
      const n = names[si.getComponent(i, k)] ?? '';
      owner.push(n === 'jaw' ? 'head' : n);
      // skinned position in the current (rest) pose: independent of quantised positions and bind matrices
      const p = new THREE.Vector3();
      mesh.getVertexPosition(i, p);
      world.push(p.applyMatrix4(mesh.matrixWorld));
    }
    for (const [i] of places(pos, skinCount(mesh))) {
      const m = inv.get(owner[i]);
      if (m && owner[i] !== 'head') cloud.get(owner[i])?.push(world[i].clone().applyMatrix4(m));
    }
    const skin = skinCount(mesh);
    const idx = g.getIndex();
    const count = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
      if (Math.max(a, b, c) >= skin || owner[a] !== 'head' || owner[b] !== 'head' || owner[c] !== 'head') continue;
      for (const i of [a, b, c]) headTris.push(world[i].clone().applyMatrix4(headInv));
    }
  });
  if (headTris.length < 12) return null;
  const box = new THREE.Box3().setFromPoints(headTris);
  const centre = box.getCenter(new THREE.Vector3());
  const radius = new Float32Array(COLS * ROWS);
  const p = new THREE.Vector3();
  const STEPS = 8;
  for (let t = 0; t < headTris.length; t += 3) {
    for (let i = 0; i <= STEPS; i++) {
      for (let j = 0; i + j <= STEPS; j++) {
        p.set(0, 0, 0).addScaledVector(headTris[t], i / STEPS).addScaledVector(headTris[t + 1], j / STEPS).addScaledVector(headTris[t + 2], (STEPS - i - j) / STEPS).sub(centre);
        const len = p.length();
        if (len < 1e-4) continue;
        const k = Math.min(ROWS - 1, Math.floor(lat(p, len))) * COLS + (Math.floor(lon(p)) % COLS);
        if (len > radius[k]) radius[k] = len;
      }
    }
  }
  // a direction no triangle covers (the open neck) takes its nearest covered neighbour along the row, else stays 0
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (radius[r * COLS + c] > 0) continue;
      for (let d = 1; d <= COLS / 2; d++) {
        const n = Math.max(radius[r * COLS + ((c + d) % COLS)], radius[r * COLS + ((c - d + COLS) % COLS)]);
        if (n > 0) { radius[r * COLS + c] = n; break; }
      }
    }
  }
  let maxRadius = 0;
  for (const r of radius) maxRadius = Math.max(maxRadius, r);
  const per = (n: string, k: number): Record<ClearSide, THREE.Vector3[]> => ({ L: spread(cloud.get(`${n}_L`) ?? [], k), R: spread(cloud.get(`${n}_R`) ?? [], k) });
  const trunk = TRUNK.flatMap((n): Ellipsoid[] => {
    const pts = cloud.get(n) ?? [];
    if (pts.length < 8) return [];
    const b = new THREE.Box3().setFromPoints(pts);
    return [{ bone: n, centre: b.getCenter(new THREE.Vector3()), half: b.getSize(new THREE.Vector3()).multiplyScalar(0.5).addScalar(CLOTH) }];
  });
  return { centre, radius, maxRadius, trunk, hand: per('hand', HAND_POINTS), forearm: per('forearm', FOREARM_POINTS), sole: per('foot', SOLE_POINTS) };
}

/** Contact points of a carried item, in the space of the bone it hangs from. */
export function itemPoints(item: THREE.Object3D, parent: THREE.Object3D): THREE.Vector3[] {
  parent.updateWorldMatrix(true, false);
  item.updateMatrixWorld(true);
  const inv = parent.matrixWorld.clone().invert();
  const pts: THREE.Vector3[] = [];
  item.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const pos = mesh.isMesh ? mesh.geometry.getAttribute('position') : null;
    if (!pos) return;
    const at = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(inv));
    pts.push(...at);
    // the middle of every face as well: a chin goes through the flat side of a pizza box, far from its corners
    const idx = mesh.geometry.getIndex();
    for (let t = 0, n = idx ? idx.count : pos.count; t + 2 < n; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at[idx ? idx.getX(t + k) : t + k]);
      pts.push(new THREE.Vector3().add(a).add(b).add(c).divideScalar(3), a.clone().add(b).multiplyScalar(0.5), b.clone().add(c).multiplyScalar(0.5), c.clone().add(a).multiplyScalar(0.5));
    }
  });
  return spread(pts, ITEM_POINTS);
}

export interface ClearanceInput {
  /** Arms / legs that are there to be corrected. */
  arms: Record<ClearSide, boolean>;
  feet: Record<ClearSide, boolean>;
  /** 0..1: how far the floor rule applies (0 for lying, seated and crawling clips: their floor is something else). */
  floor: number;
  /** 0..1: how far the partner's head and trunk are kept clear too (a hug: the arms go round someone standing face to face). */
  embrace: number;
  /** Root-to-root distance of that partner (m), as the renderer spaces the pair. */
  partnerDist: number;
  /** Item in a hand (points in the space of `bone`). */
  item: { bone: THREE.Object3D; points: readonly THREE.Vector3[]; side: ClearSide } | null;
}

interface Placed { bone: THREE.Object3D; e: Ellipsoid; m: THREE.Matrix4; inv: THREE.Matrix4 }
interface Contact { bone: THREE.Object3D; points: readonly THREE.Vector3[] }

export class ClearanceLayer {
  private readonly head: THREE.Object3D | null;
  private readonly arm: Record<ClearSide, (THREE.Object3D | null)[]>;
  private readonly hand: Record<ClearSide, THREE.Object3D | null>;
  private readonly foot: Record<ClearSide, THREE.Object3D | null>;
  private readonly saved = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly pool = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly headM = new THREE.Matrix4();
  private readonly headI = new THREE.Matrix4();
  private readonly mateM = new THREE.Matrix4();
  private readonly mateI = new THREE.Matrix4();
  private readonly turnM = new THREE.Matrix4();
  private readonly trunk: Placed[] = [];
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly out = new THREE.Vector3();
  private readonly o = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly pq = new THREE.Quaternion();
  private readonly before = new THREE.Quaternion();

  constructor(private readonly shape: ClearanceShape, private readonly root: THREE.Object3D, bone: (name: string) => THREE.Object3D | null | undefined) {
    const b = (n: string): THREE.Object3D | null => bone(n) ?? null;
    this.head = b('head');
    this.arm = { L: [b('forearm_L'), b('upperarm_L')], R: [b('forearm_R'), b('upperarm_R')] };
    this.hand = { L: b('hand_L'), R: b('hand_R') };
    this.foot = { L: b('foot_L'), R: b('foot_R') };
    for (const e of shape.trunk) {
      const t = b(e.bone);
      if (t) this.trunk.push({ bone: t, e, m: new THREE.Matrix4(), inv: new THREE.Matrix4() });
    }
  }

  /** True when the last frame needed a correction (tests / debugging). */
  get active(): boolean {
    return this.saved.size > 0;
  }

  restore(): void {
    for (const [b, q] of this.saved) b.quaternion.copy(q);
    this.saved.clear();
  }

  /** Turn `joint` about the world axis `axis` by `angle`, no further than `limit` from the clip's own pose. */
  private turn(joint: THREE.Object3D, angle: number, limit: number): void {
    let from = this.saved.get(joint);
    if (!from) {
      from = this.pool.get(joint);
      if (!from) this.pool.set(joint, (from = new THREE.Quaternion()));
      from.copy(joint.quaternion);
      this.saved.set(joint, from);
    }
    joint.parent!.getWorldQuaternion(this.pq);
    this.axis.applyQuaternion(this.pq.invert()).normalize();
    joint.quaternion.premultiply(this.q.setFromAxisAngle(this.axis, angle));
    const off = from.angleTo(joint.quaternion);
    if (off > limit) joint.quaternion.copy(this.q.copy(from).slerp(joint.quaternion, limit / off));
    joint.updateMatrixWorld(true);
  }

  /**
   * The partner in a hug stands face to face at `dist` and plays the same clip, so its head and trunk are these
   * turned half round about the upright axis midway between the two. The rig needs no other knowledge of whom it hugs.
   */
  private mirrorBody(dist: number): void {
    this.root.getWorldQuaternion(this.pq);
    const mid = this.v.set(0, 0, dist / 2).applyQuaternion(this.pq).add(this.w.setFromMatrixPosition(this.root.matrixWorld));
    this.turnM.makeRotationY(Math.PI).setPosition(2 * mid.x, 0, 2 * mid.z);
    this.mateM.multiplyMatrices(this.turnM, this.headM);
    this.mateI.copy(this.mateM).invert();
    for (const t of this.trunk) {
      t.m.multiplyMatrices(this.turnM, t.bone.matrixWorld);
      t.inv.copy(t.m).invert();
    }
  }

  /** Depth (m) of the world point `w` in the head whose inverse placement is `inv`; leaves the offset in `v`. */
  private headDepth(inv: THREE.Matrix4, scale: number): number {
    this.v.copy(this.w).applyMatrix4(inv).sub(this.shape.centre);
    const len = this.v.length();
    if (len >= this.shape.maxRadius || len < 1e-4) return 0;
    return (headRadius(this.shape, this.v, len) - len) * scale;
  }

  /** Contact of the world point `w` with ellipsoids when deeper than `worst`: fills `at` and `out`, returns the deeper one. */
  private intoBlobs(blobs: readonly Placed[], scale: number, worst: number): number {
    for (const t of blobs) {
      this.v.copy(this.w).applyMatrix4(t.inv).sub(t.e.centre).divide(t.e.half);
      const k = this.v.length();
      if (k >= 1 || k < 1e-3) continue;
      this.v.divide(t.e.half); // gradient of k (times k): the way out, and the distance to the surface along it
      const d = ((1 - k) * k * scale) / this.v.length();
      if (d <= worst) continue;
      worst = d;
      this.at.copy(this.w);
      this.out.copy(this.v).transformDirection(t.m);
    }
    return worst;
  }

  /** Deepest contact of `parts`: fills `at` (world point) and `out` (world direction away), returns its depth (m). */
  private deepest(parts: readonly Contact[], scale: number, ground: number, floor: number, embrace: number, item: Contact | null): number {
    let worst = 0;
    for (const c of parts) {
      for (const p of c.points) {
        this.w.copy(p).applyMatrix4(c.bone.matrixWorld);
        if (floor > 0 && c !== item) { // an item being lifted starts under the floor: pulled out, it would go through a leg
          const d = (ground - this.w.y) * floor; // eases in while a standing clip fades in
          if (d > worst) {
            worst = d;
            this.at.copy(this.w);
            this.out.set(0, 1, 0);
          }
        }
        const own = this.headDepth(this.headI, scale);
        if (own > worst) {
          worst = own;
          this.at.copy(this.w);
          this.out.copy(this.v).transformDirection(this.headM);
        }
        if (embrace <= 0) continue;
        const mate = this.headDepth(this.mateI, scale) * embrace; // eases in with the clip
        if (mate > worst) {
          worst = mate;
          this.at.copy(this.w);
          this.out.copy(this.v).transformDirection(this.mateM);
        }
        worst = this.intoBlobs(this.trunk, scale * embrace, worst);
      }
    }
    return worst;
  }

  /** How far the sole is under the ground (m); fills `at` with its lowest point. */
  private soleDepth(foot: THREE.Object3D, points: readonly THREE.Vector3[], ground: number): number {
    let depth = 0;
    for (const p of points) {
      this.w.copy(p).applyMatrix4(foot.matrixWorld);
      if (ground - this.w.y <= depth) continue;
      depth = ground - this.w.y;
      this.at.copy(this.w);
    }
    return depth;
  }

  /** Correct the finished pose. World matrices of the rig are brought up to date here. */
  apply(input: ClearanceInput): void {
    const { shape, head } = this;
    if (!head) return;
    this.root.updateWorldMatrix(true, true);
    this.headM.copy(head.matrixWorld);
    this.headI.copy(this.headM).invert();
    const scale = this.headM.getMaxScaleOnAxis();
    const ground = this.root.getWorldPosition(this.o).y;
    if (input.embrace > 0) this.mirrorBody(input.partnerDist);
    for (const s of SIDES) {
      const hand = this.hand[s];
      const fore = this.arm[s][0];
      if (!input.arms[s] || !hand || !fore) continue;
      const parts: Contact[] = [{ bone: hand, points: shape.hand[s] }, { bone: fore, points: shape.forearm[s] }];
      if (input.item && input.item.side === s) parts.push(input.item);
      for (let i = 0; i < PASSES; i++) {
        const depth = this.deepest(parts, scale, ground, input.floor, input.embrace, input.item);
        if (depth <= 0) break;
        // elbow and shoulder share the push in proportion to their leverage (one damped least-squares step)
        let gain = 0;
        for (const j of this.arm[s]) {
          if (!j) continue;
          gain += this.w.copy(this.at).sub(this.v.setFromMatrixPosition(j.matrixWorld)).cross(this.out).lengthSq();
        }
        if (gain < 1e-6) break;
        const k = (depth + SKIN_GAP) / (gain + 1e-4);
        for (const j of this.arm[s]) {
          if (!j) continue;
          this.axis.copy(this.at).sub(this.v.setFromMatrixPosition(j.matrixWorld)).cross(this.out);
          const len = this.axis.length();
          if (len > 1e-5) this.turn(j, k * len, MAX_ARM_TURN);
        }
      }
    }
    if (input.floor <= 0) return;
    for (const s of SIDES) {
      const foot = this.foot[s];
      if (!input.feet[s] || !foot) continue;
      let depth = this.soleDepth(foot, shape.sole[s], ground);
      for (let i = 0; i < 4 && depth > SKIN_GAP; i++) {
        this.axis.copy(this.at).sub(this.v.setFromMatrixPosition(foot.matrixWorld)).cross(this.out.set(0, 1, 0));
        const len = this.axis.length();
        if (len < 0.02) break; // the sole is straight under the ankle: no ankle turn can lift it
        this.before.copy(foot.quaternion);
        this.turn(foot, input.floor * Math.min(0.5, depth / len), MAX_ANKLE_TURN);
        const next = this.soleDepth(foot, shape.sole[s], ground);
        if (next >= depth) { // lifting the toe drove the heel down (the ankle itself is too low): keep the better pose
          foot.quaternion.copy(this.before);
          foot.updateMatrixWorld(true);
          break;
        }
        depth = next;
      }
    }
  }
}
