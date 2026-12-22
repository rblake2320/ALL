/**
 * Showers, drawn with privacy. A zombie steps into the stall, the curtain closes, its clothes go over the rail, steam
 * fills the room until it is hard to see, and when the shower ends the curtain opens and the steam clears.
 *
 * Nothing is ever undressed: once the curtain has closed, the zombie's body is not drawn at all (`concealed`, honoured
 * by AgentLayer) and a soft, featureless blur stands in its place. So no camera angle, quality level or gap in the
 * steam can show more than the blur. Read-only: it looks at each agent's animation and target and never writes to the
 * sim. The curtain and the steam run on game minutes, so they keep up with the game's speed. The gentle drift of the steam
 * and the blur runs at one speed (at 30x it would be a blizzard). Everything stops with a pause.
 */
import * as THREE from 'three';
import { SKIN_TONES } from '../../shared/appearance';
import type { AgentState, ObjectState } from '../../sim/types';
import { createPlacementTransform, placementTransform } from '../objects/placement';
import { frameToScene, type ContentFrameLookup } from './worldFrame';

/** Game minutes the curtain takes to close or open, the steam to fill the room, and the steam to clear. */
export const CURTAIN_MIN = 0.75;
export const STEAM_FILL_MIN = 5;
export const STEAM_CLEAR_MIN = 6;
/** Steam reaches this far (tiles) from the shower inside its room; in the open it stays near the stall. */
export const STEAM_REACH = 5;
export const STEAM_REACH_OPEN = 1.5;
/** Curtain at least this far closed: the body is hidden and the blur is drawn. */
export const CONCEAL_AT = 0.98;
const PUFFS_PER_TILE = 9;
const PUFFS_MAX = 320;
/** The stall's rail (metres from the stall's middle): along the front and the right side, meeting at the front-right. */
const RAIL = 0.44;
const RAIL_Y = 1.96;
const CURTAIN_COLOR = '#9aa58a';

export interface ShowerState {
  /** 0 = open, 1 = closed. */
  curtain: number;
  /** 0 = clear, 1 = the room is full of steam. */
  steam: number;
}

/** One step of `minutes` game minutes. Steam only starts once the curtain is closed. Pure. */
export function stepShower(s: ShowerState, occupied: boolean, minutes: number): ShowerState {
  const m = Number.isFinite(minutes) ? Math.max(0, minutes) : 0;
  const curtain = Math.min(1, Math.max(0, s.curtain + (occupied ? m : -m) / CURTAIN_MIN));
  const rising = occupied && curtain >= CONCEAL_AT;
  const steam = Math.min(1, Math.max(0, s.steam + (rising ? m / STEAM_FILL_MIN : occupied ? 0 : -m / STEAM_CLEAR_MIN)));
  return { curtain, steam };
}

/**
 * Tiles the steam fills: the shower's room (as far as STEAM_REACH), or the few tiles around it when it stands in the
 * open. `roomAt` 0 = outdoors. Pure; nearest tile first.
 */
export function steamTiles(cx: number, cz: number, roomAt: (x: number, z: number) => number): { x: number; z: number; d: number }[] {
  const room = roomAt(Math.floor(cx), Math.floor(cz));
  const reach = room > 0 ? STEAM_REACH : STEAM_REACH_OPEN;
  const out: { x: number; z: number; d: number }[] = [];
  for (let z = Math.floor(cz - reach); z <= cz + reach; z++) {
    for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
      const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
      if (d <= reach && roomAt(x, z) === room) out.push({ x, z, d });
    }
  }
  return out.sort((a, b) => a.d - b.d || a.z - b.z || a.x - b.x);
}

/**
 * How far steam in tile (x, z) may be drawn before it meets a wall of its room: [min x, max x, min z, max z]. A puff is
 * wider than a tile, so without this it would show in the next room. Sides with no wall within reach stay open. Pure.
 */
export function steamLimits(x: number, z: number, roomAt: (x: number, z: number) => number): [number, number, number, number] {
  const room = roomAt(x, z);
  const run = (dx: number, dz: number): number => {
    for (let n = 1; n <= 2; n++) if (roomAt(x + dx * n, z + dz * n) !== room) return n - 1;
    return 9;
  };
  return [x - run(-1, 0), x + 1 + run(1, 0), z - run(0, -1), z + 1 + run(0, 1)];
}

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
}

// ───────────────────────────────────────── shaders ─────────────────────────────────────────

const STEAM_VERT = /* glsl */ `
attribute vec4 aPuff; // x, y, z, size
attribute vec2 aSeed; // phase, strength
attribute vec4 aLimit; // min x, max x, min z, max z
uniform float uTime;
varying vec2 vUv;
varying float vA;
varying vec2 vAt;
varying vec4 vLimit;
void main() {
  vUv = uv * 2.0 - 1.0;
  float t = uTime * 0.25 + aSeed.x * 6.2832;
  vec3 at = aPuff.xyz + vec3(sin(t) * 0.12, sin(t * 0.7 + 1.3) * 0.14, cos(t * 0.9) * 0.12);
  vA = aSeed.y;
  vLimit = aLimit;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  at += (right * position.x + up * position.y) * aPuff.w;
  vAt = at.xz;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`;
const STEAM_FRAG = /* glsl */ `
uniform float uLevel;
uniform vec3 uLight;
varying vec2 vUv;
varying float vA;
varying vec2 vAt;
varying vec4 vLimit;
void main() {
  float r = dot(vUv, vUv);
  if (r >= 1.0) discard;
  vec4 room = vec4(vAt.x - vLimit.x, vLimit.y - vAt.x, vAt.y - vLimit.z, vLimit.w - vAt.y);
  float inside = smoothstep(0.0, 0.2, min(min(room.x, room.y), min(room.z, room.w)));
  float a = (1.0 - r) * (1.0 - r) * vA * uLevel * inside;
  gl_FragColor = vec4(uLight, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Round and turned to the camera, so it looks the same from the side, from above and through the glass. */
const BLUR_VERT = /* glsl */ `
attribute vec4 aBlob; // x, y, z, size
uniform float uTime;
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  float up = aBlob.y;
  vec3 at = aBlob.xyz + vec3(sin(uTime * 1.7 + up) * 0.03, sin(uTime * 2.6 + up * 3.0) * 0.015, 0.0) * up;
  vec4 mv = modelViewMatrix * vec4(at, 1.0);
  mv.xy += position.xy * aBlob.w;
  gl_Position = projectionMatrix * mv;
}`;
/** One flat, dark colour with soft edges: a shadow on the curtain, with no detail in it to make out. */
const BLUR_FRAG = /* glsl */ `
uniform vec3 uTint;
uniform vec3 uLight;
varying vec2 vUv;
void main() {
  float a = max(0.0, 1.0 - dot(vUv, vUv));
  gl_FragColor = vec4(uTint * uLight * 0.12, a * 0.8);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The blur's blobs (stall space, metres): head, shoulders, middle, legs. Kept inside the stall. */
const BLOBS: readonly (readonly [number, number, number, number])[] = [
  [0, 1.52, 0, 0.42],
  [0, 1.16, 0, 0.62],
  [0, 0.86, 0, 0.58],
  [0, 0.54, 0, 0.5],
  [0, 0.3, 0, 0.42],
];

function blurGeometry(): THREE.InstancedBufferGeometry {
  const quad = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.getAttribute('position'));
  g.setAttribute('uv', quad.getAttribute('uv'));
  g.setAttribute('aBlob', new THREE.InstancedBufferAttribute(new Float32Array(BLOBS.flat()), 4));
  g.instanceCount = BLOBS.length;
  return g;
}

/** A pleated sheet from x = 0 to x = -1 (scaled to the closed width), hanging from y = 0 down to -1.75. */
function curtainGeometry(): THREE.BufferGeometry {
  const n = 48;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const pleat = Math.sin(u * Math.PI * 14) * 0.022;
    pos.push(-u, 0, pleat * 0.6, -u, -1.75, pleat * 1.3);
    if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A garment hung over the rail: up the inside, over the top, down the outside. */
function garmentGeometry(): THREE.BufferGeometry {
  const line: [number, number][] = [[-0.03, -0.2], [-0.03, 0.01], [-0.015, 0.03], [0.015, 0.03], [0.035, 0.01], [0.04, -0.34]];
  const pos: number[] = [];
  const idx: number[] = [];
  line.forEach(([z, y], i) => {
    const w = i === line.length - 1 ? 0.15 : 0.12;
    pos.push(-w, y, z, w, y - (i === line.length - 1 ? 0.03 : 0), z);
    if (i < line.length - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

interface Live {
  state: ShowerState;
  agentId: string | null;
  group: THREE.Group;
  front: THREE.Mesh;
  side: THREE.Mesh;
  figure: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  clothes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[];
  steam: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> | null;
  steamKey: string;
  seen: boolean;
}

export interface ShowerWorld {
  tick: number;
  agents: Readonly<Record<string, AgentState>>;
  objects: Readonly<Record<string, ObjectState>>;
  lot: { version: number };
}

const color = (v: unknown, fallback: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback);

export class ShowerLayer {
  readonly group = new THREE.Group();
  /** Agents whose body must not be drawn right now (AgentLayer.setConcealed). */
  readonly concealed = new Set<string>();
  private readonly live = new Map<string, Live>();
  private readonly uTime = { value: 0 };
  private readonly uLight = { value: new THREE.Color(1, 1, 1) };
  private readonly tf = createPlacementTransform();
  private curtainGeo: THREE.BufferGeometry | null = null;
  private garmentGeo: THREE.BufferGeometry | null = null;
  private quad: THREE.PlaneGeometry | null = null;
  private blurGeo: THREE.InstancedBufferGeometry | null = null;
  private curtainMat: THREE.MeshStandardMaterial | null = null;
  private lastMinute = NaN;
  private lastTime = NaN;
  /**
   * Contact shading is on: the steam writes its cover into the frame's alpha. Only then, because without that pass the
   * frame goes straight to the canvas, whose alpha must stay 1 or the page behind it shines through.
   */
  coverInAlpha = false;
  /** Where another region's contents are drawn (visits to other houses); null = home only. */
  regionFrames: ContentFrameLookup | null = null;
  /** The zombie whose eyes the camera is in: its own blur would sit on the lens, so it is left out. */
  insideId: string | null = null;
  private readonly at = { x: 0, z: 0 };

  constructor() {
    this.group.name = 'showers';
  }

  /** Curtain and steam of one shower object (diagnostics and tests); null when it is idle and clear. */
  stateOf(objectId: string): ShowerState | null {
    const l = this.live.get(objectId);
    return l ? { ...l.state } : null;
  }

  /**
   * `minute`: game time in minutes, part-ticks included. `puffScale`: the quality level's particle scale. `light`: how
   * bright the steam is (1 day, lower at night).
   * `timeSec` moves the steam and the blur; NaN holds them still (Reduce motion).
   */
  sync(world: ShowerWorld | null, minute: number, timeSec: number, puffScale: number, light: number, roomAt: ((x: number, z: number) => number) | null): void {
    this.concealed.clear();
    if (!world) {
      this.clear();
      return;
    }
    this.uLight.value.setScalar(Number.isFinite(light) ? Math.min(1, Math.max(0.1, light)) : 1);
    if (minute < this.lastMinute) this.clear(); // the clock ran backwards: another save
    const fresh = !Number.isFinite(this.lastMinute);
    const passed = fresh ? 0 : minute - this.lastMinute;
    this.lastMinute = minute;
    // drift only while the game itself moves on
    const drift = timeSec - this.lastTime;
    this.lastTime = timeSec;
    if (passed > 0 && drift > 0) this.uTime.value += Math.min(drift, 0.25);
    for (const l of this.live.values()) l.seen = false;
    for (const id in world.agents) {
      const a = world.agents[id];
      if (a?.anim !== 'shower' || a.presence !== 'onLot') continue;
      const target = a.active?.stageTarget;
      const o = target?.kind === 'object' ? world.objects[target.id] : undefined;
      if (!o || o.placement?.kind !== 'floor') continue;
      let l = this.live.get(o.id);
      if (!l) {
        l = this.create();
        // a world opened in the middle of a shower starts with the curtain already closed
        if (fresh) l.state = { curtain: 1, steam: 1 };
        this.live.set(o.id, l);
      }
      l.seen = true;
      l.agentId = id;
      this.dress(l, a);
    }
    for (const [objectId, l] of this.live) {
      const o = world.objects[objectId];
      if (!o || o.placement?.kind !== 'floor') {
        this.drop(objectId, l); // sold, or picked up in buy mode
        continue;
      }
      l.state = stepShower(l.state, l.seen, passed);
      if (!l.seen && l.state.curtain === 0 && l.state.steam === 0) {
        this.drop(objectId, l);
        continue;
      }
      placementTransform(o.placement, { w: 1, d: 1 }, this.tf);
      const place = this.regionFrames && typeof o.regionId === 'string' ? this.regionFrames(o.regionId) : 'home';
      const shown = place !== null;
      if (place && place !== 'home') {
        frameToScene(place, this.tf.x, this.tf.z, this.at);
        l.group.position.set(this.at.x, 0, this.at.z);
        l.group.rotation.set(0, this.tf.yaw + place.yaw, 0);
      } else {
        l.group.position.set(this.tf.x, 0, this.tf.z);
        l.group.rotation.set(0, this.tf.yaw, 0);
      }
      l.group.visible = shown;
      const closed = Math.max(0.16, l.state.curtain);
      l.front.visible = l.side.visible = l.state.curtain > 0;
      l.front.scale.x = l.side.scale.x = closed * RAIL * 2;
      const hidden = l.seen && l.state.curtain >= CONCEAL_AT;
      l.figure.visible = hidden && l.agentId !== this.insideId;
      for (const c of l.clothes) c.visible = hidden;
      if (hidden && l.agentId) this.concealed.add(l.agentId);
      // rooms are only known on the home lot; elsewhere the steam stays around the stall
      this.syncSteam(l, shown, world.lot.version, puffScale, place === 'home' ? roomAt : null);
    }
  }

  private dress(l: Live, a: AgentState): void {
    const app = a.appearance;
    const tone = SKIN_TONES[Number.isInteger(app?.skinTone) ? Math.max(0, app.skinTone) % SKIN_TONES.length : 0] as unknown;
    (l.figure.material.uniforms.uTint.value as THREE.Color).set(color(tone, '#8fa07c'));
    l.clothes[0].material.color.set(color(app?.topColor, '#6b5f7a'));
    l.clothes[1].material.color.set(color(app?.bottomColor, '#4b4f58'));
  }

  private syncSteam(l: Live, shown: boolean, lotVersion: number, puffScale: number, roomAt: ((x: number, z: number) => number) | null): void {
    if (l.state.steam <= 0 || !shown) {
      if (l.steam) l.steam.visible = false;
      return;
    }
    const { x, z } = l.group.position;
    const key = `${lotVersion}|${x}|${z}|${puffScale}|${this.coverInAlpha}`;
    if (key !== l.steamKey) {
      l.steamKey = key;
      this.dropSteam(l);
      const at = roomAt ?? (() => 0);
      const tiles = steamTiles(x, z, at);
      const scale = Number.isFinite(puffScale) ? Math.max(0.75, puffScale) : 1;
      const n = Math.min(Math.round(PUFFS_MAX * scale), Math.round(tiles.length * PUFFS_PER_TILE * scale));
      const puffs = new Float32Array(n * 4);
      const seeds = new Float32Array(n * 2);
      const limits = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const t = tiles[i % tiles.length];
        limits.set(steamLimits(t.x, t.z, at), i * 4);
        puffs[i * 4] = t.x + 0.2 + hash(i) * 0.6;
        puffs[i * 4 + 1] = 0.35 + hash(i + 0.37) * 1.7;
        puffs[i * 4 + 2] = t.z + 0.2 + hash(i + 0.71) * 0.6;
        puffs[i * 4 + 3] = 1.1 + hash(i + 0.13) * 0.6;
        seeds[i * 2] = hash(i + 0.53);
        // fewer puffs on the lower quality levels are each a little thicker, so the room is as hard to see into
        seeds[i * 2 + 1] = Math.min(0.9, 0.62 / Math.sqrt(scale)) * (1 - 0.45 * Math.min(1, t.d / STEAM_REACH));
      }
      const quad = (this.quad ??= new THREE.PlaneGeometry(1, 1));
      const g = new THREE.InstancedBufferGeometry();
      g.index = quad.index;
      g.setAttribute('position', quad.getAttribute('position'));
      g.setAttribute('uv', quad.getAttribute('uv'));
      g.setAttribute('aPuff', new THREE.InstancedBufferAttribute(puffs, 4));
      g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 2));
      g.setAttribute('aLimit', new THREE.InstancedBufferAttribute(limits, 4));
      g.instanceCount = n;
      const m = new THREE.ShaderMaterial({ name: 'shower-steam', vertexShader: STEAM_VERT, fragmentShader: STEAM_FRAG, uniforms: { uTime: this.uTime, uLight: this.uLight, uLevel: { value: 0 } }, transparent: true, depthWrite: false });
      if (this.coverInAlpha) {
        // colour blends as usual; the frame's alpha drops by what the steam covers (read by the contact shading)
        m.blending = THREE.CustomBlending;
        m.blendSrc = THREE.SrcAlphaFactor;
        m.blendDst = THREE.OneMinusSrcAlphaFactor;
        m.blendSrcAlpha = THREE.ZeroFactor;
        m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
      }
      const mesh = new THREE.Mesh(g, m);
      mesh.name = 'shower-steam';
      mesh.frustumCulled = false;
      mesh.renderOrder = 19;
      mesh.raycast = () => {};
      l.steam = mesh;
      this.group.add(mesh);
    }
    if (!l.steam) return;
    l.steam.visible = true;
    const s = l.state.steam;
    l.steam.material.uniforms.uLevel.value = s * s * (3 - 2 * s);
  }

  private create(): Live {
    const group = new THREE.Group();
    group.name = 'shower';
    const curtainGeo = (this.curtainGeo ??= curtainGeometry());
    const garmentGeo = (this.garmentGeo ??= garmentGeometry());
    const mat = (this.curtainMat ??= new THREE.MeshStandardMaterial({ name: 'shower-curtain', color: CURTAIN_COLOR, transparent: true, opacity: 0.62, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }));
    const sheet = (yaw: number) => {
      const m = new THREE.Mesh(curtainGeo, mat);
      m.position.set(RAIL, RAIL_Y, RAIL);
      m.rotation.y = yaw;
      m.renderOrder = 18.5; // over the blur, under the steam
      m.castShadow = m.receiveShadow = true;
      m.raycast = () => {};
      group.add(m);
      return m;
    };
    const front = sheet(0); // toward -x along the front
    const side = sheet(-Math.PI / 2); // toward -z along the right side
    const figure = new THREE.Mesh(
      (this.blurGeo ??= blurGeometry()) as THREE.BufferGeometry,
      new THREE.ShaderMaterial({
        name: 'shower-blur',
        vertexShader: BLUR_VERT,
        fragmentShader: BLUR_FRAG,
        uniforms: { uTime: this.uTime, uLight: this.uLight, uTint: { value: new THREE.Color('#8fa07c') } },
        transparent: true,
        depthWrite: false,
      }),
    );
    figure.name = 'shower-blur';
    figure.frustumCulled = false;
    figure.renderOrder = 18;
    figure.raycast = () => {};
    group.add(figure);
    const clothes = [-0.18, 0.14].map((x, i) => {
      const c = new THREE.Mesh(garmentGeo, new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, side: THREE.DoubleSide }));
      c.name = 'shower-clothes';
      c.position.set(x, RAIL_Y + 0.01, RAIL);
      c.rotation.z = i ? -0.05 : 0.06;
      c.castShadow = true;
      c.raycast = () => {};
      group.add(c);
      return c;
    });
    this.group.add(group);
    return { state: { curtain: 0, steam: 0 }, agentId: null, group, front, side, figure, clothes, steam: null, steamKey: '', seen: false };
  }

  private dropSteam(l: Live): void {
    if (!l.steam) return;
    this.group.remove(l.steam);
    l.steam.geometry.dispose();
    l.steam.material.dispose();
    l.steam = null;
  }

  private drop(id: string, l: Live): void {
    this.dropSteam(l);
    this.group.remove(l.group);
    l.figure.material.dispose();
    for (const c of l.clothes) c.material.dispose();
    this.live.delete(id);
  }

  /** Another world: nothing carries over. */
  clear(): void {
    for (const [id, l] of this.live) this.drop(id, l);
    this.concealed.clear();
    this.lastMinute = NaN;
    this.lastTime = NaN;
  }

  dispose(): void {
    this.clear();
    this.curtainGeo?.dispose();
    this.garmentGeo?.dispose();
    this.quad?.dispose();
    this.blurGeo?.dispose();
    this.curtainMat?.dispose();
    this.curtainGeo = this.garmentGeo = this.curtainMat = null;
    this.quad = this.blurGeo = null;
    this.group.removeFromParent();
  }
}
