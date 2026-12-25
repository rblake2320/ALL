/**
 * The Boneyard Ring: Arcade Fight's one arena. A plank ring with bone posts in a moonlit graveyard, built from simple
 * shapes and the game's own scenery models, no picture files (docs/ART_DIRECTION.md).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/math';
import type { ModelLibrary } from '../contracts';
import { glowPicture, mistPicture, plankPictures, skyPicture } from './surfaces';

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

/** A bare, twisted tree: tapered limbs that fork and thin out. */
function deadTree(seed: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const grow = (at: THREE.Vector3, dir: THREE.Vector3, len: number, thick: number, left: number): void => {
    const g = new THREE.CylinderGeometry(thick * 0.66, thick, len * 1.06, left > 2 ? 7 : 4, 1, true).translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
    g.translate(at.x, at.y, at.z);
    parts.push(g);
    if (left === 0) return;
    const tip = at.clone().addScaledVector(dir, len);
    const forks = left > 3 ? 1 : r() < 0.35 ? 3 : 2;
    for (let i = 0; i < forks; i++) {
      const bend = new THREE.Vector3(r() - 0.5, (r() - 0.35) * 0.5, r() - 0.5).multiplyScalar(forks === 1 ? 0.5 : 1.5);
      grow(tip, dir.clone().add(bend).normalize(), len * (0.72 + r() * 0.2), thick * (forks === 1 ? 0.8 : 0.6), left - 1);
    }
  };
  grow(new THREE.Vector3(), new THREE.Vector3(0.06, 1, 0).normalize(), 1.1, 0.24, 6);
  const out = mergeGeometries(parts);
  for (const g of parts) g.dispose();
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
  const night = skyPicture(detail ? 1024 : 512, 0.79, 0.572);
  own.push(night);
  mesh(new THREE.SphereGeometry(60, 32, 24), new THREE.MeshBasicMaterial({ map: night, side: THREE.BackSide, fog: false, depthWrite: false }), false, false).renderOrder = -2;

  // ── ground ──
  const ground = mesh(new THREE.CircleGeometry(40, 48), new THREE.MeshStandardMaterial({ color: '#232a22', roughness: 1 }), false, true);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -RING_HEIGHT;

  // ── ring floor: planks of slightly different wood, one mesh ──
  const planks: THREE.BufferGeometry[] = [];
  const wood = new THREE.Color();
  const COUNT = 34;
  const w = (HALF_W * 2) / COUNT;
  for (let i = 0; i < COUNT; i++) {
    const g = new THREE.BoxGeometry(w - 0.025, 0.1, FRONT - BACK);
    g.translate(-HALF_W + w * (i + 0.5), -0.05 - r() * 0.008, (FRONT + BACK) / 2);
    planks.push(coloured(g, wood.set('#ffffff')));
  }
  const skirt = new THREE.BoxGeometry(HALF_W * 2 + 0.1, RING_HEIGHT - 0.08, FRONT - BACK - 0.06);
  skirt.translate(0, -0.1 - (RING_HEIGHT - 0.08) / 2 + 0.02, (FRONT + BACK) / 2);
  planks.push(coloured(skirt, wood.set('#2c2226')));
  // stitched hem along the front edge
  for (let i = 0; i < 26; i++) {
    const g = new THREE.BoxGeometry(0.16, 0.035, 0.02);
    g.translate(-HALF_W + 0.25 + i * 0.342, -0.24, FRONT + 0.005);
    planks.push(coloured(g, wood.set('#8a7a58')));
  }
  const boards = mergeGeometries(planks);
  const at = boards.getAttribute('position');
  const uv = new Float32Array(at.count * 2);
  for (let i = 0; i < at.count; i++) uv.set([at.getX(i) / (HALF_W * 2) + 0.5, (at.getZ(i) - BACK) / (FRONT - BACK) + at.getY(i) * 0.2], i * 2);
  boards.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const worn = plankPictures(COUNT, detail ? 1024 : 512, detail ? 512 : 256);
  own.push(worn.map, worn.rough, worn.bump);
  mesh(boards, new THREE.MeshStandardMaterial({ vertexColors: true, map: worn.map, roughnessMap: worn.rough, bumpMap: worn.bump, bumpScale: 2.2 }), false, true);
  for (const g of planks) g.dispose();

  // ── bone posts and ropes (none in front: the view stays clear) ──
  const bone = new THREE.MeshStandardMaterial({ color: '#a89c80', roughness: 0.75 });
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
    ropes.push(coloured(new THREE.TubeGeometry(curve, 24, 0.03, 8), wood.set(color)));
  };
  [[0.45, '#4d4230'], [0.82, '#3d1010'], [1.2, '#4d4230']].forEach(([y, col]) => {
    rope(corners[0], corners[1], y as number, col as string);
    rope(corners[0], corners[2], y as number, col as string);
    rope(corners[1], corners[3], y as number, col as string);
  });
  mesh(mergeGeometries(ropes), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), true, false);
  for (const g of ropes) g.dispose();

  // ── lantern garland above the back rope ──
  const bulbs = detail ? 13 : 7;
  const bulbG = new THREE.SphereGeometry(0.034, 10, 8);
  const bulbM = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  const garland = new THREE.InstancedMesh(bulbG, bulbM, bulbs);
  const colors = ['#ffb45e', '#ffc27a', '#ff9f4a'].map((h) => new THREE.Color(h).multiplyScalar(3.2));
  const wire: THREE.Vector3[] = [];
  for (let i = 0; i < bulbs; i++) {
    const u = i / (bulbs - 1);
    const at = new THREE.Vector3(-HALF_W + u * HALF_W * 2, 2.52 - Math.abs(Math.sin(u * Math.PI * 3)) * 0.26, BACK - 0.5);
    wire.push(at);
    garland.setMatrixAt(i, new THREE.Matrix4().makeTranslation(at.x, at.y - 0.09, at.z));
    garland.setColorAt(i, colors[i % colors.length]);
  }
  group.add(garland);
  const haloT = glowPicture();
  const haloG = new THREE.PlaneGeometry(0.62, 0.62);
  const haloM = new THREE.MeshBasicMaterial({ map: haloT, color: '#ff9d45', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const halos = new THREE.InstancedMesh(haloG, haloM, bulbs);
  halos.instanceMatrix.copy(garland.instanceMatrix);
  halos.renderOrder = 4;
  group.add(halos);
  own.push(halos, haloG, haloM, haloT);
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

  // ── two lamps over the ring, with the beams they throw into the mist ──
  const beamG = new THREE.CylinderGeometry(0.12, 1.9, 6, 32, 1, true).translate(0, -3, 0);
  const beamM = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying float vY; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-p.xyz); vY = -position.y / 6.0; gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying vec3 vN; varying vec3 vV; varying float vY; void main() { float side = pow(abs(dot(normalize(vN), normalize(vV))), 2.2); float k = side * pow(1.0 - vY, 1.7) * smoothstep(0.0, 0.05, vY) * 0.085; gl_FragColor = vec4(vec3(1.0, 0.82, 0.58) * k, 1.0); }',
  });
  own.push(beamG, beamM);
  for (const [x, lean] of [[-2.7, 0.2], [2.7, -0.2]]) {
    const beam = new THREE.Mesh(beamG, beamM);
    beam.position.set(x, 5.2, BACK - 0.9);
    beam.rotation.z = lean;
    beam.renderOrder = 3;
    group.add(beam);
  }
  // ── the dark beyond the lamps: one see-through sheet behind the ropes, so the crowd and the yard stay in shadow and the
  // fighters are the brightest thing on screen (nothing in front of it is touched) ──
  const veilG = new THREE.PlaneGeometry(44, 12, 1, 4);
  const veilP = veilG.getAttribute('position');
  const veilC = new Float32Array(veilP.count * 4);
  for (let i = 0; i < veilP.count; i++) veilC.set([0.012, 0.017, 0.032, veilP.getY(i) > 2 ? 0.12 : veilP.getY(i) > -1 ? 0.42 : 0.66], i * 4);
  veilG.setAttribute('color', new THREE.BufferAttribute(veilC, 4));
  const veil = mesh(veilG, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false }), false, false);
  veil.position.set(0, 3.4, BACK - 0.3);
  veil.renderOrder = 2;
  // ── mist between the graves ──
  const mistT = mistPicture();
  const mistG = new THREE.PlaneGeometry(1, 1);
  own.push(mistT, mistG);
  const mist = [[-3, -4.6, 15, 2.2, 0.3], [4, -7.4, 21, 3.2, 0.36], [-2, -11, 32, 5, 0.42]].slice(0, detail ? 3 : 2).map(([x, z, w, h, a], i) => {
    const m = new THREE.MeshBasicMaterial({ map: mistT, color: '#7f8ca6', transparent: true, opacity: a, depthWrite: false, fog: false });
    const o = new THREE.Mesh(mistG, m);
    o.position.set(x, -RING_HEIGHT + h * 0.42, z);
    o.scale.set(w, h, 1);
    group.add(o);
    own.push(m);
    return { o, x, pace: 0.05 + i * 0.03 };
  });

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
  const bark = new THREE.MeshStandardMaterial({ color: '#1d1a1c', roughness: 1 });
  own.push(bark);
  for (const [seed, x, z, size] of [[7, -5.6, -9, 1.15], [21, 7.4, -10.5, 1.4], [40, 1.2, -16, 1.5]].slice(0, detail ? 3 : 2)) {
    const g = deadTree(seed);
    own.push(g);
    const o = new THREE.Mesh(g, bark);
    o.position.set(x, -RING_HEIGHT, z);
    o.scale.setScalar(size);
    group.add(o);
  }
  put('env_streetlamp', -6.3, -3.2, 0, 0.95);
  put('env_streetlamp', 6.3, -3.2, Math.PI, 0.95);
  put('env_hearse', 8.6, -5.4, -0.6, 1);
  if (detail) {
    for (let i = 0; i < 24; i++) put('env_fence', -12 + i, -11.5, 0, 1.15);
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
      for (const m of mist) m.o.position.x = m.x + Math.sin(time * m.pace) * 1.4;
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
