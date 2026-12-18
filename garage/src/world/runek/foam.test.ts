// The white water's own noise and its bursts (M3 SF2, SF2fix). Two things are measured here rather than argued about:
//  - the lattice the foam's noise is hashed on keeps its fractions far from the world's origin (SF2fix: forty metres out
//    the old hash was fine, but at 10 km a float's step at the hashed coordinate is 0.125, so whole stretches of the far
//    sea shared one value and the breakup vanished);
//  - the bursts run along the sea face about every 100 m, not the 153 m SF2's modulation gave (and about 252 m between the
//    fronts the review counted).
// The GLSL and the TypeScript twins below are the same arithmetic, with the same constants, so a drift fails here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BURST_SPACING, BURST_WHITE, CORE_WHITE, FOAM_GLSL, foamHash, foamNoise } from './foam';

const OCEAN = readFileSync(new URL('./Ocean.tsx', import.meta.url), 'utf8');

/** One step of the old (unwrapped) hash's first multiply, in the shader's own single precision: the value at a lattice
 *  point 10 km out. Every float here is a float32, as it is in GLSL. */
const unwrapped = (x: number, y: number): number => {
  const p = Math.fround(Math.fround(x) * Math.fround(123.34));
  return p - Math.floor(p);
};

describe('the foam’s noise far from the origin (SF2fix)', () => {
  it('keeps its fraction at 10 000 m, where the old hash’s own grid had already quantised it', () => {
    // The shipped hash, wrapped by a whole number of cells before it hashes: two lattice points a tenth apart are
    // unrelated, which is what a hash is for.
    expect(Math.abs(foamHash(10_000.1, 7.3) - foamHash(10_000.2, 7.3))).toBeGreaterThan(0.01);
    // The old one, in single precision: 10 000 × 123.34 needs a step of 0.125 between representable floats, so every
    // far-off lattice point's hash lands on that grid — a thousand neighbours give a handful of values.
    const near = Array.from({ length: 1000 }, (_, i) => unwrapped(10_000 + i * 0.01, 7.3));
    expect(new Set(near.map((v) => v.toFixed(3))).size).toBeLessThanOrEqual(9);
    // The wrapped one keeps its own spread over the same thousand: the break-up survives wherever the water is.
    const wrapped = Array.from({ length: 1000 }, (_, i) => foamHash(10_000 + i * 0.01, 7.3));
    expect(new Set(wrapped.map((v) => v.toFixed(3))).size).toBeGreaterThan(200);
    // And the shader is the wrapped one: the same lattice point, wrapped, then hashed.
    expect(FOAM_GLSL).toContain('p = mod(p, FOAM_WRAP);');
    expect(FOAM_GLSL.indexOf('p = mod(p, FOAM_WRAP);')).toBeLessThan(FOAM_GLSL.indexOf('p = fract(p * vec2(123.34, 456.21));'));
  });

  it('is a smoothed value noise that stays inside 0..1 and actually varies', () => {
    for (let i = 0; i < 200; i++) {
      const n = foamNoise(i * 0.37 - 40, i * 0.11 + 3);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
    }
    // Neighbouring cells differ (it is not a constant), and a cell's own value is what it is (deterministic).
    expect(Math.abs(foamNoise(3.1, 4.2) - foamNoise(3.9, 4.2))).toBeGreaterThan(0.01);
    expect(foamNoise(3.1, 4.2)).toBe(foamNoise(3.1, 4.2));
  });
});

describe('the crest bursts’ alongshore spacing (SF2fix)', () => {
  it('is about 100 m, the distance the long swell’s crest line meets the coast at', () => {
    expect(BURST_SPACING).toBe(100);
    // The shader's own alongshore wavenumber, read out of the GLSL it writes: 2π/100 = 0.0628 /m.
    const match = FOAM_GLSL.match(/sin\(dot\(q, alongShore\) \* ([0-9.]+) - t \* 0\.31/);
    expect(match).not.toBeNull();
    const spacing = (2 * Math.PI) / Number(match![1]);
    expect(spacing).toBeGreaterThan(95);
    expect(spacing).toBeLessThan(105);
    // The 153 m of SF2's own modulation (0.041 /m) is gone.
    expect(FOAM_GLSL).not.toMatch(/alongShore\) \* 0\.041 /);
  });

  it('lets the crest’s burst carry more of the white than the persistent core does', () => {
    // The shares are the ones the shader writes (no copies here): the core is thinner than SF2's 0.45 and the burst's own
    // weight is up from 0.55.
    expect(CORE_WHITE).toBeLessThan(0.34);
    expect(BURST_WHITE).toBeGreaterThan(0.7);
    expect(FOAM_GLSL).toContain(`core * (${CORE_WHITE.toFixed(2)} + 0.95 * lace)`);
    expect(FOAM_GLSL).toContain(`${BURST_WHITE.toFixed(2)} * spray`);
    // The burst is still the long swell's own crest (swell.ts), so the white arrives with the wave, not on a timer.
    expect(FOAM_GLSL).toContain('float burst = smoothstep(0.42, 0.95, crest);');
  });
});

describe('the water’s hand-over from the near patch to the far sea (SF2fix)', () => {
  it('blends the wave’s colour term toward the per-pixel one, on the normals’ own ramp', () => {
    expect(OCEAN).toContain('vWaveF = mix(vWave, fh, handover);');
    expect(OCEAN).toContain('float handover = smoothstep(30.0, 110.0, dist);');
  });

  it('puts the far plane at the near water’s own mean height and makes it a backdrop', () => {
    // The rim is where every wave has faded out of the near mesh (swell.ts's LOD window ends at 14 wavelengths: 490 m for
    // the long swell), and the seam is at 750 m — so at the rim the near surface is flat at the mean, and the far plane has
    // to be there too instead of 0.825 m below it.
    expect(OCEAN).toContain('position={[initX, y, initZ]}');
    expect(OCEAN).not.toContain('y - 0.5 - SWELL_AMPLITUDE');
    // Coplanar with the near patch, it must never write depth: the near mesh is the surface wherever it exists.
    expect(OCEAN).toContain('depthWrite: false');
  });
});
