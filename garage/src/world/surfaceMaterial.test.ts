// The street surface patch (src/world/surfaceMaterial.ts): the edges of every smoothstep ascending (GLSL leaves reversed
// ones undefined, RD1 fix 6), the kerb distance computed per fragment from a baked half-width (RD1 fix 1), lane lines and
// wheel paths from the strip's own width rather than an odd lane count (RD1 fix 6), the drains in the gutter at the
// spacing the brief asks for (RD1 fix 1), and the patch composing with an onBeforeCompile already on the material (RD1
// fix 7).
import { MeshStandardMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { CONCRETE_LOOK, KERB_LOOK, MARKING_LOOK, SURFACE_GLSL, SURFACE_KIND, kerbDistanceOf, laneCentreOf, surfaceOf } from './surfaceMaterial';

const shader = () => ({ uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' });

describe('the surface patch', () => {
  it('keeps every numeric smoothstep edge ascending', () => {
    // A reversed edge (smoothstep(0.52, 0.44, x)) is undefined in GLSL; round 1 had two in the repairs' rectangle.
    const reversed: string[] = [];
    for (const [kind, glsl] of Object.entries(SURFACE_GLSL)) {
      for (const match of glsl.matchAll(/smoothstep\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,/g)) {
        if (Number(match[1]) >= Number(match[2])) reversed.push(`${kind}: ${match[0]}`);
      }
    }
    expect(reversed).toEqual([]);
    // And no bare reversed pair in the shared helpers either.
    const declarations = Object.values(SURFACE_GLSL).join('\n');
    expect(declarations).toContain('1.0 - smoothstep(0.44, 0.52, repairF.x)');
  });

  it('computes the kerb distance per fragment as half minus |t|, from the baked half-width', () => {
    expect(SURFACE_GLSL.concrete).toContain('vSt.z - abs(t)');
    // The same line in JS, on the tile's own attribute: at the kerb 0, in the middle of a lane the lane's half.
    expect(kerbDistanceOf([12, -4.8, 4.8])).toBeCloseTo(0, 9);
    expect(kerbDistanceOf([12, 4.8, 4.8])).toBeCloseTo(0, 9);
    expect(kerbDistanceOf([12, 0, 1.6])).toBeCloseTo(1.6, 9);
    // A junction's fill is baked with half 0: its distance is negative everywhere, off the lane strips.
    expect(kerbDistanceOf([12, 2, 0])).toBeLessThan(0);
  });

  it('draws lane centres and lane lines for any lane count, not just an odd one', () => {
    const { lane } = CONCRETE_LOOK;
    for (const lanes of [1, 2, 3, 4, 5]) {
      const half = (lanes * lane) / 2;
      // The centres the shader puts lanes on: half a lane from one kerb, then a lane apart, all inside the strip.
      const centres: number[] = [];
      for (let t = -half; t <= half; t += 0.01) {
        const centre = laneCentreOf(t, half);
        if (!centres.includes(centre)) centres.push(centre);
      }
      expect(centres).toHaveLength(lanes);
      expect(centres[0]).toBeCloseTo(-half + lane / 2, 6);
      expect(centres[lanes - 1]).toBeCloseTo(half - lane / 2, 6);
    }
    // The shader's own line reads the strip's half-width rather than a fixed offset.
    expect(SURFACE_GLSL.concrete).toContain('float lane = -vSt.z');
    // And the lane joints step every lane from one kerb, so a kerb is never mistaken for a joint: the gate is on k.
    expect(SURFACE_GLSL.concrete).toContain('stLine((t + vSt.z) /');
  });

  it('keeps the drains within 0.6 m of the kerb, every 25-40 m', () => {
    expect(CONCRETE_LOOK.drainInset).toBeLessThanOrEqual(0.6);
    // One grate a cell, its start jittered within the cell: consecutive starts differ by the cell plus the jitter's own
    // difference, so the spacing runs from (cell - jitter) to (cell + jitter).
    const shortest = CONCRETE_LOOK.drainEvery - CONCRETE_LOOK.drainJitter;
    const widest = CONCRETE_LOOK.drainEvery + CONCRETE_LOOK.drainJitter;
    expect(shortest).toBe(25);
    expect(widest).toBe(40);
    expect(SURFACE_GLSL.concrete).toContain(`step(start, along) * step(along, start + ${CONCRETE_LOOK.drainLength})`);
    // Only in the gutter: the gate is 0 <= k <= inset, so a drain can never be drawn in a lane.
    expect(SURFACE_GLSL.concrete).toContain('(1.0 - step(');
  });

  it('draws the joints and the aggregate at the widths the brief asks for, faded by the pixel footprint', () => {
    expect(CONCRETE_LOOK.joint * 1000).toBeGreaterThanOrEqual(7.5); // a 15 mm joint, half-width
    expect(CONCRETE_LOOK.jointWide * 1000).toBeLessThanOrEqual(12.5); // a 25 mm joint
    expect(CONCRETE_LOOK.jointDark).toBeCloseTo(0.3, 6);
    expect(CONCRETE_LOOK.wheelDark).toBeCloseTo(0.12, 6);
    // The aggregate's lattice is 2-4 cm a cell, and its amplitude is faded by fwidth(s) rather than left to alias.
    expect(1 / CONCRETE_LOOK.aggregate).toBeGreaterThanOrEqual(0.02);
    expect(1 / CONCRETE_LOOK.aggregate).toBeLessThanOrEqual(0.04);
    expect(SURFACE_GLSL.concrete).toContain('grain *= 1.0 - smoothstep(0.35, 0.9, foot *');
    // A repaired patch is a little darker than the concrete, never near-black.
    expect(CONCRETE_LOOK.patchDark).toBeGreaterThanOrEqual(0.12);
    expect(CONCRETE_LOOK.patchDark).toBeLessThanOrEqual(0.18);
    // The kerb's blocks are 0.85-1.15 m long, a metre jittered by +/- 0.15.
    expect(KERB_LOOK.block + KERB_LOOK.blockJitter).toBeCloseTo(1.15, 6);
    expect(KERB_LOOK.block - KERB_LOOK.blockJitter).toBeCloseTo(0.85, 6);
    // The markings lose 3-15 cm of their edge, not their whole opacity.
    expect(MARKING_LOOK.chipDepth[0]).toBeCloseTo(0.03, 6);
    expect(MARKING_LOOK.chipDepth[1]).toBeCloseTo(0.15, 6);
  });

  it('computes the paint’s edge distance per fragment from the stripe’s own centre and half-width (C2fix item 2)', () => {
    // The bake writes the stripe's signed transverse coordinate as vSt.y and its half-width as vSt.z (roadFrame.ts's
    // markingFrame): the distance to the painted edge is `half - |t|`, the same rule as the carriageway's (RD1 fix 1).
    expect(SURFACE_GLSL.marking).toContain('float edge = vSt.z - abs(t);');
    // The old third number was the edge distance itself, 0 at BOTH edges of a rectangular stripe: interpolated across it,
    // the interior was 0 too, and the chips erased the whole stripe.
    expect(SURFACE_GLSL.marking).not.toContain('float edge = vSt.z;');
    // Emulate the shader's edge and chip at the stripe's centre and at its edge: a 25 cm lane line (half 0.125 m).
    const smoothstep = (a: number, b: number, x: number) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    // How much of the paint is chipped away there (1 = gone): the shader's own `chip = chipZone * (1 - smoothstep(...))`,
    // with the zone at its worst.
    const chipped = (t: number, half: number, depth: number): number => {
      const edge = half - Math.abs(t);
      return 1 - smoothstep(depth - 0.01, depth + 0.01, edge);
    };
    // At the stripe's centre there are 12.5 cm of paint inside the edge, so a 5 cm chip does not reach it (and a 15 cm
    // chip, the worst, is for a wider band: on a 25 cm line it eats the whole width through the chip zone, as it always
    // meant to).
    expect(chipped(0, 0.125, 0.05)).toBe(0);
    // At the painted edge there are none: the chip is whole (the paint is gone, which is what a chip is).
    expect(chipped(0.125, 0.125, 0.05)).toBe(1);
    expect(chipped(-0.125, 0.125, 0.03)).toBe(1);
    // The old bake wrote 0 inside the edge at every vertex of a rectangular stripe, so the whole interior interpolated 0
    // inside and chipped away; with the fixed bake the centre of the same stripe is a full half-width inside.
    expect(1 - smoothstep(0.05 - 0.01, 0.05 + 0.01, 0.125)).toBe(0);
  });

  it('lifts the unlit pavement at night from the shared uNight uniform', () => {
    // The lift is the shader's own constants, at the night preset's exposure, toward display #242735.
    const lift = CONCRETE_LOOK.nightLift.map((value) => Number(value.toFixed(4))).join(', ');
    expect(SURFACE_GLSL.concrete).toContain(`totalEmissiveRadiance += vec3(${lift}) * uNight`);
    expect(CONCRETE_LOOK.nightLift[0]).toBeGreaterThan(0);
    expect(CONCRETE_LOOK.nightLift[2]).toBeGreaterThan(CONCRETE_LOOK.nightLift[1]); // cooler than it is warm
    const material = new MeshStandardMaterial();
    surfaceOf(material, SURFACE_KIND.concrete);
    const uniforms = shader();
    material.onBeforeCompile(uniforms as never, null as never);
    expect((uniforms.uniforms.uNight as { value: number }).value).toBeGreaterThan(0);
  });
});

describe('the patch composes', () => {
  it('runs an onBeforeCompile that was already there, before its own', () => {
    const calls: string[] = [];
    const material = new MeshStandardMaterial();
    material.onBeforeCompile = function () {
      calls.push('previous');
    };
    surfaceOf(material, SURFACE_KIND.concrete);
    const uniforms = shader();
    material.onBeforeCompile(uniforms as never, null as never);
    expect(calls).toEqual(['previous']);
    // And its own patch landed: the attribute, the kind and the fragment body.
    expect(uniforms.vertexShader).toContain('attribute vec3 _st;');
    expect((uniforms.uniforms.uSurfaceKind as { value: number }).value).toBe(SURFACE_KIND.concrete);
    expect(uniforms.fragmentShader).toContain('vSt.z - abs(t)');
  });

  it('gives a material with an earlier patch a different program key, and plain tiles one shared key', () => {
    const plain = [SURFACE_KIND.concrete, SURFACE_KIND.marking, SURFACE_KIND.kerb].map((kind) => {
      const material = new MeshStandardMaterial();
      surfaceOf(material, kind as never);
      return material.customProgramCacheKey();
    });
    // One program for every kind: the kind is a uniform.
    expect(new Set(plain).size).toBe(1);
    expect(plain[0]).toContain('garage-surface');
    // A material another scene patched (the sea face's promenade in another worktree) keeps its own key, so the two
    // shaders are never merged into one program.
    const patched = new MeshStandardMaterial();
    patched.onBeforeCompile = function () {
      /* another scene's patch */
    };
    surfaceOf(patched, SURFACE_KIND.kerb);
    expect(patched.customProgramCacheKey()).not.toBe(plain[0]);
    // Patching twice is a no-op: the same function object, not a second wrapper.
    const once = patched.onBeforeCompile;
    surfaceOf(patched, SURFACE_KIND.kerb);
    expect(patched.onBeforeCompile).toBe(once);
  });
});
