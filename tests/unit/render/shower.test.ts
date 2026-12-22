/**
 * Showers with privacy (src/render/world/shower.ts). Proves:
 *  1. from the moment the curtain is closed until the shower ends the zombie's body is never drawn, in any frame, at
 *     every game speed and on every quality level, while it can still be clicked; the blur stands in for it;
 *  2. steam only rises behind a closed curtain, fills the room, clears afterwards, and leaves nothing behind;
 *  3. steam stays in the shower's room: no puff starts outside it and each is cut off at the walls around it;
 *  4. a pause, a sold shower, another save, a visit to another lot and garbage input are all safe.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { defaultAppearance } from '../../../src/shared/appearance';
import type { AgentState, ObjectState, WorldState } from '../../../src/sim/types';
import { TICK_MINUTES } from '../../../src/sim/types';
import type { CharacterFactory, ZombieRig } from '../../../src/render/contracts';
import { AgentManager } from '../../../src/render/agents/agents';
import { ThrottledWarn } from '../../../src/render/core/diagnostics';
import { FxSystem } from '../../../src/render/fx/fx';
import { QUALITY_LEVELS, qualitySettings } from '../../../src/render/core/quality';
import { frameToScene, type RegionFrame } from '../../../src/render/world/worldFrame';
import {
  CONCEAL_AT, CURTAIN_MIN, STEAM_CLEAR_MIN, STEAM_FILL_MIN, STEAM_REACH_OPEN, ShowerLayer, steamLimits, steamTiles, stepShower,
} from '../../../src/render/world/shower';

/** A 3 x 5 bathroom (x 12..14, z 8..12) with a different room on each side; everything else is outdoors. */
const roomAt = (x: number, z: number): number => (z < 8 || z > 12 ? 0 : x >= 12 && x <= 14 ? 2 : x >= 6 && x < 12 ? 1 : x > 14 && x < 20 ? 3 : 0);

function world(): WorldState {
  const o = { id: 's1', defId: 'shower_drizzle', placement: { kind: 'floor', x: 12, z: 8, rot: 0 } } as unknown as ObjectState;
  const a = {
    id: 'a1', presence: 'onLot', appearance: defaultAppearance(), anim: 'idle', expression: 'neutral', active: null, carrying: null,
    pos: { x: 12.5, z: 8.5 }, prevPos: { x: 12.5, z: 8.5 }, facing: 0, prevFacing: 0, posY: 0, needs: { hygiene: 50 },
    limbs: { armL: 'ok', armR: 'ok', legL: 'ok', legR: 'ok' },
  } as unknown as AgentState;
  return { tick: 0, agents: { a1: a }, objects: { s1: o }, lot: { version: 1 } } as unknown as WorldState;
}
function shower(w: WorldState, on: boolean): void {
  w.agents.a1.anim = on ? 'shower' : 'idle';
  w.agents.a1.active = on ? ({ stageTarget: { kind: 'object', id: 's1' } } as unknown as AgentState['active']) : null;
}
const run = (l: ShowerLayer, w: WorldState, minutes: number, scale = 1) => {
  w.tick += minutes / TICK_MINUTES;
  l.sync(w, w.tick * TICK_MINUTES, w.tick, scale, 1, roomAt);
};
const find = (l: ShowerLayer, name: string) => {
  const out: THREE.Mesh[] = [];
  l.group.traverse((o) => { if (o.name === name) out.push(o as THREE.Mesh); });
  return out;
};

function manager() {
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.7, 0.4), new THREE.MeshBasicMaterial()));
  const noop = () => undefined;
  const rig = {
    root, setAppearance: noop, setLimbs: noop, setAnim: noop, setMoveSpeed: noop, setExpression: noop, setCarry: noop, setDecay: noop, setTalking: noop,
    setHighlight: noop, update: noop, dispose: noop, headTop: (v: THREE.Vector3) => v.set(root.position.x, 1.8, root.position.z),
  } as unknown as ZombieRig;
  const fx = new FxSystem(qualitySettings('high'), () => ({ width: 1, height: 1 }) as HTMLCanvasElement);
  const m = new AgentManager({ create: () => rig } as unknown as CharacterFactory, fx, new ThrottledWarn());
  const cam = new THREE.PerspectiveCamera(40, 1.5, 0.1, 200);
  cam.position.set(12.5, 6, 18);
  cam.lookAt(12.5, 1, 8.5);
  cam.updateMatrixWorld();
  return { m, root, cam };
}

describe('privacy', () => {
  it('never draws the body behind a closed curtain, at every speed and quality, and draws it again afterwards', () => {
    for (const level of QUALITY_LEVELS) {
      const scale = qualitySettings(level).particleScale;
      for (const perFrame of [1 / 60, 3 / 60, 8 / 60, 30 / 60]) {
        const w = world();
        const l = new ShowerLayer();
        const { m, root, cam } = manager();
        const frame = (dt: number) => {
          run(l, w, dt, scale);
          m.setConcealed(l.concealed);
          m.sync(w, 1, 1 / 60);
          m.cull(cam);
        };
        frame(0);
        expect(root.visible).toBe(true);
        shower(w, true);
        let closed = 0;
        let faults = 0;
        for (let t = 0; t < 12; t += perFrame) {
          frame(perFrame);
          const s = l.stateOf('s1')!;
          const blur = find(l, 'shower-blur')[0].visible;
          if (s.curtain >= CONCEAL_AT) {
            closed++;
            if (root.visible || !blur) faults++;
          } else if (!root.visible || blur || s.steam > 0) faults++;
        }
        expect(closed, `${level} ${perFrame}`).toBeGreaterThan(5);
        expect(faults, `${level} ${perFrame}`).toBe(0);
        // still there to click on
        const ray = new THREE.Ray(cam.position.clone(), new THREE.Vector3(12.5, 1, 8.5).sub(cam.position).normalize());
        expect(m.pick(ray)?.agentId).toBe('a1');
        shower(w, false);
        frame(perFrame);
        expect(root.visible).toBe(true);
        expect(find(l, 'shower-blur')[0].visible).toBe(false);
        l.dispose();
        m.dispose();
      }
    }
  });

  it('hides the body even when culling is switched off', () => {
    const w = world();
    const l = new ShowerLayer();
    const { m, root, cam } = manager();
    m.cullEnabled = false;
    run(l, w, 0);
    shower(w, true);
    run(l, w, 2);
    m.setConcealed(l.concealed);
    m.sync(w, 1, 1 / 60);
    m.cull(cam);
    expect(root.visible).toBe(false);
  });

  it('a world opened in the middle of a shower starts with the curtain closed', () => {
    const w = world();
    shower(w, true);
    const l = new ShowerLayer();
    run(l, w, 0);
    expect(l.stateOf('s1')).toEqual({ curtain: 1, steam: 1 });
    expect([...l.concealed]).toEqual(['a1']);
  });

  it('leaves the blur off the lens when the camera looks out of that zombie\'s eyes', () => {
    const w = world();
    const l = new ShowerLayer();
    run(l, w, 0);
    shower(w, true);
    l.insideId = 'a1';
    run(l, w, 2);
    expect(find(l, 'shower-blur')[0].visible).toBe(false);
    expect(l.concealed.has('a1')).toBe(true);
  });

  it('clothes hang over the rail, in the colours they were, only while the curtain is closed', () => {
    const w = world();
    w.agents.a1.appearance = { ...w.agents.a1.appearance, topColor: '#ff0000', bottomColor: '#0000ff' };
    const l = new ShowerLayer();
    run(l, w, 0);
    shower(w, true);
    run(l, w, CURTAIN_MIN / 2);
    expect(find(l, 'shower-clothes').some((c) => c.visible)).toBe(false);
    run(l, w, 1);
    const c = find(l, 'shower-clothes');
    expect(c.map((x) => x.visible)).toEqual([true, true]);
    expect(c.map((x) => (x.material as THREE.MeshStandardMaterial).color.getHexString())).toEqual(['ff0000', '0000ff']);
  });
});

describe('steam', () => {
  it('waits for the curtain, fills, clears, and leaves nothing in the scene', () => {
    const w = world();
    const l = new ShowerLayer();
    run(l, w, 0);
    shower(w, true);
    run(l, w, CURTAIN_MIN * 0.5);
    expect(l.stateOf('s1')!.steam).toBe(0);
    for (let i = 0; i < 40; i++) run(l, w, STEAM_FILL_MIN / 20);
    expect(l.stateOf('s1')).toEqual({ curtain: 1, steam: 1 });
    expect(find(l, 'shower-steam')).toHaveLength(1);
    shower(w, false);
    run(l, w, STEAM_CLEAR_MIN / 2);
    const mid = l.stateOf('s1')!.steam;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    run(l, w, STEAM_CLEAR_MIN);
    expect(l.stateOf('s1')).toBeNull();
    expect(l.group.children).toHaveLength(0);
  });

  it('holds while the game is paused', () => {
    const w = world();
    const l = new ShowerLayer();
    run(l, w, 0);
    shower(w, true);
    run(l, w, 3);
    const before = l.stateOf('s1');
    const m = find(l, 'shower-steam')[0].material as THREE.ShaderMaterial;
    const blur = find(l, 'shower-blur')[0].material as THREE.ShaderMaterial;
    const draw = (minutes: number, sec: number) => {
      w.tick += minutes / TICK_MINUTES;
      l.sync(w, w.tick * TICK_MINUTES, sec, 1, 1, roomAt);
    };
    draw(0.01, 100);
    const drift = m.uniforms.uTime.value as number;
    // paused: real time runs on, the game does not
    for (let i = 1; i <= 50; i++) draw(0, 100 + i / 60);
    expect(l.stateOf('s1')!.curtain).toBe(before!.curtain);
    expect(m.uniforms.uTime.value).toBe(drift);
    expect(blur.uniforms.uTime.value).toBe(drift);
    draw(0.01, 101);
    expect(m.uniforms.uTime.value).toBeGreaterThan(drift);
    // Reduce motion (no time given) holds the drift while the shower goes on
    const held = m.uniforms.uTime.value as number;
    for (let i = 0; i < 10; i++) draw(0.01, NaN);
    expect(m.uniforms.uTime.value).toBe(held);
  });

  it('stays in the room: every puff starts on its tiles and is cut off at its walls', () => {
    const w = world();
    const l = new ShowerLayer();
    run(l, w, 0);
    shower(w, true);
    run(l, w, 8);
    const g = find(l, 'shower-steam')[0].geometry as THREE.InstancedBufferGeometry;
    const at = g.getAttribute('aPuff');
    const lim = g.getAttribute('aLimit');
    expect(g.instanceCount).toBeGreaterThan(60);
    let faults = 0;
    for (let i = 0; i < g.instanceCount; i++) {
      const x = at.getX(i);
      const z = at.getZ(i);
      if (roomAt(Math.floor(x), Math.floor(z)) !== 2) faults++;
      const reach = at.getW(i) / 2 + 0.15;
      // wherever the puff is wide enough to cross a wall, its limit is that wall
      if (x - reach < 12 && lim.getX(i) !== 12) faults++;
      if (x + reach > 15 && lim.getY(i) !== 15) faults++;
      if (z - reach < 8 && lim.getZ(i) !== 8) faults++;
      if (z + reach > 13 && lim.getW(i) !== 13) faults++;
    }
    expect(faults).toBe(0);
    expect((find(l, 'shower-steam')[0].material as THREE.ShaderMaterial).fragmentShader).toContain('* inside');
    expect(steamLimits(13, 10, roomAt)).toEqual([12, 15, 1, 20]);
  });

  it('in the open it stays by the stall', () => {
    const t = steamTiles(5.5, 5.5, () => 0);
    expect(t.length).toBeGreaterThan(4);
    for (const p of t) expect(p.d).toBeLessThanOrEqual(STEAM_REACH_OPEN);
  });

  it('writes its cover into the frame only when contact shading reads it', () => {
    for (const on of [true, false]) {
      const w = world();
      const l = new ShowerLayer();
      l.coverInAlpha = on;
      run(l, w, 0);
      shower(w, true);
      run(l, w, 8);
      const m = find(l, 'shower-steam')[0].material as THREE.ShaderMaterial;
      expect(m.blendDstAlpha).toBe(on ? THREE.OneMinusSrcAlphaFactor : null);
      expect(m.blending).toBe(on ? THREE.CustomBlending : THREE.NormalBlending);
    }
  });

  it('follows the wall and quality it was built for', () => {
    const w = world();
    const l = new ShowerLayer();
    run(l, w, 0);
    shower(w, true);
    run(l, w, 8);
    const a = find(l, 'shower-steam')[0];
    run(l, w, 0.1);
    expect(find(l, 'shower-steam')[0]).toBe(a);
    w.lot.version++;
    run(l, w, 0.1);
    expect(find(l, 'shower-steam')[0]).not.toBe(a);
    expect(find(l, 'shower-steam')).toHaveLength(1);
  });
});

describe('faults', () => {
  it('a sold shower and another save leave nothing behind', () => {
    const w = world();
    const l = new ShowerLayer();
    run(l, w, 100);
    shower(w, true);
    run(l, w, 8);
    delete w.objects.s1;
    run(l, w, 0.1);
    expect(l.group.children).toHaveLength(0);
    expect(l.concealed.size).toBe(0);
    const b = world(); // an earlier clock
    l.sync(b, 0, 0, 1, 1, roomAt);
    expect(l.group.children).toHaveLength(0);
    l.sync(null, 0, 0, 1, 1, roomAt);
    expect(l.concealed.size).toBe(0);
  });

  it('draws a visit to another lot in its place, and nothing when that lot is not drawn', () => {
    const w = world();
    (w.objects.s1 as { regionId?: string }).regionId = 'r2';
    const l = new ShowerLayer();
    l.regionFrames = () => null;
    run(l, w, 0);
    shower(w, true);
    run(l, w, 8);
    expect(l.group.children.some((c) => c.visible)).toBe(false);
    expect(l.concealed.has('a1')).toBe(true);
    const frame = { regionId: 'r2', x: 100, z: 40, yaw: Math.PI / 2, cos: 0, sin: 1 } as unknown as RegionFrame;
    const want = { x: 0, z: 0 };
    frameToScene(frame, 12.5, 8.5, want);
    l.regionFrames = () => frame;
    run(l, w, 0.1);
    const stall = l.group.children.find((c) => c.name === 'shower')!;
    expect(stall.visible).toBe(true);
    expect(stall.position.x).toBeCloseTo(want.x);
    expect(stall.position.z).toBeCloseTo(want.z);
    expect(stall.rotation.y).toBeCloseTo(Math.PI / 2);
  });

  it('survives garbage numbers and targets', () => {
    expect(stepShower({ curtain: 0.5, steam: 0.5 }, true, NaN)).toEqual({ curtain: 0.5, steam: 0.5 });
    expect(stepShower({ curtain: 0.5, steam: 0.5 }, false, -5)).toEqual({ curtain: 0.5, steam: 0.5 });
    const w = world();
    shower(w, true);
    const l = new ShowerLayer();
    for (const t of [null, { kind: 'agent', id: 's1' }, { kind: 'object', id: 'nope' }]) {
      w.agents.a1.active = { stageTarget: t } as unknown as AgentState['active'];
      expect(() => l.sync(w, 1, NaN, NaN, NaN, null)).not.toThrow();
      expect(l.group.children).toHaveLength(0);
    }
    w.agents.a1.appearance = {} as AgentState['appearance'];
    shower(w, true);
    expect(() => l.sync(w, 2, NaN, NaN, NaN, null)).not.toThrow();
  });
});
