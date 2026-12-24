/**
 * Rest skeleton of public/assets/models/characters/zombie.glb: [bone, parent, local position (m), local rotation].
 * An imported character gets these rotations and its own bone lengths, so every shared clip fits it unchanged.
 * tests/unit/own-characters/skeleton.test.ts compares this table with the GLB.
 */
export type RestBone = readonly [name: string, parent: string | null, position: readonly [number, number, number], rotation: readonly [number, number, number, number]];

export const REST_BONES: readonly RestBone[] = [
  ['root', null, [0, 0, 0], [0, 0, 0, 1]],
  ['pelvis', 'root', [0, 0.66, 0], [0, 0, 0, 1]],
  ['spine', 'pelvis', [0, 0.18, 0], [0, 0, 0, 1]],
  ['chest', 'spine', [0, 0.16, 0], [0, 0, 0, 1]],
  ['neck', 'chest', [0, 0.2, -0.004], [0.018173, 0, 0, 0.999835]],
  ['head', 'neck', [0, 0.110073, 0], [-0.018173, 0, 0, 0.999835]],
  ['shoulder_L', 'chest', [0.03, 0.165, -0.006], [-0.540694, -0.48655, -0.48655, 0.48393]],
  ['upperarm_L', 'shoulder_L', [0.000465, 0.135659, -0.005152], [-0.474666, -0.473038, 0.401452, 0.624311]],
  ['forearm_L', 'upperarm_L', [0, 0.294286, 0], [-0.021117, -0.001046, -0.002572, 0.999773]],
  ['hand_L', 'forearm_L', [0, 0.280152, 0], [-0.008064, -0.003297, 0.001854, 0.99996]],
  ['prop_L', 'hand_L', [-0.023341, 0.048126, -0.004023], [-0.548289, 0.522863, 0.437724, 0.484139]],
  ['shoulder_R', 'chest', [-0.03, 0.165, -0.006], [-0.540694, 0.48655, 0.48655, 0.48393]],
  ['upperarm_R', 'shoulder_R', [-0.000465, 0.135659, -0.005152], [-0.474666, 0.473038, -0.401452, 0.624311]],
  ['forearm_R', 'upperarm_R', [0, 0.294286, 0], [-0.021117, 0.001046, 0.002572, 0.999773]],
  ['hand_R', 'forearm_R', [0, 0.280152, 0], [-0.008064, 0.003297, -0.001854, 0.99996]],
  ['prop_R', 'hand_R', [0.023341, 0.048126, -0.004023], [-0.548289, -0.522863, -0.437724, 0.484139]],
  ['thigh_L', 'pelvis', [0.088, 0.075, 0], [0.999892, 0.009432, 0.009432, 0.00616]],
  ['shin_L', 'thigh_L', [0, 0.320081, 0], [0.030385, -0.006226, 0.00672, 0.999496]],
  ['foot_L', 'shin_L', [0, 0.330394, 0], [-0.547441, 0.05967, -0.065952, 0.832105]],
  ['thigh_R', 'pelvis', [-0.088, 0.075, 0], [0.999892, -0.009432, -0.009432, 0.00616]],
  ['shin_R', 'thigh_R', [0, 0.320081, 0], [0.030385, 0.006226, -0.00672, 0.999496]],
  ['foot_R', 'shin_R', [0, 0.330394, 0], [-0.547441, -0.05967, 0.065952, 0.832105]],
];
