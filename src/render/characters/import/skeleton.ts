/**
 * Finds the game's bones in whatever skeleton a model came with. Bones are recognised by the words in their names
 * (LeftUpLeg, thigh_l, UpperLeg.L, "Bip01 L Thigh", J_Bip_L_UpperLeg …) or by the file's own humanoid table; the
 * trunk is found from the tree, so any number of spine bones works. Pure.
 */
import { ImportError } from './errors';
import type { GlbFile } from './glb';

export type Side = 'L' | 'R';
export const SIDES: readonly Side[] = ['L', 'R'];

/** Words that carry no meaning in a bone name. */
const NOISE = /^(j|jnt|joint|bone|bip|biped|valve|valvebiped|def|org|cc|base|c|m|x|b|sk|rig|armature|stretch|bend|character|skeleton|main|bind|skin|geo|mixamorig)$/;
/** Helper bones that are never a limb of their own. */
const HELPER = /^(twist|roll|ik|pole|target|helper|end|nub|tip|ctrl|control|mch|finger|thumb|index|middle|ring|pinky|little|toe|ball|eye|hair|skirt|cloth|weapon|socket|attach|metacarpal|prop|breast|bust|ear$|jaw|tongue|brow|lip|cape|tail|wing)/;

interface Limb {
  key: 'thigh' | 'shin' | 'foot' | 'shoulder' | 'upperarm' | 'forearm' | 'hand';
  /** Words, best first. */
  words: readonly string[];
}
const LIMBS: readonly Limb[] = [
  { key: 'thigh', words: ['thigh', 'upleg', 'upperleg', 'legupper', 'legup', 'hip'] },
  { key: 'shin', words: ['shin', 'calf', 'lowerleg', 'lowleg', 'leglower', 'leglow', 'knee'] },
  { key: 'foot', words: ['foot', 'ankle'] },
  { key: 'upperarm', words: ['upperarm', 'uparm', 'armupper', 'armup', 'shldr', 'humerus'] },
  { key: 'forearm', words: ['forearm', 'lowerarm', 'lowarm', 'armlower', 'armlow', 'elbow'] },
  { key: 'hand', words: ['hand', 'wrist', 'palm', 'fist'] },
  { key: 'shoulder', words: ['clavicle', 'collar', 'shoulder', 'scapula'] },
];

/** Side and remaining words of a bone name: "mixamorig:LeftUpLeg" -> L, "upleg". */
export function readBoneName(raw: string): { side: Side | null; core: string; helper: boolean } {
  const words = raw
    .slice(Math.max(raw.lastIndexOf(':'), raw.lastIndexOf('|')) + 1)
    .replace(/^mixamorig\d*/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  let side: Side | null = null;
  const rest: string[] = [];
  for (const w of words) {
    if (!side && (w === 'l' || w === 'left')) side = 'L';
    else if (!side && (w === 'r' || w === 'right')) side = 'R';
    else if (!NOISE.test(w)) rest.push(w);
  }
  const core = rest.join('');
  return { side, core, helper: rest.some((w) => HELPER.test(w)) };
}

export interface BoneMap {
  /** Game bone -> node of the file. Always there: pelvis, head, thigh, shin, upperarm, forearm of both sides. */
  nodes: Map<string, number>;
  /** Fingers and toes used to find where hands and feet point: node per side, when the model has them. */
  finger: Partial<Record<Side, number>>;
  toe: Partial<Record<Side, number>>;
}

/** Humanoid table names (VRM) -> game bones. */
const HUMANOID: Record<string, string> = {
  hips: 'pelvis', head: 'head', neck: 'neck',
  ...Object.fromEntries((['left', 'right'] as const).flatMap((s) => {
    const S = s === 'left' ? 'L' : 'R';
    return [[`${s}UpperLeg`, `thigh_${S}`], [`${s}LowerLeg`, `shin_${S}`], [`${s}Foot`, `foot_${S}`], [`${s}Shoulder`, `shoulder_${S}`], [`${s}UpperArm`, `upperarm_${S}`], [`${s}LowerArm`, `forearm_${S}`], [`${s}Hand`, `hand_${S}`]];
  })),
};

export function ancestors(file: GlbFile, i: number): number[] {
  const out: number[] = [];
  for (let p = file.nodes[i].parent; p >= 0; p = file.nodes[p].parent) out.push(p);
  return out;
}

export function mapBones(file: GlbFile): BoneMap {
  const inScene = new Set(file.order);
  const joints = new Set<number>();
  for (const i of file.order) if (file.nodes[i].skin !== null) for (const j of file.skins[file.nodes[i].skin!].joints) if (inScene.has(j)) joints.add(j);
  if (joints.size < 8) throw new ImportError('noSkeleton', `${joints.size} joints`);

  const named = file.order.filter((i) => joints.has(i)).map((i) => ({ i, ...readBoneName(file.nodes[i].name) }));
  const nodes = new Map<string, number>();
  for (const [k, v] of file.humanoid) if (Object.prototype.hasOwnProperty.call(HUMANOID, k) && inScene.has(v)) nodes.set(HUMANOID[k], v);

  const find = (side: Side | null, words: readonly string[]): number | undefined => {
    for (const w of words) {
      const hit = named.find((n) => n.side === side && !n.helper && n.core === w);
      if (hit) return hit.i;
    }
    return undefined;
  };
  for (const s of SIDES) {
    const put = (key: string, i: number | undefined): void => {
      if (i !== undefined && !nodes.has(`${key}_${s}`)) nodes.set(`${key}_${s}`, i);
    };
    for (const l of LIMBS) if (l.key !== 'shoulder') put(l.key, find(s, l.words));
    // a bare "leg" is the lower leg next to an upper one, else the upper; a bare "arm" is the upper arm
    const leg = find(s, ['leg']);
    if (!nodes.has(`shin_${s}`)) put('shin', leg);
    else if (!nodes.has(`thigh_${s}`)) put('thigh', leg);
    put('upperarm', find(s, ['arm']));
    // "shoulder" is the collar bone when there is another upper arm, else the upper arm itself
    const shoulder = find(s, LIMBS[6].words);
    if (nodes.has(`upperarm_${s}`)) put('shoulder', shoulder);
    else put('upperarm', shoulder);
  }
  if (!nodes.has('head')) {
    const h = find(null, ['head']);
    if (h !== undefined) nodes.set('head', h);
  }
  if (!nodes.has('neck')) {
    const h = find(null, ['neck', 'necklower']);
    if (h !== undefined) nodes.set('neck', h);
  }

  const missing: string[] = [];
  if (!nodes.has('head')) missing.push('head');
  for (const [part, keys] of [['legs', ['thigh', 'shin']], ['arms', ['upperarm', 'forearm']]] as const) {
    if (SIDES.some((s) => keys.some((k) => !nodes.has(`${k}_${s}`)))) missing.push(part);
  }
  if (missing.length) throw new ImportError('missingBones', named.slice(0, 40).map((n) => file.nodes[n.i].name).join(' '), missing);

  // trunk from the tree: pelvis = where the legs meet, chest = where the arms (and head) meet
  const up = (i: number): number[] => [i, ...ancestors(file, i)];
  const meet = (list: number[]): number | undefined => {
    const [first, ...others] = list.map(up);
    const sets = others.map((o) => new Set(o));
    return first.find((x) => sets.every((o) => o.has(x)));
  };
  const at = (k: string): number => nodes.get(k)!;
  if (!nodes.has('pelvis')) {
    const p = meet([at('thigh_L'), at('thigh_R')]);
    const byName = find(null, ['hips', 'hip', 'pelvis']);
    const best = p !== undefined && joints.has(p) ? p : byName;
    if (best === undefined) throw new ImportError('missingBones', 'no hips', ['hips']);
    nodes.set('pelvis', best);
  }
  const legLine = new Set([...up(at('thigh_L')), ...up(at('pelvis'))]);
  const chest = meet([at('upperarm_L'), at('upperarm_R')]);
  if (chest !== undefined && !legLine.has(chest) && joints.has(chest)) {
    nodes.set('chest', chest);
    const line = ancestors(file, chest).filter((x) => !legLine.has(x) && joints.has(x));
    if (line.length) nodes.set('spine', line[line.length - 1]);
  }
  // one node may only be one bone
  const taken = new Set<number>();
  for (const [k, v] of [...nodes]) {
    if (!taken.has(v)) taken.add(v);
    else if (k === 'neck' || k === 'spine' || k === 'chest' || k.startsWith('shoulder')) nodes.delete(k);
    else throw new ImportError('missingBones', `${k} is used twice`, ['skeleton']);
  }
  const finger: BoneMap['finger'] = {};
  const toe: BoneMap['toe'] = {};
  const below = (i: number): number[] => file.nodes[i].children.flatMap((c) => [c, ...below(c)]);
  for (const s of SIDES) {
    const h = nodes.get(`hand_${s}`);
    if (h !== undefined) {
      const kids = below(h);
      finger[s] = kids.find((k) => /middle|finger.?3|index/i.test(file.nodes[k].name)) ?? undefined;
    }
    const f = nodes.get(`foot_${s}`);
    if (f !== undefined) toe[s] = below(f).find((k) => /toe|ball/i.test(file.nodes[k].name)) ?? undefined;
  }
  return { nodes, finger, toe };
}

/** Game bone every node belongs to: its own, else its nearest mapped ancestor's, else the pelvis. */
export function boneOfNode(file: GlbFile, map: BoneMap): string[] {
  const own = new Map<number, string>();
  for (const [k, v] of map.nodes) own.set(v, k);
  const out: string[] = new Array<string>(file.nodes.length).fill('');
  for (const i of file.order) {
    const p = file.nodes[i].parent;
    out[i] = own.get(i) ?? (p >= 0 ? out[p] : '');
  }
  return out.map((x) => x || 'pelvis');
}
