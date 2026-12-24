import { prepareTemplate } from '../../../src/render/characters';
import { CarryLibrary } from '../../../src/render/characters/carry';
import { convertCharacter, type ConvertOptions, type Converted, type PictureCodec } from '../../../src/render/characters/import/convert';
import { loadGltf } from '../characters/helpers';

type RigTemplate = ReturnType<typeof prepareTemplate>;
let tpl: Promise<RigTemplate> | null = null;
/** The game's own character model and clips (the real zombie.glb). */
export const source = (): Promise<RigTemplate> => (tpl ??= loadGltf(true).then((g) => prepareTemplate(g, new CarryLibrary())));

/** Node has no canvas: pictures go through unchanged (the browser test covers re-drawing them). */
export const keepPicture: PictureCodec = async (p) => ({ bytes: p.bytes, mime: p.mime });

export const convert = async (bytes: Uint8Array, o: Partial<ConvertOptions> = {}): Promise<Converted> => convertCharacter(bytes, { source: await source(), picture: keepPicture, ...o });

export function glbJson(glb: Uint8Array): { nodes: { name: string; extras?: Record<string, unknown>; translation?: number[]; rotation?: number[]; children?: number[] }[]; images?: unknown[]; extensionsUsed?: string[] } {
  const b = Buffer.from(glb);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'));
}
