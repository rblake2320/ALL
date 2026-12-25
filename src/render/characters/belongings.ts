/**
 * Things that belong to a body and are objects of their own (W-192): a king's sceptre is held in a closed hand, goes on
 * the back or out of the way when both hands are needed, and is never part of the hand.
 *
 * An object stands upright along +Y with the place the fist closes round at its origin. Shapes are made here, from a few
 * profiles, so they cost no download; one set of geometry and materials is shared by every zombie that has the thing.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AnyAnimState } from '../../shared/appearance';
import type { CastBodyId } from '../../shared/cast';
import type { FitBody } from './clipFit';
import { fistFrame, gripOf, type Grip, type Hand, type HandSide } from './fingers';
import { heldPropBoneName, placeAway, stowFor, type HeldPropBinding, type StowSpot } from './heldProps';

export type BelongingId = 'sceptre';

/** What a body has of its own, and in which hand it carries it. */
export interface BelongingRule {
  id: BelongingId;
  side: HandSide;
  /** Times its made size: a big hand holds a big thing. */
  size: number;
  /** Where it is while a clip plays; not listed: in the hand. Measured on the body (heldPropFit.ts). */
  stow: ReadonlyMap<AnyAnimState, StowSpot>;
}
export const BELONGINGS: Readonly<Partial<Record<CastBodyId, BelongingRule>>> = {
  boss: { id: 'sceptre', side: 'L', size: 1.25, stow: stowFor('boss') },
};
/** Clips in which the hand that carries a belonging has nothing else to do; in all others it is put away. */
export const HAND_IS_FREE: ReadonlySet<AnyAnimState> = new Set<AnyAnimState>([
  'idle', 'walk', 'talk', 'listen', 'laugh', 'wave', 'cheer', 'flirt', 'admire', 'groan', 'yawn', 'pose', 'toast', 'vows',
]);

export interface Belonging {
  /** Drawn parts; geometry in the object's own space (m). */
  parts: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }[];
  /** Radius of what the fist closes round (m). */
  grip: number;
}

/** Rings of a turned shape: [height, radius] from the bottom up. */
const turned = (rings: readonly (readonly [number, number])[], around: number): THREE.BufferGeometry =>
  new THREE.LatheGeometry(rings.map(([y, r]) => new THREE.Vector2(r, y)), around);

function sceptre(): Belonging {
  const gold = new THREE.MeshStandardMaterial({ color: '#c9922f', metalness: 0.78, roughness: 0.34, name: 'SceptreGold' });
  const leather = new THREE.MeshStandardMaterial({ color: '#4a2320', metalness: 0, roughness: 0.82, name: 'SceptreGrip' });
  const gem = new THREE.MeshStandardMaterial({ color: '#7a2a9c', metalness: 0.05, roughness: 0.14, emissive: '#5a1580', emissiveIntensity: 0.35, name: 'SceptreGem' });
  const orb = 0.47; // height of the gem's middle
  const shaft = turned([
    [-0.385, 0], [-0.383, 0.01], [-0.374, 0.0185], [-0.36, 0.022], [-0.346, 0.0185], [-0.338, 0.0125], [-0.334, 0.0165], [-0.326, 0.0165], [-0.322, 0.0118],
    [-0.105, 0.0124], [-0.1, 0.0185], [-0.09, 0.0185], [-0.085, 0.0128],
    [0.085, 0.0128], [0.09, 0.0185], [0.1, 0.0185], [0.105, 0.0124], [0.33, 0.0112],
    [0.336, 0.0165], [0.344, 0.0165], [0.35, 0.0118], [0.362, 0.0125], [0.378, 0.02], [0.386, 0.0285], [0.392, 0.0285], [0.398, 0.021],
    [0.408, 0.0235], [0.418, 0.032], [0.424, 0.034], [0.43, 0.026], [0.434, 0],
  ], 16);
  const top = turned([
    [orb + 0.036, 0], [orb + 0.038, 0.027], [orb + 0.045, 0.027], [orb + 0.05, 0.014], [orb + 0.058, 0.0115], [orb + 0.064, 0.0165], [orb + 0.071, 0.0165],
    [orb + 0.076, 0.009], [orb + 0.086, 0.0135], [orb + 0.1, 0.0105], [orb + 0.128, 0],
  ], 12);
  // six ribs round the gem, from the cup below it to the cap above
  const ribs = Array.from({ length: 6 }, (_, k) => {
    const rib = new THREE.TorusGeometry(0.0485, 0.0052, 5, 14, Math.PI * 0.86);
    return rib.rotateZ(-Math.PI * 0.43).rotateY((k * Math.PI) / 3).translate(0, orb, 0);
  });
  const belt = new THREE.TorusGeometry(0.0495, 0.0042, 5, 24).rotateX(Math.PI / 2).translate(0, orb, 0);
  const wrap = turned([[-0.0855, 0.0128], [-0.082, 0.0152], [-0.06, 0.0146], [-0.0575, 0.0155], [-0.03, 0.0147], [-0.0275, 0.0156], [0, 0.0147], [0.0025, 0.0156], [0.03, 0.0147], [0.0325, 0.0155], [0.06, 0.0146], [0.082, 0.0152], [0.0855, 0.0128]], 14);
  const stone = new THREE.IcosahedronGeometry(0.0445, 2).scale(1, 1.02, 1).translate(0, orb, 0);
  const plain = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    const out = g.index ? g.toNonIndexed() : g;
    out.deleteAttribute('uv');
    return out;
  };
  return {
    parts: [
      { geometry: mergeGeometries([shaft, top, belt, ...ribs].map(plain)), material: gold },
      { geometry: plain(wrap), material: leather },
      { geometry: plain(stone), material: gem },
    ],
    grip: 0.0155,
  };
}

const MAKERS: Readonly<Record<BelongingId, () => Belonging>> = { sceptre };
const made = new Map<BelongingId, Belonging>();

/** The thing itself: made once, shared by everybody who has it. */
export function belonging(id: BelongingId): Belonging {
  let b = made.get(id);
  if (!b) made.set(id, (b = MAKERS[id]()));
  return b;
}

/** A belonging in the hands of one body. */
export interface BelongingBinding {
  side: HandSide;
  /** Its place in the hand and on the body. */
  binding: HeldPropBinding;
  /** How the fingers close round it. */
  grip: Grip;
  /** The arm that carries it: upper arm, forearm, hand (bone turns). */
  arm: readonly [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion];
  /** How the shoulder stood in the rig when that was worked out: the arm stays upright while the body leans. */
  shoulder: THREE.Quaternion;
}

/** Put a body's belonging into its hand (its template, at rest). Null: it has none, or no hand that could hold it. */
export function bindBelonging(body: CastBodyId, scene: THREE.Object3D, mesh: THREE.SkinnedMesh, hands: readonly Hand[], fit: FitBody | null): BelongingBinding | null {
  const rule = Object.prototype.hasOwnProperty.call(BELONGINGS, body) ? BELONGINGS[body] : undefined;
  const hand = rule && hands.find((h) => h.side === rule.side);
  const bone = hand && scene.getObjectByName(`hand_${hand.side}`);
  if (!rule || !hand || !bone) return null;
  const have = bound.get(scene);
  if (have) return have;
  const thing = belonging(rule.id);
  const radius = thing.grip * rule.size;
  const { at, up } = fistFrame(hand, radius);
  const name = heldPropBoneName(bone.name);
  const holder = new THREE.Object3D();
  holder.name = name;
  thing.parts.forEach((p, k) => {
    const m = new THREE.Mesh(p.geometry, p.material);
    m.name = `Belonging_${rule.id}_${k}`;
    m.position.copy(at);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    m.scale.setScalar(rule.size);
    holder.add(m);
  });
  bone.add(holder);
  bone.updateMatrixWorld(true);
  const points = thing.parts.flatMap((p, k) => places(p.geometry).map((x) => x.applyMatrix4(holder.children[k].matrixWorld)));
  const binding = placeAway(scene, mesh, { bone: name, parent: bone.name, hand: `hand_${hand.side}`, anchor: 'chest', gap: 0.02, stow: rule.stow, tilt: 0.42 * (hand.side === 'L' ? 1 : -1), top: up.clone().transformDirection(bone.matrixWorld) }, holder, points);
  if (!binding) {
    holder.removeFromParent();
    return null;
  }
  const inBone = points.map((p) => bone.worldToLocal(p.clone()));
  const out: BelongingBinding = { side: hand.side, binding, grip: gripOf(hand, radius), arm: carryingArm(scene, hand, up, fit, inBone), shoulder: scene.getObjectByName(`upperarm_${hand.side}`)!.parent!.getWorldQuaternion(new THREE.Quaternion()) };
  bound.set(scene, out);
  return out;
}
const bound = new WeakMap<THREE.Object3D, BelongingBinding>();

/** Places on a shape, evenly taken. */
function places(g: THREE.BufferGeometry): THREE.Vector3[] {
  const { position } = g.attributes;
  const step = Math.max(1, Math.floor(position.count / 120));
  return Array.from({ length: Math.ceil(position.count / step) }, (_, k) => new THREE.Vector3().fromBufferAttribute(position as THREE.BufferAttribute, k * step));
}

const deg = THREE.MathUtils.DEG2RAD;
/** Room between what the arm carries and the body (m). */
const ROOM = 0.02;

/**
 * The arm that carries something upright: elbow at the side and bent, forearm forward, thumb up. The upper arm goes out,
 * and the forearm turns outward, only as far as this body needs to stay clear of itself.
 */
function carryingArm(scene: THREE.Object3D, hand: Hand, up: THREE.Vector3, fit: FitBody | null, thing: readonly THREE.Vector3[]): BelongingBinding['arm'] {
  const [upper, fore, palm] = ['upperarm', 'forearm', 'hand'].map((n) => scene.getObjectByName(`${n}_${hand.side}`)!);
  const rest = [upper, fore, palm].map((b) => b.getWorldQuaternion(new THREE.Quaternion()));
  const base = upper.parent!.getWorldQuaternion(new THREE.Quaternion());
  const shoulder = upper.getWorldPosition(new THREE.Vector3());
  const out = Math.sign(shoulder.x) || 1;
  const toElbow = fore.position.clone();
  const toWrist = palm.position.clone();
  const swing = (from: THREE.Vector3, to: THREE.Vector3): THREE.Quaternion => new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to);
  const solids = Object.entries(fit?.solid ?? {}).flatMap(([part, solid]) => {
    const b = scene.getObjectByName(part);
    return b && solid ? [{ solid, to: b.matrixWorld.clone().invert() }] : [];
  });
  const p = new THREE.Vector3();
  let best: BelongingBinding['arm'] | null = null;
  let least = Infinity;
  for (const away of [6, 10, 14, 18, 22, 26, 30]) for (const turn of [4, 12, 20, 28, 36]) for (const lift of [6, 14]) {
    const d1 = new THREE.Vector3(out * Math.sin(away * deg), -Math.cos(away * deg), -0.05).normalize();
    const d2 = new THREE.Vector3(out * Math.sin(turn * deg) * Math.cos(lift * deg), Math.sin(lift * deg), Math.cos(turn * deg) * Math.cos(lift * deg));
    const w0 = swing(toElbow.clone().applyQuaternion(rest[0]), d1).multiply(rest[0]);
    const follow = (n: number, q: THREE.Quaternion): THREE.Quaternion => q.clone().multiply(rest[n - 1].clone().invert()).multiply(rest[n]);
    const w1 = follow(1, w0);
    w1.premultiply(swing(toWrist.clone().applyQuaternion(w1), d2));
    const w2 = follow(2, w1);
    w2.premultiply(swing(hand.along.clone().applyQuaternion(w2), d2));
    // turned about the forearm until the thing stands up, a little outward; the forearm shares the turn with the wrist
    const flat = (v: THREE.Vector3): THREE.Vector3 => v.addScaledVector(d2, -v.dot(d2)).normalize();
    const [is, want] = [flat(up.clone().applyQuaternion(w2)), flat(new THREE.Vector3(out * 0.16, 1, 0))];
    const roll = Math.atan2(new THREE.Vector3().crossVectors(is, want).dot(d2), is.dot(want));
    w1.premultiply(new THREE.Quaternion().setFromAxisAngle(d2, roll * 0.6));
    w2.premultiply(new THREE.Quaternion().setFromAxisAngle(d2, roll));
    const elbow = shoulder.clone().add(toElbow.clone().applyQuaternion(w0));
    const wrist = elbow.clone().add(toWrist.clone().applyQuaternion(w1));
    let deep = -Infinity;
    const test = (list: readonly THREE.Vector3[] | undefined, at: THREE.Vector3, q: THREE.Quaternion): void => {
      for (const x of list ?? []) for (const { solid, to } of solids) {
        p.copy(x).applyQuaternion(q).add(at).applyMatrix4(to);
        deep = Math.max(deep, solid.depth(p.x, p.y, p.z));
      }
    };
    test(fit?.arms[`forearm_${hand.side}`]?.filter((x) => x.y > 0.35 * toWrist.y), elbow, w1);
    test(fit?.arms[`hand_${hand.side}`], wrist, w2);
    test(thing, wrist, w2);
    const cost = Math.max(0, deep + ROOM) * 1000 + away + 0.5 * turn + 0.2 * lift;
    if (cost < least) {
      least = cost;
      best = [base.clone().invert().multiply(w0), w0.clone().invert().multiply(w1), w1.clone().invert().multiply(w2)];
    }
  }
  return best!;
}
