/**
 * Builds a small person-shaped GLB for the import tests: boxes on a named skeleton, one checked picture. Original and tiny
 * (no real model is kept in the repository). Everything a test may want to break is an option.
 */
import { deflateSync, crc32 } from 'node:zlib';

/** A PNG of flat squares. `text` adds a text block, to prove that such data does not survive. */
export function makePng(w = 16, h = 16, { text = '', rgb = [[90, 160, 80], [70, 60, 120]] } = {}) {
  const chunk = (type, data) => {
    const b = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(b.length + 8);
    out.writeUInt32BE(data.length, 0);
    b.copy(out, 4);
    out.writeUInt32BE(crc32(b), b.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb[((x >> 2) + (y >> 2)) & 1].forEach((v, k) => (rows[y * (w * 3 + 1) + 1 + x * 3 + k] = v));
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    ...(text ? [chunk('tEXt', Buffer.from(`Comment\0${text}`, 'latin1'))] : []), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]));
}

/** [key, parent, world position (T-pose, facing +Z, 1.7 m), box half-size, box centre offset] */
const BONES = [
  ['hips', null, [0, 0.92, 0], [0.15, 0.09, 0.1], [0, 0, 0]],
  ['spine', 'hips', [0, 1.02, 0], [0.14, 0.09, 0.09], [0, 0.06, 0]],
  ['chest', 'spine', [0, 1.17, 0], [0.17, 0.11, 0.1], [0, 0.1, 0]],
  ['neck', 'chest', [0, 1.38, 0], [0.05, 0.04, 0.05], [0, 0.02, 0]],
  ['head', 'neck', [0, 1.45, 0], [0.12, 0.125, 0.12], [0, 0.125, 0]],
  ...['L', 'R'].flatMap((s) => {
    const x = s === 'L' ? 1 : -1;
    return [
      [`shoulder${s}`, 'chest', [0.05 * x, 1.34, 0], [0.05, 0.04, 0.05], [0.06 * x, 0, 0]],
      [`arm${s}`, `shoulder${s}`, [0.18 * x, 1.34, 0], [0.13, 0.045, 0.045], [0.13 * x, 0, 0]],
      [`fore${s}`, `arm${s}`, [0.44 * x, 1.34, 0], [0.12, 0.04, 0.04], [0.12 * x, 0, 0]],
      [`hand${s}`, `fore${s}`, [0.68 * x, 1.34, 0], [0.08, 0.025, 0.045], [0.08 * x, 0, 0]],
      [`thigh${s}`, 'hips', [0.09 * x, 0.88, 0], [0.07, 0.2, 0.07], [0, -0.2, 0]],
      [`shin${s}`, `thigh${s}`, [0.09 * x, 0.48, 0], [0.055, 0.2, 0.055], [0, -0.2, 0]],
      [`foot${s}`, `shin${s}`, [0.09 * x, 0.08, 0], [0.055, 0.04, 0.12], [0, -0.04, 0.06]],
    ];
  }),
];

/** The same person with a head `head` times as big and arms `arms` times as long: comic and toy-like characters. */
const shaped = (head, arms) => BONES.map(([key, parent, p, h, c]) => {
  if (key === 'head') return [key, parent, p, h.map((v) => v * head), c.map((v) => v * head)];
  if (!/^(arm|fore|hand)[LR]$/.test(key)) return [key, parent, p, h, c];
  const root = Math.sign(p[0]) * 0.18;
  return [key, parent, [root + (p[0] - root) * arms, p[1], p[2]], [h[0] * arms, h[1], h[2]], [c[0] * arms, c[1], c[2]]];
});

const camel = { hips: 'Hips', spine: 'Spine', chest: 'Spine1', neck: 'Neck', head: 'Head', shoulder: 'Shoulder', arm: 'Arm', fore: 'ForeArm', hand: 'Hand', thigh: 'UpLeg', shin: 'Leg', foot: 'Foot' };
const snake = { hips: 'pelvis', spine: 'spine_01', chest: 'spine_02', neck: 'neck_01', head: 'head', shoulder: 'clavicle', arm: 'upperarm', fore: 'lowerarm', hand: 'hand', thigh: 'thigh', shin: 'calf', foot: 'foot' };
const split = (key) => (/[LR]$/.test(key) ? [key.slice(0, -1), key.slice(-1)] : [key, '']);
/** Two common ways of naming the same skeleton. */
export const NAMING = {
  camel: (key) => { const [b, s] = split(key); return `rig:${s === 'L' ? 'Left' : s === 'R' ? 'Right' : ''}${camel[b]}`; },
  snake: (key) => { const [b, s] = split(key); return s ? `${snake[b]}_${s.toLowerCase()}` : snake[b]; },
};

/**
 * opts: naming ('camel' | 'snake' | fn), scale (1 = metres), yaw (turns the whole model), drop (bone keys left out: their
 * part follows the parent), noSkin, detail (squares per box side), text (PNG comment), faceted (every
 * triangle has its own corners and direction: hard edges everywhere), picture (false = a plain colour), head and arms
 * (1 = a person's; how many times as big or long), edit(json).
 */
export function makeCharacter(opts = {}) {
  const { naming = 'camel', scale = 1, yaw = 0, drop = [], noSkin = false, detail = 2, text = '', faceted = false, edit, picture = true, head = 1, arms = 1 } = opts;
  const nameOf = typeof naming === 'function' ? naming : NAMING[naming];
  const parentOf = (k) => BONES.find((b) => b[0] === k)?.[1] ?? null;
  const live = (k) => { while (k && drop.includes(k)) k = parentOf(k); return k; };
  const shape = shaped(head, arms);
  const bones = shape.filter((b) => !drop.includes(b[0]));
  const at = new Map(bones.map((b, i) => [b[0], i]));
  const P = [], N = [], U = [], J = [], W = [], I = [];
  for (const [key, , p, h, c] of shape) {
    const joint = at.get(live(key) ?? 'hips') ?? 0;
    for (let axis = 0; axis < 3; axis++) for (const dir of [1, -1]) {
      const a = (axis + 1) % 3, b = (axis + 2) % 3, base = P.length / 3;
      for (let i = 0; i <= detail; i++) for (let j = 0; j <= detail; j++) {
        const v = [0, 0, 0], n = [0, 0, 0];
        v[axis] = dir * h[axis];
        v[a] = (i / detail - 0.5) * 2 * h[a];
        v[b] = (j / detail - 0.5) * 2 * h[b];
        n[axis] = dir;
        P.push(...v.map((q, k) => (q + p[k] + c[k]) * scale));
        N.push(...n);
        U.push(i / detail, j / detail);
        J.push(joint, 0, 0, 0);
        W.push(1, 0, 0, 0);
      }
      const w = detail + 1;
      for (let i = 0; i < detail; i++) for (let j = 0; j < detail; j++) {
        const q = base + i * w + j;
        I.push(...(dir > 0 ? [q, q + w, q + w + 1, q, q + w + 1, q + 1] : [q, q + w + 1, q + w, q, q + 1, q + w + 1]));
      }
    }
  }
  if (faceted) {
    const from = [P, N, U, J, W].map((a) => a.slice());
    const size = [3, 3, 2, 4, 4];
    [P, N, U, J, W].forEach((a, k) => {
      a.length = 0;
      I.forEach((v, c) => {
        const x = from[k].slice(v * size[k], (v + 1) * size[k]);
        if (k === 1) { // tilted a different way on neighbouring triangles
          const axis = x.findIndex((q) => q !== 0);
          x[(axis + 1) % 3] = [0.8, -0.8, 0][((c / 3) | 0) % 3];
          x[(axis + 2) % 3] = [0.8, 0, -0.8, 0][((c / 3) | 0) % 4];
          const l = Math.hypot(...x);
          x.forEach((q, i) => { x[i] = q / l; });
        }
        for (const q of x) a.push(q);
      });
    });
    I.forEach((_, c) => { I[c] = c; });
  }
  const bin = [], views = [], accessors = [];
  let size = 0;
  const view = (bytes) => {
    const pad = (4 - (bytes.length % 4)) % 4;
    views.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
    bin.push(Buffer.from(bytes), Buffer.alloc(pad));
    size += bytes.length + pad;
    return views.length - 1;
  };
  const acc = (arr, type, componentType, n, extra = {}) => {
    accessors.push({ bufferView: view(new Uint8Array(arr.buffer)), componentType, count: arr.length / n, type, ...extra });
    return accessors.length - 1;
  };
  const min = [0, 1, 2].map((k) => Math.min(...P.filter((_, i) => i % 3 === k)));
  const max = [0, 1, 2].map((k) => Math.max(...P.filter((_, i) => i % 3 === k)));
  const attributes = { POSITION: acc(new Float32Array(P), 'VEC3', 5126, 3, { min: min.map(Math.fround), max: max.map(Math.fround) }), NORMAL: acc(new Float32Array(N), 'VEC3', 5126, 3), TEXCOORD_0: acc(new Float32Array(U), 'VEC2', 5126, 2) };
  if (!noSkin) Object.assign(attributes, { JOINTS_0: acc(new Uint16Array(J), 'VEC4', 5123, 4), WEIGHTS_0: acc(new Float32Array(W), 'VEC4', 5126, 4) });
  const indices = acc(new Uint32Array(I), 'SCALAR', 5125, 1);
  const image = view(makePng(16, 16, { text }));
  const world = new Map(bones.map((b) => [b[0], b[2].map((v, k) => v * scale)]));
  const nodes = [{ name: 'Model', children: noSkin ? [1] : [1, 2], rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] }, { name: 'Mesh', mesh: 0, ...(noSkin ? {} : { skin: 0 }) }];
  const json = {
    asset: { version: '2.0', generator: 'afterlife test character' }, scene: 0, scenes: [{ nodes: [0] }], nodes,
    meshes: [{ primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.8 } }],
    textures: [{ source: 0 }], images: [{ bufferView: image, mimeType: 'image/png' }], accessors, bufferViews: views, buffers: [{ byteLength: 0 }],
  };
  if (!noSkin) {
    for (const [key, , ] of bones) {
      const up = live(parentOf(key));
      const p = world.get(key), q = up ? world.get(up) : [0, 0, 0];
      nodes.push({ name: nameOf(key), translation: p.map((v, k) => v - q[k]) });
      const kids = bones.map((b, i) => [b, i]).filter(([b]) => live(parentOf(b[0])) === key).map(([, i]) => i + 2);
      if (kids.length) nodes[nodes.length - 1].children = kids;
    }
    const inv = new Float32Array(bones.flatMap((b) => { const p = world.get(b[0]); return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1]; }));
    json.skins = [{ joints: bones.map((_, i) => i + 2), inverseBindMatrices: acc(inv, 'MAT4', 5126, 16), skeleton: 2 }];
  }
  json.buffers[0].byteLength = size;
  if (!picture) {
    json.materials = [{ pbrMetallicRoughness: { baseColorFactor: [0.3, 0.6, 0.3, 1], metallicFactor: 0 } }];
    delete json.textures;
    delete json.images;
  }
  edit?.(json);
  return packGlb(json, Buffer.concat(bin));
}

export function packGlb(json, bin) {
  let text = Buffer.from(typeof json === 'string' ? json : JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + text.length + bin.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.write('JSON', 16, 'latin1');
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(bin.length, 0);
  bh.write('BIN\0', 4, 'latin1');
  return new Uint8Array(Buffer.concat([head, text, bh, bin]));
}
