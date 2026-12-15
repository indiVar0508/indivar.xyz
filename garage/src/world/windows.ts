// Lit windows on the buildings (M2 N2, M3 G1): a grid of windows on the shared building material, from the world position
// alone, so there is no new draw call and no new texture. Storeys of 3.3 m, bays of 2.6 m, a window 60% of each. The share
// that is lit and how brightly are uniform, from the time of day's preset (`windowLevel`): 25% at night (C1 fix 9), a few
// at golden hour, none by day. Only uniforms change between presets, so nothing recompiles.
import type { Material, MeshStandardMaterial } from 'three';
import { LIT_SHARE, night } from './night';

/** The windows' share that is lit (0 to 1) and its brightness, written by the world when the preset changes (`uLitShare`,
 *  `uWinGlow`): the shader's per-window hash is compared to the share, so a change of preset relights the city without a
 *  recompile. */
export const windowLevel = { share: { value: LIT_SHARE }, glow: { value: 1 } };

/** The shader's copy of `windowHash` (night.ts): float-only, so it gives the same numbers on any GPU. */
const HASH = /* glsl */ `
  float windowHash(vec3 id, float salt) {
    vec3 p = fract((id + salt * vec3(17.31, 5.77, 3.13)) * vec3(0.1031, 0.103, 0.0973));
    float d = dot(p, p.yzx + 33.33);
    p += d;
    return fract((p.x + p.y) * p.z);
  }
`;

const VERTEX_DECL = /* glsl */ `
  varying vec3 vWinPos;
  varying vec3 vWinNrm;
`;

const FRAGMENT_DECL = /* glsl */ `
  uniform float uNight;
  uniform float uLitShare;
  uniform float uWinGlow;
  varying vec3 vWinPos;
  varying vec3 vWinNrm;
  ${HASH}
`;

const FRAGMENT_BODY = /* glsl */ `
  #include <emissivemap_fragment>
  {
    vec3 wn = normalize(vWinNrm);
    // Vertical faces only, and not the ground storey's first metre.
    float wall = (1.0 - smoothstep(0.2, 0.4, abs(wn.y))) * step(0.6, vWinPos.y);
    vec2 face = normalize(wn.xz + vec2(1e-5));
    float along = dot(vWinPos.xz, vec2(-face.y, face.x));
    vec2 cell = vec2(along / 2.6, vWinPos.y / 3.3);
    vec2 id = floor(cell);
    vec2 inside = abs(fract(cell) - 0.5) - 0.3;
    vec2 aa = fwidth(cell);
    float pane = (1.0 - smoothstep(-aa.x, aa.x, inside.x)) * (1.0 - smoothstep(-aa.y, aa.y, inside.y)) * wall;
    // The wall's plane (to the half metre), so two walls with the same column and storey differ.
    float plane = floor(dot(vWinPos.xz, face) * 2.0 + 0.5);
    vec3 key = vec3(id.x, id.y, plane);
    float lit = step(windowHash(key, 0.0), uLitShare);
    float cool = step(windowHash(key, 1.0), 0.12);
    // C1 fix 9: a quarter of the windows, but not all of them the same: a long tail from dim to bright, so a block reads
    // as a city rather than a grid of equal light.
    float level = 0.28 + 1.08 * pow(windowHash(key, 2.0), 1.7);
    vec3 warm = vec3(1.0, 0.62, 0.30);
    vec3 pale = vec3(0.78, 0.88, 1.0);
    // Glass is a little darker than the wall, more so at night when the lit ones are bright against it.
    diffuseColor.rgb *= 1.0 - pane * mix(0.12, 0.35, uNight);
    totalEmissiveRadiance += mix(warm, pale, cool) * level * 1.05 * lit * pane * uWinGlow;
  }
`;

/** Patches the building material to light its windows, once: its program is cached under its own key. */
export function lightWindows(material: Material): void {
  const standard = material as MeshStandardMaterial;
  if (!standard.isMeshStandardMaterial || standard.userData.windows) return;
  standard.userData.windows = true;
  standard.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.uniforms.uLitShare = windowLevel.share;
    shader.uniforms.uWinGlow = windowLevel.glow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n  vWinPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  vWinNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_DECL}`)
      .replace('#include <emissivemap_fragment>', FRAGMENT_BODY);
  };
  standard.customProgramCacheKey = () => 'garage-windows-1';
  standard.needsUpdate = true;
}
