// The sea's normal must tilt away from the side the wave is rising on, in z as in x: the shader's z gradient had its
// sign flipped, so the far sea lit as if its swells ran the other way (M3 S1). The directions below are for a known
// wave: h(x, z) = A sin(kx x + kz z), whose slopes at the origin are A kx and A kz.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalFromSlopes, normalGlsl, patchNormalGlsl } from './waveNormal';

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
  it('writes the near patch’s normal with its own frame’s signs, in the shader Ocean.tsx uses', () => {
    // The patch is turned -90° about x, so its local y runs along the world's -z and the z slope enters with its own
    // sign: (-dh/dx, +dh/dz, 1). Reverting either sign, in the helper or in the shader's use of it, fails here.
    expect(patchNormalGlsl('sx', 'sz')).toBe('normalize(vec3(-(sx), (sz), 1.0))');
    // Ocean.tsx writes the shader with this helper, from these two slopes: the patch's normal has one source of signs.
    expect(ocean).toContain("vec3 n = ${patchNormalGlsl('(hx - h) * uWaveHeight / eps', '(hy - h) * uWaveHeight / eps')};");
    expect(ocean).not.toContain('vec3(-(hx - h)');
    expect(ocean).not.toContain('-(hy - h)');
  });

  it('keeps the WebGPU twin’s local normal the same way round', () => {
    expect(water).toContain('hx.sub(h).mul(slope).negate(), hy.sub(h).mul(slope), 1');
    expect(water).not.toContain('hy.sub(h).mul(slope).negate()');
  });
});
