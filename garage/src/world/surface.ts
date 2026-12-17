// The sea face's two dressed surfaces, in one shader patch: the promenade's paving and the sitting wall (spec 2026-12-14
// §4, items 1 and 2 of the cross-section).
//
// ONE onBeforeCompile, shared by both materials. It is written once, with one `customProgramCacheKey`, so the two baked
// materials (both plain glTF MeshStandardMaterials) link the SAME program: the patch costs the world one shader program,
// not two. What it draws is chosen by a uniform (`uSeaSurfaceKind`), not by a #define, so the shader source is identical for
// both and the program cache can share it.
//
// Everything it needs comes from WORLD POSITION, never from UVs (the tiles are baked without them):
//
// - Paving (the promenade's material): 1.0 × 0.6 m slabs with a per-slab tint of ±4% (a hash of the slab's id), 12–16 mm
//   joints 12–16% darker, antialiased with the pixel's own derivative and faded out over 25–60 m. (Round 1 also darkened a
//   0.3 m strip along the kerb, measured by walking the kerb's 37-point line in every paving fragment; the strip is gone —
//   it was a third of what made the promenade busy at the coast — and with it the last per-fragment line walk.) The grid is
//   aligned to the world axes: the stretch runs north–south, so the slabs lie across the promenade and along it.
// - The wall (its material): a light-grey face of 2 m panels with a seam between them, weathered irregularly over its bottom
//   0.15–0.25 m, and a touch of extra light where the surface faces the sky, which is the rolled top catching it.
//
// The bake's own colours are the bases (tools/world/tiles.ts: `promenade` #b9b4a8, `wall` #a9a69e); this only varies them.
import type { Material, MeshStandardMaterial } from 'three'

/** The program cache key both patched materials share: one program for the promenade and the wall together. */
export const SURFACE_PATCH = 'drive-surface-v1'

/** Whether a material is one of the patched surfaces (the promenade's or the wall's): it links its own program, so the
 *  world's compile schedule has to give it an entry of its own (CompileWorld.tsx). */
export const surfacePatched = (material: { userData?: Record<string, unknown> }): boolean => material.userData?.surfacePatched === true
const GLSL = /* glsl */ `
  uniform float uSeaSurfaceKind;
  varying vec3 vSurfaceWorld;
  varying vec3 vSurfaceNormal;

  float surfaceHash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  // The paving: 1.0 x 0.6 m slabs, 12–16 mm joints 12–16% darker, a per-slab tint, and the kerb strip along the road
  // (measured with the coast's field). The joints are antialiased with the pixel's own derivative, so they stay a hairline
  // where the slab is far away instead of turning into a dark grid, and they fade out over 25–60 m where a joint is under
  // a pixel: round 1's 4–5 cm joints at 34% were the grid that competed with the coast.
  vec3 pavingTint(vec3 col, vec2 q) {
    vec2 cell = vec2(1.0, 0.6);
    vec2 id = floor(q / cell);
    vec2 f = fract(q / cell);
    float edge = min(min(f.x, 1.0 - f.x) * cell.x, min(f.y, 1.0 - f.y) * cell.y);
    float hair = fwidth(edge);
    float jointHalf = 0.007 + 0.001 * surfaceHash(id * 3.0);   // 12–16 mm of joint, not one width everywhere
    float joint = 1.0 - smoothstep(jointHalf - hair, jointHalf + hair, edge);
    float fade = 1.0 - smoothstep(25.0, 60.0, distance(cameraPosition, vSurfaceWorld));
    col *= 1.0 + (surfaceHash(id) - 0.5) * 0.08 * fade;
    col *= 1.0 - joint * 0.14 * fade;
    return col;
  }

  // The wall: 2 m panels with a seam between them, a weathered foot (0.15–0.25 m, irregular), and the sky's light on the
  // rolled top. Round 1 had no seam and one soft damp band: it read as a brown extrusion.
  vec3 wallTint(vec3 col, vec3 world, vec3 normal) {
    float panel = floor(world.z / 2.0);
    col *= 1.0 + (surfaceHash(vec2(panel, 3.0)) - 0.5) * 0.09;
    // The seam: the joint between two 2 m panels of coping, 15 mm of shadow, antialiased like the paving's joints.
    float along = abs(fract(world.z / 2.0) - 0.5) * 2.0;
    float seam = 1.0 - smoothstep(0.008 - fwidth(along) * 0.006, 0.008 + fwidth(along) * 0.006, 1.0 - along);
    col *= 1.0 - seam * 0.22;
    float vertical = clamp(1.0 - abs(normal.y), 0.0, 1.0);
    // Weathering at the foot: a mottled band whose top wanders between 0.15 and 0.25 m, not a straight line.
    float foot = 0.15 + 0.1 * surfaceHash(vec2(floor(world.z * 0.7), 7.0));
    float damp = (1.0 - smoothstep(foot, foot + 0.03, world.y)) * vertical;
    float mottle = 0.75 + 0.25 * surfaceHash(vec2(floor(world.z * 4.0), floor(world.y * 30.0)));
    col = mix(col, col * vec3(0.58, 0.62, 0.56) * mottle, damp * 0.9);
    col *= 1.0 + 0.16 * smoothstep(0.5, 0.95, normal.y);
    return col;
  }
`

/** The surfaces the patch dresses: the promenade's paving, and the wall. */
export type SurfaceKind = 'paving' | 'wall'

/**
 * Patches one baked material (the promenade's or the wall's) with the shared surface shader. Called once a material: a
 * tile's materials are shared by name (Area.tsx's shareMaterials), so the first one carries the patch for all of them.
 */
export function patchSurface(material: Material, kind: SurfaceKind): void {
  const patched = material as MeshStandardMaterial
  if (patched.userData.surfacePatched) return
  patched.userData.surfacePatched = true
  const kindUniform = { value: kind === 'wall' ? 1 : 0 }
  // Chained after the street's patch (surfaceMaterial.ts), which every tile material takes: that runs first, and this
  // one's colour line goes in right after the colour include, so the paving is drawn before the street's kerb paint.
  const previous = patched.onBeforeCompile
  patched.onBeforeCompile = function (this: MeshStandardMaterial, shader, renderer) {
    previous?.call(this, shader, renderer)
    shader.uniforms.uSeaSurfaceKind = kindUniform
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurfaceWorld;\nvarying vec3 vSurfaceNormal;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n vSurfaceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\n vSurfaceNormal = normalize(mat3(modelMatrix) * objectNormal);',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n diffuseColor.rgb = uSeaSurfaceKind > 0.5 ? wallTint(diffuseColor.rgb, vSurfaceWorld, normalize(vSurfaceNormal)) : pavingTint(diffuseColor.rgb, vSurfaceWorld.xz);',
      )
  }
  // One key for both kinds: the kind is a uniform, so the source is one source and the renderer links one program.
  const street = patched.customProgramCacheKey.call(patched)
  patched.customProgramCacheKey = () => `${SURFACE_PATCH}|${street}`
}
