import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { PREMIUM_BODY_IDS, premiumGlbPath } from '../../../src/shared/premiumBodies';
import { evaluate, lookName } from '../../../tools/clip-audit/audit';
import { buildMatrix } from '../../../tools/clip-audit/scenarios';
import { factoryLoadedPaths, factoryWarnings, internals, poseRig, rigFor, sampleRig } from '../../../tools/clip-audit/rigs';
import { GATE_LOOKS, GATE_OPTIONS, REBUILT_BODY_IDS, judgeEvaluation } from '../../../tools/clip-audit/gate';

type Rig = Awaited<ReturnType<typeof rigFor>>['rig'];
type Carry = Parameters<Rig['setCarry']>[0];
/** Break `setCarry` for every rig: each scene is measured on new bodies, so breaking one body would break nothing. */
async function breakCarry(broken: (rig: Rig, item: Carry, original: (item: Carry) => void) => void) {
  const proto = Object.getPrototypeOf((await rigFor({ body: 'waitress', height: 0.5 })).rig) as Rig;
  const original = proto.setCarry;
  return vi.spyOn(proto, 'setCarry').mockImplementation(function (this: Rig, item: Carry) {
    broken(this, item, (i) => original.call(this, i));
  });
}

describe('premium gate coverage on the shipped runtime', () => {
  it('loads all five premium bodies and every rebuilt one at high and low through the real quality selector, never a fallback', async () => {
    expect(GATE_LOOKS).toHaveLength(2 + 2 * (PREMIUM_BODY_IDS.length + REBUILT_BODY_IDS.length));
    const file = (body: string, detail: 'high' | 'low'): string =>
      (REBUILT_BODY_IDS as readonly string[]).includes(body) ? `models/characters/cast/${body}${detail === 'high' ? '_high' : ''}.glb` : premiumGlbPath(body as (typeof PREMIUM_BODY_IDS)[number], detail);
    for (const body of [...PREMIUM_BODY_IDS, ...REBUILT_BODY_IDS]) {
      const sizes: number[] = [];
      for (const detail of ['high', 'low'] as const) {
        const look = { body, height: 0.5, detail };
        const lr = await rigFor(look);
        expect(lr.rig.kind, lookName(look)).toBe('cast');
        expect(lr.rig.body).toBe(body);
        expect(factoryLoadedPaths(detail).some((p) => p.endsWith(file(body, detail)))).toBe(true);
        poseRig(lr, { anim: 'idle' }, { x: 0, y: 0, z: 0, facing: 0 }, 0.5);
        sizes.push(sampleRig(lr).body.tri.length);
      }
      expect(sizes[0], `${body}: low representation must contain fewer triangles`).toBeGreaterThan(sizes[1]);
    }
    expect(factoryWarnings()).toEqual([]);
  }, 180_000);

  it('current standing-eat plate is clear; a displaced real carry anchor fails the named new scenario', async () => {
    const sc = buildMatrix().find((s) => s.key === 'floor:standEat+plate')!;
    const look = { body: 'waitress' as const, height: 0.5 };
    const current = await evaluate(sc, look, GATE_OPTIONS);
    const clean = current.checks.find((c) => c.name === 'pen:item-body');
    expect(clean, sc.key).toBeDefined();
    expect(clean!.value, sc.key).toBeLessThanOrEqual(15);
    const spy = await breakCarry((rig, item, original) => {
      original(item);
      if (item !== 'plate') return;
      const carried = internals(rig).carryObj!;
      const chest = rig.root.getObjectByName('chest')!;
      // Test-only anchor displacement: centre the actual plate in the chest in its actual parent frame.
      const centre = chest.getWorldPosition(new THREE.Vector3());
      carried.position.copy(carried.parent!.worldToLocal(centre));
    });
    try {
      const shifted = await evaluate(sc, look, GATE_OPTIONS);
      const bad = judgeEvaluation(shifted).failures.find((f) => f.check === 'pen:item-body');
      console.log(`[plate-control] current ${clean!.value} mm; shifted ${shifted.checks.find(c => c.name === 'pen:item-body')?.value} mm; ${sc.key}`);
      expect(bad, sc.key).toBeDefined();
      expect(bad!.key).toBe('floor:standEat+plate');
      expect(bad!.mm).toBeGreaterThan(15);
    } finally {
      spy.mockRestore();
    }
    const restored = await evaluate(sc, look, GATE_OPTIONS);
    expect(restored.checks.find((c) => c.name === 'pen:item-body')!.value).toBe(clean!.value);
  }, 180_000);

  it.each(['missing', 'late-missing', 'invisible', 'separated'])('rejects the actual-rig %s carry control', async (mode) => {
    const sc = buildMatrix().find((s) => s.key === 'floor:standEat+plate')!;
    const look = { body: 'waitress' as const, height: 0.5 };
    let calls = 0;
    const spy = await breakCarry((rig, item, original) => {
      calls++;
      if (mode === 'missing' || mode === 'late-missing' && calls === 3) { original(null); return; }
      original(item);
      if (item !== 'plate') return;
      const obj = internals(rig).carryObj!;
      // every node, not only the root: the rig sets the root's own visibility each update (pickup reveal, PR #98)
      if (mode === 'invisible') obj.traverse((o) => { o.visible = false; });
      if (mode === 'separated') {
        const target = rig.root.getObjectByName('chest')!.getWorldPosition(new THREE.Vector3());
        target.z += 0.65;
        obj.position.copy(obj.parent!.worldToLocal(target));
      }
    });
    try {
      const e = await evaluate(sc, look, GATE_OPTIONS);
      const failures = judgeEvaluation(e).failures;
      expect(failures.some((f) => mode === 'separated' ? f.check === 'gap:hand-item' && f.mm > 25 : f.check.startsWith('error:missing-carry'))).toBe(true);
      if (mode === 'late-missing') expect(e.checks.some((c) => c.name === 'pen:item-body')).toBe(true);
    } finally { spy.mockRestore(); }
  }, 180_000);

  it('requires the requested carry on pair participant B as well', async () => {
    const look = { body: 'waitress' as const, height: 0.5 };
    const spy = await breakCarry((_rig, _item, original) => original(null)); // A is asked to carry nothing
    try {
      const e = await evaluate({ kind: 'pair', key: 'pair:idle~standEat+plate@1', spacing: 1, via: ['control'],
        a: { anim: 'idle', carry: null, expression: 'neutral' }, b: { anim: 'standEat', carry: 'plate', expression: 'neutral' } }, look, GATE_OPTIONS);
      expect(judgeEvaluation(e).failures.some((f) => f.check === 'error:missing-carry:B')).toBe(true);
    } finally { spy.mockRestore(); }
  }, 180_000);
});
