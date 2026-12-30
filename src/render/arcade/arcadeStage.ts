/**
 * The picture of an Arcade Fight: its own small WebGL renderer with the arena, the two fighters and the crowd. It only
 * draws what the engine state says (src/arcade/engine.ts); nothing here can change a fight. The screen calls frame()
 * once per displayed frame.
 */
import * as THREE from 'three';
import { RULES } from '../../arcade/moves';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ArcadeFrame, ArcadeStage, CharacterFactory, ModelLibrary, PreviewBodyStatus, ZombieRig } from '../contracts';
import type { ZombieAppearance } from '../../shared/appearance';
import { defaultAppearance, intactLimbs } from '../../shared/appearance';
import type { ThrottledWarn } from '../core/diagnostics';
import type { QualitySettings } from '../core/quality';
import { isPowerSlot, moveOf } from '../../arcade/powers';
import { createArena, RING_HEIGHT } from './arena';
import { ArcadeEffects } from './effects';
import { FightRig } from './fightRig';
import { Gore, impact, woundGeometry, woundMaterial, Wounds } from './gore';
import { ArcadeShow, itemGlow, powerGlow } from './show';
import { Joints } from './motion';
import { fighterPose, hurtKind, mirrorPose, POSE_SIZE, STANCE, strikeOf, type HurtKind, type Pose } from './poses';
import { Trail } from './trails';

const ORIGIN = { x: 0, y: 0 };
const TIP = new THREE.Vector3();
const FOV = 32;
const EXPOSURE = 1.1;
/** Fighters stand turned this far towards the viewer, so faces are seen (radians). */
const OPEN = 0.34;

/** Bodies differ a lot in size but fight with the same reach, so sizes are drawn this much closer together. */
const STATURE = 1.35;
export function sizeFor(stature: number): number {
  if (!Number.isFinite(stature) || stature <= 0.1) return 1;
  return Math.min(1.45, Math.max(0.7, (STATURE / stature) ** 0.6));
}

interface Actor {
  /** Place, turn and size in the ring; the rig itself stays at its own origin. */
  spot: THREE.Group;
  rig: ZombieRig;
  fight: FightRig | null;
  joints: Joints;
  trail: Trail;
  target: Pose;
  /** 1 = fight pose, 0 = the clip underneath (entrance and victory). */
  weight: number;
  yaw: number;
  anim: string;
  face: string;
  hurt: HurtKind;
  flash: number;
  wounds: Wounds | null;
  drip: number;
}

export function createArcadeStage(
  canvas: HTMLCanvasElement,
  deps: { characters: CharacterFactory; models: ModelLibrary | null; warn: ThrottledWarn; quality: QualitySettings; pixelRatio: number; reduceMotion: boolean },
): ArcadeStage {
  const { characters, warn, quality, reduceMotion } = deps;
  let renderer: THREE.WebGLRenderer | null = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: quality.level !== 'low', powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = EXPOSURE;
    renderer.info.autoReset = false;
    renderer.shadowMap.enabled = quality.shadows;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(Math.min(2, Math.max(0.5, Number.isFinite(deps.pixelRatio) ? deps.pixelRatio : 1)));
  } catch (e) {
    warn.warn('arcade-gl', 'arcade WebGL context unavailable', e);
    renderer = null;
  }
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#4a3560', 13, 44);
  const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 120);
  const detail = quality.level === 'high' || quality.level === 'ultra';

  // ── light: warm lanterns in front, green rim, violet night ──
  const key = new THREE.DirectionalLight('#ffd2a0', 3.1);
  key.position.set(-3.2, 6.2, 5.2);
  key.castShadow = quality.shadows;
  key.shadow.mapSize.set(quality.shadowMapSize || 1024, quality.shadowMapSize || 1024);
  Object.assign(key.shadow.camera, { left: -5.4, right: 5.4, top: 4, bottom: -2.5, near: 1, far: 16 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.025;
  const rim = new THREE.DirectionalLight('#9fe870', 2.9);
  rim.position.set(4, 3.4, -5);
  const back = new THREE.DirectionalLight('#a07cff', 3.1);
  back.position.set(-4, 4, -5);
  const fill = new THREE.HemisphereLight('#b9a8e6', '#2a1c2a', 0.72);
  /** Follows whatever power is loose in the ring and lights both fighters in its colour. */
  const powerLight = new THREE.PointLight('#ffffff', 0, 6, 1.6);
  scene.add(key, rim, back, fill, powerLight);
  /** 0..1: how far the ring has gone dark for a super. */
  let dark = 0;
  let env: THREE.WebGLRenderTarget | null = null;
  if (renderer && quality.environment) {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const room = new RoomEnvironment();
      env = pmrem.fromScene(room, 0.04);
      scene.environment = env.texture;
      scene.environmentIntensity = 0.3;
      room.dispose();
      pmrem.dispose();
    } catch (e) {
      warn.warn('arcade-env', 'arcade environment map failed', e);
    }
  }

  const arena = createArena(deps.models, detail);
  scene.add(arena.group);
  const fx = new ArcadeEffects(quality.level === 'low' ? 0.5 : 1);
  scene.add(fx.group);
  const show = new ArcadeShow(quality.level === 'low' ? 0.45 : quality.level === 'medium' ? 0.75 : 1, reduceMotion, detail ? 0.62 : 1);
  scene.add(show.group);
  const gore = new Gore(quality.level === 'low' ? 0.45 : 1, !reduceMotion);
  scene.add(gore.group);
  camera.add(gore.lens);
  scene.add(camera);
  const woundG = woundGeometry();
  const woundM = woundMaterial();
  let bloody = false;
  let extreme = false;
  /** Glow around bright things, on the higher levels only. */
  let composer: EffectComposer | null = null;
  let bloom: UnrealBloomPass | null = null;
  if (renderer && detail) {
    try {
      composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, samples: 4 }));
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass((bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.55, 0.92)));
      composer.addPass(new OutputPass());
    } catch (e) {
      warn.warn('arcade-bloom', 'arcade glow unavailable', e);
      composer = null;
    }
  }

  const crowd: { rig: ZombieRig; jump: number }[] = [];
  let actors: [Actor, Actor] | null = null;
  let wanted: [ZombieAppearance, ZombieAppearance] | null = null;
  let disposed = false;
  let time = 0;
  let shake = 0;
  /** 1 = just now: the camera jumps in and eases back. */
  let punch = 0;
  let width = 1;
  let height = 1;
  const cam = { x: 0, y: 1.25, z: 7, look: 1, ready: false };

  const shadowed = (rig: ZombieRig): void =>
    rig.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.receiveShadow = true;
    });

  const makeActor = (app: ZombieAppearance, side: 0 | 1): Actor => {
    const rig = characters.create(app, intactLimbs());
    shadowed(rig);
    const spot = new THREE.Group();
    spot.add(rig.root);
    scene.add(spot);
    const trail = new Trail(reduceMotion ? 0.25 : 0.55);
    scene.add(trail.mesh);
    return { spot, rig, fight: null, joints: new Joints(STANCE, reduceMotion), trail, target: new Float32Array(POSE_SIZE), weight: 0, yaw: side === 0 ? Math.PI / 2 - OPEN : OPEN - Math.PI / 2, anim: 'idle', face: 'neutral', hurt: 'head', flash: 0, wounds: null, drip: 0 };
  };

  const drop = (): void => {
    for (const a of actors ?? []) {
      try {
        a.trail.mesh.removeFromParent();
        a.trail.dispose();
        a.wounds?.remove();
        a.fight?.restore();
        a.rig.root.removeFromParent();
        a.spot.removeFromParent();
        a.rig.dispose();
      } catch (e) {
        warn.warn('arcade-drop', 'removing a fighter failed', e);
      }
    }
    actors = null;
  };

  const build = (): void => {
    if (disposed || !wanted) return;
    drop();
    try {
      actors = [makeActor(wanted[0], 0), makeActor(wanted[1], 1)];
      if (crowd.length === 0 && quality.level !== 'low') {
        const looks: Partial<ZombieAppearance>[] = [
          { topColor: '#a8433f', hairColor: '#2d2233', height: 0.3 }, { topColor: '#3f7f8c', hairColor: '#7a4a2b', height: 0.7 }, { topColor: '#c98f3a', hairColor: '#443a5a', height: 0.5 },
          { topColor: '#6b8f4a', hairColor: '#8a3d2a', height: 0.8 }, { topColor: '#7a5aa8', hairColor: '#d9c48f', height: 0.4 }, { topColor: '#4a5a8f', hairColor: '#2b2b2b', height: 0.6 },
        ];
        arena.seats.slice(0, detail ? arena.seats.length : 4).forEach((s, i) => {
          const rig = characters.create({ ...defaultAppearance(), ...looks[i % looks.length], skinTone: i % 4 }, intactLimbs());
          rig.setLite?.(true);
          rig.root.traverse((o) => (o.castShadow = false)); // behind the ropes: nobody sees it, and it doubles the work
          rig.root.position.set(s.x, -RING_HEIGHT, s.z);
          rig.root.rotation.y = -s.x * 0.12;
          rig.setAnim(i % 3 === 0 ? 'cheer' : i % 3 === 1 ? 'idle' : 'wave');
          scene.add(rig.root);
          crowd.push({ rig, jump: i });
        });
      }
    } catch (e) {
      warn.warn('arcade-rig', 'making the fighters failed', e);
      actors = null;
    }
  };

  const bodyOf = (a: Actor | undefined): { body?: string; wantedBody?: string } => (a?.rig ?? {}) as unknown as { body?: string; wantedBody?: string };
  const statusOf = (i: 0 | 1): PreviewBodyStatus => {
    if (!actors) return 'loading';
    const h = bodyOf(actors[i]);
    const kind = (actors[i].rig as unknown as { kind?: string }).kind;
    const want = h.wantedBody ?? 'classic';
    if (h.body === want) return kind === 'fallback' ? 'loading' : 'ready';
    const f = characters as unknown as { bodyStatus?: (b: string) => PreviewBodyStatus };
    try {
      const s = typeof f.bodyStatus === 'function' ? f.bodyStatus(want) : 'loading';
      return s === 'ready' ? 'loading' : s; // loaded, on screen from the next frame
    } catch {
      return 'loading';
    }
  };

  /** The skeleton can be replaced while a body loads: find the bones again when the ones in use left the rig. */
  const fightOf = (a: Actor): FightRig | null => {
    let n: THREE.Object3D | null = a.fight?.joint('pelvis') ?? null;
    while (n && n !== a.rig.root) n = n.parent;
    if (!n) {
      a.spot.scale.setScalar(1);
      a.spot.updateWorldMatrix(true, true);
      a.fight = FightRig.on(a.rig.root);
      a.spot.scale.setScalar(a.fight ? sizeFor(a.fight.stature) : 1);
      a.wounds?.remove();
      a.wounds = null;
    }
    return a.fight;
  };

  const animate = (a: Actor, f: ArcadeFrame, i: 0 | 1, dt: number): void => {
    const s = f.state;
    const me = s.fighters[i];
    const winning = me.act === 'win' || (s.phase === 'matchEnd' && s.winner === i);
    const entering = s.phase === 'intro' && s.phaseT < 46;
    const anim = winning ? 'cheer' : entering ? 'angry' : 'idle';
    if (anim !== a.anim) a.rig.setAnim((a.anim = anim) as 'idle');
    const face = winning ? 'happy' : me.act === 'ko' || me.act === 'down' ? 'sleepy' : me.act === 'hitstun' || me.act === 'thrown' ? 'shocked' : entering || me.act === 'attack' ? 'angry' : 'focused';
    if (face !== a.face) a.rig.setExpression((a.face = face) as 'neutral');

    const x = (f.before[i].x + (me.x - f.before[i].x) * f.alpha) / 1000;
    const y = (f.before[i].y + (me.y - f.before[i].y) * f.alpha) / 1000;
    const hold = s.hitstop > 0 && (me.act === 'hitstun' || me.act === 'blockstun') && !reduceMotion ? Math.sin(time * 95) * 0.022 : 0;
    a.spot.position.set(x + hold, y, 0);
    const wantYaw = winning ? me.facing * 0.35 : me.facing * (Math.PI / 2 - OPEN);
    a.yaw += (wantYaw - a.yaw) * (1 - Math.exp(-dt * (winning ? 5 : 15)));
    a.spot.rotation.y = a.yaw;

    a.fight?.restore();
    a.rig.update(dt);
    const layer = fightOf(a);
    if (!layer) return;
    const { blend } = fighterPose(me, { time, hurt: a.hurt, life: reduceMotion ? 0.3 : 1 }, a.target);
    if (me.facing === -1) mirrorPose(a.target);
    a.joints.update(a.target, blend, dt);
    a.weight += ((winning || entering ? 0 : 1) - a.weight) * (1 - Math.exp(-dt * 9));
    if (a.weight > 0.995) a.weight = 1;
    layer.apply(a.joints.at, a.weight);
    // the arc of the blow, from the last of the wind-up until it is spent
    let tip: THREE.Object3D | null = null;
    if (me.act === 'attack' && me.move !== null) {
      const m = moveOf(me.power, me.move, me.signature);
      const limb = strikeOf(me, me.move).limb;
      if (limb !== 'none' && me.t >= m.startup - 4 && me.t <= m.startup + m.active + 4) {
        const left = (limb === 'handL') === (me.facing === 1);
        tip = layer.joint(`${limb === 'footR' ? 'foot' : 'hand'}_${left ? 'L' : 'R'}`);
      }
    }
    a.trail.update(tip ? tip.getWorldPosition(TIP) : null, me.move !== null && isPowerSlot(me.move) ? powerGlow(me.power) : '#ffd9a0', me.move === 'jab' ? 0.06 : 0.11, dt);
    if (bloody) {
      a.wounds ??= new Wounds(a.rig.root, (n) => layer.joint(n), layer.armLength, woundG, woundM);
      const share = me.health / me.maxHealth;
      a.wounds.set(extreme ? share - 0.3 : share);
      a.drip -= dt;
      if (share < (extreme ? 0.8 : 0.45) && share > 0 && a.drip <= 0) {
        a.drip = (0.12 + share * 0.8) * (extreme ? 0.5 : 1);
        gore.drip(x, y + 0.8);
      }
    }
    if (me.act === 'attack' && me.move !== null && isPowerSlot(me.move) && me.t < 20) {
      a.rig.setHighlight('selected');
      fx.charge(x, y + 0.9, powerGlow(me.power));
    } else {
      a.flash = Math.max(0, a.flash - dt);
      a.rig.setHighlight(a.flash > 0 ? 'hover' : 'none');
    }
  };

  const consume = (f: ArcadeFrame): void => {
    for (const e of f.events) {
      switch (e.type) {
        case 'hit': {
          const blow = impact(e.move === 'super' ? 'super' : e.heavy ? 'heavy' : 'light', e.combo, extreme);
          const foe = actors?.[e.side === 0 ? 1 : 0];
          if (foe) {
            foe.hurt = hurtKind(e.move);
            foe.flash = 0.1;
            foe.joints.jolt(foe.hurt, f.state.fighters[e.side === 0 ? 1 : 0].facing, blow.jolt);
          }
          const dir = f.state.fighters[e.side].x <= f.state.fighters[e.side === 0 ? 1 : 0].x ? 1 : -1;
          fx.hit(e.x / 1000, e.y / 1000, dir, e.heavy, bloody);
          if (isPowerSlot(e.move)) fx.burst(e.x / 1000, e.y / 1000, powerGlow(f.state.fighters[e.side].power), e.move === 'super');
          if (bloody) {
            gore.spray(e.x / 1000, e.y / 1000, dir, blow.spray);
            gore.splash(blow.lens);
          }
          shake = Math.max(shake, blow.shake);
          punch = Math.max(punch, blow.punch);
          if (extreme) fx.dust(e.x / 1000, e.heavy);
          break;
        }
        case 'power':
          if (e.move === 'super') {
            punch = 1;
            shake = Math.max(shake, 0.08);
          }
          break;
        case 'rally':
          fx.burst(e.x / 1000, 1, powerGlow(f.state.fighters[e.side].power), true);
          shake = Math.max(shake, 0.06);
          break;
        case 'clash':
          fx.guard(e.x / 1000, e.y / 1000);
          fx.hit(e.x / 1000, e.y / 1000, 0, false);
          break;
        case 'pickup':
          fx.burst(e.x / 1000, 0.8, itemGlow(e.kind), false);
          break;
        case 'throw':
          fx.dust(e.x / 1000, false);
          break;
        case 'block':
          actors?.[e.side === 0 ? 1 : 0].joints.shove(0.4);
          fx.guard(e.x / 1000, e.y / 1000);
          break;
        case 'throwBreak':
          fx.guard(e.x / 1000, e.y / 1000);
          break;
        case 'fall':
          actors?.[e.side].joints.thud();
          fx.dust(e.x / 1000, true);
          if (bloody && f.state.fighters[e.side].health < f.state.fighters[e.side].maxHealth * 0.6) gore.pool(e.x / 1000, f.state.fighters[e.side].health <= 0 ? (extreme ? 0.95 : 0.62) : extreme ? 0.45 : 0.28);
          shake = Math.max(shake, 0.06);
          break;
        case 'land':
          actors?.[e.side].joints.land(1);
          fx.dust(e.x / 1000, false);
          break;
        case 'jump':
          fx.dust(e.x / 1000, false);
          break;
        case 'roundEnd':
          for (const c of crowd) c.rig.setAnim('cheer');
          show.celebrate(4);
          if (e.ending === 'ko') {
            show.fire(2.2);
            f.state.fighters.forEach((d) => {
              if (bloody && d.health <= 0) gore.burst(d.x / 1000, d.y / 1000 + 1);
            });
          }
          break;
        case 'roundStart':
          show.fire(1.2);
          if (e.round === 1) gore.clear();
          crowd.forEach((c, i) => c.rig.setAnim(i % 3 === 0 ? 'cheer' : i % 3 === 1 ? 'idle' : 'wave'));
          break;
        default:
          break;
      }
    }
  };

  const aim = (f: ArcadeFrame, dt: number): void => {
    const [a, b] = f.state.fighters;
    const ax = a.x / 1000;
    const bx = b.x / 1000;
    const aspect = Math.max(0.3, width / height);
    const tan = Math.tan((FOV * Math.PI) / 360);
    // wide enough for both fighters and a step of room, tall enough for the tallest body under the health bars
    const need = Math.abs(ax - bx) + 2.5;
    // where a jump is going, not where it is: the picture is there before the head is
    const peak = (q: typeof a): number => (q.y + (q.vy > 0 ? (q.vy * q.vy) / (2 * RULES.gravity) : 0)) / 1000;
    const high = Math.max(2.75, Math.max(peak(a), peak(b)) + 2.45);
    let dist = Math.max(need / (2 * tan * aspect), high / (2 * tan));
    let x = (ax + bx) / 2;
    const ko = f.state.phase === 'roundEnd' && f.state.ending === 'ko' && f.state.phaseT < 90;
    if (ko && !reduceMotion) dist *= 0.86;
    if (f.state.phase === 'matchEnd' && f.state.winner !== null) {
      x += (f.state.fighters[f.state.winner].x / 1000 - x) * 0.55;
      if (!reduceMotion) dist *= 0.88;
    }
    const room = Math.max(0, 4.9 - dist * tan * aspect);
    x = Math.min(room, Math.max(-room, x));
    punch = Math.max(0, punch - dt * 2.6);
    if (!reduceMotion) dist *= 1 - 0.09 * punch * punch;
    const k = cam.ready ? 1 - Math.exp(-dt * 7) : 1;
    cam.ready = true;
    cam.x += (x - cam.x) * k;
    const rise = high > 2.75 && cam.ready ? Math.max(k, 1 - Math.exp(-dt * 16)) : k;
    cam.z += (dist - cam.z) * (dist > cam.z ? rise : k);
    const look = 1.02 + Math.max(0, high - 2.75) * 0.4;
    cam.look += (look - cam.look) * (look > cam.look ? rise : k);
    shake = reduceMotion ? 0 : Math.max(0, shake - dt * 0.32);
    const sx = Math.sin(time * 71) * shake;
    const sy = Math.sin(time * 89 + 1) * shake;
    camera.position.set(cam.x + sx, cam.look + 0.42 + sy, cam.z);
    camera.lookAt(cam.x + sx * 0.6, cam.look + sy, 0);
  };

  /** Eased both ways, so a power never makes the picture flash. */
  const light = (f: ArcadeFrame, dt: number): void => {
    const s = f.state;
    const casting = s.fighters.find((x) => x.act === 'attack' && x.move !== null && isPowerSlot(x.move));
    const shot = s.shots.find((x) => !x.spent);
    const owner = shot ? shot.power : casting?.power;
    let want = 0;
    if (owner) {
      powerLight.color.set(powerGlow(owner));
      powerLight.position.set((shot ? shot.x : (casting as { x: number }).x) / 1000, 1.3, 1.5);
      want = (shot ? shot.move : casting?.move) === 'super' ? 8 : 3.5;
    }
    const k = 1 - Math.exp(-dt * 9);
    powerLight.intensity += (want - powerLight.intensity) * k;
    const superNow = casting?.move === 'super' || shot?.move === 'super';
    dark += ((superNow && !reduceMotion ? 1 : 0) - dark) * (1 - Math.exp(-dt * 6));
    if (renderer) renderer.toneMappingExposure = EXPOSURE * (1 - 0.42 * dark);
  };

  return {
    setFighters(a, b) {
      wanted = [{ ...a }, { ...b }];
      cam.ready = false;
      void Promise.resolve(characters.ready)
        .catch(() => undefined)
        .then(build);
    },
    bodyStatus: statusOf,
    setBlood(on) {
      bloody = on === true;
      gore.group.visible = bloody;
      gore.lens.visible = bloody;
      if (bloody) return;
      gore.clear();
      for (const a of actors ?? []) {
        a.wounds?.remove();
        a.wounds = null;
      }
    },
    setExtreme(on) {
      extreme = on === true;
      gore.setExtreme(extreme);
    },
    frame(f, dtIn) {
      if (disposed) return;
      const dt = Number.isFinite(dtIn) && dtIn > 0 ? Math.min(0.1, dtIn) : 0;
      time += dt;
      try {
        consume(f);
        if (actors) {
          animate(actors[0], f, 0, dt);
          animate(actors[1], f, 1, dt);
        }
        for (const c of crowd) c.rig.update(dt);
        arena.update(reduceMotion ? 0 : time);
        fx.update(dt);
        show.update(f.state, [actors ? actors[0].spot.position : ORIGIN, actors ? actors[1].spot.position : ORIGIN], f.alpha, dt, time);
        light(f, dt);
        gore.update(dt, camera.aspect);
        aim(f, dt);
        if (renderer && !renderer.getContext().isContextLost()) {
          renderer.info.reset(); // the glow pass draws several times: count the whole frame
          if (composer) composer.render(dt);
          else renderer.render(scene, camera);
        }
      } catch (e) {
        warn.warn('arcade-frame', 'arcade frame failed', e);
      }
    },
    resize(w, h) {
      if (!(w >= 1) || !(h >= 1) || !Number.isFinite(w + h)) return;
      width = Math.floor(w);
      height = Math.floor(h);
      renderer?.setSize(width, height, false);
      composer?.setPixelRatio(renderer?.getPixelRatio() ?? 1);
      composer?.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      cam.ready = false;
    },
    stats: () => ({ calls: renderer?.info.render.calls ?? 0, triangles: renderer?.info.render.triangles ?? 0, ...gore.count() }),
    dispose() {
      if (disposed) return;
      disposed = true;
      drop();
      for (const c of crowd.splice(0)) {
        c.rig.root.removeFromParent();
        c.rig.dispose();
      }
      fx.dispose();
      show.dispose();
      gore.dispose();
      woundG.dispose();
      woundM.dispose();
      bloom?.dispose();
      composer?.dispose();
      arena.dispose();
      env?.dispose();
      scene.environment = null;
      key.shadow.map?.dispose();
      if (renderer) {
        renderer.dispose();
        renderer.forceContextLoss();
      }
      renderer = null;
    },
  };
}
