/**
 * Fingers found in the shape of a hand, and hands that hold what they hold (src/render/characters/fingers.ts,
 * belongings.ts). Three kinds of hands: made by code, where the true joints are known; the real bodies; and a player's
 * own character. What a hand touches is measured on the skin three.js draws, not with the finder's own arithmetic, and
 * every promise has its control.
 */
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { assetPath, loadGlb, parseGlb, readJson } from '../../../tools/clip-audit/assets';
import { boneOf } from '../../../tools/clip-audit/audit';
import { makeSolid, penetration } from '../../../tools/clip-audit/detect';
import { filterTriangles } from '../../../tools/clip-audit/geometry';
import { playingDuration, poseRig, rigFor, sampleRig, type LiveRig } from '../../../tools/clip-audit/rigs';
import { parseCarryAnchors } from '../../../src/render/characters/anchors';
import { belonging, BELONGINGS, HAND_IS_FREE } from '../../../src/render/characters/belongings';
import { parseCastManifest } from '../../../src/render/characters/cast';
import { palmUnder, standsOn } from '../../../src/render/characters/palms';
import { FINGERS, FINGER_BONE, HAND_POSES, HandRig, fistFrame, gripOf, growFingers, poseHand, type Hand, type HandSide } from '../../../src/render/characters/fingers';
import { handCarrying, handWork } from '../../../src/render/characters/handPoses';
import { ANIM_STATES, CARRY_ITEMS, EXTRA_ANIM_STATES, intactLimbs } from '../../../src/shared/appearance';
import { makeHand, type HandOptions, type MadeHand } from '../../lib/makeHand';
import { makeCharacter } from '../../lib/makeCharacter.mjs';
import { convert } from '../own-characters/support';

const V = THREE.Vector3;
const ORIGIN = { x: 0, y: 0, z: 0, facing: 0 };
const made = (o: HandOptions = {}): MadeHand => makeHand({ cell: 0.005, ...o });
const find = (root: THREE.Object3D) => (n: string) => root.getObjectByName(n);

function bodyMesh(scene: THREE.Object3D): THREE.SkinnedMesh {
  let best: THREE.SkinnedMesh | null = null;
  scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh && (!best || m.geometry.attributes.position.count > (best as THREE.SkinnedMesh).geometry.attributes.position.count)) best = m;
  });
  return best!;
}

/** The drawn skin of one hand and which bone moves it most, in the space of the hand bone. */
function drawn(root: THREE.Object3D, mesh: THREE.SkinnedMesh, side: HandSide): { bone: string; at: THREE.Vector3 }[] {
  root.updateMatrixWorld(true);
  const hand = root.getObjectByName(`hand_${side}`)!;
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const out: { bone: string; at: THREE.Vector3 }[] = [];
  for (let i = 0; i < skinIndex.count; i++) {
    let k = 0;
    for (let j = 1; j < 4; j++) if (skinWeight.getComponent(i, j) > skinWeight.getComponent(i, k)) k = j;
    const bone = mesh.skeleton.bones[skinIndex.getComponent(i, k)].name;
    if (bone === `hand_${side}` || (FINGER_BONE.test(bone) && bone.endsWith(side))) out.push({ bone, at: hand.worldToLocal(mesh.getVertexPosition(i, new V()).applyMatrix4(mesh.matrixWorld)) });
  }
  return out;
}

/** How near each bone's skin comes to a stick (m; below 0: inside it). */
function toStick(skin: readonly { bone: string; at: THREE.Vector3 }[], stick: { at: THREE.Vector3; up: THREE.Vector3 }, radius: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const { bone, at } of skin) {
    const d = at.clone().sub(stick.at);
    const h = d.dot(stick.up);
    const off = Math.sqrt(Math.max(0, d.lengthSq() - h * h)) - radius;
    out.set(bone, Math.min(out.get(bone) ?? Infinity, off));
  }
  return out;
}

describe('fingers found in the shape of a hand', () => {
  const shapes: [string, HandOptions][] = [
    ['as at rest', {}],
    ['a right hand', { side: 'R' }],
    ['palm turned a little back', { turn: 0.6 }],
    ['palm turned to the back', { turn: 1.4 }],
    ['palm turned forward, right', { turn: -0.7, side: 'R' }],
    ['straight fingers', { bend: [0.02, 0.02, 0.02] }],
    ['curled fingers', { bend: [0.6, 0.8, 0.5] }],
    ['a child-sized hand', { size: 0.5 }],
    ["a giant's hand, right", { size: 2, side: 'R' }],
    ['a light model', { cell: 0.006 }],
    ['three fingers and a thumb', { fingers: 3 }],
    ['four fingers and no thumb', { thumb: false }],
  ];
  it.each(shapes)('%s: every joint is where it was made', (_, o) => {
    const m = made(o);
    const [hand, ...more] = growFingers(m.mesh);
    expect(more).toEqual([]);
    expect(hand.side).toBe(o.side ?? 'L');
    expect(hand.fingers.map((f) => f.name)).toEqual(m.truth.map((t) => t.name));
    expect(THREE.MathUtils.radToDeg(hand.palm.angleTo(m.palm))).toBeLessThan(13);
    const size = o.size ?? 1;
    for (const [k, f] of hand.fingers.entries()) {
      const off = f.joints.map((j, n) => (j.distanceTo(m.truth[k].joints[n]) * 1000) / size);
      expect(off[0], `${f.name} knuckle`).toBeLessThan(17);
      for (const n of [1, 2, 3]) expect(off[n], `${f.name} joint ${n}`).toBeLessThan(11);
    }
    // how far the sculptor bent them is seen as well
    const [a, b, c] = o.bend ?? [0.2, 0.3, 0.2];
    for (const f of hand.fingers.filter((x) => x.name !== 'thumb')) expect(Math.abs(f.rest[0] + f.rest[1] + f.rest[2] - (a + b + c)), f.name).toBeLessThan(0.55);
  });

  it.each([['fingers that are one piece', { grown: 'mitten' }], ['a bar grown through the hand', { grown: 'bar' }], ['a ball grown into the hand', { grown: 'ball' }], ['a fist without fingers', { fingers: 0 }]] as [string, HandOptions][])(
    '%s: the hand stays in one piece, untouched', (_, o) => {
      const m = made(o);
      const { skeleton, geometry } = m.mesh;
      const [index, weight] = [geometry.attributes.skinIndex, geometry.attributes.skinWeight];
      expect(growFingers(m.mesh)).toEqual([]);
      expect(m.mesh.skeleton).toBe(skeleton);
      expect(geometry.attributes.skinIndex).toBe(index);
      expect(geometry.attributes.skinWeight).toBe(weight);
      expect(m.root.getObjectByName('hand_L')!.children).toHaveLength(0);
    });

  it('the skin stays where it was, only the hand is shared out, and every piece of it follows one finger', () => {
    const m = made();
    const places = () => {
      m.root.updateMatrixWorld(true);
      return Array.from({ length: m.mesh.geometry.attributes.position.count }, (_, i) => m.mesh.getVertexPosition(i, new V()));
    };
    const before = places();
    const old = m.mesh.geometry.attributes.skinWeight.clone();
    const [hand] = growFingers(m.mesh);
    const after = places();
    expect(Math.max(...after.map((p, i) => p.distanceTo(before[i])))).toBeLessThan(1e-6);
    const { skinIndex, skinWeight } = m.mesh.geometry.attributes;
    const names = m.mesh.skeleton.bones.map((b) => b.name);
    expect(names.filter((n) => FINGER_BONE.test(n))).toHaveLength(hand.fingers.length * 3);
    let shared = 0;
    for (let i = 0; i < skinIndex.count; i++) {
      let [forearm, rest, sum] = [0, 0, 0];
      const on = new Set<string>();
      for (let k = 0; k < 4; k++) {
        const [w, n] = [skinWeight.getComponent(i, k), names[skinIndex.getComponent(i, k)]];
        sum += w;
        if (!(w > 0)) continue;
        if (n === 'forearm_L') forearm += w;
        else rest += w;
        const f = FINGER_BONE.exec(n);
        if (f) on.add(f[1]);
      }
      expect(sum).toBeCloseTo(1, 5);
      expect(forearm).toBeCloseTo(old.getComponent(i, 0), 5);
      expect(rest).toBeCloseTo(old.getComponent(i, 1), 5);
      expect(on.size, 'fingers one place follows').toBeLessThanOrEqual(1);
      shared += on.size;
    }
    expect(shared).toBeGreaterThan(skinIndex.count * 0.4);
  });

  it('asked again it answers the same, without a second set of bones', () => {
    const m = made();
    const first = growFingers(m.mesh);
    const bones = m.mesh.skeleton.bones.length;
    expect(growFingers(m.mesh)).toBe(first);
    expect(m.mesh.skeleton.bones).toHaveLength(bones);
  });

  it('broken shapes are left alone, and quickly', () => {
    const broken: [string, (m: MadeHand) => void][] = [
      ['no triangles', (m) => void m.mesh.geometry.setIndex([])],
      ['places that are no numbers', (m) => { const p = m.mesh.geometry.attributes.position; for (let i = 0; i < p.count; i += 3) p.setXYZ(i, NaN, NaN, NaN); }],
      ['all in one place', (m) => { const p = m.mesh.geometry.attributes.position; for (let i = 0; i < p.count; i++) p.setXYZ(i, 0, 0.3, 0); }],
      ['no weights', (m) => void m.mesh.geometry.deleteAttribute('skinWeight')],
      ['loose triangles', (m) => { const g = m.mesh.geometry.toNonIndexed(); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + 0.001 * Math.floor(i / 3)); m.mesh.geometry = g; }],
    ];
    for (const [what, spoil] of broken) {
      const m = made({ cell: 0.007 });
      spoil(m);
      const t = performance.now();
      expect(growFingers(m.mesh), what).toEqual([]);
      expect(performance.now() - t, what).toBeLessThan(2000);
    }
  });
});

describe('poses of a hand', () => {
  const tips = (m: MadeHand, hand: Hand): THREE.Vector3[] => {
    m.root.updateMatrixWorld(true);
    const bone = m.root.getObjectByName(`hand_${hand.side}`)!;
    return hand.fingers.filter((f) => f.name !== 'thumb').map((f) => {
      const last = m.root.getObjectByName(`${f.name}3_${hand.side}`)!;
      return bone.worldToLocal(last.localToWorld(f.joints[3].clone().sub(f.joints[2])));
    });
  };
  it.each([['straight', [0.02, 0.02, 0.02]], ['curled', [0.6, 0.8, 0.5]]] as [string, [number, number, number]][])('an open hand is flat, a fist is closed, however the sculptor made it: %s', (_, bend) => {
    for (const side of ['L', 'R'] as const) {
      const m = made({ bend, side });
      const [hand] = growFingers(m.mesh);
      const lift = (): number[] => tips(m, hand).map((t) => Math.abs(t.clone().sub(hand.knuckles).dot(hand.palm)) * 1000);
      const reach = (): number[] => tips(m, hand).map((t) => t.clone().sub(hand.knuckles).dot(hand.along) * 1000);
      poseHand(hand, find(m.root), HAND_POSES.open);
      expect(Math.max(...lift()), `${side} open: tips off the plane of the hand (mm)`).toBeLessThan(24);
      expect(Math.min(...reach()), 'even the little finger').toBeGreaterThan(42);
      poseHand(hand, find(m.root), HAND_POSES.fist);
      expect(Math.max(...reach()), `${side} fist: tips are back at the palm (mm)`).toBeLessThan(12);
      expect(Math.max(...lift())).toBeLessThan(48);
    }
  });

  it('fingers ease from pose to pose, start in the first one, and only typing keeps them moving', () => {
    const m = made();
    const [hand] = growFingers(m.mesh);
    const rig = new HandRig(hand, find(m.root));
    const now = (): number[] => hand.fingers.flatMap((f) => m.root.getObjectByName(`${f.name}1_L`)!.quaternion.toArray());
    const gap = (a: number[], b: number[]): number => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
    rig.update(0.016, HAND_POSES.relaxed, null, 0);
    const relaxed = now();
    poseHand(hand, find(m.root), HAND_POSES.relaxed);
    expect(gap(now(), relaxed)).toBeLessThan(1e-6);
    rig.update(0.016, HAND_POSES.fist, null, 0);
    const step = gap(now(), relaxed);
    expect(step).toBeGreaterThan(0.01);
    expect(step).toBeLessThan(0.2);
    for (let i = 0; i < 120; i++) rig.update(0.016, HAND_POSES.fist, null, 0);
    const fist = now();
    rig.update(0.016, HAND_POSES.fist, null, 0);
    expect(gap(now(), fist)).toBeLessThan(1e-3);
    for (let i = 0; i < 120; i++) rig.update(0.016, HAND_POSES.keys, null, 0, true);
    const seen: number[] = [];
    let last = now();
    for (let i = 0; i < 60; i++) {
      rig.update(0.016, HAND_POSES.keys, null, 0, true);
      seen.push(gap(now(), last));
      last = now();
    }
    expect(Math.max(...seen)).toBeGreaterThan(0.004);
    expect(Math.max(...seen), 'no jumps').toBeLessThan(0.05);
  });

  it('every movement and everything carried has a hand; a mirrored clip swaps the two', () => {
    for (const a of [...ANIM_STATES, ...EXTRA_ANIM_STATES]) for (const s of ['L', 'R'] as const) {
      const w = handWork(a, s);
      expect(w === 'bar' || w in HAND_POSES, `${a} ${s}: ${w}`).toBe(true);
      expect(handWork(a, s, true)).toBe(handWork(a, s === 'L' ? 'R' : 'L'));
    }
    expect([handWork('wave', 'L'), handWork('wave', 'R')]).toEqual(['relaxed', 'open']);
    expect(handWork('__proto__' as never, 'L')).toBe('relaxed');
    for (const c of CARRY_ITEMS) expect(handCarrying(c)).toBeDefined();
  });
});

describe('a hand closed round a stick', () => {
  it.each([['thin', {}, 0.008], ['a broom', {}, 0.014], ['right, turned', { side: 'R', turn: 0.6 }, 0.014], ['thick', {}, 0.02], ['curled by the sculptor', { bend: [0.5, 0.6, 0.4] }, 0.014], ["a giant's", { size: 2 }, 0.03], ['a light model', { cell: 0.006 }, 0.014]] as [string, HandOptions, number][])(
    '%s: fingers lie on it, none is in it, and the thumb is on the other side', (_, o, radius) => {
      const m = made(o);
      const [hand] = growFingers(m.mesh);
      const side = hand.side;
      const size = o.size ?? 1;
      const stick = fistFrame(hand, radius);
      const grip = gripOf(hand, radius);
      poseHand(hand, find(m.root), HAND_POSES.relaxed, grip);
      const skin = drawn(m.root, m.mesh, side);
      const near = toStick(skin, stick, radius);
      for (const [bone, d] of near) expect(d * 1000, `${bone} in the stick`).toBeGreaterThan(-3.5 * size);
      const fingers = hand.fingers.filter((f) => f.name !== 'thumb');
      for (const f of fingers) expect(Math.min(...[1, 2, 3].map((j) => near.get(`${f.name}${j}_${side}`) ?? 1)) * 1000, `${f.name} touches`).toBeLessThan(3 * size);
      // round it: the ends of the fingers are in front of the stick, the palm behind it
      const front = fingers.filter((f) => skin.some((s) => s.bone === `${f.name}3_${side}` && s.at.clone().sub(stick.at).dot(hand.palm) > radius * 0.6));
      expect(front.length, 'fingers that reach round').toBeGreaterThanOrEqual(3);
      const thumb = skin.filter((s) => s.bone === `thumb3_${side}`).map((s) => s.at.clone().sub(stick.at).dot(hand.palm));
      expect(Math.max(...thumb), 'the thumb is in front').toBeGreaterThan(0);
      expect((near.get(`thumb3_${side}`) ?? 1) * 1000).toBeLessThan(22 * size);
      // control: a relaxed hand does not hold it, and a fist would go through it
      poseHand(hand, find(m.root), HAND_POSES.relaxed);
      const loose = toStick(drawn(m.root, m.mesh, side), stick, radius);
      expect(Math.max(...fingers.map((f) => loose.get(`${f.name}3_${side}`)!)) * 1000).toBeGreaterThan(5 * size);
      poseHand(hand, find(m.root), HAND_POSES.fist);
      const fist = toStick(drawn(m.root, m.mesh, side), stick, radius);
      expect(Math.min(...fist.values()) * 1000).toBeLessThan(-3.5 * size);
    });
});

describe('the bodies of the game', () => {
  const rebuilt = ['walker', 'boss'];
  it.each(rebuilt.flatMap((id) => [`${id}_high`, id]))('%s has two hands with five fingers, and could hold a sceptre in either', async (file) => {
    const g = await loadGlb(`models/characters/cast/${file}.glb`);
    const mesh = bodyMesh(g.scene);
    const hands = growFingers(mesh);
    expect(hands.map((h) => h.side)).toEqual(['L', 'R']);
    for (const hand of hands) {
      expect(hand.fingers.map((f) => f.name)).toEqual([...FINGERS]);
      // palms look inward, a little back
      expect(hand.palm.x * (hand.side === 'L' ? -1 : 1)).toBeGreaterThan(0.75);
      const radius = belonging('sceptre').grip * (file.startsWith('boss') ? 1.25 : 1);
      poseHand(hand, find(g.scene), HAND_POSES.relaxed, gripOf(hand, radius));
      const near = toStick(drawn(g.scene, mesh, hand.side), fistFrame(hand, radius), radius);
      for (const [bone, d] of near) expect(d * 1000, `${bone} in the stick`).toBeGreaterThan(-6);
      const on = hand.fingers.filter((f) => f.name !== 'thumb' && Math.min(...[1, 2, 3].map((j) => near.get(`${f.name}${j}_${hand.side}`) ?? 1)) < 0.004);
      expect(on.length, 'fingers on the stick').toBe(4);
    }
  });

  it('a hand something is grown into stays in one piece until that body is rebuilt', async () => {
    // what each of them holds is part of its own skin (W-190, W-192): the list only gets shorter
    const grown: [string, HandSide][] = [['strongman', 'R'], ['pizza', 'L'], ['pizza', 'R'], ['fortune', 'R'], ['streamer', 'L'], ['tourist', 'R'], ['ringmaster', 'R'], ['gamer', 'L']];
    for (const [id, side] of grown) {
      const g = await loadGlb(`models/characters/cast/${id}.glb`);
      expect(growFingers(bodyMesh(g.scene)).map((h) => h.side), `${id} ${side}`).not.toContain(side);
    }
  });
});

describe("a player's own character", () => {
  it('has fingers when its shape has', async () => {
    const own = await convert(new Uint8Array(readFileSync(assetPath('models/characters/cast/walker.glb'))));
    const g = await parseGlb(own.glb);
    const hands = growFingers(bodyMesh(g.scene));
    expect(hands.map((h) => [h.side, h.fingers.length])).toEqual([['L', 5], ['R', 5]]);
  });
  it('keeps mittens when it has mittens', async () => {
    const g = await parseGlb((await convert(makeCharacter({ picture: false }))).glb);
    expect(growFingers(bodyMesh(g.scene))).toEqual([]);
  });
});

describe('something on the open hand', () => {
  /** How far the underside of what lies on a hand is above the highest skin of the four fingers (mm; below 0: in it), and how far it leans (degrees). The palm may carry it a little higher; the thumb and its root come up beside it. */
  const rests = (live: LiveRig, frame: THREE.Matrix4, side: HandSide): { gap: number; lean: number } => {
    const hand = live.rig.root.getObjectByName(`hand_${side}`)!;
    const inv = frame.clone().invert();
    let top = -Infinity;
    for (const { bone, at } of drawn(live.rig.root, bodyMesh(live.rig.root), side)) {
      if (!/^(index|middle|ring|pinky)/.test(bone)) continue;
      const q = hand.localToWorld(at.clone()).applyMatrix4(inv);
      if (Math.hypot(q.x, q.z) < 0.085) top = Math.max(top, q.y);
    }
    return { gap: -top * 1000, lean: THREE.MathUtils.radToDeg(new V(0, 1, 0).transformDirection(frame).angleTo(new V(0, 1, 0))) };
  };
  const carried = (live: LiveRig): { frame: THREE.Matrix4; side: HandSide } => {
    live.rig.root.updateMatrixWorld(true);
    let found: THREE.Object3D | null = null;
    live.rig.root.traverse((o) => {
      if (/^carry_(plate|dish|book|pizza|ingredients)$/.test(o.name)) found = o;
    });
    const [thing] = (found as unknown as THREE.Object3D).children;
    return { frame: thing.matrixWorld, side: (found as unknown as THREE.Object3D).parent!.name.slice(-1) as HandSide };
  };
  const LOOKS = [['walker', 'high'], ['walker', 'low'], ['boss', 'high'], ['nurse', 'low'], ['civilian', 'low']] as const;

  it('lies on the palm, eating and carrying', async () => {
    for (const [body, detail] of LOOKS) {
      const live = await rigFor({ body, height: 0.5, detail });
      for (const [anim, carry] of [['sitEat', 'plate'], ['standEat', 'plate'], ['idle', 'plate'], ['walk', 'dish'], ['talk', 'book'], ['idle', 'pizza'], ['listen', 'ingredients']] as const) {
        poseRig(live, { anim, carry }, ORIGIN, 1.1);
        const { frame, side } = carried(live);
        const { gap } = rests(live, frame, side);
        expect(gap, `${body}/${detail} ${anim}+${carry}: above the fingers`).toBeLessThan(26);
        expect(gap, `${body}/${detail} ${anim}+${carry}: through the fingers`).toBeGreaterThan(-12);
      }
    }
    // without: the king's plate as his model says it, on his raised thumb
    const king = await rigFor({ body: 'boss', height: 0.5, detail: 'high' });
    poseRig(king, { anim: 'standEat', carry: 'plate' }, ORIGIN, 1.1);
    const listed = parseCastManifest(readJson('manifest.cast.json')).get('boss')!.high!;
    const raw = parseCarryAnchors(listed.carryAnchors).get('standEat')!.matrix;
    expect(rests(king, king.rig.root.getObjectByName('hand_L')!.matrixWorld.clone().multiply(raw), 'L').gap).toBeGreaterThan(30);
  });

  it('turns until its own palm faces up, and no further than a wrist can', () => {
    const hand = { palm: new V(-1, 0, 0), along: new V(0, 1, 0), knuckles: new V(0, 0.1, 0) };
    // a palm that slopes by 20 degrees towards the fingers, as thick hands do
    const slope = Math.tan(THREE.MathUtils.degToRad(20));
    const skin = Array.from({ length: 900 }, (_, i) => new V(-0.02 + slope * (Math.floor(i / 30) - 15) * 0.006, 0.095 + (Math.floor(i / 30) - 15) * 0.006, ((i % 30) - 15) * 0.006));
    const straight = palmUnder(hand, new V(-1, 0, 0), skin);
    expect(THREE.MathUtils.radToDeg(straight.up.angleTo(new V(-1, 0, 0)))).toBeCloseTo(20, 0);
    expect(straight.up.clone().applyQuaternion(straight.turn).angleTo(new V(-1, 0, 0))).toBeLessThan(1e-6);
    // what stands on it touches it everywhere: the plate and the palm have the same slope
    const inv = standsOn(straight, skin, 0.04).invert();
    const under = skin.map((p) => p.clone().applyMatrix4(inv)).filter((q) => Math.hypot(q.x, q.z - 0.04) < 0.05).map((q) => q.y);
    expect(Math.max(...under)).toBeLessThan(1e-4);
    expect(Math.min(...under)).toBeGreaterThan(-0.002);
    // asked for the back of the hand, a wrist gives 46 degrees and no more
    const over = palmUnder(hand, new V(1, 0.01, 0), skin);
    expect(THREE.MathUtils.radToDeg(2 * Math.acos(Math.abs(over.turn.w)))).toBeLessThan(47);
  });

  it('stays level while its owner stands, walks and talks', async () => {
    for (const [body, detail] of LOOKS) {
      const live = await rigFor({ body, height: 0.5, detail });
      for (const [anim, carry] of [['idle', 'plate'], ['walk', 'plate'], ['walk', 'pizza'], ['listen', 'book']] as const) for (const t of [0.2, 0.7]) {
        poseRig(live, { anim, carry }, { ...ORIGIN, facing: 2 }, t);
        const { frame, side } = carried(live);
        expect(rests(live, frame, side).lean, `${body}/${detail} ${anim}+${carry} at ${t} s`).toBeLessThan(6);
      }
    }
  });

  it('a plate stays level through every bite, whatever its arm has to go round', async () => {
    for (const [body, detail] of [...LOOKS, ['fortune', 'low'], ['strongman', 'low'], ['fisherman', 'high']] as const) {
      const live = await rigFor({ body, height: 0.5, detail });
      for (const anim of ['sitEat', 'standEat'] as const) for (const t of [0.1, 0.8, 1.5, 2.2]) {
        poseRig(live, { anim, carry: 'plate' }, ORIGIN, t);
        const { frame, side } = carried(live);
        expect(rests(live, frame, side).lean, `${body}/${detail} ${anim} at ${t} s`).toBeLessThan(6);
      }
    }
  });
});

describe('the king and his sceptre', () => {
  let king: LiveRig;
  /** From the wrist to the middle of his fist, a big one (m). */
  const IN_HAND = 0.18;
  beforeAll(async () => {
    king = await rigFor({ body: 'boss', height: 0.5, detail: 'high' });
  });
  const thing = (): THREE.Object3D => king.rig.root.getObjectByName('heldProp_L')!;
  /** Which way the orb points, and where it and the fist are. */
  const state = () => {
    king.rig.root.updateMatrixWorld(true);
    const [part] = thing().children;
    const up = new V(0, 1, 0).transformDirection(part.matrixWorld);
    const orb = part.localToWorld(new V(0, 0.47, 0));
    const fist = part.getWorldPosition(new V());
    const at = (n: string): THREE.Vector3 => king.rig.root.getObjectByName(n)!.getWorldPosition(new V());
    return { up, orb, fist, hand: at('hand_L'), chest: at('chest'), size: thing().getWorldScale(new V()).x };
  };

  it('is the only one with a belonging, and it is an object of its own', () => {
    expect(Object.keys(BELONGINGS)).toEqual(['boss']);
    expect(thing().children.map((c) => (c as THREE.Mesh).isMesh)).toEqual([true, true, true]);
    expect(thing().parent!.name).toBe('hand_L');
  });

  it('carries it upright in his fist whenever that hand is free, clear of his body', () => {
    for (const anim of ['idle', 'walk', 'talk', 'listen', 'laugh', 'wave', 'flirt', 'admire', 'yawn'] as const) {
      expect(HAND_IS_FREE.has(anim)).toBe(true);
      poseRig(king, { anim }, ORIGIN, 0);
      const long = playingDuration(king);
      for (const part of [0.1, 0.4, 0.7]) {
        poseRig(king, { anim }, { ...ORIGIN, facing: part * 9 }, long * part);
        const s = state();
        expect(s.fist.distanceTo(s.hand), `${anim}: in the hand`).toBeLessThan(IN_HAND);
        expect(THREE.MathUtils.radToDeg(s.up.angleTo(new V(0, 1, 0))), `${anim}: upright`).toBeLessThan(30);
        expect(s.orb.y).toBeGreaterThan(s.fist.y + 0.35);
        const { body } = sampleRig(king);
        const own = (l: string): boolean => boneOf(l) === 'heldProp_L';
        const rest = makeSolid(filterTriangles(body, (l) => !own(l) && !/^(hand|forearm|upperarm|shoulder)_L$/.test(boneOf(l))));
        expect(penetration(makeSolid(body, false), rest, { aFilter: own, oneWay: true }).maxDepthMm, `${anim} at ${part}`).toBeLessThan(3);
      }
    }
  });

  it('puts it on his back when he needs the hand, orb up, and takes it again', () => {
    for (const anim of ['standEat', 'read', 'exercise', 'paint', 'phone'] as const) {
      poseRig(king, { anim }, ORIGIN, 0.5);
      const s = state();
      expect(s.size, anim).toBeCloseTo(king.rig.root.getObjectByName('hand_L')!.getWorldScale(new V()).x, 3);
      expect(s.fist.z, `${anim}: behind him`).toBeLessThan(s.chest.z - 0.1);
      expect(s.orb.y).toBeGreaterThan(s.fist.y + 0.2);
      expect(s.fist.distanceTo(s.hand)).toBeGreaterThan(0.25);
    }
    poseRig(king, { anim: 'idle' }, ORIGIN, 0.5);
    expect(state().fist.distanceTo(state().hand)).toBeLessThan(IN_HAND);
  });

  it('has nothing in the way when he sits, or bends so far that it would swing into what is behind him', () => {
    for (const anim of ['sit', 'sitEat', 'sitTV', 'sitComputer', 'clean', 'mourn', 'crawl'] as const) {
      poseRig(king, { anim }, ORIGIN, 0.5);
      expect(state().size, anim).toBeLessThan(1e-6);
    }
  });

  it('puts it away when his only hand carries something else, and it is not left in the air when that arm is gone', () => {
    king.rig.setLimbs({ ...intactLimbs(), armR: 'missing' });
    poseRig(king, { anim: 'idle', carry: 'plate' }, ORIGIN, 0.5);
    const s = state();
    expect(s.fist.z).toBeLessThan(s.chest.z - 0.1);
    poseRig(king, { anim: 'idle', carry: null }, ORIGIN, 0.5);
    expect(state().fist.distanceTo(state().hand)).toBeLessThan(IN_HAND);
    king.rig.setLimbs({ ...intactLimbs(), armL: 'missing' });
    poseRig(king, { anim: 'idle' }, ORIGIN, 0.5);
    expect(state().size).toBeLessThan(0.01);
    king.rig.setLimbs(intactLimbs());
    poseRig(king, { anim: 'idle' }, ORIGIN, 0.5);
    expect(state().size).toBeGreaterThan(0.9);
  });

  it('control: without the arm that is lifted for it, it would hang level at his knee', () => {
    const impl = king.rig.impl as unknown as { liftBelonging(dt: number): void };
    const lift = impl.liftBelonging;
    impl.liftBelonging = function (this: { ownW: number }) { this.ownW = 1; };
    poseRig(king, { anim: 'idle' }, ORIGIN, 0.5);
    const tilt = THREE.MathUtils.radToDeg(state().up.angleTo(new V(0, 1, 0)));
    impl.liftBelonging = lift;
    expect(tilt).toBeGreaterThan(55);
    poseRig(king, { anim: 'idle' }, ORIGIN, 0.5);
    expect(THREE.MathUtils.radToDeg(state().up.angleTo(new V(0, 1, 0)))).toBeLessThan(30);
  });
});
