/**
 * Per-rig material patching: decay blotches on Skin (procedural 3D noise in bind-pose space, biased by the
 * baked `_rot` vertex mask), a soft sky-lit edge plus light wrapping round the terminator (warm through skin), a gloss
 * floor for textured cloth, and a fresnel rim tint on every material for hover/selection highlights.
 * Programs are shared across rigs (stable customProgramCacheKey); uniforms are per rig.
 */
import * as THREE from 'three';

export interface RigUniforms {
  uRimColor: { value: THREE.Color };
  uRimStrength: { value: number };
  uDecay: { value: number };
  uBlotch: { value: THREE.Color };
}

export function createRigUniforms(): RigUniforms {
  return {
    uRimColor: { value: new THREE.Color('#e8e0c8') },
    uRimStrength: { value: 0 },
    uDecay: { value: 0 },
    uBlotch: { value: new THREE.Color('#4b4a2f') },
  };
}

const NOISE = /* glsl */ `
float zHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float zNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(zHash(i + vec3(0, 0, 0)), zHash(i + vec3(1, 0, 0)), f.x),
                 mix(zHash(i + vec3(0, 1, 0)), zHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(zHash(i + vec3(0, 0, 1)), zHash(i + vec3(1, 0, 1)), f.x),
                 mix(zHash(i + vec3(0, 1, 1)), zHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;

/**
 * Textured bodies carry generated roughness maps that make cloth read as wet glass. Non-metal texels are never glossier
 * than this; metal (crowns, buckles) keeps its polish.
 */
const GLOSS_FLOOR = /* glsl */ `
#ifdef USE_ROUGHNESSMAP
  roughnessFactor = max(roughnessFactor, mix(0.62, 0.0, smoothstep(0.55, 0.9, metalnessFactor)));
#endif
`;

/** Added after three.js has lit the surface; uses only the scene's own key and sky light, so it follows day and night. */
function softLight(skin: boolean): string {
  return /* glsl */ `
  {
    vec3 sN = normalize(normal);
    float sEdge = pow(1.0 - clamp(dot(sN, normalize(vViewPosition)), 0.0, 1.0), 3.0);
  #if NUM_HEMI_LIGHTS > 0
    float sUp = 0.5 + 0.5 * dot(sN, hemisphereLights[0].direction);
    reflectedLight.indirectDiffuse += hemisphereLights[0].skyColor * (diffuseColor.rgb * 0.7 + 0.12) * (sEdge * sUp * 0.55 * RECIPROCAL_PI);
  #endif
  #if NUM_DIR_LIGHTS > 0
    float sL = dot(sN, directionalLights[0].direction);
    float sWrap = clamp((sL + 0.45) / 1.45, 0.0, 1.0) - clamp(sL, 0.0, 1.0);
    reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * ${skin ? 'vec3(0.62, 0.34, 0.24)' : 'vec3(0.2)'} * (max(sWrap, 0.0) * RECIPROCAL_PI);
  #endif
  }`;
}

const SKIN_KEY = 'zombie-skin-v1';
const STD_KEY = 'zombie-std-v1';

/** Patch a (cloned, per-rig) material in place. `skin` enables the decay blotch overlay. */
export function patchMaterial(mat: THREE.Material, u: RigUniforms, skin: boolean): void {
  const m = mat as THREE.MeshStandardMaterial;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = u.uRimColor;
    shader.uniforms.uRimStrength = u.uRimStrength;
    if (skin) {
      shader.uniforms.uDecay = u.uDecay;
      shader.uniforms.uBlotch = u.uBlotch;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute float _rot;\nvarying float vZRot;\nvarying vec3 vZRest;',
        )
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvZRot = _rot;\nvZRest = position;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>\nuniform float uDecay;\nuniform vec3 uBlotch;\nvarying float vZRot;\nvarying vec3 vZRest;\n${NOISE}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
  {
    // big soft blotches + fine breakup; coverage grows with decay (max ~55% of the skin)
    float n = zNoise(vZRest * 9.0) * 0.6 + zNoise(vZRest * 23.0 + 7.1) * 0.25 + vZRot * 0.3;
    float thr = 1.0 - 0.55 * uDecay;
    float m = smoothstep(thr - 0.07, thr + 0.05, n) * smoothstep(0.1, 0.3, uDecay);
    diffuseColor.rgb = mix(diffuseColor.rgb, uBlotch, m * 0.85);
  }`,
        );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>${GLOSS_FLOOR}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${softLight(skin)}`)
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;\nuniform float uRimStrength;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
  if (uRimStrength > 0.001) {
    float rimF = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
    totalEmissiveRadiance += uRimColor * (pow(rimF, 3.2) * uRimStrength);
  }`,
      );
  };
  m.customProgramCacheKey = () => (skin ? SKIN_KEY : STD_KEY);
  m.needsUpdate = true;
}

/** Dispose a list of materials (textures are never used by the character assets). */
export function disposeMaterials(list: Iterable<THREE.Material>): void {
  for (const m of list) {
    try {
      m.dispose();
    } catch {
      /* already disposed */
    }
  }
}
