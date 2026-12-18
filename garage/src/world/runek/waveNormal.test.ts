// The sea's normal must tilt away from the side the wave is rising on, in z as in x: the shader's z gradient had its
// sign flipped, so the far sea lit as if its swells ran the other way (M3 S1). The directions below are for a known
// wave: h(x, z) = A sin(kx x + kz z), whose slopes at the origin are A kx and A kz.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalFromSlopes, normalGlsl, patchNormalGlsl } from './waveNormal';
import { SWELL_GLSL, displacedAt, waveNormalAt, type SwellWave } from './swell';

// The two shaders as written: the signs below are read back out of them, not out of a copy of their maths.
const ocean = readFileSync(new URL('./Ocean.tsx', import.meta.url), 'utf8');
const water = readFileSync(new URL('./nodes/water.ts', import.meta.url), 'utf8');

// h and its slopes at the origin for a wave of amplitude A, wavenumbers kx and kz (h = A sin(kx x + kz z)).
const slopesAtOrigin = (a: number, kx: number, kz: number) => [a * kx, a * kz] as const;

describe('the sea’s normal', () => {
  it('tilts away from the rising side of a known wave, the same way in x and in z', () => {
    const [sx, sz] = slopesAtOrigin(0.4, 0.3, 0.25);
    const [nx, ny, nz] = normalFromSlopes(sx, sz);
    expect(nx).toBeLessThan(0); // the wave rises towards +x, so the normal leans back towards -x
    expect(nz).toBeLessThan(0); // and towards +z, so it leans back towards -z
    expect(ny).toBeGreaterThan(0);
    const length = Math.hypot(sx, 1, sz);
    expect([nx, ny, nz]).toEqual([-sx / length, 1 / length, -sz / length]);
  });

  it('gives the same slope the same tilt in x and in z, mirrored in both signs', () => {
    const [ax, , az] = normalFromSlopes(0.5, 0.5);
    expect(ax).toBeCloseTo(az, 12);
    const [, , behind] = normalFromSlopes(-0.5, -0.5);
    expect(behind).toBeCloseTo(-az, 12);
  });

  it('is dead up for calm water, and untouched along a wave that runs in one direction only', () => {
    expect(normalFromSlopes(0, 0)).toEqual([-0, 1, -0]);
    const [, ny, nz] = normalFromSlopes(0.4, 0);
    expect(ny).toBeGreaterThan(0);
    expect(nz).toBeCloseTo(0, 12);
  });

  it('writes the far sea’s normal in GLSL with both gradients negated', () => {
    expect(normalGlsl('(fx - fh) * uWaveHeight / 1.5', '(fy - fh) * uWaveHeight / 1.5')).toBe(
      'normalize(vec3(-((fx - fh) * uWaveHeight / 1.5), 1.0, -((fy - fh) * uWaveHeight / 1.5)))',
    );
  });
});

describe('the shaders the sea is drawn with', () => {
  // A wave with no pinch: the Gerstner normal must reduce to the height field's own, from which the two sign conventions
  // below are read. This is the guard that keeps either sign from being flipped (M3 S1's bug) while the normal itself is
  // now built from the displaced surface's tangents (SF2fix).
  const FLAT: SwellWave = { length: 35, dir: [1, 0], amplitude: 0.1, steepness: 0, phase: 0 };
  const q: [number, number] = [3, 5];
  const t = 1.1;
  const D = 0.01;
  const height = (x: number, z: number) => displacedAt([x, z], t, Number.POSITIVE_INFINITY, [FLAT])[1];
  const [slopeX, slopeZ] = [(height(q[0] + D, q[1]) - height(q[0] - D, q[1])) / (2 * D), (height(q[0], q[1] + D) - height(q[0], q[1] - D)) / (2 * D)];

  it('reduces to the height field’s own normal when there is no pinch: both slopes negated, in world axes', () => {
    const n = waveNormalAt(q, t, Number.POSITIVE_INFINITY, [FLAT]);
    const expected = normalFromSlopes(slopeX, slopeZ);
    for (const [k, value] of expected.entries()) expect(n[k]).toBeCloseTo(value, 6);
    // The signs themselves: the wave rises towards +x here (slopeX > 0), so the normal leans back towards -x, and the same
    // for +z.
    expect(slopeX).toBeGreaterThan(0);
    expect(slopeZ).toBeCloseTo(0, 1);
    expect(n[0]).toBeLessThan(0);
    expect(n[1]).toBeGreaterThan(0);
  });

  it('turns into the near patch’s own frame with the same signs: (-∂h/∂x, +∂h/∂z, 1)', () => {
    // The plane is turned -90° about x, so local = (n.x, -n.z, n.y) — the rotation `wavePatchNormal` applies in the GLSL.
    const n = waveNormalAt(q, t, Number.POSITIVE_INFINITY, [FLAT]);
    const local = [n[0], -n[2], n[1]];
    const length = Math.hypot(...local);
    const unit = local.map((v) => v / length);
    // patchNormalGlsl's own form, from the same slopes: (-∂h/∂x, +∂h/∂z, 1), normalised.
    const expected = [-slopeX, slopeZ, 1];
    const expectedLength = Math.hypot(...expected);
    for (const [k, value] of expected.entries()) expect(unit[k]).toBeCloseTo(value / expectedLength, 6);
    // patchNormalGlsl takes the slopes themselves, so its two signs read (-∂h/∂x, +∂h/∂z, 1) as a string: the guard the
    // shader used to be written with still spells the convention the rotation above has to reproduce.
    expect(patchNormalGlsl('sx', 'sz')).toBe('normalize(vec3(-(sx), (sz), 1.0))');
  });

  it('is the displaced surface’s own normal in the shader Ocean.tsx writes (SF2fix)', () => {
    // The patch's normal comes from the analytic tangents of the same sum, turned into its frame; the world's normal is
    // their cross product (`cross(tz, tx)`), which is the standard Gerstner normal.
    expect(ocean).toContain('wavePatchNormal(wxz, t, dist, uWaveHeight)');
    expect(SWELL_GLSL).toContain('return normalize(cross(tz, tx));');
    expect(SWELL_GLSL).toContain('return normalize(vec3(n.x, -n.z, n.y));');
    // And it is not the old 1.5 m difference of the height, which dropped the pinch and the chop's phase.
    expect(ocean).not.toContain('(hx - h)');
    expect(ocean).not.toContain('-(hy - h)');
    expect(ocean).not.toContain('vec3(-(hx - h)');
  });

  it('keeps the WebGPU twin’s local normal the same way round (it is the other renderer’s path, not SF2fix’s)', () => {
    // The TSL twin is only used under a node renderer; SF2fix's analytic normal is in the WebGL shader the drive draws.
    // Its convention is the same (-∂h/∂x, +∂h/∂z, 1), and neither sign may be reverted.
    expect(water).toContain('hx.sub(h).mul(slope).negate(), hy.sub(h).mul(slope), 1');
    expect(water).not.toContain('hy.sub(h).mul(slope).negate()');
  });
});
