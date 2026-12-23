/** The browser parts of own characters: re-drawing pictures and taking the character's portrait. */
import * as THREE from 'three';
import { defaultAppearance, intactLimbs } from '../shared/appearance';
import type { OwnBodyId } from '../shared/ownBodies';
import type { CharacterFactory } from '../render/contracts';
import type { Converted, PictureCodec } from '../render/characters/import/convert';
import { ImportError } from '../render/characters/import/errors';
import type { OwnPicture } from './index';

const blobOf = (c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> => new Promise((r) => c.toBlob(r, type, quality));

/**
 * Draws the picture into a canvas no larger than `maxSide` and encodes it again (JPEG; PNG when the see-through parts
 * matter). Only pixels survive: any text, place or camera data inside the player's picture is gone.
 */
export const browserPicture: PictureCodec = async (p, maxSide, alpha) => {
  const k = Math.min(1, maxSide / Math.max(p.width, p.height));
  const w = Math.max(1, Math.round(p.width * k));
  const h = Math.max(1, Math.round(p.height * k));
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(new Blob([p.bytes.slice().buffer], { type: p.mime }), { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
  } catch (e) {
    throw new ImportError('picture', String(e));
  }
  const c = document.createElement('canvas');
  try {
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (!g) throw new ImportError('picture', 'no 2d canvas');
    if (!alpha) {
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, w, h);
    }
    g.drawImage(bmp, 0, 0, w, h);
    const type = alpha ? 'image/png' : 'image/jpeg';
    const b = await blobOf(c, type, 0.9);
    if (!b) throw new ImportError('picture', 'could not encode');
    return { bytes: new Uint8Array(await b.arrayBuffer()), mime: b.type };
  } finally {
    bmp.close();
    c.width = c.height = 0;
  }
};

type Factory = CharacterFactory & { castSettled(): Promise<void>; bodyStatus(body: string): string };
const SIDE = 256;

/** A square head-to-hips picture of the character in its idle pose, and where its face is. */
export function browserPortrait(characters: Factory): (id: OwnBodyId, c: Converted) => Promise<OwnPicture> {
  return async (id, c) => {
    const rig = characters.create({ ...defaultAppearance(), height: 0.5, body: id }, intactLimbs());
    let gl: THREE.WebGLRenderer | null = null;
    try {
      await characters.castSettled();
      if (characters.bodyStatus(id) !== 'ready') throw new ImportError('damaged', 'the game could not load the converted model');
      rig.setAnim('idle');
      for (let i = 0; i < 20; i++) rig.update(1 / 20);
      const span = Math.min(c.height * 1.06, Math.max(c.face.size * 2.1, c.height * 0.62));
      const top = c.height * 1.03;
      const face = { fx: 0.5, fy: Math.min(1, Math.max(0, (top - c.face.y) / span)), size: Math.min(400, Math.max(100, (72 * span) / c.face.size)) };
      try {
        const canvas = document.createElement('canvas');
        gl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
        gl.setSize(SIDE, SIDE, false);
        gl.outputColorSpace = THREE.SRGBColorSpace;
        gl.setClearColor(0, 0);
        const scene = new THREE.Scene();
        const key = new THREE.DirectionalLight(0xffe2c0, 2.6);
        key.position.set(-2, 3, 4);
        const rim = new THREE.DirectionalLight(0xb8a8ff, 1.6);
        rim.position.set(3, 2, -3);
        scene.add(key, rim, new THREE.HemisphereLight(0xffffff, 0x6a5a78, 1.7), rig.root);
        rig.root.rotation.y = 0.2;
        const cam = new THREE.OrthographicCamera(-span / 2, span / 2, top, top - span, 0.1, 20);
        cam.position.set(0, 0, 8);
        scene.updateMatrixWorld(true);
        // the picture is about the face: follow the head if the pose moved it sideways
        const head = rig.root.getObjectByName('head');
        if (head) cam.position.x = new THREE.Vector3().setFromMatrixPosition(head.matrixWorld).x;
        gl.render(scene, cam);
        const url = canvas.toDataURL('image/webp', 0.86);
        return { thumb: url.startsWith('data:image/') ? url : '', crop: face };
      } catch (e) {
        console.warn('[own characters] no picture could be drawn; the drawn face is used', e);
        return { thumb: '', crop: face };
      }
    } finally {
      rig.root.removeFromParent();
      rig.dispose();
      gl?.dispose();
      gl?.forceContextLoss();
    }
  };
}
