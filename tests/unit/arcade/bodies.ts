/** The shipped character files, for tests in Node. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const DIR = path.resolve(__dirname, '../../../public/assets/models/characters');

/** Skeleton and shape: pictures cannot be decoded in Node and do not matter here. */
export const loadBody = (file: string): Promise<THREE.Object3D> => openBody(readFileSync(path.join(DIR, file)));

export async function openBody(raw: Buffer): Promise<THREE.Object3D> {
  const len = raw.readUInt32LE(12);
  const json = JSON.parse(raw.subarray(20, 20 + len).toString('utf8'));
  for (const k of ['textures', 'images', 'samplers', 'materials']) delete json[k];
  for (const m of json.meshes ?? []) for (const p of m.primitives) delete p.material;
  for (const k of ['extensionsUsed', 'extensionsRequired']) json[k] = (json[k] ?? []).filter((x: string) => !/texture|webp|materials/i.test(x));
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4) text += ' ';
  const head = Buffer.alloc(20);
  const body = raw.subarray(20 + len);
  raw.copy(head, 0, 0, 20);
  head.writeUInt32LE(20 + Buffer.byteLength(text) + body.length, 8);
  head.writeUInt32LE(Buffer.byteLength(text), 12);
  const all = Buffer.concat([head, Buffer.from(text), body]);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer, '');
  gltf.scene.updateWorldMatrix(true, true);
  return gltf.scene;
}
