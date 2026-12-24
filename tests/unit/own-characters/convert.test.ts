/** Own characters: a player's model becomes a body the game's own clips can move. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DIM } from '../../../src/shared/dimensions';
import { ownBodyId, isOwnBodyId } from '../../../src/shared/ownBodies';
import { createCharacterFactory } from '../../../src/render/characters';
import { defaultAppearance, intactLimbs } from '../../../src/shared/appearance';
import { MAX_HEIGHT, TARGET_TRIANGLES } from '../../../src/render/characters/import/convert';
import { REST_BONES } from '../../../src/render/characters/import/restPose';
import { simplify } from '../../../src/render/characters/import/simplify';
import { readGlb } from '../../../src/render/characters/import/glb';
import { mapBones, readBoneName } from '../../../src/render/characters/import/skeleton';
import { makeCharacter } from '../../lib/makeCharacter.mjs';
import { loadGltf } from '../characters/helpers';
import { convert, glbJson, source } from './support';

const id = ownBodyId('ab'.repeat(32));

/** The converted model worn by a rig of the real factory, in a clip. */
async function worn(glb: Uint8Array) {
  const tpl = await loadGltf(true);
  const f = createCharacterFactory({ baseUrl: '/', load: async () => tpl, loadOwn: async () => glb, loadCastManifest: async () => ({}) } as never);
  await f.ready;
  const rig = f.create({ ...defaultAppearance(), height: 0.5, body: id }, intactLimbs());
  await f.castSettled();
  expect((rig as unknown as { body: string }).body).toBe(id);
  const box = (anim: string) => {
    rig.setAnim(anim as never);
    for (let i = 0; i < 60; i++) rig.update(1 / 30);
    rig.root.updateMatrixWorld(true);
    const b = new THREE.Box3();
    const v = new THREE.Vector3();
    rig.root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh && m.name.startsWith('Body')) for (let i = 0; i < m.geometry.attributes.position.count; i++) b.expandByPoint(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld));
    });
    return b;
  };
  const bone = (n: string) => new THREE.Vector3().setFromMatrixPosition(rig.root.getObjectByName(n)!.matrixWorld);
  return { f, rig, box, bone };
}

describe('the rest pose table', () => {
  it('is the one in zombie.glb', async () => {
    const g = await loadGltf();
    for (const [name, parent, p, q] of REST_BONES) {
      const o = g.scene.getObjectByName(name)!;
      expect(o, name).toBeTruthy();
      if (parent) expect(o.parent!.name, name).toBe(parent);
      expect(o.position.distanceTo(new THREE.Vector3(...p)), name).toBeLessThan(2e-5);
      expect(Math.abs(o.quaternion.dot(new THREE.Quaternion(...q))), name).toBeGreaterThan(1 - 1e-6);
    }
  });
});

describe('converting', () => {
  it.each([
    ['one naming style', {}],
    ['another naming style', { naming: 'snake' as const }],
    ['centimetres, facing away', { naming: 'snake' as const, scale: 100, yaw: Math.PI }],
    ['tiny, turned sideways', { scale: 0.01, yaw: Math.PI / 2 }],
    ['no neck or shoulder bones', { drop: ['neck', 'shoulderL', 'shoulderR'] }],
  ])('%s: stands on the floor facing +Z at a sensible size, with every bone', async (_n, opts) => {
    const c = await convert(makeCharacter({ picture: false, ...opts }));
    expect(c.height).toBeGreaterThan(1.6);
    expect(c.height).toBeLessThan(1.8);
    const names = glbJson(c.glb).nodes.map((n) => n.name);
    for (const [name] of REST_BONES) expect(names).toContain(name);
    const w = await worn(c.glb);
    const idle = w.box('idle');
    expect(Math.abs(idle.min.y)).toBeLessThan(0.05);
    expect(idle.max.y).toBeGreaterThan(c.height * 0.85);
    expect(idle.max.y).toBeLessThan(DIM.DOOR_HEIGHT);
    // the character's left hand is at the game's left, and its toes point forward
    expect(Math.sign(w.bone('hand_L').x)).toBe(Math.sign((await source()).scene.getObjectByName('hand_L')!.getWorldPosition(new THREE.Vector3()).x));
    const foot = w.bone('foot_L');
    expect(idle.max.z - foot.z).toBeGreaterThan(foot.z - idle.min.z);
    // sitting puts the hips down, with the feet forward and above the floor's underside; lying is flat
    const sit = w.box('sit');
    expect(sit.max.y).toBeLessThan(idle.max.y - 0.2);
    expect(sit.min.y).toBeGreaterThan(-0.08);
    const lie = w.box('sleep');
    expect(lie.max.y - lie.min.y).toBeLessThan(0.75);
    w.rig.dispose();
    w.f.dispose();
  });

  it('gives the same bytes for the same file', async () => {
    const f = makeCharacter({ picture: false });
    expect(Buffer.from((await convert(f)).glb).equals(Buffer.from((await convert(f)).glb))).toBe(true);
  });

  it('brings a very detailed model down to the budget and keeps its outline', async () => {
    const f = makeCharacter({ picture: false, detail: 20 });
    const c = await convert(f);
    expect(c.sourceTriangles).toBe(91_200);
    expect(c.triangles).toBeLessThanOrEqual(TARGET_TRIANGLES);
    const light = await convert(makeCharacter({ picture: false }));
    const [a, b] = [await worn(c.glb), await worn(light.glb)];
    const [x, y] = [a.box('walk'), b.box('walk')];
    expect(x.min.distanceTo(y.min)).toBeLessThan(0.02);
    expect(x.max.distanceTo(y.max)).toBeLessThan(0.02);
  }, 30_000);

  it('keeps hard edges: every face is lit from its own side', async () => {
    let checked = 0;
    for (const m of readGlb((await convert(makeCharacter({ picture: false }))).glb).meshes.flat()) {
      const v = (a: ArrayLike<number>, i: number) => new THREE.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);
      for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
        const p = v(m.positions, a);
        const face = v(m.positions, b).sub(p).cross(v(m.positions, c).sub(p)).normalize();
        for (const i of [a, b, c]) expect(v(m.normals!, i).normalize().dot(face)).toBeGreaterThan(0.8);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('a heavy model with hard edges everywhere still comes down to the budget', async () => {
    const c = await convert(makeCharacter({ picture: false, detail: 14, faceted: true }));
    expect(c.sourceTriangles).toBeGreaterThan(40_000);
    expect(c.triangles).toBeLessThanOrEqual(TARGET_TRIANGLES);
  }, 30_000);

  it('turns, sizes and moves a picture the way three.js does', async () => {
    const tr = { offset: [0.25, 0.125], scale: [0.5, 0.75], rotation: 0.4 };
    const c = await convert(makeCharacter({ edit: (j) => { j.extensionsUsed = ['KHR_texture_transform']; j.materials[0].pbrMetallicRoughness.baseColorTexture.extensions = { KHR_texture_transform: tr }; } }));
    const m3 = new THREE.Matrix3().setUvTransform(tr.offset[0], tr.offset[1], 1, 1, tr.rotation, 0, 0);
    const name = (u: number, v: number) => `${u.toFixed(3)},${v.toFixed(3)}`;
    const want = new Set([0, 0.5, 1].flatMap((u) => [0, 0.5, 1].map((v) => { const p = new THREE.Vector2(u * tr.scale[0], v * tr.scale[1]).applyMatrix3(m3); return name(p.x + 1e-9, p.y + 1e-9); })));
    const got = new Set(readGlb(c.glb).meshes.flat().flatMap((m) => Array.from({ length: m.uvs!.length / 2 }, (_, i) => name(m.uvs![i * 2] + 1e-9, m.uvs![i * 2 + 1] + 1e-9))));
    expect([...got].sort()).toEqual([...want].sort());
  });

  it('parts that touch keep their own bones and colours; doubled vertices of one surface become one', async () => {
    // two triangles side by side, each with its own three vertices
    const base = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2, 3, 4, 5]), uvs: null, material: new Uint16Array(6),
      bones: new Uint8Array(24), weights: new Float32Array(24).map((_, i) => (i % 4 ? 0 : 1)), normals: null as Float32Array | null, colors: null as Float32Array | null,
    };
    const run = async (o: Partial<typeof base>) => [...await simplify({ ...base, ...o }, 100)];
    expect(await run({})).toEqual([0, 1, 2, 1, 4, 2]);
    expect(await run({ bones: new Uint8Array(24).map((_, i) => (i >= 12 && i % 4 === 0 ? 2 : 0)) })).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await run({ colors: new Float32Array(18).map((_, i) => (i < 9 ? 1 : 0.2)) })).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await run({ normals: new Float32Array(18).map((_, i) => (i < 9 ? +(i % 3 === 2) : +(i % 3 === 0))) })).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await run({ normals: new Float32Array(18).map((_, i) => +(i % 3 === 2)) })).toEqual([0, 1, 2, 1, 4, 2]);
  });

  it('can be resized again and again from its own result without drifting', async () => {
    const first = await convert(makeCharacter({ picture: false }));
    let c = first;
    for (const h of [1.45, 1.95, first.height, 1.45, first.height]) {
      c = await convert(c.glb, { height: h });
      expect(c.height).toBeCloseTo(h, 3);
    }
    expect(c.triangles).toBe(first.triangles);
    const [a, b] = [await worn(first.glb), await worn(c.glb)];
    for (const anim of ['idle', 'sit', 'sleep']) {
      const [x, y] = [a.box(anim), b.box(anim)];
      expect(x.min.distanceTo(y.min), anim).toBeLessThan(0.02);
      expect(x.max.distanceTo(y.max), anim).toBeLessThan(0.02);
    }
  });

  it('never lets a character be taller than a doorway or a height that is not a number', async () => {
    const f = makeCharacter({ picture: false });
    for (const h of [99, Infinity, NaN, -3, 0]) {
      const c = await convert(f, { height: h });
      expect(c.height).toBeGreaterThan(1);
      expect(c.height).toBeLessThanOrEqual(MAX_HEIGHT);
    }
  });

  it('stops when told to', async () => {
    let n = 0;
    await expect(convert(makeCharacter({ picture: false, detail: 12 }), { cancelled: () => ++n > 3 })).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('names no file, site or tool in what it writes', async () => {
    const c = await convert(makeCharacter({ picture: false, edit: (j) => { j.asset.copyright = 'Jane Doe 555-0100'; j.asset.extras = { path: 'C:/Users/jane' }; j.nodes[0].extras = { note: 'jane' }; } }));
    expect(Buffer.from(c.glb).toString('latin1')).not.toMatch(/jane|555-0100/i);
  });
});

describe('finding the bones', () => {
  it('does not take a part of a word for another part of the body', () => {
    // "forearm" contains "ear", which is a helper word: it must still be found as the lower arm
    for (const naming of ['camel', 'snake'] as const) {
      const f = readGlb(makeCharacter({ naming }));
      const m = mapBones(f).nodes;
      expect(readBoneName(f.nodes[m.get('forearm_L')!].name)!.side).toBe('L');
      expect(f.nodes[m.get('forearm_L')!].name).toMatch(/LeftForeArm|lowerarm_l/);
      expect(f.nodes[m.get('upperarm_R')!].name).toMatch(/RightArm|upperarm_r/);
      expect(f.nodes[m.get('foot_R')!].name).toMatch(/RightFoot|foot_r/);
    }
  });
  it.each([
    [['head', 'neck'], 'head'], [['thighL', 'shinL', 'footL'], 'legs'], [['armR', 'foreR', 'handR'], 'arms'],
  ])('says which part is missing without %j', async (drop, part) => {
    await expect(convert(makeCharacter({ picture: false, drop }))).rejects.toMatchObject({ code: 'missingBones', parts: expect.arrayContaining([part]) });
  });
  it('refuses a skeleton with names that mean nothing', async () => {
    let i = 0;
    await expect(convert(makeCharacter({ picture: false, naming: () => `x${i++}` }))).rejects.toMatchObject({ code: 'missingBones' });
  });
  it('refuses a shape that is not a person', async () => {
    await expect(convert(makeCharacter({ picture: false, edit: (j) => { for (const n of j.nodes) if (/Leg|Foot/.test(n.name)) n.translation = [n.translation[0] * 0.01, 0, 0]; } }))).rejects.toMatchObject({ code: 'notHuman' });
  });
  it('maps every bone of the test character', () => {
    expect(mapBones(readGlb(makeCharacter())).nodes.size).toBeGreaterThanOrEqual(17);
  });
});

it('ids are well formed', () => expect(isOwnBodyId(id)).toBe(true));
