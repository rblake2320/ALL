/**
 * Reads a player's GLB file. The file is untrusted: every length, offset, index and count is checked before use, nothing
 * outside the file is ever fetched, and anything wrong ends in an ImportError. Only what a character needs is
 * read (geometry, skin weights, node tree, base colour pictures); animations, cameras, lights and scripts are ignored.
 * Also writes the converted character (a small, plain GLB). Pure: works the same in the browser and in Node.
 */
import { ImportError } from './errors';

export const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_JSON_BYTES = 16 * 1024 * 1024;
export const MAX_NODES = 4096;
export const MAX_NODE_DEPTH = 256;
export const MAX_TRIANGLES = 500_000;
export const MAX_VERTICES = 1_000_000;
/** Largest side (px) and area of a picture in the file; checked from its header, before anything decodes it. */
export const MAX_IMAGE_SIDE = 8192;
export const MAX_IMAGE_PIXELS = 8192 * 8192;

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

/** Extensions a file may *require*: read here, or safe to ignore. */
const KNOWN_REQUIRED = new Set([
  'KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_materials_unlit', 'KHR_materials_pbrSpecularGlossiness', 'EXT_texture_webp',
  'KHR_materials_specular', 'KHR_materials_ior', 'KHR_materials_clearcoat', 'KHR_materials_emissive_strength', 'KHR_materials_sheen',
  'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_iridescence', 'KHR_materials_anisotropy', 'VRM', 'VRMC_vrm',
]);
const COMPRESSED = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_texture_basisu', 'EXT_texture_avif']);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o: Obj, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const bad = (detail: string): ImportError => new ImportError('damaged', detail);

function list(json: Obj, key: string, max: number): Obj[] {
  const v = own(json, key);
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw bad(`${key} is not a list`);
  if (v.length > max) throw bad(`${key}: ${v.length} entries`);
  for (const x of v) if (!isObj(x)) throw bad(`${key} entry is not an object`);
  return v as Obj[];
}

function int(v: unknown, lo: number, hi: number, what: string, fallback?: number): number {
  if (v === undefined && fallback !== undefined) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw bad(`${what} = ${String(v)}`);
  return v;
}

function numbers(v: unknown, n: number, what: string, fallback: readonly number[]): number[] {
  if (v === undefined) return [...fallback];
  if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e9)) throw bad(what);
  return v as number[];
}

export interface GlbNode {
  name: string;
  parent: number;
  children: number[];
  mesh: number | null;
  skin: number | null;
  /** Local transform, column-major 4x4. */
  matrix: Float64Array;
}

export interface GlbPicture {
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
}

export interface GlbMaterial {
  name: string;
  /** Linear RGBA. */
  color: [number, number, number, number];
  picture: number | null;
  /** UV set and transform of the picture. */
  uvSet: 0 | 1;
  uv: { offset: [number, number]; scale: [number, number]; rotation: number };
  wrap: [number, number];
  alpha: 'OPAQUE' | 'MASK' | 'BLEND';
  cutoff: number;
  doubleSided: boolean;
  roughness: number;
  metalness: number;
}

export interface GlbPrimitive {
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  /** Linear RGB, or null. */
  colors: Float32Array | null;
  joints: Uint16Array | null;
  weights: Float32Array | null;
  indices: Uint32Array;
  material: number;
}

export interface GlbFile {
  nodes: GlbNode[];
  /** Nodes of the scene that is shown, parents before children. */
  order: number[];
  meshes: GlbPrimitive[][];
  skins: { joints: number[]; inverseBind: Float32Array | null }[];
  materials: GlbMaterial[];
  pictures: (GlbPicture | null)[];
  /** Humanoid bone name -> node, when the file states it (VRM 0.x / 1.0). */
  humanoid: Map<string, number>;
  triangles: number;
}

const COMPONENTS: Record<number, { size: number; get: (d: DataView, o: number) => number; norm: number; signed: boolean }> = {
  5120: { size: 1, get: (d, o) => d.getInt8(o), norm: 127, signed: true },
  5121: { size: 1, get: (d, o) => d.getUint8(o), norm: 255, signed: false },
  5122: { size: 2, get: (d, o) => d.getInt16(o, true), norm: 32767, signed: true },
  5123: { size: 2, get: (d, o) => d.getUint16(o, true), norm: 65535, signed: false },
  5125: { size: 4, get: (d, o) => d.getUint32(o, true), norm: 1, signed: false },
  5126: { size: 4, get: (d, o) => d.getFloat32(o, true), norm: 1, signed: true },
};
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Size of a PNG / JPEG / WebP picture from its header; null when it is none of them. */
export function pictureSize(b: Uint8Array): Omit<GlbPicture, 'bytes'> | null {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && d.getUint32(0) === 0x89504e47 && d.getUint32(4) === 0x0d0a1a0a) return { mime: 'image/png', width: d.getUint32(16), height: d.getUint32(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) return null;
      const m = b[o + 1];
      if (m === 0xff) {
        o++;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: 'image/jpeg', width: d.getUint16(o + 7), height: d.getUint16(o + 5) };
      const len = d.getUint16(o + 2);
      if (len < 2) return null;
      o += 2 + len;
    }
    return null;
  }
  if (b.length >= 30 && d.getUint32(0) === 0x52494646 && d.getUint32(8) === 0x57454250) {
    const kind = d.getUint32(12);
    if (kind === 0x56503858) return { mime: 'image/webp', width: 1 + b[24] + (b[25] << 8) + (b[26] << 16), height: 1 + b[27] + (b[28] << 8) + (b[29] << 16) };
    if (kind === 0x56503820) return { mime: 'image/webp', width: d.getUint16(26, true) & 0x3fff, height: d.getUint16(28, true) & 0x3fff };
    if (kind === 0x5650384c) {
      const v = d.getUint32(21, true);
      return { mime: 'image/webp', width: 1 + (v & 0x3fff), height: 1 + ((v >>> 14) & 0x3fff) };
    }
  }
  return null;
}

function trs(n: Obj): Float64Array {
  const m = own(n, 'matrix');
  if (m !== undefined) return Float64Array.from(numbers(m, 16, 'node matrix', []));
  const t = numbers(own(n, 'translation'), 3, 'node translation', [0, 0, 0]);
  const q = numbers(own(n, 'rotation'), 4, 'node rotation', [0, 0, 0, 1]);
  const s = numbers(own(n, 'scale'), 3, 'node scale', [1, 1, 1]);
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  const [x, y, z, w] = l > 1e-9 ? q.map((v) => v / l) : [0, 0, 0, 1];
  return Float64Array.from([
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ]);
}

export function readGlb(input: Uint8Array): GlbFile {
  if (input.byteLength > MAX_FILE_BYTES) throw new ImportError('tooBig', `${input.byteLength} bytes`);
  if (input.byteLength < 20) throw new ImportError('notGlb', 'too short');
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new ImportError('notGlb', 'no glTF marker');
  if (view.getUint32(4, true) !== 2) throw new ImportError('notGlb', `glTF version ${view.getUint32(4, true)}`);
  const total = view.getUint32(8, true);
  if (total > input.byteLength || total < 20) throw bad(`file says ${total} bytes, has ${input.byteLength}`);
  let json: Obj | null = null;
  let bin: Uint8Array = new Uint8Array(0);
  for (let o = 12; o + 8 <= total; ) {
    const len = view.getUint32(o, true);
    const kind = view.getUint32(o + 4, true);
    if (len > total - o - 8) throw bad('a part runs past the end of the file');
    const part = input.subarray(o + 8, o + 8 + len);
    if (kind === JSON_CHUNK && !json) {
      if (len > MAX_JSON_BYTES) throw new ImportError('tooBig', `description ${len} bytes`);
      try {
        const v: unknown = JSON.parse(new TextDecoder('utf-8').decode(part));
        if (!isObj(v)) throw bad('description is not an object');
        json = v;
      } catch (e) {
        throw e instanceof ImportError ? e : bad('description is not JSON');
      }
    } else if (kind === BIN_CHUNK && !bin.length) bin = part;
    o += 8 + len + ((4 - (len % 4)) % 4);
  }
  if (!json) throw bad('no description');

  const required = own(json, 'extensionsRequired');
  if (required !== undefined && !Array.isArray(required)) throw bad('extensionsRequired');
  for (const x of (required as unknown[] | undefined) ?? []) {
    if (COMPRESSED.has(String(x))) throw new ImportError('compressed', String(x));
    if (!KNOWN_REQUIRED.has(String(x))) throw new ImportError('compressed', `needs ${String(x).slice(0, 64)}`);
  }

  // ── buffers
  const buffers = list(json, 'buffers', 64);
  buffers.forEach((b, i) => {
    if (own(b, 'uri') !== undefined || i > 0) throw new ImportError('external', `buffer ${i} is outside the file`);
    if (int(own(b, 'byteLength'), 0, MAX_FILE_BYTES, 'buffer length') > bin.length) throw bad('data is cut short');
  });
  const views = list(json, 'bufferViews', 65536).map((v) => {
    int(own(v, 'buffer'), 0, buffers.length - 1, 'view buffer');
    const offset = int(own(v, 'byteOffset'), 0, bin.length, 'view offset', 0);
    const length = int(own(v, 'byteLength'), 1, bin.length - offset, 'view length');
    return { offset, length, stride: int(own(v, 'byteStride'), 0, 252, 'view stride', 0) };
  });
  const accessors = list(json, 'accessors', 65536);
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

  const read = (index: unknown, types: string[], components: number[], maxCount: number, what: string): { count: number; width: number; values: Float32Array | Uint32Array } => {
    const a = accessors[int(index, 0, accessors.length - 1, `${what} accessor`)];
    const type = own(a, 'type');
    if (typeof type !== 'string' || !types.includes(type)) throw bad(`${what} type ${String(type)}`);
    const ct = int(own(a, 'componentType'), 5120, 5126, `${what} component`);
    if (!components.includes(ct)) throw bad(`${what} component ${ct}`);
    if (own(a, 'sparse') !== undefined) throw new ImportError('compressed', `${what} is stored sparsely`);
    const width = WIDTH[type];
    const count = int(own(a, 'count'), 1, 0xffffffff, `${what} count`);
    if (count > maxCount) throw new ImportError('tooDetailed', `${what}: ${count}`);
    const c = COMPONENTS[ct];
    const v = views[int(own(a, 'bufferView'), 0, views.length - 1, `${what} view`)];
    const start = int(own(a, 'byteOffset'), 0, v.length, `${what} offset`, 0);
    const item = c.size * width;
    const stride = v.stride || item;
    if (stride < item) throw bad(`${what} stride`);
    if (start + stride * (count - 1) + item > v.length) throw bad(`${what} runs past its data`);
    const norm = own(a, 'normalized') === true && ct !== 5126 && ct !== 5125;
    const values = ct === 5125 ? new Uint32Array(count * width) : new Float32Array(count * width);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < width; k++) {
        let x = c.get(data, v.offset + start + i * stride + k * c.size);
        if (norm) x = c.signed ? Math.max(-1, x / c.norm) : x / c.norm;
        if (!Number.isFinite(x)) throw bad(`${what} holds a number that is not finite`);
        values[i * width + k] = x;
      }
    }
    return { count, width, values };
  };

  // ── nodes: a forest, no loops, bounded depth
  const rawNodes = list(json, 'nodes', MAX_NODES);
  const meshList = list(json, 'meshes', MAX_NODES);
  const skinList = list(json, 'skins', 256);
  const nodes: GlbNode[] = rawNodes.map((n, i) => ({
    name: typeof own(n, 'name') === 'string' ? String(own(n, 'name')).slice(0, 128) : `node${i}`,
    parent: -1,
    children: [],
    mesh: own(n, 'mesh') === undefined ? null : int(own(n, 'mesh'), 0, meshList.length - 1, 'node mesh'),
    skin: own(n, 'skin') === undefined ? null : int(own(n, 'skin'), 0, skinList.length - 1, 'node skin'),
    matrix: trs(n),
  }));
  rawNodes.forEach((n, i) => {
    const kids = own(n, 'children');
    if (kids === undefined) return;
    if (!Array.isArray(kids)) throw bad('node children');
    for (const k of kids) {
      const c = int(k, 0, nodes.length - 1, 'child node');
      if (nodes[c].parent !== -1 || c === i) throw bad(`node ${c} has two parents`);
      nodes[c].parent = i;
      nodes[i].children.push(c);
    }
  });
  const scenes = list(json, 'scenes', 1024);
  let roots = nodes.map((_, i) => i).filter((i) => nodes[i].parent === -1);
  if (scenes.length) {
    const s = own(scenes[int(own(json, 'scene'), 0, scenes.length - 1, 'scene', 0)], 'nodes');
    if (Array.isArray(s)) roots = s.map((x) => int(x, 0, nodes.length - 1, 'scene node'));
  }
  const order: number[] = [];
  const seen = new Uint8Array(nodes.length);
  const stack = roots.map((i) => ({ i, depth: 0 })).reverse();
  while (stack.length) {
    const { i, depth } = stack.pop()!;
    if (seen[i]) throw bad('the node tree loops');
    if (depth > MAX_NODE_DEPTH) throw bad('the node tree is too deep');
    seen[i] = 1;
    order.push(i);
    for (let k = nodes[i].children.length - 1; k >= 0; k--) stack.push({ i: nodes[i].children[k], depth: depth + 1 });
  }
  // only what hangs in the scene counts as a parent from here on
  for (const r of roots) nodes[r].parent = -1;

  // ── pictures (header only; decoding is the browser's, later)
  const images = list(json, 'images', 512);
  const textures = list(json, 'textures', 1024);
  const samplers = list(json, 'samplers', 1024);
  const pictures: (GlbPicture | null)[] = images.map(() => null);
  const loadPicture = (i: number): void => {
    if (pictures[i]) return;
    const im = images[i];
    if (own(im, 'uri') !== undefined) throw new ImportError('external', `picture ${i} is outside the file`);
    const v = views[int(own(im, 'bufferView'), 0, views.length - 1, 'picture view')];
    const bytes = bin.subarray(v.offset, v.offset + v.length);
    const size = pictureSize(bytes);
    if (!size) throw new ImportError('picture', `picture ${i} is not PNG, JPEG or WebP`);
    if (size.width < 1 || size.height < 1 || size.width > MAX_IMAGE_SIDE || size.height > MAX_IMAGE_SIDE || size.width * size.height > MAX_IMAGE_PIXELS) {
      throw new ImportError('picture', `picture ${i} is ${size.width} x ${size.height}`);
    }
    pictures[i] = { bytes, ...size };
  };

  // ── materials: base colour only
  const materials: GlbMaterial[] = list(json, 'materials', 1024).map((m, i) => {
    const pbr = obj(own(m, 'pbrMetallicRoughness'));
    const spec = obj(own(obj(own(m, 'extensions')), 'KHR_materials_pbrSpecularGlossiness'));
    const usesSpec = own(m, 'pbrMetallicRoughness') === undefined && Object.keys(spec).length > 0;
    const factor = numbers(usesSpec ? own(spec, 'diffuseFactor') : own(pbr, 'baseColorFactor'), 4, 'material colour', [1, 1, 1, 1]);
    const unit = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
    let info = usesSpec ? own(spec, 'diffuseTexture') : own(pbr, 'baseColorTexture');
    // some generators put the only picture in the glow slot
    if (info === undefined && isObj(own(m, 'emissiveTexture'))) info = own(m, 'emissiveTexture');
    const mode = own(m, 'alphaMode');
    const out: GlbMaterial = {
      name: typeof own(m, 'name') === 'string' ? String(own(m, 'name')).slice(0, 64) : `material${i}`,
      color: factor.map((x) => Math.min(1, Math.max(0, x))) as [number, number, number, number],
      picture: null, uvSet: 0, uv: { offset: [0, 0], scale: [1, 1], rotation: 0 }, wrap: [10497, 10497],
      alpha: mode === 'MASK' || mode === 'BLEND' ? mode : 'OPAQUE',
      cutoff: unit(own(m, 'alphaCutoff'), 0.5),
      doubleSided: own(m, 'doubleSided') === true,
      roughness: own(pbr, 'metallicRoughnessTexture') === undefined ? unit(own(pbr, 'roughnessFactor'), 0.85) : 0.8,
      metalness: own(pbr, 'metallicRoughnessTexture') === undefined && own(pbr, 'metallicFactor') !== undefined ? unit(own(pbr, 'metallicFactor'), 0) : 0,
    };
    if (isObj(info)) {
      const tex = textures[int(own(info, 'index'), 0, textures.length - 1, 'texture')];
      const webp = own(obj(own(obj(own(tex, 'extensions')), 'EXT_texture_webp')), 'source');
      const src = webp ?? own(tex, 'source');
      if (src === undefined) throw new ImportError('compressed', 'a texture uses a format this game cannot read');
      out.picture = int(src, 0, images.length - 1, 'texture picture');
      loadPicture(out.picture);
      if (own(tex, 'sampler') !== undefined) {
        const s = samplers[int(own(tex, 'sampler'), 0, samplers.length - 1, 'sampler')];
        const wrap = (v: unknown): number => (v === 33071 || v === 33648 ? v : 10497);
        out.wrap = [wrap(own(s, 'wrapS')), wrap(own(s, 'wrapT'))];
      }
      const tr = obj(own(obj(own(info, 'extensions')), 'KHR_texture_transform'));
      const set = own(tr, 'texCoord') ?? own(info, 'texCoord') ?? 0;
      out.uvSet = set === 1 ? 1 : 0;
      const pair = (v: unknown, d: [number, number]): [number, number] => numbers(v, 2, 'texture transform', d) as [number, number];
      const rot = own(tr, 'rotation');
      out.uv = { offset: pair(own(tr, 'offset'), [0, 0]), scale: pair(own(tr, 'scale'), [1, 1]), rotation: typeof rot === 'number' && Number.isFinite(rot) ? rot : 0 };
    }
    return out;
  });
  const plain = materials.length; // primitives without a material
  materials.push({ name: 'plain', color: [0.8, 0.8, 0.8, 1], picture: null, uvSet: 0, uv: { offset: [0, 0], scale: [1, 1], rotation: 0 }, wrap: [10497, 10497], alpha: 'OPAQUE', cutoff: 0.5, doubleSided: false, roughness: 0.85, metalness: 0 });

  // ── meshes in the scene
  const used = new Set<number>();
  for (const i of order) if (nodes[i].mesh !== null) used.add(nodes[i].mesh!);
  let triangles = 0;
  let vertices = 0;
  const FLOATS = [5126];
  const POS = [5120, 5121, 5122, 5123, 5126];
  const meshes: GlbPrimitive[][] = meshList.map((m, mi) => {
    if (!used.has(mi)) return [];
    const prims = own(m, 'primitives');
    if (!Array.isArray(prims) || prims.length > 1024) throw bad('mesh parts');
    const out: GlbPrimitive[] = [];
    for (const p of prims as unknown[]) {
      if (!isObj(p)) throw bad('mesh part');
      const mode = int(own(p, 'mode'), 0, 6, 'draw mode', 4);
      if (mode < 4) continue; // points and lines
      if (own(obj(own(p, 'extensions')), 'KHR_draco_mesh_compression') !== undefined && own(obj(own(p, 'attributes')), 'POSITION') === undefined) throw new ImportError('compressed', 'draco');
      const at = obj(own(p, 'attributes'));
      if (own(at, 'POSITION') === undefined) continue;
      const pos = read(own(at, 'POSITION'), ['VEC3'], POS, MAX_VERTICES, 'positions');
      vertices += pos.count;
      if (vertices > MAX_VERTICES) throw new ImportError('tooDetailed', `${vertices} vertices`);
      const same = (r: { count: number }, what: string): void => {
        if (r.count !== pos.count) throw bad(`${what}: ${r.count} for ${pos.count} vertices`);
      };
      const material = own(p, 'material') === undefined ? plain : int(own(p, 'material'), 0, plain - 1, 'part material');
      let normals: Float32Array | null = null;
      if (own(at, 'NORMAL') !== undefined) {
        const r = read(own(at, 'NORMAL'), ['VEC3'], [5120, 5122, 5126], MAX_VERTICES, 'normals');
        same(r, 'normals');
        normals = r.values as Float32Array;
      }
      let uvs: Float32Array | null = null;
      const uvKey = `TEXCOORD_${materials[material].uvSet}`;
      if (materials[material].picture !== null && own(at, uvKey) !== undefined) {
        const r = read(own(at, uvKey), ['VEC2'], POS, MAX_VERTICES, 'texture coordinates');
        same(r, 'texture coordinates');
        uvs = r.values as Float32Array;
      }
      let colors: Float32Array | null = null;
      if (own(at, 'COLOR_0') !== undefined) {
        const r = read(own(at, 'COLOR_0'), ['VEC3', 'VEC4'], [5121, 5123, 5126], MAX_VERTICES, 'colours');
        same(r, 'colours');
        colors = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) for (let k = 0; k < 3; k++) colors[i * 3 + k] = Math.min(1, Math.max(0, r.values[i * r.width + k]));
      }
      let joints: Uint16Array | null = null;
      let weights: Float32Array | null = null;
      // up to 8 influences in a file; all are read, the strongest are kept later
      const sets = [0, 1].filter((k) => own(at, `JOINTS_${k}`) !== undefined && own(at, `WEIGHTS_${k}`) !== undefined);
      if (sets.length) {
        joints = new Uint16Array(pos.count * 4 * sets.length);
        weights = new Float32Array(pos.count * 4 * sets.length);
        sets.forEach((k, s) => {
          const j = read(own(at, `JOINTS_${k}`), ['VEC4'], [5121, 5123], MAX_VERTICES, 'joints');
          const w = read(own(at, `WEIGHTS_${k}`), ['VEC4'], [5121, 5123, 5126], MAX_VERTICES, 'weights');
          same(j, 'joints');
          same(w, 'weights');
          for (let i = 0; i < pos.count; i++) {
            for (let c = 0; c < 4; c++) {
              joints![(i * sets.length + s) * 4 + c] = j.values[i * 4 + c];
              weights![(i * sets.length + s) * 4 + c] = Math.max(0, w.values[i * 4 + c]);
            }
          }
        });
      }
      let idx: Uint32Array;
      if (own(p, 'indices') === undefined) {
        idx = new Uint32Array(pos.count);
        for (let i = 0; i < pos.count; i++) idx[i] = i;
      } else {
        const r = read(own(p, 'indices'), ['SCALAR'], [5121, 5123, 5125], MAX_TRIANGLES * 3 + 2, 'indices');
        idx = r.values instanceof Uint32Array ? r.values : Uint32Array.from(r.values);
      }
      for (let i = 0; i < idx.length; i++) if (idx[i] >= pos.count) throw bad(`index ${idx[i]} of ${pos.count} vertices`);
      if (mode !== 4) {
        const t: number[] = [];
        for (let i = 0; i + 2 < idx.length; i++) {
          if (mode === 6) t.push(idx[0], idx[i + 1], idx[i + 2]);
          else if (i % 2) t.push(idx[i + 1], idx[i], idx[i + 2]);
          else t.push(idx[i], idx[i + 1], idx[i + 2]);
        }
        idx = Uint32Array.from(t);
      }
      const n = Math.floor(idx.length / 3);
      triangles += n;
      if (triangles > MAX_TRIANGLES) throw new ImportError('tooDetailed', `${triangles} triangles`);
      if (n) out.push({ positions: pos.values as Float32Array, normals, uvs, colors, joints, weights, indices: idx.subarray(0, n * 3), material });
    }
    return out;
  });
  if (!triangles) throw new ImportError('noMesh');

  const skins = skinList.map((s) => {
    const j = own(s, 'joints');
    if (!Array.isArray(j) || !j.length || j.length > 1024) throw bad('skeleton joints');
    const joints = j.map((x) => int(x, 0, nodes.length - 1, 'joint'));
    let inverseBind: Float32Array | null = null;
    if (own(s, 'inverseBindMatrices') !== undefined) {
      const r = read(own(s, 'inverseBindMatrices'), ['MAT4'], FLOATS, 1024, 'bind matrices');
      if (r.count < joints.length) throw bad('bind matrices are cut short');
      inverseBind = r.values as Float32Array;
    }
    return { joints, inverseBind };
  });
  for (const i of order) {
    const n = nodes[i];
    if (n.mesh === null || n.skin === null) continue;
    const count = skins[n.skin].joints.length;
    for (const p of meshes[n.mesh]) {
      if (!p.joints || !p.weights) continue;
      for (let k = 0; k < p.joints.length; k++) if (p.weights[k] > 0 && p.joints[k] >= count) throw bad(`joint ${p.joints[k]} of ${count}`);
    }
  }

  // ── humanoid table (VRM files name their bones)
  const humanoid = new Map<string, number>();
  const ext = obj(own(json, 'extensions'));
  const h1 = own(obj(own(obj(own(ext, 'VRMC_vrm')), 'humanoid')), 'humanBones');
  const h0 = own(obj(own(obj(own(ext, 'VRM')), 'humanoid')), 'humanBones');
  const put = (bone: unknown, node: unknown): void => {
    if (typeof bone === 'string' && bone.length < 40 && typeof node === 'number' && Number.isInteger(node) && node >= 0 && node < nodes.length) humanoid.set(bone, node);
  };
  if (isObj(h1)) for (const [k, v] of Object.entries(h1)) put(k, own(obj(v), 'node'));
  else if (Array.isArray(h0)) for (const v of h0.slice(0, 128)) put(own(obj(v), 'bone'), own(obj(v), 'node'));

  return { nodes, order, meshes, skins, materials, pictures, humanoid, triangles };
}

// ───────────────────────────── writing

export interface OutPart {
  name: string;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array | null;
  colors: Float32Array | null;
  joints: Uint8Array;
  weights: Uint16Array;
  indices: Uint32Array;
  picture: number | null;
  color: [number, number, number, number];
  wrap: [number, number];
  masked: boolean;
  cutoff: number;
  doubleSided: boolean;
  roughness: number;
  metalness: number;
}

export interface OutBone {
  name: string;
  parent: number;
  position: readonly [number, number, number];
  rotation: readonly [number, number, number, number];
  /** Rest world matrix (column-major), for the bind matrix. */
  world: ArrayLike<number>;
}

/** Inverse of a rigid (rotation + translation) column-major matrix. */
function rigidInverse(m: ArrayLike<number>): number[] {
  const r = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0];
  return [...r, -(m[0] * m[12] + m[1] * m[13] + m[2] * m[14]), -(m[4] * m[12] + m[5] * m[13] + m[6] * m[14]), -(m[8] * m[12] + m[9] * m[13] + m[10] * m[14]), 1];
}

/** The converted character: `Rig` (with its measurements) holding the bones and one skinned mesh `Body`. */
export function writeGlb(parts: readonly OutPart[], bones: readonly OutBone[], extras: Record<string, unknown>, pictures: readonly { bytes: Uint8Array; mime: string }[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const views: object[] = [];
  const accessors: object[] = [];
  const add = (b: Uint8Array, target?: number): number => {
    views.push({ buffer: 0, byteOffset: size, byteLength: b.byteLength, ...(target ? { target } : {}) });
    chunks.push(b);
    size += b.byteLength;
    const pad = (4 - (size % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      size += pad;
    }
    return views.length - 1;
  };
  const attr = (a: Float32Array | Uint8Array | Uint16Array | Uint32Array, type: string, component: number, target?: number, more: object = {}): number => {
    accessors.push({ bufferView: add(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), target), componentType: component, count: a.length / WIDTH[type], type, ...more });
    return accessors.length - 1;
  };
  const primitives = parts.map((p, i) => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < p.positions.length; k++) {
      lo[k % 3] = Math.min(lo[k % 3], p.positions[k]);
      hi[k % 3] = Math.max(hi[k % 3], p.positions[k]);
    }
    const attributes: Record<string, number> = {
      POSITION: attr(p.positions, 'VEC3', 5126, 34962, { min: lo, max: hi }),
      NORMAL: attr(p.normals, 'VEC3', 5126, 34962),
      JOINTS_0: attr(p.joints, 'VEC4', 5121, 34962),
      WEIGHTS_0: attr(p.weights, 'VEC4', 5123, 34962, { normalized: true }),
    };
    if (p.uvs) attributes.TEXCOORD_0 = attr(p.uvs, 'VEC2', 5126, 34962);
    if (p.colors) attributes.COLOR_0 = attr(p.colors, 'VEC3', 5126, 34962);
    const small = p.positions.length / 3 < 65535;
    const indices = attr(small ? Uint16Array.from(p.indices) : p.indices, 'SCALAR', small ? 5123 : 5125, 34963);
    return { attributes, indices, material: i };
  });
  const bind = new Float32Array(bones.length * 16);
  bones.forEach((b, i) => bind.set(rigidInverse(b.world), i * 16));
  const inverseBindMatrices = attr(bind, 'MAT4', 5126);
  const images = pictures.map((p) => ({ bufferView: add(p.bytes), mimeType: p.mime }));
  // nodes: 0 Rig, 1 Body, then the bones
  const first = 2;
  const nodes = [
    { name: 'Rig', children: [1, ...bones.map((b, i) => (b.parent < 0 ? i + first : -1)).filter((i) => i >= 0)], extras },
    { name: 'Body', mesh: 0, skin: 0 },
    ...bones.map((b, i) => {
      const children = bones.map((c, k) => (c.parent === i ? k + first : -1)).filter((k) => k >= 0);
      return { name: b.name, translation: b.position, rotation: b.rotation, ...(children.length ? { children } : {}) };
    }),
  ];
  const samplers = parts.map((p) => ({ magFilter: 9729, minFilter: 9987, wrapS: p.wrap[0], wrapT: p.wrap[1] }));
  const textures: object[] = [];
  const materials = parts.map((p, i) => {
    if (p.picture !== null) textures.push({ sampler: i, source: p.picture });
    return {
      name: p.name,
      pbrMetallicRoughness: {
        baseColorFactor: p.color, metallicFactor: p.metalness, roughnessFactor: p.roughness,
        ...(p.picture !== null ? { baseColorTexture: { index: textures.length - 1 } } : {}),
      },
      ...(p.masked ? { alphaMode: 'MASK', alphaCutoff: p.cutoff } : {}),
      ...(p.doubleSided ? { doubleSided: true } : {}),
    };
  });
  const json = {
    asset: { version: '2.0', generator: 'Afterlife Lease character import' },
    scene: 0, scenes: [{ nodes: [0] }], nodes,
    meshes: [{ name: 'Body', primitives }],
    skins: [{ joints: bones.map((_, i) => i + first), inverseBindMatrices, skeleton: first }],
    materials, ...(textures.length ? { textures, samplers, images } : {}),
    accessors, bufferViews: views, buffers: [{ byteLength: size }],
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = text.length + ((4 - (text.length % 4)) % 4);
  const out = new Uint8Array(12 + 8 + jsonLen + 8 + size);
  const d = new DataView(out.buffer);
  d.setUint32(0, MAGIC, true);
  d.setUint32(4, 2, true);
  d.setUint32(8, out.length, true);
  d.setUint32(12, jsonLen, true);
  d.setUint32(16, JSON_CHUNK, true);
  out.fill(0x20, 20, 20 + jsonLen);
  out.set(text, 20);
  d.setUint32(20 + jsonLen, size, true);
  d.setUint32(24 + jsonLen, BIN_CHUNK, true);
  let o = 28 + jsonLen;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out;
}
