// G1 fix 3: the real lights are back to 25 (the old 40 on screen, once the exposure and the LED's luminance are counted),
// and the glow's profile is display-authored with a small halo, so golden hour's heads are lamps and the far necklace is
// a string of points.
import { expect, it } from 'vitest';
import { GLOW, LIGHT, glowProfile } from './StreetLights';

it('keeps 25 real lights, and a display-authored glow with a small halo', () => {
  expect(LIGHT.intensity).toBe(25);
  expect(GLOW.haloGain).toBeLessThanOrEqual(0.05);
  // A bright small core: the centre is near the top of the display range.
  expect(glowProfile(0)).toBeGreaterThan(1);
  // The halo is cut hard: at half the radius almost nothing is left (the old 0.18 halo left ~0.2 of the core).
  expect(glowProfile(0.5)).toBeLessThan(0.05);
  expect(glowProfile(0.8)).toBeLessThan(0.0001);
  // And nothing outside the quad.
  expect(glowProfile(1)).toBe(0);
});
