/**
 * Contact shading for high/ultra: screen-space ambient occlusion computed from the depth buffer the scene pass already
 * wrote, so the scene is never drawn a second time. Two full-screen steps: half-resolution occlusion (normals rebuilt
 * from depth, spiral samples in a world-space radius), then a depth-aware blur that darkens the frame.
 *
 * Things that do not write depth (glows, selection rings, particles, lane marks) neither cast nor break the shading.
 * Occlusion fades out with distance so it never fights the fog. Shower steam lowers the frame's alpha by how much it
 * covers, and the shading fades with it: otherwise the corners behind thick steam would be drawn on top of it.
 */
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/** World-space reach (m) of the shading: about the gap between a chair seat and the floor. */
export const AO_RADIUS = 0.7;
/** Strongest darkening (0 none .. 1 black). */
export const AO_STRENGTH = 0.85;
export const AO_SAMPLES = 12;
/** Occlusion fades between these view distances (m). */
export const AO_FADE: readonly [number, number] = [45, 90];

/** Occlusion buffer size for a drawing buffer (half resolution, never zero). Pure. */
export function aoBufferSize(width: number, height: number): { width: number; height: number } {
  const half = (n: number) => (Number.isFinite(n) && n > 2 ? Math.ceil(n / 2) : 1);
  return { width: half(width), height: half(height) };
}

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const DEPTH = /* glsl */ `
  uniform sampler2D tDepth;
  uniform vec2 uNearFar;
  float viewDepth(vec2 uv) {
    float z = texture2D(tDepth, uv).x;
    return (uNearFar.x * uNearFar.y) / (uNearFar.y - z * (uNearFar.y - uNearFar.x));
  }
`;

const AO_FRAG = /* glsl */ `
  #define TAU 6.2831853
  ${DEPTH}
  uniform vec2 uTanHalf;
  uniform vec2 uTexel;
  uniform float uRadius;
  uniform vec2 uFade;
  varying vec2 vUv;
  vec3 viewPos(vec2 at) {
    // depth and position must come from the same pixel centre: a half-resolution pixel sits between full-size ones, and
    // rounding it differently per row draws bands on flat floors
    vec2 uv = (floor(at / uTexel) + 0.5) * uTexel;
    float d = viewDepth(uv);
    return vec3((uv * 2.0 - 1.0) * uTanHalf * d, -d);
  }
  void main() {
    vec3 p = viewPos(vUv);
    float dist = -p.z;
    if (dist > uFade.y) { gl_FragColor = vec4(1.0); return; }
    // normal from the closer neighbour on each axis (no halo across silhouettes)
    vec3 r = viewPos(vUv + vec2(uTexel.x, 0.0)) - p, l = p - viewPos(vUv - vec2(uTexel.x, 0.0));
    vec3 t = viewPos(vUv + vec2(0.0, uTexel.y)) - p, b = p - viewPos(vUv - vec2(0.0, uTexel.y));
    vec3 dx = abs(r.z) < abs(l.z) ? r : l;
    vec3 dy = abs(t.z) < abs(b.z) ? t : b;
    vec3 n = normalize(cross(dx, dy));
    // interleaved gradient noise turns the spiral per pixel; the blur removes the pattern
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec2 reach = uRadius / (dist * uTanHalf) * 0.5;
    reach *= min(1.0, 0.16 / max(reach.y, 1e-5));
    float sum = 0.0;
    for (int i = 0; i < ${AO_SAMPLES}; i++) {
      float k = (float(i) + noise) / float(${AO_SAMPLES});
      float a = k * TAU * 5.0 + noise * TAU;
      vec2 uv = vUv + vec2(cos(a), sin(a)) * reach * max(k, 0.04);
      if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue;
      vec3 v = viewPos(uv) - p;
      float d2 = dot(v, v);
      float vn = dot(v, n) - 0.012 - dist * 0.0012;
      float f = max(1.0 - d2 / (uRadius * uRadius), 0.0);
      sum += f * f * max(vn, 0.0) / sqrt(d2 + 1e-4);
    }
    float ao = clamp(1.0 - sum * 6.5 / float(${AO_SAMPLES}), 0.0, 1.0);
    gl_FragColor = vec4(mix(ao, 1.0, smoothstep(uFade.x, uFade.y, dist)), 0.0, 0.0, 1.0);
  }
`;

const APPLY_FRAG = /* glsl */ `
  ${DEPTH}
  uniform sampler2D tDiffuse;
  uniform sampler2D tAO;
  uniform vec2 uTexel;
  uniform float uStrength;
  uniform vec3 uTint;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D(tDiffuse, vUv);
    float d = viewDepth(vUv);
    float sum = 0.0, w = 0.0;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      vec2 uv = vUv + vec2(float(x), float(y)) * uTexel;
      float k = exp(-abs(viewDepth(uv) - d) * 9.0) + 1e-4;
      sum += texture2D(tAO, uv).r * k;
      w += k;
    }
    float occ = (1.0 - sum / w) * uStrength;
    // lamps, windows and sun-bleached surfaces keep their light
    occ *= 1.0 - 0.6 * smoothstep(0.7, 1.6, max(c.r, max(c.g, c.b)));
    occ *= clamp(c.a, 0.0, 1.0);
    gl_FragColor = vec4(c.rgb * mix(vec3(1.0), uTint, occ), 1.0);
  }
`;

export class AmbientOcclusionPass extends Pass {
  private readonly aoTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, format: THREE.RedFormat, depthBuffer: false });
  private readonly aoMat: THREE.ShaderMaterial;
  private readonly applyMat: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    super();
    const nearFar = { value: new THREE.Vector2(0.1, 100) };
    this.aoMat = new THREE.ShaderMaterial({
      name: 'AfterlifeAO',
      uniforms: {
        tDepth: { value: null },
        uNearFar: nearFar,
        uTanHalf: { value: new THREE.Vector2(1, 1) },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uRadius: { value: AO_RADIUS },
        uFade: { value: new THREE.Vector2(AO_FADE[0], AO_FADE[1]) },
      },
      vertexShader: VERT,
      fragmentShader: AO_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.applyMat = new THREE.ShaderMaterial({
      name: 'AfterlifeAOApply',
      uniforms: {
        tDepth: { value: null },
        tDiffuse: { value: null },
        tAO: { value: this.aoTarget.texture },
        uNearFar: nearFar,
        uTexel: { value: new THREE.Vector2(1, 1) },
        uStrength: { value: AO_STRENGTH },
        // plum shadows, like the vignette and the split-tone
        uTint: { value: new THREE.Color(0.16, 0.12, 0.2) },
      },
      vertexShader: VERT,
      fragmentShader: APPLY_FRAG,
      depthTest: false,
      depthWrite: false,
    });
  }

  override setSize(width: number, height: number): void {
    const s = aoBufferSize(width, height);
    this.aoTarget.setSize(s.width, s.height);
    (this.aoMat.uniforms.uTexel.value as THREE.Vector2).set(1 / Math.max(1, width), 1 / Math.max(1, height));
    (this.applyMat.uniforms.uTexel.value as THREE.Vector2).set(1 / s.width, 1 / s.height);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const cam = this.camera;
    const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / (cam.zoom || 1);
    (this.aoMat.uniforms.uTanHalf.value as THREE.Vector2).set(tan * cam.aspect, tan);
    (this.aoMat.uniforms.uNearFar.value as THREE.Vector2).set(cam.near, cam.far);
    this.aoMat.uniforms.tDepth.value = readBuffer.depthTexture;
    this.applyMat.uniforms.tDepth.value = readBuffer.depthTexture;
    this.applyMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.quad.material = this.aoMat;
    renderer.setRenderTarget(this.aoTarget);
    this.quad.render(renderer);
    this.quad.material = this.applyMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.aoTarget.dispose();
    this.aoMat.dispose();
    this.applyMat.dispose();
    this.quad.dispose();
  }
}
