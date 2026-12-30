/**
 * What lies on a hand lies on its palm (W-192). The clips and the carrying pose were made for a hand whose palm faces where
 * the palm bone says; the hands of real bodies are turned against their bones, by up to 40 degrees. A hand whose fingers
 * were found (fingers.ts) is turned until its own palm faces up under a plate, and the plate stands where palm and fingers
 * carry it. The thumb lies over the rim.
 */
import * as THREE from 'three';
import type { Hand } from './fingers';

/** A hand under what it carries. */
export interface Palm {
  readonly hand: Pick<Hand, 'palm' | 'along' | 'knuckles'>;
  /** Turn of the hand, in the space of its bone, that brings its palm to where the pose has it. */
  readonly turn: THREE.Quaternion;
  /** What is up on it then, in the same space. */
  readonly up: THREE.Vector3;
}

/** A plate stands on this much of its bottom, from the middle; a phone or a brush on this much (m). */
const [FOOT, NARROW] = [0.085, 0.03];
/** The middle of the palm, as a part of the way from the wrist to the knuckles. */
const MIDDLE = 0.55;
/** A plate begins this far from the wrist (m). */
const WRIST = 0.012;
/** The slope of a hand is taken where a plate stands, this much further to the fingers (m). */
const AHEAD = 0.04;
/** A wrist gives this much, no more (rad). */
const TWIST = 0.8;
/** The surface of the hand is looked at in squares of this size (m). */
const SQUARE = 0.01;

/** The way the upper side of a hand looks round `middle`: a palm is thick at the thumb and thin at the fingers, so it slopes against the bones. */
function facing(hand: Pick<Hand, 'palm' | 'along'>, skin: readonly THREE.Vector3[], middle: THREE.Vector3): THREE.Vector3 {
  const y = hand.palm.clone().normalize();
  const z = hand.along.clone().addScaledVector(y, -hand.along.dot(y)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  const highest = new Map<string, [number, number, number]>();
  const at = new THREE.Vector3();
  for (const p of skin) {
    at.copy(p).sub(middle);
    const [u, h, w] = [at.dot(x), at.dot(y), at.dot(z)];
    if (u * u + w * w > FOOT * FOOT) continue;
    const key = `${Math.round(u / SQUARE)} ${Math.round(w / SQUARE)}`;
    const have = highest.get(key);
    if (!have || h > have[1]) highest.set(key, [u, h, w]);
  }
  if (highest.size < 12) return y;
  // the plane through those places, by least squares: h = a u + b w + c
  let [n, su, sw, sh, uu, ww, uw, uh, wh] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const [u, h, w] of highest.values()) {
    n += 1; su += u; sw += w; sh += h; uu += u * u; ww += w * w; uw += u * w; uh += u * h; wh += w * h;
  }
  const [cuu, cww, cuw, cuh, cwh] = [uu - (su * su) / n, ww - (sw * sw) / n, uw - (su * sw) / n, uh - (su * sh) / n, wh - (sw * sh) / n];
  const det = cuu * cww - cuw * cuw;
  if (!(det > 1e-12)) return y;
  const [a, b] = [(cuh * cww - cwh * cuw) / det, (cwh * cuu - cuh * cuw) / det];
  return y.addScaledVector(x, -a).addScaledVector(z, -b).normalize();
}

/** Where things stand, `ahead` of the middle of the palm; on a small hand further out, or a plate would cut into the wrist. */
function placeOn({ knuckles, along }: Pick<Hand, 'knuckles' | 'along'>, ahead: number): THREE.Vector3 {
  const middle = knuckles.clone().multiplyScalar(MIDDLE);
  return middle.addScaledVector(along, Math.max(0, FOOT + WRIST - middle.dot(along) - ahead));
}

/** `up`: where the pose expects the palm to face (hand bone space). `skin`: palm and fingers of the open hand, without the thumb. */
export function palmUnder(hand: Palm['hand'], up: THREE.Vector3, skin: readonly THREE.Vector3[]): Palm {
  const turn = new THREE.Quaternion().setFromUnitVectors(facing(hand, skin, placeOn(hand, AHEAD).addScaledVector(hand.along, AHEAD)), up.clone().normalize());
  const angle = 2 * Math.acos(Math.min(1, Math.abs(turn.w)));
  if (angle > TWIST) turn.slerp(new THREE.Quaternion(), 1 - TWIST / angle);
  return { hand, turn, up: up.clone().normalize().applyQuaternion(turn.clone().invert()) };
}

/**
 * Where something stands on the hand, in the space of its bone: y is up, z goes to the fingers, the origin is the middle of
 * the palm as high as `skin`, the hand as it is held then, carries it. `ahead`: it stands this much further to the fingers
 * (m). Something narrow lies down in the palm, between the curled fingers; a plate lies on all of the hand.
 */
export function standsOn({ hand, up: y }: Palm, skin: readonly THREE.Vector3[], ahead: number, narrow = false): THREE.Matrix4 {
  const [foot, at] = narrow ? [NARROW, Math.min(ahead, NARROW)] : [FOOT, ahead];
  const z = hand.along.clone().addScaledVector(y, -hand.along.dot(y)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  const middle = narrow ? hand.knuckles.clone().multiplyScalar(MIDDLE) : placeOn(hand, ahead);
  let top = -Infinity;
  for (const p of skin) {
    const [px, py, pz] = [p.x - middle.x, p.y - middle.y, p.z - middle.z];
    const [across, to] = [px * x.x + py * x.y + pz * x.z, px * z.x + py * z.y + pz * z.z - at];
    if (across * across + to * to < foot * foot) top = Math.max(top, px * y.x + py * y.y + pz * y.z);
  }
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(Number.isFinite(top) ? middle.addScaledVector(y, top) : middle);
}

/** A hand gives this much to keep a plate level (rad). */
const GIVES = 0.7;
const [NOW, UP, PARENT, FIX] = [new THREE.Vector3(), new THREE.Vector3(0, 1, 0), new THREE.Quaternion(), new THREE.Quaternion()];

/** Turn a hand until `up`, a direction in the space of its bone, points up in the room: what it carries stays level while its owner leans and walks. */
export function holdLevel(hand: THREE.Object3D, up: THREE.Vector3, weight: number): void {
  if (!hand.parent) return;
  hand.parent.updateWorldMatrix(true, false);
  hand.parent.getWorldQuaternion(PARENT);
  NOW.copy(up).applyQuaternion(hand.quaternion).applyQuaternion(PARENT);
  FIX.setFromUnitVectors(NOW.normalize(), UP);
  const angle = 2 * Math.acos(Math.min(1, Math.abs(FIX.w)));
  if (angle < 1e-3) return;
  FIX.slerp(IDENTITY, 1 - weight * Math.min(1, GIVES / angle));
  // the turn in the room, written in the space of the bone's parent
  hand.quaternion.premultiply(FIX.multiply(PARENT).premultiply(PARENT.invert()));
}
const IDENTITY = new THREE.Quaternion();
