/**
 * The least a character file must be before it goes into the game (docs/GAME_CRAFT.md, "Bodies"):
 *  - solid: the skin goes round the trunk and the limbs once. A hollow shell with a second wall inside does not.
 *  - whole: the surface is one closed skin, not a patchwork cut open along its texture seams, which shows as cracks.
 * Bodies made before this rule that miss it are listed below with what is wrong. The list may only get shorter: a new body
 * is never added, and a body that has been put right must leave it.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { DIR, loadBody } from '../arcade/bodies';
import { type Skinned, skinned, winding } from '../arcade/meshDepth';

/** Share of edges that belong to one triangle only, after joining vertices that lie in the same place. */
const MOST_OPEN = 0.03;
const TRUNK = ['spine', 'chest'];
const LIMBS = (['L', 'R'] as const).flatMap((s) => [[`upperarm_${s}`, `forearm_${s}`], [`forearm_${s}`, `hand_${s}`], [`thigh_${s}`, `shin_${s}`], [`shin_${s}`, `foot_${s}`]]);

export interface Verdict {
  open: number;
  /** Bones that no solid flesh surrounds. */
  hollow: string[];
}
export function judge(root: THREE.Object3D): Verdict {
  const meshes = skinned(root);
  const at = (n: string) => root.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
  const solid = (p: THREE.Vector3) => meshes.reduce((x, m) => x + winding(m, p), 0) > 0.5;
  // a point next to the bone will do: in a thin or bent limb the bone may run close to the skin
  const near = (p: THREE.Vector3) => [[0, 0, 0], [0.025, 0, 0], [-0.025, 0, 0], [0, 0, 0.025], [0, 0, -0.025]].some(([x, y, z]) => solid(p.clone().add(new THREE.Vector3(x, y, z))));
  const hollow = TRUNK.filter((n) => !near(at(n)));
  for (const [a, b] of LIMBS) if (![0.3, 0.5, 0.7].some((t) => near(at(a).lerp(at(b), t)))) hollow.push(a);
  return { open: openShare(meshes), hollow };
}
function openShare(meshes: Skinned[]): number {
  const edges = new Map<string, number>();
  const ids = new Map<string, number>();
  for (const { points, index } of meshes) {
    const id = (i: number): number => {
      const k = `${Math.round(points[i * 3] * 5e3)},${Math.round(points[i * 3 + 1] * 5e3)},${Math.round(points[i * 3 + 2] * 5e3)}`;
      if (!ids.has(k)) ids.set(k, ids.size);
      return ids.get(k)!;
    };
    for (let t = 0; t < index.length; t += 3) {
      const q = [id(index[t]), id(index[t + 1]), id(index[t + 2])];
      if (new Set(q).size < 3) continue;
      for (let k = 0; k < 3; k++) {
        const [a, b] = [q[k], q[(k + 1) % 3]];
        const e = a < b ? `${a} ${b}` : `${b} ${a}`;
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
  }
  return [...edges.values()].filter((n) => n === 1).length / edges.size;
}

const FILES = ['zombie.glb', ...['cast', 'premium', 'beasts'].filter((d) => existsSync(path.join(DIR, d))).flatMap((d) => readdirSync(path.join(DIR, d)).filter((f) => f.endsWith('.glb')).map((f) => `${d}/${f}`))];
const verdicts = new Map<string, Verdict>();
beforeAll(async () => {
  for (const f of FILES) verdicts.set(f, judge(await loadBody(f)));
}, 120_000);

/** Made before the rule. `open`: the share measured then, which may not grow. */
const KNOWN: Readonly<Record<string, { open?: number; hollow?: string[] }>> = {
  'zombie.glb': { open: 0.07 },
  'cast/bride.glb': { hollow: ['thigh_R'] },
  'premium/fisherman.glb': { open: 0.38 },
  'premium/fisherman_low.glb': { open: 0.52 },
  'premium/lowside.glb': { open: 0.34 },
  'premium/lowside_low.glb': { open: 0.48 },
  'premium/patient.glb': { open: 0.29 },
  'premium/patient_low.glb': { open: 0.43 },
  'premium/sexton.glb': { open: 0.36 },
  'premium/sexton_low.glb': { open: 0.49 },
  'premium/waitress.glb': { open: 0.35 },
  'premium/waitress_low.glb': { open: 0.48 },
};
function wrong(v: Verdict, known: { open?: number; hollow?: string[] } = {}): string[] {
  const out: string[] = [];
  if (v.open > (known.open ?? MOST_OPEN)) out.push(`${(v.open * 100).toFixed(1)}% of its edges are open`);
  for (const b of v.hollow) if (!known.hollow?.includes(b)) out.push(`hollow at ${b}`);
  return out;
}

describe('the least a character file must be', () => {
  it('every body in the game is solid and whole, or no worse than when it was listed', () => {
    expect(FILES.length).toBeGreaterThan(40);
    expect([...verdicts].flatMap(([f, v]) => wrong(v, KNOWN[f]).map((w) => `${f}: ${w}`))).toEqual([]);
  });

  it('the list of old faults holds nothing that has been put right, and no beast', () => {
    for (const f of Object.keys(KNOWN)) {
      expect(verdicts.has(f), f).toBe(true);
      expect(wrong(verdicts.get(f)!).length, `${f} meets the rule now: take it off the list`).toBeGreaterThan(0);
      expect(f.startsWith('beasts/')).toBe(false);
    }
  });

  it('control: a hollow shell and a body cut open at its seams are both caught', async () => {
    const broken = async (change: (m: THREE.SkinnedMesh) => void): Promise<Verdict> => {
      const o = await loadBody('beasts/slab_low.glb');
      o.traverse((x) => void ((x as THREE.SkinnedMesh).isSkinnedMesh && change(x as THREE.SkinnedMesh)));
      return judge(o);
    };
    expect(wrong(await broken(() => undefined))).toEqual([]);
    // a second wall just inside the skin, facing inwards
    const hollow = await broken((m) => {
      const g = m.geometry;
      const n = g.attributes.position.count;
      const twice = new THREE.BufferGeometry();
      for (const k of ['position', 'skinIndex', 'skinWeight'] as const) {
        const a = g.attributes[k];
        const out = new Float32Array(n * 2 * a.itemSize);
        for (let i = 0; i < n * 2; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i % n, c) - (k === 'position' && i >= n ? g.attributes.normal.getComponent(i % n, c) * 0.004 : 0);
        twice.setAttribute(k, new THREE.BufferAttribute(out, a.itemSize));
      }
      const idx = Array.from(g.index!.array);
      const back: number[] = [];
      for (let t = 0; t < idx.length; t += 3) back.push(idx[t] + n, idx[t + 2] + n, idx[t + 1] + n);
      twice.setIndex([...idx, ...back]);
      m.geometry = twice;
    });
    expect(hollow.hollow.length).toBeGreaterThan(5);
    // every fifth triangle moved a hair, as seams torn by thinning are
    const torn = await broken((m) => {
      const g = m.geometry.toNonIndexed();
      const p = g.attributes.position;
      const move = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) for (let c = 0; c < 3; c++) move[i * 3 + c] = p.getComponent(i, c) + (Math.floor(i / 3) % 5 === 0 ? 0.002 : 0);
      g.setAttribute('position', new THREE.BufferAttribute(move, 3));
      g.setIndex([...Array(p.count).keys()]);
      m.geometry = g;
    });
    expect(torn.open).toBeGreaterThan(MOST_OPEN * 3);
  });
});
