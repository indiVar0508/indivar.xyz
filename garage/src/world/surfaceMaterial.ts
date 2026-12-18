// The street's own surfaces, painted from the carriageway's baked coordinates (tools/world/roadFrame.ts): the concrete
// of Marine Drive's carriageway with its joints, aggregate, tyre-polished wheel paths, repairs and drain grates; the
// markings worn and never white; and the kerbs painted in alternating black and yellow blocks. The promenade's kerb has
// its own coordinates (tools/world/mesh.ts's projectSt), so it is painted too.
//
// Every tile material takes this one patch (`surface` below), with a uniform kind per material deciding what it does, so
// the whole world still links a single MeshStandardMaterial program: the patch composes with any onBeforeCompile already
// on the material (a later scene's promenade or facade shader) and the program's key is a stable one per kind chain
// (`surfaceOf`). Materials with kind 0 (the ground, the roofs, the sea wall) run one uniform branch and change nothing.
//
// Nothing here is a texture and nothing is per frame: the geometry carries s (metres along the way), t (metres across from
// the centreline) and, for the carriageway, the strip's half-width. The shader computes the distance to the kerb per
// fragment as `half - abs(t)` (RD1 fix 1): a baked `half - |t|` would be a tent folded at both kerbs and would put the
// drains in the lanes.

import type { Material, MeshStandardMaterial } from 'three';
import { night } from './night';

/** What a material's surface is: the kinds the patch knows. `none` and `building` are patched only to share the program. */
export const SURFACE_KIND = { none: 0, concrete: 1, marking: 2, kerb: 3 } as const;
export type SurfaceKind = (typeof SURFACE_KIND)[keyof typeof SURFACE_KIND];

/** The concrete's own colour (sRGB), the markings' (worn, never pure white) and the kerb blocks': dusty yellow and black. */
export const CONCRETE = 0x8d8b86;
export const MARKING = 0xe6e2d6;
export const KERB_YELLOW = 0xc7a448;
export const KERB_BLACK = 0x222222;

/** The concrete's pattern, as the shader draws it and as the tests measure it (RD1 fix 10). Distances are metres. */
export const CONCRETE_LOOK = {
  /** The pour's length: a transverse joint every 4.5 m, 15-25 mm wide (`joint` half-widths) and `jointDark` darker. */
  panel: 4.5,
  joint: 0.0075,
  jointWide: 0.0125,
  jointDark: 0.3,
  /** One lane's width, from the strip's own half-width: lane joints and wheel paths follow any lane count. */
  lane: 3.2,
  /** The tyre-polished bands 0.9 m either side of a lane's centre, `wheelDark` darker, 0.6 m wide. */
  wheelAt: 0.9,
  wheelDark: 0.12,
  /** The aggregate: value noise on a `aggregate`-cells-a-metre lattice (3.5 cm), `grain` deep, faded by the pixel's own footprint. */
  aggregate: 28.5,
  grain: 0.16,
  /** A repaired rectangle every 11 m x 2.4 m cell, `patches` of them, `patchDark` darker. */
  patchCell: [11, 2.4] as const,
  patches: 0.3,
  patchDark: 0.15,
  /** One drain grate a kerb every `drainEvery` +/- `drainJitter` m (25-40 m), `drainLength` m long, in the outer `drainInset` m. */
  drainEvery: 32.5,
  drainJitter: 7.5,
  drainLength: 0.75,
  drainInset: 0.6,
  /** The lift the unlit pavement gets at night, linear (display #242735 after ACES at the night preset's exposure). */
  nightLift: [0.02, 0.0225, 0.038] as const,
} as const;

/** The kerb's pattern: a block a `block` metre, its length jittered by `blockJitter` (0.85-1.15 m long), painted `blockBand` out across the top. */
export const KERB_LOOK = { block: 1, blockJitter: 0.15, band: 0.26, bandEdge: 0.36 } as const;

/** The worn markings' chips: `share` of the edge's length, `depth` 3-15 cm back from the edge (fractions of a metre). */
export const MARKING_LOOK = { chipShare: 0.1, chipDepth: [0.03, 0.15] as const } as const;

/** Metres inside the carriageway's kerb at a baked place (`_ST`): half the strip's width less |t|, the shader's own line. */
export const kerbDistanceOf = ([, t, half]: [number, number, number]): number => half - Math.abs(t);

/** The centre of the lane `t` falls in, in metres across, from the strip's own half-width: lane 1's centre is half a lane
 *  from one kerb, and every lane after it a lane further. The shader's own `lane` line, for any lane count (RD1 fix 6). */
export const laneCentreOf = (t: number, half: number): number => -half + CONCRETE_LOOK.lane / 2 + Math.floor((t + half - CONCRETE_LOOK.lane / 2) / CONCRETE_LOOK.lane + 0.5) * CONCRETE_LOOK.lane;


// A GLSL float literal: always with a decimal point, so `11` does not come out as an int.
const f = (value: number): string => {
  const text = Number(value.toFixed(4)).toString();
  return /[.e]/.test(text) ? text : `${text}.0`;
};
const vec3 = ([r, g, b]: readonly [number, number, number]): string => `vec3(${f(r)}, ${f(g)}, ${f(b)})`;

const VERTEX_DECL = /* glsl */ `
  attribute vec3 _st;
  varying vec3 vSt;
`;

const FRAGMENT_DECL = /* glsl */ `
  uniform float uSurfaceKind;
  uniform float uNight;
  varying vec3 vSt;

  float stHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  // Value noise, bilinear on a hash lattice: the concrete's aggregate and the paint's weathering. Four hashes.
  float stNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(stHash(i), stHash(i + vec2(1.0, 0.0)), u.x), mix(stHash(i + vec2(0.0, 1.0)), stHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }

  // A line at every whole step of \`x\`, \`halfWidth\` wide, antialiased by the pixel's own footprint.
  float stLine(float x, float halfWidth) {
    float f = fract(x);
    float d = min(f, 1.0 - f);
    float w = fwidth(x);
    return 1.0 - smoothstep(halfWidth, halfWidth + w * 1.5 + 1e-4, d);
  }
`;

// The concrete: panels ~4.5 m long between transverse joints slightly out of true, a longitudinal joint at each lane
// line, fine aggregate, two darker tyre-polished bands in each lane's wheel paths, a few repaired patches per 100 m,
// a dirtier gutter, and a drain grate every 25-40 m in the gutter of each kerb.
//
// Cost: seven hashes a fragment at worst (one panel, four aggregate, one repair, one drain). Everything finer than the
// pixel's footprint is faded out by `foot` (metres a pixel along the road) rather than aliasing: the joints, the
// aggregate and the patches.
const CONCRETE_BODY = /* glsl */ `
  {
    float s = vSt.x;
    float t = vSt.y;
    // The kerb distance, per fragment, from the strip's own half-width (RD1 fix 1).
    float k = vSt.z - abs(t);
    vec3 concrete = diffuseColor.rgb;
    // The pixel's footprint along the road (m a pixel): detail finer than this is faded, never aliased.
    float foot = fwidth(s);

    // The pour: one hash a panel for its joint's place and its own shade.
    float panel = s / ${f(CONCRETE_LOOK.panel)};
    float id = floor(panel);
    float h = stHash(vec2(id, 7.0));
    float f = fract(panel + (h - 0.5) * 0.03);
    // A transverse joint ${f(CONCRETE_LOOK.joint * 1000)}-${f(CONCRETE_LOOK.jointWide * 1000)} mm wide, darker, out of true.
    float toJoint = min(f, 1.0 - f) * ${f(CONCRETE_LOOK.panel)};
    float joint = 1.0 - smoothstep(${f(CONCRETE_LOOK.joint)}, max(${f(CONCRETE_LOOK.jointWide)}, ${f(CONCRETE_LOOK.joint)} + foot), toJoint);
    joint *= 1.0 - smoothstep(0.02, 0.10, foot);
    // Every pour is its own mix: a panel a little lighter or darker than its neighbour.
    concrete *= 0.92 + 0.16 * h;
    concrete *= 1.0 - ${f(CONCRETE_LOOK.jointDark)} * joint;
    // Longitudinal joints along the lane lines, from the strip's own half-width, so any lane count is right (the two
    // kerbs are not lane lines: the gate on k skips them).
    float onStrip = step(0.0, k);
    float laneLine = stLine((t + vSt.z) / ${f(CONCRETE_LOOK.lane)}, 0.006) * onStrip * smoothstep(0.06, 0.25, k);
    concrete *= 1.0 - 0.35 * laneLine;
    // The aggregate: value noise at ~3.5 cm, its amplitude faded by the pixel's footprint, so it neither shimmers nor
    // tiles in the distance. Slow blotches need no hashes: a pair of long sines is smooth at any distance.
    concrete *= 1.0 + 0.02 * (sin(s * 0.31) * sin(t * 0.57 + 1.3) + sin(s * 0.13 + t * 0.21));
    float grain = stNoise(vec2(s, t) * ${f(CONCRETE_LOOK.aggregate)}) - 0.5;
    grain *= 1.0 - smoothstep(0.35, 0.9, foot * ${f(CONCRETE_LOOK.aggregate)});
    concrete *= 1.0 + ${f(CONCRETE_LOOK.grain)} * grain;
    // Tyre-polished bands: 0.6 m wide, 0.9 m either side of each lane's centre, from the strip's own half-width.
    float lane = -vSt.z + ${f(CONCRETE_LOOK.lane / 2)} + floor((t + vSt.z - ${f(CONCRETE_LOOK.lane / 2)}) / ${f(CONCRETE_LOOK.lane)} + 0.5) * ${f(CONCRETE_LOOK.lane)};
    float wheel = 1.0 - smoothstep(0.26, 0.42, abs(abs(t - lane) - ${f(CONCRETE_LOOK.wheelAt)}));
    concrete *= 1.0 - ${f(CONCRETE_LOOK.wheelDark)} * wheel * onStrip;
    // The gutter: dirtier, a shade darker, in the last half metre before the kerb.
    concrete *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, 0.5, k)) * onStrip;
    // A few repairs per 100 m: small darker rectangles, a lane and a half wide at most, with a soft edge, faded by the
    // footprint once a pixel is wider than they are.
    vec2 repairCell = floor(vec2(s / ${f(CONCRETE_LOOK.patchCell[0])}, t / ${f(CONCRETE_LOOK.patchCell[1])}));
    vec2 repairF = fract(vec2(s / ${f(CONCRETE_LOOK.patchCell[0])}, t / ${f(CONCRETE_LOOK.patchCell[1])}));
    float repair = step(stHash(repairCell + 0.5), ${f(CONCRETE_LOOK.patches)}) * smoothstep(0.08, 0.16, repairF.x) * (1.0 - smoothstep(0.44, 0.52, repairF.x)) *
      smoothstep(0.12, 0.2, repairF.y) * (1.0 - smoothstep(0.7, 0.78, repairF.y));
    concrete *= 1.0 - ${f(CONCRETE_LOOK.patchDark)} * repair * (1.0 - smoothstep(0.5, 2.0, foot));
    // A drain grate every 25-40 m along each kerb, in the outer 0.6 m, its dark slots across the flow.
    float side = t < 0.0 ? 17.0 : 0.0;
    float grateCell = floor((s + side) / ${f(CONCRETE_LOOK.drainEvery)});
    float along = mod(s + side, ${f(CONCRETE_LOOK.drainEvery)});
    float start = ${f(CONCRETE_LOOK.drainEvery / 2 - CONCRETE_LOOK.drainJitter / 2)} + ${f(CONCRETE_LOOK.drainJitter)} * stHash(vec2(grateCell, 13.0));
    float grate = step(start, along) * step(along, start + ${f(CONCRETE_LOOK.drainLength)}) * step(0.0, k) * (1.0 - step(${f(CONCRETE_LOOK.drainInset)}, k));
    float slots = step(0.45, fract(k * 8.0));
    concrete = mix(concrete, mix(vec3(0.012), vec3(0.20), slots), grate);
    diffuseColor.rgb = concrete;
    // At night the unlit pavement is lifted to a dark blue-grey (display #242735) so the concrete's joints still read
    // between the lamps' pools: an emissive lift, so the pools stay a light on the road, not a wall of amber.
    totalEmissiveRadiance += ${vec3(CONCRETE_LOOK.nightLift)} * uNight;
  }
`;

// Worn paint: faded a little along its length, never pure white (the material's own colour), and its edge lost in irregular
// 3-15 cm chips (RD1 fix 12): the bake writes the STRIPE's own signed transverse coordinate and half-width, so the edge
// distance `half - |t|` is computed per fragment — a chip is a bite out of the edge, not the whole stripe (C2fix item 2;
// the old unsigned third number was 0 at both edges of a rectangle, so the interpolation erased its interior). Eight
// hashes at worst.
const MARKING_BODY = /* glsl */ `
  {
    float s = vSt.x;
    float t = vSt.y;
    // Metres inside the painted edge: the stripe's own half-width less the distance from its centre (roadFrame.ts's
    // markingFrame), per fragment — a quad's four vertices are its edges, and its interior is a full half-width of paint.
    float edge = vSt.z - abs(t);
    // Where the paint has chipped away: about a tenth of its length, in runs a few metres long.
    float along = stNoise(vec2(s * 0.45, t * 3.0));
    float chipZone = smoothstep(0.76, 0.88, along);
    // How deep the bite goes: 3-15 cm back from the edge, irregular along the line.
    float chipDepth = mix(${f(MARKING_LOOK.chipDepth[0])}, ${f(MARKING_LOOK.chipDepth[1])}, stNoise(vec2(s * 1.7, t * 5.0)));
    float chip = chipZone * (1.0 - smoothstep(chipDepth - 0.01, chipDepth + 0.01, edge));
    float wear = 0.86 + 0.14 * stNoise(vec2(s * 1.3, t * 6.0));
    vec3 paint = diffuseColor.rgb * wear;
    vec3 concrete = vec3(0.26, 0.255, 0.24);
    diffuseColor.rgb = mix(paint, concrete, chip);
  }
`;

// The kerb: black and dusty yellow blocks a metre each (0.85-1.15 m, jittered), weathered, on the face and the first
// 0.3 m of the top (both have their own metres: along the kerb, and out from it, which is 0 on the face). Five hashes.
const KERB_BODY = /* glsl */ `
  {
    float s = vSt.x;
    float across = vSt.y;
    float band = 1.0 - smoothstep(${f(KERB_LOOK.band)}, ${f(KERB_LOOK.bandEdge)}, across);
    // A block a metre, its boundary moved by +/- ${f(KERB_LOOK.blockJitter * 100)} cm: a block's length is the metre plus the
    // difference of its two jitters, so blocks come out 0.85-1.15 m long and the colours still alternate.
    float phase = s + ${f(KERB_LOOK.blockJitter)} * (stHash(vec2(floor(s), 3.0)) - 0.5);
    float block = mod(floor(phase), 2.0);
    vec3 paint = mix(vec3(0.016), ${vec3([0.571, 0.371, 0.065])}, block);
    // One noise weathers the paint and, where it is thin, lets the concrete through in chips.
    float n = stNoise(vec2(s * 3.0, across * 9.0));
    float wear = 0.84 + 0.16 * n;
    float chips = smoothstep(0.08, 0.3, n + 0.15);
    diffuseColor.rgb = mix(diffuseColor.rgb, paint * wear, band * chips);
  }
`;

/** The three kinds' GLSL, for the tests that read it (edges in ascending order, the kerb distance per fragment). */
export const SURFACE_GLSL = { concrete: CONCRETE_BODY, marking: MARKING_BODY, kerb: KERB_BODY } as const;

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

type Patch = (this: MeshStandardMaterial, shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string }) => void;

/** The one addition every tile material takes: the same function object, so three links one program for them all. */
function patch(this: MeshStandardMaterial, shader: Parameters<Patch>[0]): void {
  const kind = (this.userData.surfaceKind as number | undefined) ?? 0;
  shader.uniforms.uSurfaceKind = { value: kind };
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERTEX_DECL}`).replace('#include <begin_vertex>', '#include <begin_vertex>\n  vSt = _st;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAGMENT_DECL}`)
    .replace('#include <color_fragment>', FRAGMENT_BODY);
  // The night lift reads the same uniform as the windows, so a preset change relights the road without a recompile.
  shader.uniforms.uNight = night;
}

/**
 * Gives `material` the street's surface of `kind`. Called once per name as the tiles' materials are shared (Area.tsx).
 *
 * It composes rather than overwrites (RD1 fix 7): if the material already has an `onBeforeCompile` (the sea face's
 * promenade, the facades' buildings, in other worktrees), that runs first and this one after it. The program's key is a
 * stable one: three's default key is the composed function's own source, and the suffix says which patch this is, so a
 * material patched by two scenes gets its own program and neither scene's patch is lost when the branches merge.
 */
export function surfaceOf(material: Material, kind: SurfaceKind): void {
  const standard = material as MeshStandardMaterial;
  if (!standard.isMeshStandardMaterial || standard.userData.surface !== undefined) return;
  standard.userData.surface = true;
  standard.userData.surfaceKind = kind;
  const previous = standard.onBeforeCompile;
  standard.onBeforeCompile = function (this: MeshStandardMaterial, shader: Parameters<Patch>[0]) {
    // Whatever was already patching this material runs first, with the material as `this` as three calls it.
    previous?.call(this, shader as never, undefined as never);
    patch.call(this, shader);
  };
  // The program's own key: this patch's name and whatever was patching the material before it. Every tile material with
  // the same earlier patch (none, today) shares one program — the kind is a uniform, so it is not part of the key — while
  // a material another scene has patched gets a key of its own, and neither patch can be silently swallowed by the other.
  standard.customProgramCacheKey = function () {
    return `garage-surface|${previous?.toString() ?? ''}`;
  };
}
