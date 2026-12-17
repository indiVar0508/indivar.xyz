// The sea's swell (M3 SF2): the numbers swell.ts turns into GLSL, measured the way the brief and the shader read them.
//
// Four things have to hold, and none of them is a hand-picked constant:
//  - the shore normal the waves are aimed along is the sea face's OWN line (area.json's `seaface.revetment`, the segment
//    nearest the spawn), with its normal turned away from the land — the bay faces west-south-west here;
//  - every wave runs within ±35° of that onshore direction, and the four lengths are the spec's (35 m swell, 22 m, 11 m,
//    5 m chop), with deep-water speeds from ω = sqrt(g k);
//  - the total amplitude is inside the brief's 0.15–0.35 m, and the water at this tide (Ocean.tsx's TIDE) stays under the
//    outer tetrapods' crest — the stones' line is not drawn over;
//  - the GLSL is that same sum: the constants appear in it, and everything the shaders call (waveH, waveLodH, waveShift,
//    swellCrest) is there, so the vertex displacement, the per-pixel normal, the foam's burst and the light cannot drift.
// The normal's sign guard is waveNormal.test.ts's, next door; Ocean.tsx's use of these functions is checked here too.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SWELL, SWELL_AMPLITUDE, SWELL_GLSL, SEAWARD, ONSHORE, LOD_NEAR, LOD_FAR, frequency, periodOf, speedOf, wavenumber } from './swell';
import { TIDE } from './Ocean';
import { TETRAPOD_TOP_AT_EDGE } from '../../../tools/world/seaface';
import { WATER_LEVEL } from '../format';

const deg = (radians: number) => (radians * 180) / Math.PI;
const dot = (a: readonly [number, number], b: readonly [number, number]) => a[0] * b[0] + a[1] * b[1];

type Area = {
  spawn: { position: [number, number, number]; heading: number };
  seaface: { revetment: [number, number][] };
};
const area: Area = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../public/world/mumbai/area.json'), 'utf8'));
const OCEAN = readFileSync(resolve(import.meta.dirname, './Ocean.tsx'), 'utf8');
const FOAM = readFileSync(resolve(import.meta.dirname, './foam.ts'), 'utf8');

/** The seaward normal of the revetment's segment nearest the spawn, unit, turned away from the spawn: from the line
 *  itself, not from a constant. */
function seawardAtSpawn(): { normal: [number, number]; distance: number } {
  const [sx, , sz] = area.spawn.position;
  let best = { distance: Infinity, normal: [0, 0] as [number, number] };
  const line = area.seaface.revetment;
  for (let k = 0; k + 1 < line.length; k++) {
    const [ax, az] = line[k]!;
    const [bx, bz] = line[k + 1]!;
    const length = Math.hypot(bx - ax, bz - az);
    if (!(length > 1e-6)) continue;
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    const distance = Math.hypot(mx - sx, mz - sz);
    if (distance >= best.distance) continue;
    let normal: [number, number] = [-(bz - az) / length, (bx - ax) / length];
    // The revetment is walked along the coast; which of its two normals is the sea's is settled by the land, which is
    // where the spawn is: the normal that points away from the spawn points out over the water.
    if (dot(normal, [mx - sx, mz - sz]) < 0) normal = [-normal[0], -normal[1]];
    best = { distance, normal };
  }
  return best;
}

describe('the shore the swell runs onto', () => {
  it('is the sea face its own bake draws: the revetment segment nearest the spawn, its normal away from the land', () => {
    const { normal, distance } = seawardAtSpawn();
    expect(distance).toBeLessThan(60);
    // The bay faces roughly west-south-west here, as the brief says: strongly across the road, only slightly along it.
    expect(normal[0]).toBeLessThan(-0.9);
    expect(Math.abs(normal[1])).toBeLessThan(0.3);
    // SEAWARD is that normal, to a thousandth: the waves are aimed by the coast, not by hand.
    expect(SEAWARD[0]).toBeCloseTo(normal[0], 3);
    expect(SEAWARD[1]).toBeCloseTo(normal[1], 3);
    expect(Math.hypot(SEAWARD[0], SEAWARD[1])).toBeCloseTo(1, 12);
  });

  it('is the direction the swell travels the other way: onshore is seaward reversed', () => {
    expect(ONSHORE[0]).toBeCloseTo(-SEAWARD[0], 15);
    expect(ONSHORE[1]).toBeCloseTo(-SEAWARD[1], 15);
    // And onshore points at the land: from the coast's nearest point, the spawn is that way.
    const [sx, , sz] = area.spawn.position;
    const line = area.seaface.revetment;
    let nearest: [number, number] = [0, 0];
    let best = Infinity;
    for (const [x, z] of line) {
      const d = Math.hypot(x - sx, z - sz);
      if (d < best) [best, nearest] = [d, [x, z]];
    }
    expect(dot(ONSHORE, [sx - nearest[0], sz - nearest[1]])).toBeGreaterThan(0);
  });
});

describe('the wave set', () => {
  it('is four waves, the spec’s four lengths, longest first', () => {
    expect(SWELL.length).toBe(4);
    const lengths = SWELL.map((wave) => wave.length);
    expect(lengths).toEqual([35, 22, 11, 5]);
    // Longest first: the eye follows the big one, the chop is on top of it.
    for (let i = 1; i < lengths.length; i++) expect(lengths[i]!).toBeLessThan(lengths[i - 1]!);
    // Amplitudes fall with length, and each is a swell, not a wake: centimetres to a few tens of centimetres.
    for (let i = 1; i < SWELL.length; i++) expect(SWELL[i]!.amplitude).toBeLessThan(SWELL[i - 1]!.amplitude);
  });

  it('runs every wave into the bay within 35° of the shore’s own normal', () => {
    for (const wave of SWELL) {
      expect(Math.hypot(wave.dir[0], wave.dir[1])).toBeCloseTo(1, 12);
      const angle = Math.acos(Math.min(1, Math.max(-1, dot(wave.dir, ONSHORE))));
      expect(deg(angle)).toBeLessThanOrEqual(35);
      // Every one of them is actually running in, not along the beach.
      expect(dot(wave.dir, ONSHORE)).toBeGreaterThan(0.8);
    }
    // The long swell is the one aimed straightest at the bay, and the fan is not degenerate: the four directions differ.
    expect(deg(Math.acos(Math.min(1, dot(SWELL[0]!.dir, ONSHORE))))).toBeLessThan(15);
    const spread = Math.max(...SWELL.map((wave) => deg(Math.acos(Math.min(1, dot(wave.dir, SWELL[0]!.dir))))));
    expect(spread).toBeGreaterThan(15);
    expect(spread).toBeLessThan(45);
  });

  it('rolls at deep-water speeds: the 35 m swell at about 7.4 m/s, the 5 m chop at about 2.8', () => {
    expect(wavenumber(35)).toBeCloseTo((2 * Math.PI) / 35, 12);
    expect(frequency(35)).toBeCloseTo(Math.sqrt(9.81 * wavenumber(35)), 12);
    expect(speedOf(35)).toBeCloseTo(7.39, 1);
    expect(periodOf(35)).toBeCloseTo(4.73, 1);
    expect(speedOf(5)).toBeCloseTo(2.79, 1);
    // The dispersion relation: a longer wave is always the faster one, and its period longer.
    for (let i = 1; i < SWELL.length; i++) {
      expect(speedOf(SWELL[i]!.length)).toBeLessThan(speedOf(SWELL[i - 1]!.length));
      expect(periodOf(SWELL[i]!.length)).toBeLessThan(periodOf(SWELL[i - 1]!.length));
    }
    // One point is under a crest every 4.7 s from the long swell: the white water's burst has to be that slow.
    expect(periodOf(35)).toBeGreaterThan(3.5);
    expect(periodOf(35)).toBeLessThan(6);
  });

  it('adds up to the brief’s 0.15–0.35 m in all, and stays under the outer tetrapods’ crest at this tide', () => {
    expect(SWELL_AMPLITUDE).toBeCloseTo(SWELL.reduce((sum, wave) => sum + wave.amplitude, 0), 12);
    expect(SWELL_AMPLITUDE).toBeGreaterThanOrEqual(0.15);
    expect(SWELL_AMPLITUDE).toBeLessThanOrEqual(0.35);
    // The tide is mid-to-high: the crests reach the outer stone (0.45 m above the bake's level) and top out below it, so
    // the sea never draws a wall in front of the stones it breaks on. The troughs stay well under the bed.
    const crest = WATER_LEVEL + 0.45;
    expect(crest).toBeCloseTo(TETRAPOD_TOP_AT_EDGE, 12);
    expect(WATER_LEVEL + TIDE + SWELL_AMPLITUDE).toBeLessThan(crest + 0.05);
    expect(WATER_LEVEL + TIDE + SWELL_AMPLITUDE).toBeGreaterThan(crest - 0.2);
    expect(TIDE).toBeGreaterThan(0);
    expect(TIDE).toBeLessThan(SWELL_AMPLITUDE);
  });

  it('never puts all four crests in one place: the sum’s own maximum is well under the amplitudes added up', () => {
    // Sampled over 200 m of water and a period of the long swell: one sum, at the shader's own phases.
    const t0 = 0;
    let max = -Infinity;
    let min = Infinity;
    for (let i = 0; i < 240; i++) {
      for (let j = 0; j < 240; j++) {
        const q: [number, number] = [i * 0.85, j * 0.85];
        // Any time in the first 4.7 s is covered by the phases' own spread; a few steps of the clock are enough.
        for (let k = 0; k < 8; k++) {
          const t = t0 + (k / 8) * 4.73;
          let h = 0;
          for (const wave of SWELL) h += wave.amplitude * Math.cos(wavenumber(wave.length) * dot(wave.dir, q) - frequency(wave.length) * t + wave.phase);
          max = Math.max(max, h);
          min = Math.min(min, h);
        }
      }
    }
    // Crests and troughs of the same sign all arriving at once would be `SWELL_AMPLITUDE`; they come within a centimetre
    // of it, and never past it. Where the surface tops out is what the tide is read against: it just washes the outermost
    // tips and leaves the bed under it.
    expect(max).toBeLessThanOrEqual(SWELL_AMPLITUDE);
    expect(max).toBeGreaterThan(SWELL_AMPLITUDE * 0.8);
    expect(max).toBeGreaterThan(0); // and there are crests: the sea is not flat
    expect(min).toBeLessThan(0);
    const crest = TETRAPOD_TOP_AT_EDGE - WATER_LEVEL;
    expect(WATER_LEVEL + TIDE + max).toBeLessThan(WATER_LEVEL + crest + 0.03); // the stone's line, not drawn over
    expect(WATER_LEVEL + TIDE + max).toBeGreaterThan(WATER_LEVEL + crest - 0.25); // and the crests do reach it
  });
});

describe('the GLSL is that same sum', () => {
  it('carries every constant, to the shader’s own precision', () => {
    const constants = [
      ...SWELL.map((wave) => wave.dir).flat(),
      ...SWELL.map((wave) => wavenumber(wave.length)),
      ...SWELL.map((wave) => frequency(wave.length)),
      ...SWELL.map((wave) => wave.amplitude),
      ...SWELL.map((wave) => wave.steepness),
      ...SWELL.map((wave) => wave.phase),
    ];
    for (const value of constants) {
      // `f()` writes six decimals; every value here is in the shader as that text.
      expect(SWELL_GLSL).toContain(value.toFixed(6));
    }
    expect(SWELL_GLSL).toContain(`const int SW_N = ${SWELL.length};`);
    // Each array has exactly one entry per wave.
    for (const name of ['SW_DIR', 'SW_K', 'SW_W', 'SW_A', 'SW_Q', 'SW_P', 'SW_L0', 'SW_L1']) {
      const declaration = SWELL_GLSL.match(new RegExp(`const \\w+ ${name}\\[${SWELL.length}\\] = \\w+\\[${SWELL.length}\\]\\(([^\\n]*)\\)`));
      expect(declaration, name).not.toBeNull();
      // `vec2(a, b)` entries hold a comma of their own, so a direction is counted by its constructor.
      const entries = name === 'SW_DIR' ? declaration![1]!.match(/vec2\(/g)!.length : declaration![1]!.split(',').length;
      expect(entries, name).toBe(SWELL.length);
    }
  });

  it('fades each wave out of the near mesh’s vertices where the warped grid is too coarse to carry it', () => {
    // The geometry's share is faded; the shading's (waveH) is not — the far sea is drawn from the whole sum per pixel.
    const l0: number[] = SWELL_GLSL.match(/SW_L0\[\d\] = float\[\d\]\(([^)]*)\)/)![1]!.split(',').map(Number);
    expect(l0).toEqual(SWELL.map((wave) => +(LOD_NEAR * wave.length).toFixed(6)));
    expect(LOD_NEAR).toBeLessThan(LOD_FAR);
    expect(LOD_NEAR * 5).toBeGreaterThan(20); // the 5 m chop survives the first 40–70 m of the patch
    expect(LOD_FAR * 35).toBeGreaterThan(300); // the swell, out to the rim
    // The three entry points the shaders call, and that only the geometry's share is LOD'd.
    for (const fn of ['float waveH(', 'float waveLodH(', 'vec2 waveShift(', 'float swellCrest(']) expect(SWELL_GLSL).toContain(fn);
    expect(SWELL_GLSL).toMatch(/\* \(1\.0 - smoothstep\(SW_L0\[i\], SW_L1\[i\], dist\)\)/);
    // The far sea's `waveH` has no fade in it: the shading is the whole sum, wherever the pixel is.
    const waveH = SWELL_GLSL.slice(SWELL_GLSL.indexOf('float waveH('), SWELL_GLSL.indexOf('float waveLodH('));
    expect(waveH).not.toContain('smoothstep');
    expect(SWELL_GLSL).toMatch(/float swellCrest\(vec2 q, float t\) \{\s*return 0\.5 \+ 0\.5 \* cos\(swPhase\(0, q, t\)\)/);
  });

  it('is used one way: displaced in the near patch’s vertices, summed per pixel elsewhere', () => {
    // The near mesh's vertex shader is the only place a wave moves a vertex; the far plane's vertex shader is a plane.
    const farVertex = OCEAN.slice(OCEAN.indexOf('const FAR_VERTEX'), OCEAN.indexOf('const FRAGMENT'));
    expect(farVertex).not.toContain('waveH');
    expect(farVertex).not.toContain('WAVES');
    const vertex = OCEAN.slice(OCEAN.indexOf('const VERTEX'), OCEAN.indexOf('const FAR_VERTEX'));
    expect(vertex).toContain('${WAVES}');
    expect(vertex).toContain('waveLodH(wxz, t, dist)');
    // The Gerstner pinch moves the surface along the waves' own directions, and nothing else does.
    expect(vertex).toContain('waveShift(wxz, t, dist)');
    // The per-pixel sum is what the near patch blends into with distance, and what the far plane is drawn from.
    expect(OCEAN).toContain('mix(normalize(vNormal), nPixel, smoothstep(30.0, 110.0, dist))');
    expect(OCEAN).toMatch(/#ifdef FAR\s*\/\/[^\n]*\n\s*n = nPixel;/);
    // The near patch is the warped grid (nearMesh.ts) and the far plane is still one quad.
    expect(OCEAN).toContain('warpedPlane(w, segments)');
    expect(OCEAN).toContain('<primitive object={near} attach="geometry" />');
    // The foam's burst is the long swell's own phase from this sum, declared before the foam that reads it.
    expect(FOAM).toContain('float crest = swellCrest(q, t);');
    expect(OCEAN.indexOf('${WAVES}')).toBeLessThan(OCEAN.lastIndexOf('${FOAM_GLSL}'));
  });
});
