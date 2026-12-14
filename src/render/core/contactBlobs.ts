/**
 * Contact shadows for quality levels without shadow maps (Low): a soft dark patch on the floor under every standing
 * object and every zombie, so nothing looks pasted onto the floor.
 *
 * One InstancedMesh per owner (one draw call), refilled every frame from the owner's current positions: no per-object
 * meshes or GPU buffers (objects.ts still builds a small size record per object per frame). A unit horizontal plane carries a rounded-rectangle falloff texture, drawn as a
 * multiply-darkening decal (depth-tested, no depth write) just above the floor.
 *
 * `blobFor` is pure and decides each patch's size and strength (tested in tests/unit/render/contactBlobs.test.ts).
 */
import * as THREE from 'three';

/** Height above the floor the patch is drawn at (above floor decals, below rugs' tops). */
export const BLOB_LIFT = 0.012;
/** How far the patch reaches past the footprint, as a fraction of the footprint. */
export const BLOB_SPREAD = 0.45;
/** Items lower than this (rugs, floor mats, coins) cast no patch. */
export const BLOB_MIN_HEIGHT = 0.12;
/** Footprints smaller than this (metres, either side) still get a patch this wide, so small items sit down too. */
export const BLOB_MIN_SIDE = 0.22;
/** Patch darkness for a 1 m tall item; taller items darken up to BLOB_MAX_ALPHA. */
export const BLOB_BASE_ALPHA = 0.62;
export const BLOB_MAX_ALPHA = 0.72;
/**
 * Tall items wider than BLOB_WIDE_SIDE are canopies (trees): their bounds are the crown, so the patch is drawn
 * trunk-sized (BLOB_TRUNK_SIDE) instead of a dark slab the width of the crown.
 */
export const BLOB_WIDE_SIDE = 1.6;
export const BLOB_CANOPY_HEIGHT = 2.5;
export const BLOB_TRUNK_SIDE = 1.1;

export interface BlobInput {
  /** Footprint width and depth (metres) in the item's own frame. */
  w: number;
  d: number;
  /** Item height (metres). */
  h: number;
}

export interface Blob {
  sx: number;
  sz: number;
  alpha: number;
}

/** The patch for an item, or null when it should cast none. Garbage in gives null, never NaN. */
export function blobFor(input: BlobInput): Blob | null {
  let { w, d } = input ?? ({} as BlobInput);
  const { h } = input ?? ({} as BlobInput);
  if (![w, d, h].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  if (w <= 0 || d <= 0 || h < BLOB_MIN_HEIGHT) return null;
  if (h >= BLOB_CANOPY_HEIGHT && Math.max(w, d) > BLOB_WIDE_SIDE) w = d = BLOB_TRUNK_SIDE;
  const k = 1 + BLOB_SPREAD;
  const alpha = Math.min(BLOB_MAX_ALPHA, BLOB_BASE_ALPHA * Math.min(1.3, Math.max(0.6, Math.sqrt(h))));
  return { sx: Math.max(BLOB_MIN_SIDE, w) * k, sz: Math.max(BLOB_MIN_SIDE, d) * k, alpha };
}

/** Rounded-rectangle falloff, white = full shadow (used as the alpha map). */
function falloffTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // distance outside a rounded square of half-side 0.25 in [-1, 1] space; fades to 0 at the edge
      const u = Math.abs((x + 0.5) / size * 2 - 1);
      const v = Math.abs((y + 0.5) / size * 2 - 1);
      const qx = Math.max(u - 0.3, 0);
      const qy = Math.max(v - 0.3, 0);
      const dist = Math.sqrt(qx * qx + qy * qy) / 0.7; // 0 inside, 1 at the edge
      const a = Math.max(0, 1 - dist);
      const s = a * a * (3 - 2 * a); // smoothstep: soft core, soft edge
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.round(s * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Fragment code that turns each instance's colour (red channel = strength) into the patch's opacity. three.js defines
 * USE_INSTANCING_COLOR only in the vertex shader; the fragment shader sees instance colour through vColor under
 * USE_COLOR, so the guard must be USE_COLOR or every patch draws at full strength.
 */
export const CONTACT_BLOB_FRAGMENT =
  '#include <alphamap_fragment>\n#ifdef USE_COLOR\n  diffuseColor.a *= vColor.r;\n  diffuseColor.rgb = vec3(0.0);\n#endif';

let sharedTexture: THREE.DataTexture | null = null;
let sharedUsers = 0;

export class ContactBlobs {
  readonly mesh: THREE.InstancedMesh;
  private count = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly color = new THREE.Color();
  private enabled = false;

  constructor(name: string, capacity = 256) {
    if (!sharedTexture) sharedTexture = falloffTexture();
    sharedUsers++;
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      alphaMap: sharedTexture,
      transparent: true,
      depthWrite: false,
      // instance colour carries each patch's strength (grey level → opacity via the alpha map's multiply below)
      vertexColors: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, capacity));
    this.mesh.name = name;
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.renderOrder = -1;
    this.mesh.visible = false;
    // per-instance opacity: three.js multiplies the instance colour into the (black) diffuse, so opacity is carried
    // by scaling the alpha map instead: we bake strength into the instance colour's red channel and read it below
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphamap_fragment>',
        CONTACT_BLOB_FRAGMENT,
      );
    };
    mat.customProgramCacheKey = () => 'contact-blobs-v2';
  }

  /** On only where there are no real shadows (Low). */
  setEnabled(on: boolean): void {
    this.enabled = on === true;
    this.mesh.visible = this.enabled && this.count > 0;
  }

  get active(): boolean {
    return this.enabled;
  }

  begin(): void {
    this.count = 0;
  }

  /** Queue one patch centred at (x, y, z), turned by `yaw`. Ignored when off, full or given garbage. */
  push(x: number, y: number, z: number, yaw: number, blob: Blob | null): void {
    if (!this.enabled || !blob || this.count >= this.mesh.instanceMatrix.count) return;
    if (![x, y, z, yaw].every(Number.isFinite)) return;
    this.p.set(x, y + BLOB_LIFT, z);
    this.q.setFromAxisAngle(this.up, yaw);
    this.s.set(blob.sx, 1, blob.sz);
    this.m.compose(this.p, this.q, this.s);
    this.mesh.setMatrixAt(this.count, this.m);
    this.mesh.setColorAt(this.count, this.color.setRGB(blob.alpha, 0, 0));
    this.count++;
  }

  /** Draw no patches until the next sync (used when the owner's world is cleared). */
  reset(): void {
    this.begin();
    this.end();
  }

  end(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.visible = this.enabled && this.count > 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    sharedUsers--;
    if (sharedUsers <= 0 && sharedTexture) {
      sharedTexture.dispose();
      sharedTexture = null;
      sharedUsers = 0;
    }
  }
}
