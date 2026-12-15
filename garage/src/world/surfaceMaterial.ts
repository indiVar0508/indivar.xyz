// The street's own surfaces, painted from the carriageway's baked coordinates (tools/world/roadFrame.ts): the concrete
// of Marine Drive's carriageway with its joints, aggregate, tyre-polished wheel paths, repairs and drain grates; the
// markings worn and never white; and the kerbs painted in alternating black and yellow blocks. The promenade's kerb has
// its own coordinates (tools/world/mesh.ts's projectSt), so it is painted too.
//
// Every tile material takes this one patch (`surface` below), with a uniform kind per material deciding what it does, so
// the whole world still links a single MeshStandardMaterial program: three's program cache key is the onBeforeCompile
// function's own source (`Material.customProgramCacheKey`), and it is the same function object for all of them. Materials
// with kind 0 (the ground, the roofs, the sea wall) run one uniform branch and change nothing.
//
// Nothing here is a texture and nothing is per frame: the geometry carries s (metres along the way), t (metres across from
// the centreline) and k (metres inside the kerb), and the shader reads them.

import type { Material, MeshStandardMaterial } from 'three';

/** What a material's surface is: the kinds the patch knows. `none` and `building` are patched only to share the program. */
export const SURFACE_KIND = { none: 0, concrete: 1, marking: 2, kerb: 3 } as const;
export type SurfaceKind = (typeof SURFACE_KIND)[keyof typeof SURFACE_KIND];

/** The concrete's own colour (sRGB), the markings' (worn, never pure white) and the kerb blocks': yellow and black. */
export const CONCRETE = 0x8d8b86;
export const MARKING = 0xe6e2d6;
export const KERB_YELLOW = 0xd8b43a;
export const KERB_BLACK = 0x222222;

const VERTEX_DECL = /* glsl */ `
  attribute vec3 _st;
  varying vec3 vSt;
`;

const FRAGMENT_DECL = /* glsl */ `
  uniform float uSurfaceKind;
  varying vec3 vSt;

  float stHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  // Value noise, bilinear on a hash lattice: the concrete's slow blotches and the paint's weathering.
  float stNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(stHash(i), stHash(i + vec2(1.0, 0.0)), u.x), mix(stHash(i + vec2(0.0, 1.0)), stHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }

  // A line at every whole step of \`x\`, \`halfWidth\` metres wide, antialiased by the pixel's own footprint.
  float stLine(float x, float halfWidth) {
    float f = fract(x);
    float d = min(f, 1.0 - f);
    float w = fwidth(x);
    return 1.0 - smoothstep(halfWidth, halfWidth + w * 1.5 + 1e-4, d);
  }
`;

// The concrete: panels ~4.5 m long between transverse joints slightly out of true, a longitudinal joint at each lane
// line, fine aggregate, two darker tyre-polished bands in each lane's wheel paths, a few repaired patches per 100 m,
// a dirtier gutter, and a drain grate every 25-40 m along each kerb.
const CONCRETE_BODY = /* glsl */ `
  {
    float s = vSt.x;
    float t = vSt.y;
    float k = vSt.z;
    vec3 concrete = diffuseColor.rgb;
    // Panels: 4.5 m between joints, each panel's joint a few centimetres out of true, and a fainter line across the
    // middle of the pour every second panel.
    float panel = s / 4.5;
    float id = floor(panel);
    float f = fract(panel + (stHash(vec2(id, 7.0)) - 0.5) * 0.03);
    float joint = max(1.0 - smoothstep(0.012, 0.016 + fwidth(panel) * 1.5, min(f, 1.0 - f)), 0.0);
    // Every pour is its own mix: a panel a little lighter or darker than its neighbour, which is what makes a concrete
    // road read as slabs rather than a sheet.
    concrete *= 0.92 + 0.16 * stHash(vec2(id, 1.7));
    concrete *= 1.0 - 0.62 * joint;
    // Longitudinal joints along the lane lines, on the carriageway's own strips only.
    float onStrip = step(0.0, k);
    float laneLine = stLine((t - 1.6) / 3.2, 0.006);
    concrete *= 1.0 - 0.42 * laneLine * onStrip;
    // The concrete itself: slow blotches, then the aggregate's grain.
    concrete *= 0.94 + 0.12 * (stNoise(vec2(s * 0.12, t * 0.24)) - 0.5) + 0.07 * (stNoise(vec2(s * 0.75, t * 1.35)) - 0.5);
    concrete *= 0.94 + 0.12 * stHash(floor(vec2(s, t) * 11.0));
    // Tyre-polished bands: 0.6 m wide, 0.9 m either side of each lane's centre.
    float lane = floor(t / 3.2 + 0.5) * 3.2;
    float wheel = 1.0 - smoothstep(0.26, 0.42, abs(abs(t - lane) - 0.9));
    concrete *= 1.0 - 0.22 * wheel * onStrip;
    // The gutter: dirtier, a shade darker, in the last half metre before the kerb.
    concrete *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, 0.5, k)) * onStrip;
    // A few repairs per 100 m: small darker rectangles, a lane and a half wide at most, with a soft edge.
    vec2 repairCell = floor(vec2(s / 11.0, t / 2.4));
    vec2 repairF = fract(vec2(s / 11.0, t / 2.4));
    float repair = step(stHash(repairCell + 0.5), 0.3) * smoothstep(0.08, 0.16, repairF.x) * smoothstep(0.52, 0.44, repairF.x) *
      smoothstep(0.12, 0.2, repairF.y) * smoothstep(0.78, 0.7, repairF.y);
    concrete *= 1.0 - 0.16 * repair;
    // A drain grate every 25-40 m along each kerb, its dark slots across the flow.
    float side = t < 0.0 ? 17.0 : 0.0;
    float grateCell = floor((s + side) / 33.0);
    float along = mod(s + side, 33.0);
    float start = 3.0 + 26.0 * stHash(vec2(grateCell, 13.0));
    float grate = step(start, along) * step(along, start + 0.75) * step(0.02, k) * (1.0 - step(0.5, k));
    float slots = step(0.45, fract(k * 8.0));
    concrete = mix(concrete, mix(vec3(0.012), vec3(0.20), slots), grate);
    diffuseColor.rgb = concrete;
  }
`;

// Worn paint: the marking's colour faded and broken up along its length, never pure white (the material's own colour).
const MARKING_BODY = /* glsl */ `
  {
    float s = vSt.x;
    float t = vSt.y;
    float wear = 0.62 + 0.38 * stNoise(vec2(s * 1.7, t * 7.0));
    float broken = smoothstep(0.18, 0.55, stNoise(vec2(s * 4.5, t * 13.0)) * 0.7 + 0.35);
    float edge = 1.0 - 0.35 * stNoise(vec2(s * 9.0, t * 22.0));
    vec3 paint = diffuseColor.rgb * wear * edge;
    vec3 concrete = vec3(0.26, 0.255, 0.24);
    diffuseColor.rgb = mix(concrete, paint, mix(0.45, 1.0, broken * wear));
  }
`;

// The kerb: black and yellow blocks about a metre each, weathered, on the face and the first 0.3 m of the top (both have
// their own metres: along the kerb, and out from it, which is 0 on the face).
const KERB_BODY = /* glsl */ `
  {
    float s = vSt.x;
    float across = vSt.y;
    float band = 1.0 - smoothstep(0.26, 0.36, across);
    float block = step(0.5, fract(s / 2.0));
    vec3 paint = mix(vec3(0.016), vec3(0.69, 0.45, 0.04), block);
    float wear = 0.82 + 0.18 * stNoise(vec2(s * 2.6, across * 9.0));
    float chips = smoothstep(0.08, 0.3, stNoise(vec2(s * 14.0, across * 20.0)) + 0.15);
    diffuseColor.rgb = mix(diffuseColor.rgb, paint * wear, band * chips);
  }
`;

const FRAGMENT_BODY = /* glsl */ `
  #include <color_fragment>
  if (uSurfaceKind > 0.5) {
    if (uSurfaceKind < 1.5) {
      ${CONCRETE_BODY}
    } else if (uSurfaceKind < 2.5) {
      ${MARKING_BODY}
    } else {
      ${KERB_BODY}
    }
  }
`;

/** The one onBeforeCompile every tile material takes: the same function object, so three links one program for them all. */
function surface(this: MeshStandardMaterial, shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string }): void {
  const kind = (this.userData.surfaceKind as number | undefined) ?? 0;
  shader.uniforms.uSurfaceKind = { value: kind };
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERTEX_DECL}`).replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSt = _st;');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${FRAGMENT_DECL}`).replace('#include <color_fragment>', FRAGMENT_BODY);
}

/** Gives `material` the street's surface of `kind`. Called once per name as the tiles' materials are shared (Area.tsx). */
export function surfaceOf(material: Material, kind: SurfaceKind): void {
  const standard = material as MeshStandardMaterial;
  if (!standard.isMeshStandardMaterial || standard.userData.surface !== undefined) return;
  standard.userData.surface = true;
  standard.userData.surfaceKind = kind;
  standard.onBeforeCompile = surface;
}
