// G1 fix 2: the moon's authored colours are display values, not linear ones, so the tone mapping and the sRGB encoding
// do not lift the earthshine or the halo.
import { expect, it } from 'vitest';
import { MOON_SHADE, displayToLinear } from './Moon';

it('treats the moon’s rock, earthshine and halo as display values', () => {
  expect(displayToLinear(MOON_SHADE.rock[0])).toBeCloseTo(Math.pow(0.96, 2.2), 6);
  expect(displayToLinear(MOON_SHADE.rock[2])).toBeCloseTo(Math.pow(0.84, 2.2), 6);
  // The earthshine was 0.025 and lifted the dark side; the halo's radiance was cut to a fifth.
  expect(MOON_SHADE.earthshine).toBeCloseTo(0.006, 6);
  expect(MOON_SHADE.earthshine).toBeLessThan(0.01);
  expect(MOON_SHADE.haloGain).toBeCloseTo(0.2, 6);
});
