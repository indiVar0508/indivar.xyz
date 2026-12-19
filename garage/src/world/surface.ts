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
import { RELIEF_GLSL, reliefApply } from './runek/street/relief'

/** The program cache key both patched materials share: one program for the promenade and the wall together. */
export const SURFACE_PATCH = 'drive-surface-v2'

/** Whether a material is one of the patched surfaces (the promenade's or the wall's): it links its own program, so the
 *  world's compile schedule has to give it an entry of its own (CompileWorld.tsx). */
export const surfacePatched = (material: { userData?: Record<string, unknown> }): boolean => material.userData?.surfacePatched === true
const GLSL = /* glsl */ `
  uniform float uSeaSurfaceKind;
  varying vec3 vSurfaceWorld;
  varying vec3 vSurfaceNormal;
  ${RELIEF_GLSL}

  float surfaceHash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  // The value noise's own hash, for its whole-number cells: small multipliers (the street's stHash form), so a cell's
  // number keeps its fraction. surfaceHash's 127.1 and 311.7 leave a whole number only 0.1·x and 0.7·y of fraction (ten
  // values each), and at the drive's 22 cells a metre float32 loses even those within a few hundred metres: the grain went
  // blocky at the start and flat further on. surfaceHash stays for the slabs' and panels' own looks.
  float surfaceCellHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  // Value noise on that hash: smooth, four hashes. The grain, the patches and the streaks all take it.
  float surfaceNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(surfaceCellHash(i), surfaceCellHash(i + vec2(1.0, 0.0)), u.x), mix(surfaceCellHash(i + vec2(0.0, 1.0)), surfaceCellHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }

  // The paving: 1.0 x 0.6 m slabs, 12–16 mm joints 12–16% darker, a per-slab tint, and the kerb strip along the road
  // (measured with the coast's field). The joints are antialiased with the pixel's own derivative, so they stay a hairline
  // where the slab is far away instead of turning into a dark grid, and they fade out over 25–60 m where a joint is under
  // a pixel: round 1's 4–5 cm joints at 34% were the grid that competed with the coast.
  //
  // S5 adds relief and weather: each slab lies at its own slight angle (a rocking paver catches a low sun differently from
  // its neighbours: the one thing that makes a flat plane read as laid stone), the edges are bevelled, the joints cut, the
  // surface has grain at two scales within 14 m, and broad patches of damp and dust break the repeat. \`height\` is metres.
  vec3 pavingTint(vec3 col, vec2 q, inout float height, inout vec2 grad, float grain) {
    vec2 cell = vec2(1.0, 0.6);
    vec2 id = floor(q / cell);
    vec2 f = fract(q / cell);
    float edge = min(min(f.x, 1.0 - f.x) * cell.x, min(f.y, 1.0 - f.y) * cell.y);
    float hair = fwidth(edge);
    float jointHalf = 0.007 + 0.001 * surfaceHash(id * 3.0);   // 12–16 mm of joint, not one width everywhere
    float joint = 1.0 - smoothstep(jointHalf - hair, jointHalf + hair, edge);
    float dist = distance(cameraPosition, vSurfaceWorld);
    float fade = 1.0 - smoothstep(25.0, 60.0, dist);
    float slab = surfaceHash(id);
    col *= 1.0 + (slab - 0.5) * 0.08 * fade;
    col *= 1.0 - joint * 0.14 * fade;
    // A slab's own tilt is up to ~1.2%, its bevel 1.5 mm in the outer 2 cm and its joint cut 3.5 mm.
    // The slabs' relief is analytic: a slab is flat on top with a bevel and a cut round it, a rocking paver has its own tilt, and
    // the nearest edge is always axis-aligned, so the height's slope across the world is known exactly (no screen derivative,
    // so a joint at a grazing angle cannot stair-step). Profiles are never narrower than ~4 pixels, which is what keeps them
    // smooth on screen, and everything fades out by 35 m.
    vec2 tilt = (vec2(surfaceHash(id + 11.0), surfaceHash(id + 23.0)) - 0.5) * 0.024;
    float rock = dot(tilt, (f - 0.5) * cell);
    float bw = max(0.02, hair * 4.0);
    float cw = max(0.014, hair * 4.0);
    float xb = clamp(edge / bw, 0.0, 1.0);
    float bevel = xb * xb * (3.0 - 2.0 * xb);
    float dBevel = 6.0 * xb * (1.0 - xb) / bw;
    float xc = clamp(edge / cw, 0.0, 1.0);
    float cut = 1.0 - xc * xc * (3.0 - 2.0 * xc);
    float dCut = -6.0 * xc * (1.0 - xc) / cw;
    // The nearest edge's direction: the edge distance grows away from it.
    vec2 toEdge = vec2(min(f.x, 1.0 - f.x) * cell.x, min(f.y, 1.0 - f.y) * cell.y);
    vec2 away = toEdge.x < toEdge.y ? vec2(f.x < 0.5 ? 1.0 : -1.0, 0.0) : vec2(0.0, f.y < 0.5 ? 1.0 : -1.0);
    // Gone before the profile gets wide enough to reach the slab's middle, where the nearest edge changes sides (the slope
    // would jump there): hair is metres a pixel across the joint, a profile is 4 of them wide, a slab 0.3 m to its middle.
    float reach = (1.0 - smoothstep(10.0, 35.0, dist)) * (1.0 - smoothstep(0.015, 0.05, hair));
    grad += (tilt * bevel + ((rock + 0.0015) * dBevel - 0.0035 * dCut) * away) * reach;
    // Broad patches of tone at tens of metres, from one noise (a second one for damp patches cost a measurable fraction of a millisecond and was not seen from the car).
    float patchTone = 0.5 * (sin(q.x * 0.19 + 0.8) * sin(q.y * 0.23 + 2.1) + 0.6 * sin(q.x * 0.071 + q.y * 0.11));
    col *= 1.0 + 0.14 * patchTone * (1.0 - 0.5 * smoothstep(80.0, 200.0, dist));
    // Grain within 14 m (the one lattice noise both surfaces share, taken in main) and a fine grit of sines on top of it:
    // sines are free of hashes, and at a millimetre deep nobody can tell they are not random.
    float nearK = 1.0 - smoothstep(6.0, 14.0, dist);
    float foot = max(fwidth(q.x), fwidth(q.y));
    float sand = 0.5 * sin(q.x * 397.0 + q.y * 251.0) * sin(q.y * 331.0 - q.x * 113.0) * (1.0 - smoothstep(0.12, 0.45, foot * 70.0));
    col *= 1.0 + (0.10 * grain + 0.05 * sand) * nearK;
    height += (0.0022 * grain + 0.0012 * sand) * nearK;
    return col;
  }

  // The wall: a coursed, sitting wall in 2 m coping panels with a seam between them, the sea's weather on its foot, rain
  // streaks down from its cap, and the sky's light on the rolled top. Round 1 had no seam and one soft damp band: it read as
  // a brown extrusion. S5 cuts the courses (0.3 m high, blocks 0.5-1.0 m long, staggered, each block its own tone and its
  // own height), darkens the foot with algae under a bleached salt line, and streaks it.
  vec3 wallTint(vec3 col, vec3 world, vec3 normal, inout float height, float grain) {
    float vertical = clamp(1.0 - abs(normal.y), 0.0, 1.0);
    float panel = floor(world.z / 2.0);
    col *= 1.0 + (surfaceHash(vec2(panel, 3.0)) - 0.5) * 0.09;
    // The seam: the joint between two 2 m panels of coping, 15 mm of shadow, antialiased like the paving's joints.
    float along = abs(fract(world.z / 2.0) - 0.5) * 2.0;
    float seam = 1.0 - smoothstep(0.008 - fwidth(along) * 0.006, 0.008 + fwidth(along) * 0.006, 1.0 - along);
    col *= 1.0 - seam * 0.22;
    float dist = distance(cameraPosition, world);
    float fade = 1.0 - smoothstep(25.0, 70.0, dist);
    // Courses: height above the promenade (y = 0.15) in 0.3 m rows; each row's blocks have their own length and stagger.
    float wy = world.y - 0.15;
    float row = floor(wy / 0.3);
    float rowF = fract(wy / 0.3);
    float blockLen = 0.5 + 0.5 * surfaceHash(vec2(row, 5.0));
    float bu = world.z / blockLen + surfaceHash(vec2(row, 9.0)) * 3.0;
    float blockId = floor(bu);
    float bf = fract(bu);
    float toBed = min(rowF, 1.0 - rowF) * 0.3;
    float toHead = min(bf, 1.0 - bf) * blockLen;
    float footW = max(fwidth(wy), fwidth(world.z));
    float mortar = 1.0 - smoothstep(0.004, 0.009 + footW, min(toBed, toHead));
    mortar *= (1.0 - smoothstep(0.03, 0.12, footW)) * vertical;
    float block = surfaceHash(vec2(blockId, row + 17.0));
    col *= 1.0 + (block - 0.5) * 0.12 * fade * vertical;
    col *= 1.0 - 0.30 * mortar;
    float mortarCut = (1.0 - smoothstep(0.0, max(0.012, footW * 2.5), min(toBed, toHead))) * (1.0 - smoothstep(0.03, 0.12, footW));
    height += (-0.006 * mortarCut + (block - 0.5) * 0.004 * fade * (1.0 - mortarCut)) * vertical;
    // The weather: algae-dark at the foot with a ragged top, a bleached salt line just above it, rain streaks from the cap.
    float ragged = 0.5 + 0.5 * sin(world.z * 7.3 + 2.0 * sin(world.z * 2.1));
    float low = 1.0 - smoothstep(0.02, 0.16 + 0.12 * ragged, wy);
    col = mix(col, col * vec3(0.52, 0.60, 0.48), low * 0.85 * vertical);
    float salt = smoothstep(0.14, 0.2, wy) * (1.0 - smoothstep(0.26, 0.4 + 0.1 * ragged, wy));
    col = mix(col, col * 1.18 + vec3(0.012, 0.012, 0.010), salt * 0.55 * vertical * fade);
    float streak = smoothstep(0.58, 0.84, surfaceNoise(vec2(world.z * 9.0, wy * 0.55 + 4.0)));
    col *= 1.0 - 0.16 * streak * smoothstep(0.1, 0.55, wy) * vertical * fade;
    col *= 1.0 + 0.16 * smoothstep(0.5, 0.95, normal.y);
    // Concrete's own grain within 14 m, on the same footing as the paving's (the shared noise, taken in main).
    float nearK = 1.0 - smoothstep(6.0, 14.0, dist);
    col *= 1.0 + 0.09 * grain * nearK;
    height += 0.0025 * grain * nearK;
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
        '#include <color_fragment>\n float seaH = 0.0;\n vec2 seaG = vec2(0.0);\n vec2 seaQ = uSeaSurfaceKind > 0.5 ? vec2(vSurfaceWorld.z + vSurfaceWorld.x, vSurfaceWorld.y) * 26.0 : vSurfaceWorld.xz * 22.0;\n float seaFoot = max(fwidth(seaQ.x), fwidth(seaQ.y));\n float seaGrain = 0.0;\n if (distance(cameraPosition, vSurfaceWorld) < 14.0) seaGrain = (surfaceNoise(seaQ) - 0.5) * (1.0 - smoothstep(0.35, 0.9, seaFoot));\n diffuseColor.rgb = uSeaSurfaceKind > 0.5 ? wallTint(diffuseColor.rgb, vSurfaceWorld, normalize(vSurfaceNormal), seaH, seaGrain) : pavingTint(diffuseColor.rgb, vSurfaceWorld.xz, seaH, seaG, seaGrain);',
      )
      // The relief after three's normal setup (the street patch put its own there first; both tilt the same normal).
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${reliefApply('seaH', '1.0')}\n normal = normalize(normal + (viewMatrix * vec4(-seaG.x, 0.0, -seaG.y, 0.0)).xyz);`)
  }
  // One key for both kinds: the kind is a uniform, so the source is one source and the renderer links one program.
  const street = patched.customProgramCacheKey.call(patched)
  patched.customProgramCacheKey = () => `${SURFACE_PATCH}|${street}`
}
