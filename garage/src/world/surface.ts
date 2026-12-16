// The sea face's two dressed surfaces, in one shader patch: the promenade's paving and the sitting wall (spec 2026-12-14
// §4, items 1 and 2 of the cross-section).
//
// ONE onBeforeCompile, shared by both materials. It is written once, with one `customProgramCacheKey`, so the two baked
// materials (both plain glTF MeshStandardMaterials) link the SAME program: the patch costs the world one shader program,
// not two. What it draws is chosen by a uniform (`uSurfaceKind`), not by a #define, so the shader source is identical for
// both and the program cache can share it.
//
// Everything it needs comes from WORLD POSITION, never from UVs (the tiles are baked without them):
//
// - Paving (the promenade's material): 1.0 × 0.6 m slabs with a per-slab tint of ±4% (a hash of the slab's id), darker
//   joints 4–5 cm wide, and a 0.3 m strip along the road darkened to the kerb (distance to the seaward kerb line, handed to
//   the shader as a polyline, like the foam's shore). The grid is aligned to the world axes: the stretch runs north–south,
//   so the slabs lie across the promenade and along it.
// - The wall (its material): a light-grey, weathered face whose every ~2 m panel is tinted a little differently, a darker
//   damp band at its foot (up to 0.42 m, on a vertical face), and a touch of extra light where the surface faces the sky,
//   which is the rolled top catching it.
//
// The bake's own colours are the bases (tools/world/tiles.ts: `promenade` #b9b4a8, `wall` #a9a69e); this only varies them.
import type { Material, MeshStandardMaterial, Vector2 } from 'three'
import { Vector2 as Vec2 } from 'three'

/** The program cache key both patched materials share: one program for the promenade and the wall together. */
export const SURFACE_PATCH = 'drive-surface-v1'
/** How many points of the kerb line the shader holds (the baked seaward kerb has 37; the bake's tests hold it under this). */
export const SURFACE_LINES_MAX = 64

/** The uniforms every patched material reads: the kerb line (shared by both materials, so one update reaches them), and
 *  the kind (0 paving, 1 wall), which is the material's own. */
const kerb = { value: Array.from({ length: SURFACE_LINES_MAX }, () => new Vec2()) as Vector2[] }
const kerbCount = { value: 0 }

const GLSL = /* glsl */ `
  #define SURFACE_LINES_MAX ${SURFACE_LINES_MAX}
  uniform vec2 uSurfaceKerb[SURFACE_LINES_MAX];
  uniform int uSurfaceKerbCount;
  uniform float uSurfaceKind;
  varying vec3 vSurfaceWorld;
  varying vec3 vSurfaceNormal;

  // Metres from the nearest point of a polyline, in plan (the kerb the promenade's road-side strip follows).
  float surfaceLineDistance(vec2 q) {
    float best = 1.0e9;
    for (int i = 0; i < SURFACE_LINES_MAX - 1; i++) {
      if (i >= uSurfaceKerbCount - 1) break;
      vec2 a = uSurfaceKerb[i];
      vec2 ab = uSurfaceKerb[i + 1] - a;
      float t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1.0e-6), 0.0, 1.0);
      best = min(best, length(q - (a + ab * t)));
    }
    return best;
  }

  float surfaceHash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  // The paving: slabs of 1.0 x 0.6 m with darker joints, a per-slab tint, and the kerb strip along the road.
  vec3 pavingTint(vec3 col, vec2 q) {
    vec2 cell = vec2(1.0, 0.6);
    vec2 id = floor(q / cell);
    vec2 f = fract(q / cell);
    float edge = min(min(f.x, 1.0 - f.x) * cell.x, min(f.y, 1.0 - f.y) * cell.y);
    float joint = 1.0 - smoothstep(0.02, 0.05, edge);
    col *= 1.0 + (surfaceHash(id) - 0.5) * 0.08;
    col *= 1.0 - joint * 0.34;
    float kerbDistance = surfaceLineDistance(q);
    col *= mix(1.0, 0.7, 1.0 - smoothstep(0.24, 0.32, kerbDistance));
    return col;
  }

  // The wall: its panels, its damp foot, and the sky's light on the rolled top.
  vec3 wallTint(vec3 col, vec3 world, vec3 normal) {
    col *= 1.0 + (surfaceHash(vec2(floor(world.z * 0.5), 3.0)) - 0.5) * 0.07;
    float vertical = clamp(1.0 - abs(normal.y), 0.0, 1.0);
    float damp = (1.0 - smoothstep(0.12, 0.42, world.y)) * vertical;
    col = mix(col, col * vec3(0.6, 0.64, 0.58), damp * 0.85);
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
  patched.onBeforeCompile = (shader) => {
    shader.uniforms.uSurfaceKerb = kerb
    shader.uniforms.uSurfaceKerbCount = kerbCount
    shader.uniforms.uSurfaceKind = kindUniform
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
        '#include <color_fragment>\n diffuseColor.rgb = uSurfaceKind > 0.5 ? wallTint(diffuseColor.rgb, vSurfaceWorld, normalize(vSurfaceNormal)) : pavingTint(diffuseColor.rgb, vSurfaceWorld.xz);',
      )
  }
  // One key for both kinds: the kind is a uniform, so the source is one source and the renderer links one program.
  patched.customProgramCacheKey = () => SURFACE_PATCH
}

/** The kerb line the paving's road-side strip is measured from: area.json's `seaface.kerb` (set when the area arrives). */
export function setSurfaceKerb(line: readonly (readonly [number, number])[] | undefined): void {
  const count = Math.min(line?.length ?? 0, SURFACE_LINES_MAX)
  kerbCount.value = count
  for (let i = 0; i < SURFACE_LINES_MAX; i++) {
    const point = line?.[Math.min(i, count - 1)]
    kerb.value[i]!.set(point?.[0] ?? 0, point?.[1] ?? 0)
  }
}
