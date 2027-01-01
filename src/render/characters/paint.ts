/**
 * The player's colours on a sculpted body (shared/paint.ts; maps made by tools/blender/cast/premium/paint_maps.py). Two small pictures say
 * which pixel is skin, hair, top, bottom or shoes. The shader takes the body's own picture apart into an area's usual colour and what differs
 * from it, folds, pores and wear, and puts the chosen colour in the place of the usual one. Nothing is downloaded or redrawn for a new colour.
 */
import * as THREE from 'three';
import type { ZombieAppearance } from '../../shared/appearance';
import { SKIN_TONES } from '../../shared/appearance';
import { cleanRotten } from '../../shared/paint';

const AREAS = 5;
const FILE = /^models\/characters\/cast\/paint\/[a-z0-9]+_(high|low)_(areas2?|rot[123])\.webp$/;

export interface PaintEntry {
  /** Linear colour each area usually has: skin, hair, top, bottom, shoes. */
  usual: readonly (readonly [number, number, number])[];
  areas: string;
  areas2: string;
  rot: readonly string[];
}

/** The `paint` part of a manifest entry; anything malformed gives null, and the body keeps its own colours. */
export function parsePaint(raw: unknown): PaintEntry | null {
  const r = raw as { usual?: unknown; files?: Record<string, { file?: unknown } | undefined> } | null | undefined;
  if (!r || typeof r !== 'object' || !Array.isArray(r.usual) || r.usual.length !== AREAS || !r.files || typeof r.files !== 'object') return null;
  const ok = (c: unknown): c is [number, number, number] => Array.isArray(c) && c.length === 3 && c.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1);
  if (!r.usual.every(ok)) return null;
  const file = (n: string): string | null => {
    const f = r.files![n]?.file;
    return typeof f === 'string' && FILE.test(f) ? f : null;
  };
  const areas = file('areas'), areas2 = file('areas2');
  if (!areas || !areas2) return null;
  const rot = ['rot1', 'rot2', 'rot3'].map(file);
  return { usual: r.usual as PaintEntry['usual'], areas, areas2, rot: rot.every((x) => x !== null) ? (rot as string[]) : [] };
}

function prepare(t: THREE.Texture, colour: boolean): THREE.Texture {
  t.flipY = false;
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** The maps of one body file, shared by all its zombies. */
export class PaintMaps {
  private readonly stages = new Map<number, Promise<THREE.Texture | null>>();
  private gone = false;
  private constructor(readonly entry: PaintEntry, readonly areas: THREE.Texture, readonly areas2: THREE.Texture, private readonly load: (file: string) => Promise<THREE.Texture>) {}

  static async open(entry: PaintEntry, load: (file: string) => Promise<THREE.Texture>): Promise<PaintMaps> {
    const [a, b] = await Promise.all([load(entry.areas), load(entry.areas2)]);
    return new PaintMaps(entry, prepare(a, false), prepare(b, false), load);
  }

  /** The layer of a stage, fetched when a zombie first needs it; null when it cannot be had. */
  stage(n: number): Promise<THREE.Texture | null> {
    const file = this.entry.rot[n - 1];
    if (!file || this.gone) return Promise.resolve(null);
    let p = this.stages.get(n);
    if (!p) {
      p = this.load(file).then((t) => {
        if (!this.gone) return prepare(t, true);
        t.dispose();
        return null;
      }, () => {
        this.stages.delete(n); // another look may have more luck
        return null;
      });
      this.stages.set(n, p);
    }
    return p;
  }

  dispose(): void {
    if (this.gone) return;
    this.gone = true;
    this.areas.dispose();
    this.areas2.dispose();
    for (const p of this.stages.values()) void p.then((t) => t?.dispose());
  }
}

const NOTHING = new THREE.DataTexture(new Uint8Array(4), 1, 1);
NOTHING.needsUpdate = true;

const PARS = /* glsl */ `
uniform sampler2D uAreas, uAreas2, uStage;
uniform vec3 uUsual[${AREAS}];
uniform vec3 uChosen[${AREAS}];
uniform float uRotten;
`;
const PAINT = /* glsl */ `
#ifdef USE_MAP
  {
    vec3 a = texture2D(uAreas, vMapUv).rgb;
    vec3 b = texture2D(uAreas2, vMapUv).rgb;
    float w[${AREAS}];
    w[0] = a.r; w[1] = a.g; w[2] = a.b; w[3] = b.r; w[4] = b.g;
    vec3 own = mix(diffuseColor.rgb, uUsual[2], b.b);
    vec3 c = own;
    for (int i = 0; i < ${AREAS}; i++) c = mix(c, uChosen[i] * pow(min(own / uUsual[i], vec3(3.0)), vec3(0.85)), w[i]);
    vec4 s = texture2D(uStage, vMapUv);
    diffuseColor.rgb = mix(c, s.rgb, s.a * uRotten);
  }
#endif
`;

/** One zombie's colours. */
export class Paint {
  private readonly uniforms;
  private want = 0;
  constructor(private readonly maps: PaintMaps) {
    const colours = (): { value: THREE.Color[] } => ({ value: maps.entry.usual.map(([r, g, b]) => new THREE.Color(Math.max(r, 1e-3), Math.max(g, 1e-3), Math.max(b, 1e-3))) });
    this.uniforms = { uAreas: { value: maps.areas }, uAreas2: { value: maps.areas2 }, uStage: { value: NOTHING as THREE.Texture }, uUsual: colours(), uChosen: colours(), uRotten: { value: 0 } };
  }

  /** Add the colours to a material that `patchMaterial` has already prepared. */
  patch(m: THREE.Material): void {
    const before = m.onBeforeCompile.bind(m), key = m.customProgramCacheKey.bind(m)();
    m.onBeforeCompile = (shader, renderer) => {
      before(shader, renderer);
      Object.assign(shader.uniforms, this.uniforms);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${PARS}`).replace('#include <map_fragment>', `#include <map_fragment>${PAINT}`);
    };
    m.customProgramCacheKey = () => `${key}-paint-v1`;
    m.needsUpdate = true;
  }

  apply(app: ZombieAppearance): void {
    const skin = SKIN_TONES[Math.min(SKIN_TONES.length - 1, Math.max(0, Math.floor(app.skinTone) || 0))];
    [skin, app.hairColor, app.topColor, app.bottomColor, app.shoeColor].forEach((hex, i) => {
      if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) this.uniforms.uChosen.value[i].set(hex);
    });
    const n = cleanRotten(app.rotten) ?? 0;
    if (n === this.want) return;
    this.want = n;
    if (n === 0) {
      this.show(0);
      return;
    }
    void this.maps.stage(n).then((t) => {
      if (this.want !== n) return; // another choice was made while this one loaded
      if (!t) {
        this.want = -1; // could not be had: fresh for now, and the next look asks again
        this.show(0);
        return;
      }
      this.uniforms.uStage.value = t;
      this.show(n);
    });
  }

  private show(n: number): void {
    this.drawn = n;
    this.uniforms.uRotten.value = n ? 1 : 0;
  }

  /** The stage whose layer is on show, whatever was asked for (tests). */
  drawn = 0;

  /** What is drawn now (tests). */
  get state(): { chosen: string[]; rotten: number } {
    return { chosen: this.uniforms.uChosen.value.map((c) => `#${c.getHexString()}`), rotten: this.drawn };
  }
}
