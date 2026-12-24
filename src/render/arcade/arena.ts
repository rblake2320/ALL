/**
 * The Boneyard Ring: Arcade Fight's one arena. A plank ring with bone posts in a moonlit graveyard, built from simple
 * shapes and the game's own scenery models, no picture files (docs/ART_DIRECTION.md).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/math';
import type { ModelLibrary } from '../contracts';

/** Half the ring's width (the fighters' wall is at 3.6 m, src/arcade/moves.ts) and its depth. */
const HALF_W = 4.5;
const BACK = -1.75;
const FRONT = 1.45;
export const RING_HEIGHT = 0.55;

export interface Arena {
  /** Origin at the middle of the ring floor. */
  group: THREE.Group;
  /** Places for the crowd, on the ground behind the ring. */
  seats: readonly { x: number; z: number }[];
  update(time: number): void;
  dispose(): void;
}

function coloured(g: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) color.toArray(c, i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(c, 3));
  out.deleteAttribute('uv');
  if (out !== g) g.dispose();
  return out;
}

export function createArena(models: ModelLibrary | null, detail: boolean): Arena {
  const group = new THREE.Group();
  const own: { dispose(): void }[] = [];
  const placed: THREE.Object3D[] = [];
  const r = mulberry32(1313);
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cast: boolean, receive: boolean): THREE.Mesh => {
    const o = new THREE.Mesh(g, m);
    o.castShadow = cast;
    o.receiveShadow = receive;
    group.add(o);
    own.push(g, m);
    return o;
  };

  // ── sky ──
  const sky = new THREE.SphereGeometry(60, 32, 16);
  const top = new THREE.Color('#120d2b');
  const low = new THREE.Color('#6d4a86');
  const pos = sky.getAttribute('position');
  const skyC = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) c.copy(low).lerp(top, Math.min(1, Math.max(0, pos.getY(i) / 26))).toArray(skyC, i * 3);
  sky.setAttribute('color', new THREE.BufferAttribute(skyC, 3));
  mesh(sky, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }), false, false).renderOrder = -2;
  const moon = mesh(new THREE.CircleGeometry(2.3, 40), new THREE.MeshBasicMaterial({ color: '#fdf1cf', fog: false }), false, false);
  moon.position.set(-4.2, 7.4, -34);
  const halo = mesh(new THREE.RingGeometry(2.3, 4.2, 40, 1), new THREE.MeshBasicMaterial({ color: '#cdb6e8', transparent: true, opacity: 0.13, fog: false, depthWrite: false }), false, false);
  halo.position.copy(moon.position);

  // ── ground ──
  const ground = mesh(new THREE.CircleGeometry(40, 48), new THREE.MeshStandardMaterial({ color: '#39483a', roughness: 1 }), false, true);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -RING_HEIGHT;

  // ── ring floor: planks of slightly different wood, one mesh ──
  const planks: THREE.BufferGeometry[] = [];
  const wood = new THREE.Color();
  const COUNT = 23;
  const w = (HALF_W * 2) / COUNT;
  for (let i = 0; i < COUNT; i++) {
    const g = new THREE.BoxGeometry(w - 0.025, 0.1, FRONT - BACK);
    g.translate(-HALF_W + w * (i + 0.5), -0.05 - r() * 0.008, (FRONT + BACK) / 2);
    planks.push(coloured(g, wood.set('#8a5f43').offsetHSL((r() - 0.5) * 0.02, 0, (r() - 0.5) * 0.09)));
  }
  const skirt = new THREE.BoxGeometry(HALF_W * 2 + 0.1, RING_HEIGHT - 0.08, FRONT - BACK - 0.06);
  skirt.translate(0, -0.1 - (RING_HEIGHT - 0.08) / 2 + 0.02, (FRONT + BACK) / 2);
  planks.push(coloured(skirt, wood.set('#4b2f57')));
  // stitched hem along the front edge
  for (let i = 0; i < 26; i++) {
    const g = new THREE.BoxGeometry(0.16, 0.035, 0.02);
    g.translate(-HALF_W + 0.25 + i * 0.342, -0.24, FRONT + 0.005);
    planks.push(coloured(g, wood.set('#d9c48f')));
  }
  mesh(mergeGeometries(planks), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 }), false, true);
  for (const g of planks) g.dispose();
  // the painted centre mark
  const mark = mesh(new THREE.RingGeometry(0.72, 0.82, 48), new THREE.MeshStandardMaterial({ color: '#e8dcb8', roughness: 0.9, transparent: true, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }), false, true);
  mark.rotation.x = -Math.PI / 2;
  mark.position.y = 0.002;

  // ── bone posts and ropes (none in front: the view stays clear) ──
  const bone = new THREE.MeshStandardMaterial({ color: '#e9dfc6', roughness: 0.7 });
  const shaft = new THREE.CylinderGeometry(0.075, 0.09, 1.35, 10);
  const knob = new THREE.SphereGeometry(0.115, 12, 10);
  const post: THREE.BufferGeometry[] = [shaft.clone().translate(0, 0.68, 0)];
  for (const [x, y] of [[-0.08, 1.38], [0.08, 1.38], [-0.08, 0.04], [0.08, 0.04]]) post.push(knob.clone().translate(x, y, 0));
  const postG = mergeGeometries(post);
  shaft.dispose();
  knob.dispose();
  for (const g of post) g.dispose();
  own.push(postG, bone);
  const corners = [[-HALF_W + 0.1, BACK + 0.1], [HALF_W - 0.1, BACK + 0.1], [-HALF_W + 0.1, FRONT - 0.1], [HALF_W - 0.1, FRONT - 0.1]];
  const posts = new THREE.InstancedMesh(postG, bone, corners.length);
  corners.forEach(([x, z], i) => posts.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, z)));
  posts.castShadow = true;
  group.add(posts);
  own.push(posts);
  const ropes: THREE.BufferGeometry[] = [];
  const rope = (a: number[], b: number[], y: number, color: string): void => {
    const mid = new THREE.Vector3((a[0] + b[0]) / 2, y - 0.06, (a[1] + b[1]) / 2);
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(a[0], y, a[1]), mid, new THREE.Vector3(b[0], y, b[1]));
    ropes.push(coloured(new THREE.TubeGeometry(curve, 16, 0.026, 6), wood.set(color)));
  };
  [[0.45, '#c9b27c'], [0.82, '#a8433f'], [1.2, '#c9b27c']].forEach(([y, col]) => {
    rope(corners[0], corners[1], y as number, col as string);
    rope(corners[0], corners[2], y as number, col as string);
    rope(corners[1], corners[3], y as number, col as string);
  });
  mesh(mergeGeometries(ropes), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), true, false);
  for (const g of ropes) g.dispose();

  // ── lantern garland above the back rope ──
  const bulbs = detail ? 13 : 7;
  const bulbG = new THREE.SphereGeometry(0.085, 10, 8);
  const bulbM = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  const garland = new THREE.InstancedMesh(bulbG, bulbM, bulbs);
  const colors = ['#ffcf70', '#b6ff8a', '#ff9a6b', '#c9a4ff'].map((h) => new THREE.Color(h));
  const wire: THREE.Vector3[] = [];
  for (let i = 0; i < bulbs; i++) {
    const u = i / (bulbs - 1);
    const at = new THREE.Vector3(-HALF_W + u * HALF_W * 2, 2.52 - Math.abs(Math.sin(u * Math.PI * 3)) * 0.26, BACK - 0.5);
    wire.push(at);
    garland.setMatrixAt(i, new THREE.Matrix4().makeTranslation(at.x, at.y - 0.09, at.z));
    garland.setColorAt(i, colors[i % colors.length]);
  }
  group.add(garland);
  own.push(garland, bulbG, bulbM);
  mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(wire), 48, 0.012, 4), new THREE.MeshBasicMaterial({ color: '#2b2033' }), false, false);
  const poleG = new THREE.CylinderGeometry(0.045, 0.06, 3.4, 8);
  const poleM = new THREE.MeshStandardMaterial({ color: '#3a2b40', roughness: 0.8 });
  own.push(poleG, poleM);
  for (const x of [-HALF_W, HALF_W]) {
    const p = new THREE.Mesh(poleG, poleM);
    p.position.set(x, 2.52 - 1.7, BACK - 0.5);
    p.castShadow = true;
    group.add(p);
  }

  // ── graveyard behind: the game's own scenery ──
  const put = (id: string, x: number, z: number, yaw: number, scale = 1): void => {
    if (!models?.has(id)) return;
    try {
      const o = models.create(id);
      o.position.set(x, -RING_HEIGHT, z);
      o.rotation.y = yaw;
      o.scale.setScalar(scale);
      group.add(o);
      placed.push(o);
    } catch {
      /* scenery is optional: the ring stands without it */
    }
  };
  for (let i = 0; i < (detail ? 11 : 6); i++) put('env_gravestones_lite', -10.5 + i * (detail ? 2.1 : 4) + (r() - 0.5) * 0.7, -6.6 - r() * 2.6, (r() - 0.5) * 0.7, 1 + r() * 0.35);
  put('env_tree_a_lite', -9.5, -9, 0.4, 1);
  put('env_tree_b_lite', 9.8, -9.5, 2.1, 1);
  put('env_streetlamp', -6.3, -3.2, 0, 0.95);
  put('env_streetlamp', 6.3, -3.2, Math.PI, 0.95);
  put('env_hearse', 8.6, -5.4, -0.6, 1);
  if (detail) {
    for (let i = 0; i < 24; i++) put('env_fence', -12 + i, -11.5, 0, 1.15);
    put('env_tree_b_lite', 1.5, -15, 1, 1.15);
  }
  put('env_house_a', -14, -22, 0.25, 1.1);
  put('env_house_c', 13, -23, -0.3, 1.1);

  // the first ones fill the front row, so a smaller crowd still looks like one
  const seats = [-3.6, 0.8, -2.1, 3.7, -0.7, 2.2, -4.7, 4.8, -2.9, 1.5, 0, 3].map((x, i) => ({ x, z: BACK - (i < 6 ? 1.15 + (i % 2) * 0.45 : 2.2 + (i % 2) * 0.4) }));
  const flicker = new THREE.Color();
  return {
    group,
    seats,
    update(time) {
      for (let i = 0; i < bulbs; i++) garland.setColorAt(i, flicker.copy(colors[i % colors.length]).multiplyScalar(0.86 + 0.14 * Math.sin(time * 2.1 + i * 1.7)));
      if (garland.instanceColor) garland.instanceColor.needsUpdate = true;
    },
    dispose() {
      for (const o of placed) {
        o.removeFromParent();
        try {
          models?.release?.(o);
        } catch {
          /* the library reports its own problems */
        }
      }
      for (const o of own) o.dispose();
      group.removeFromParent();
    },
  };
}
