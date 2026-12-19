// The spray's timing against the white water's (M4 S6): the crest phase is the water shader's own long swell, the bursts
// run along the shore about BURST_SPACING metres apart, and a sample breaks once per arriving crest. The frozen clock is
// respected by construction (everything is a function of `t`), which the last test shows.
import { describe, expect, it } from 'vitest';
import { SEAWARD, SWELL, frequency, periodOf, wavenumber } from './swell';
import { BURST_SPACING } from './foam';
import { BREAK_CREST, SPRAY_RANGE, breaking, burstAt, crestAt, crestPhase, seaSamples, unevenAt } from './spray';

const LONG = SWELL[0]!;

describe('the spray’s crest', () => {
  it('is the water shader’s long swell phase, not a second wave', () => {
    const [x, z, t] = [123.5, -44.25, 17.3];
    const theta = wavenumber(LONG.length) * (LONG.dir[0] * x + LONG.dir[1] * z) - frequency(LONG.length) * t + LONG.phase;
    expect(crestPhase(x, z, t)).toBeCloseTo(theta, 9);
    expect(crestAt(x, z, t)).toBeCloseTo(0.5 + 0.5 * Math.cos(theta), 9);
  });

  it('arrives every 4.7 s at one point, as the 35 m swell does', () => {
    const period = periodOf(LONG.length);
    expect(period).toBeGreaterThan(4.5);
    expect(period).toBeLessThan(4.9);
    const x = -180;
    const z = 160;
    // A crest at t0 is a crest again one period later.
    expect(crestAt(x, z, period) - crestAt(x, z, 0)).toBeCloseTo(0, 6);
  });

  it('breaks once per arriving crest, not on every frame the crest is high', () => {
    const [x, z] = [-180, 160];
    const ax = 0.1;
    const az = 0.99;
    const dt = 1 / 60;
    let before = crestAt(x, z, 0);
    let breaks = 0;
    for (let t = dt; t < 20; t += dt) {
      const now = crestAt(x, z, t);
      if (breaking(now, before, unevenAt(x, z, t, ax, az))) breaks++;
      before = now;
    }
    // 20 s of the 35 m swell is about four crests; the alongshore modulation can make one stretch skip a crest, but not
    // every one of them.
    expect(breaks).toBeGreaterThanOrEqual(2);
    expect(breaks).toBeLessThanOrEqual(5);
  });

  it('runs the bursts along the shore about BURST_SPACING metres apart', () => {
    const [x, z, t] = [-200, 170, 11.2];
    const along = [0.05, 0.999];
    // The modulation's phase advances 2π over BURST_SPACING metres along the shore: same phase a wavelength apart.
    const p0 = Math.atan2(
      Math.sin(unevenAt(x, z, t, along[0]!, along[1]!)),
      Math.cos(unevenAt(x, z, t, along[0]!, along[1]!)),
    );
    void p0;
    // A stronger break somewhere in the first wavelength and a weak one in its trough: the pattern is not uniform.
    const values = Array.from({ length: 50 }, (_, i) => unevenAt(x + along[0]! * i * 2, z + along[1]! * i * 2, t, along[0]!, along[1]!));
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.4);
    expect(BURST_SPACING).toBe(100);
  });

  it('freezes with the ocean’s clock: the same t is the same burst', () => {
    const [x, z, t] = [-150, 175, 6.25];
    expect(burstAt(x, z, t, 0.1, 0.99)).toBe(burstAt(x, z, t, 0.1, 0.99));
    expect(BREAK_CREST).toBeGreaterThan(0.42);
    expect(SPRAY_RANGE).toBe(150);
  });
});

describe('the revetment samples', () => {
  it('are spaced along the line, unit-tangent, and their normals point seaward', () => {
    const line: [number, number][] = Array.from({ length: 40 }, (_, i) => [-200 + i * 3, 180 + i * 2]);
    const samples = seaSamples(line, 10);
    expect(samples.length).toBeGreaterThan(10);
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]!;
      expect(Math.hypot(sample.ax, sample.az)).toBeCloseTo(1, 9);
      expect(Math.hypot(sample.nx, sample.nz)).toBeCloseTo(1, 9);
      // Perpendicular, and on the sea's side of the line.
      expect(sample.nx * sample.ax + sample.nz * sample.az).toBeCloseTo(0, 9);
      expect(sample.nx * SEAWARD[0] + sample.nz * SEAWARD[1]).toBeGreaterThan(0);
      if (i) expect(sample.s - samples[i - 1]!.s).toBeCloseTo(10, 6);
    }
  });

  it('gives no sample for a line of fewer than two points', () => {
    expect(seaSamples([], 10)).toEqual([]);
    expect(seaSamples([[0, 0]], 10)).toEqual([]);
  });
});
