// The drive's times of day (M3 G1): one preset gives the sun and moon directions, the colours, the exposure, the haze,
// the lamps, the lit windows, the sea and the environment map. Checked against the real place (marine-drive-reference.md):
// the sunset runs from an azimuth of about 245° in December to about 295° in June, the necklace is warm yellow LED, the sea
// is grey-green to blue-grey, and the start looks north-north-east (029°), so a 285° sun is behind the driver's left.
import { describe, expect, it } from 'vitest';
import { istDate } from './moon';
import { DAY_SUN, GOLDEN_SUN, envKey, presetFor } from './presets';

const DEG = Math.PI / 180;
const ALTITUDE = (direction: number[]): number => Math.asin(direction[1]!) / DEG;
const LENGTH = (direction: number[]): number => Math.hypot(...direction);

/** A direction's compass azimuth (degrees from north, clockwise), from the world's axes (x east, z south). */
const azimuthOf = (direction: number[]): number => ((Math.atan2(direction[0]!, -direction[2]!) / DEG) + 360) % 360;

/** The compass angle (degrees) from the start's heading (029°) to a direction: negative is to the left. */
const offStart = (azimuth: number): number => ((azimuth - 29 + 540) % 360) - 180;

describe('golden hour', () => {
  const preset = presetFor('golden', istDate('2026-12-14', '17:30'));

  it('puts the sun 6–8° up at an azimuth inside the sunset range, behind the driver’s left shoulder', () => {
    expect(GOLDEN_SUN.altitude / DEG).toBeGreaterThanOrEqual(6);
    expect(GOLDEN_SUN.altitude / DEG).toBeLessThanOrEqual(8);
    expect(preset.sun.azimuth).toBeGreaterThanOrEqual(245);
    expect(preset.sun.azimuth).toBeLessThanOrEqual(295);
    expect(ALTITUDE(preset.sun.direction)).toBeCloseTo(7, 1);
    // The road faces north-north-east: the sun is well off to the left (and a little behind), so it front-lights the
    // buildings on the right and the hill ahead.
    expect(Math.abs(offStart(preset.sun.azimuth))).toBeGreaterThan(90);
    expect(offStart(preset.sun.azimuth)).toBeLessThan(0);
  });

  it('is warm, rakes across the road rather than down it, and has no moon in the sky', () => {
    expect(preset.sun.color).toBe('#ffb271');
    expect(preset.sun.intensity).toBeGreaterThan(0);
    // The sea is grey-blue, not peach with the road (G1 fix 10), and the environment reflects enough of the sky.
    expect(preset.sea.tint).toEqual([0.24, 0.32, 0.34]);
    expect(preset.environment).toBeCloseTo(0.65, 5);
    // 7° up: the light lands on the ground at a grazing angle, so vertical faces get it and the road does not.
    expect(preset.sun.direction[1]).toBeLessThan(0.15);
    expect(preset.exposure).toBeGreaterThan(0.5);
    expect(preset.environment).toBeLessThan(presetFor('day').environment);
    expect(preset.moon.visible).toBe(false);
    expect(preset.stars).toBe(false);
    expect(preset.fog.color).toBe('#d0a888');
  });

  it('has the lamps just switched on, and a few windows lit', () => {
    expect(preset.lamps).toBeCloseTo(0.4, 5);
    expect(preset.windows.share).toBeGreaterThan(0);
    expect(preset.windows.share).toBeLessThan(0.4);
    expect(preset.dark).toBeGreaterThan(0);
    expect(preset.dark).toBeLessThan(0.5);
  });

  it('lights the world from the sun itself, and glints the sea from it', () => {
    expect(preset.key.direction).toEqual(preset.sun.direction);
    expect(preset.key.intensity).toBe(preset.sun.intensity);
    expect(preset.lightDirection).toEqual(preset.sun.direction);
    expect(preset.sea.glintStrength).toBeGreaterThan(0);
    expect(preset.sea.glintRipple).toBe(0);
  });
});

describe('day', () => {
  const preset = presetFor('day');

  it('puts the sun 35–45° up in the south-west', () => {
    expect(DAY_SUN.altitude / DEG).toBeGreaterThanOrEqual(35);
    expect(DAY_SUN.altitude / DEG).toBeLessThanOrEqual(45);
    expect(preset.sun.azimuth).toBeCloseTo(225, 5);
    expect(ALTITUDE(preset.sun.direction)).toBeCloseTo(40, 1);
  });

  it('is neutral, with no lamps and no lit windows', () => {
    expect(preset.sun.color).toBe('#fff4e2');
    expect(preset.lamps).toBe(0);
    expect(preset.windows.share).toBe(0);
    expect(preset.dark).toBe(0);
    expect(preset.moon.visible).toBe(false);
    expect(preset.exposure).toBeLessThan(presetFor('golden').exposure);
  });

  it('has a desaturated blue-green sea, not turquoise', () => {
    // Blue-green: green and blue above red, and green not above blue (no turquoise).
    const green = parseInt(preset.sea.shallow.slice(3, 5), 16);
    const blue = parseInt(preset.sea.shallow.slice(5, 7), 16);
    const red = parseInt(preset.sea.shallow.slice(1, 3), 16);
    expect(green).toBeGreaterThan(red);
    expect(blue).toBeGreaterThan(red);
    expect(Math.abs(green - blue)).toBeLessThan(20);
  });

  it('fogs farther colours in a cool haze, and sees 600 m', () => {
    expect(preset.fog).toEqual({ color: '#b9c9d6', near: 40, far: 180 });
    expect(preset.far).toBe(600);
    expect(preset.stars).toBe(false);
  });
});

describe('night', () => {
  const preset = presetFor('night', istDate('2026-12-14', '21:00'));

  it('keeps M2’s moon: ahead and to the left, low over the bay', () => {
    expect(preset.moon.visible).toBe(true);
    // 357°: just west of north, which is 32° left of the start's 029° heading, so it is in the chase camera's view.
    const azimuth = azimuthOf(preset.moon.direction);
    expect(azimuth).toBeCloseTo(357, 0);
    expect(offStart(azimuth)).toBeLessThan(0);
    expect(Math.abs(offStart(azimuth))).toBeLessThan(60);
    expect(preset.moon.direction[0]).toBeLessThan(0);
    expect(preset.moon.direction[2]).toBeLessThan(-0.5);
    const altitude = ALTITUDE(preset.moon.direction);
    expect(altitude).toBeGreaterThan(8);
    expect(altitude).toBeLessThan(20);
  });

  it('lights the world from the moon and glints the sea from it', () => {
    expect(preset.key.direction).toEqual(preset.moon.direction);
    expect(preset.key.intensity).toBeLessThan(presetFor('day').sun.intensity);
    expect(preset.lightDirection).toEqual(preset.moon.direction);
    expect(preset.sea.glintStrength).toBeGreaterThan(0);
    expect(preset.sea.glintRipple).toBeGreaterThan(0);
  });

  it('has the lamps full on, 40% of the windows lit and stars out', () => {
    expect(preset.lamps).toBe(1);
    expect(preset.windows.share).toBeCloseTo(0.4, 5);
    expect(preset.dark).toBe(1);
    expect(preset.stars).toBe(true);
    expect(preset.far).toBe(5000);
    expect(preset.exposure).toBeGreaterThan(presetFor('day').exposure);
  });

  it('has a controlled environment: a dark zenith and a warm city glow at the horizon', () => {
    expect(preset.env.zenith).toBe('#05070f');
    // A lighter horizon, so the car is not nearly black against it (G1 fix 10), and a broader moon path.
    expect(preset.env.horizon).toBe('#283553');
    expect(preset.sea.glintPower).toBe(150);
    expect(preset.env.cityStrength).toBeGreaterThan(0);
    expect(preset.env.glowStrength).toBeLessThan(presetFor('day').env.glowStrength);
  });
});

describe('live', () => {
  it('is astronomical: the real sun by day, the real moon by night, over Mumbai', () => {
    const noon = presetFor('live', istDate('2026-12-14', '12:37'));
    expect(noon.sun.intensity).toBeGreaterThan(0);
    expect(ALTITUDE(noon.sun.direction)).toBeGreaterThan(40);
    expect(noon.lamps).toBe(0);
    expect(noon.windows.share).toBe(0);
    expect(noon.moon.visible).toBe(false);
    expect(noon.key.direction).toEqual(noon.sun.direction);

    const dark = presetFor('live', istDate('2026-12-14', '21:00'));
    expect(dark.sun.intensity).toBe(0);
    expect(dark.lamps).toBeGreaterThan(0.9);
    expect(dark.dark).toBe(1);
    expect(dark.stars).toBe(true);
    expect(dark.key.direction).toEqual(dark.moon.direction);
  });

  it('turns its lamps and windows on through dusk, and warms as the sun gets low', () => {
    const afternoon = presetFor('live', istDate('2026-12-14', '15:30'));
    const dusk = presetFor('live', istDate('2026-12-14', '18:30'));
    expect(afternoon.lamps).toBe(0);
    expect(dusk.lamps).toBeGreaterThan(0);
    expect(dusk.windows.share).toBeGreaterThan(afternoon.windows.share);
    expect(dusk.exposure).toBeGreaterThan(afternoon.exposure);
    // The sun is low: its tint is warmer (less green and blue against red) than the afternoon's.
    const warm = (hex: string) => parseInt(hex.slice(3, 5), 16) / parseInt(hex.slice(1, 3), 16);
    expect(warm(dusk.sun.color)).toBeLessThan(warm(afternoon.sun.color));
  });
});

describe('live at dusk (G1 fix 4)', () => {
  const dusk = presetFor('live', istDate('2026-12-14', '18:16'));
  const night = presetFor('night');

  it('is the moon that lights the world just after sunset, at its own dim strength', () => {
    expect(dusk.moon.visible).toBe(true);
    expect(dusk.dark).toBeCloseTo(0.42, 2);
    expect(dusk.key.direction).toEqual(dusk.moon.direction);
    expect(dusk.key.color).toBe('#9fb2e6');
    // Scaled by the live moon's light against the Night preset's, and faded in with `dark`.
    expect(dusk.key.intensity).toBeCloseTo(0.35 * (dusk.moon.light / night.moon.light) * dusk.dark, 5);
    expect(dusk.key.intensity).toBeGreaterThan(0);
    expect(dusk.key.intensity).toBeLessThan(0.35 * dusk.dark);
    expect(dusk.lightDirection).toEqual(dusk.moon.direction);
  });

  it('glints the sea from that same moon, not with the sun’s warm colour at full strength', () => {
    expect(dusk.sea.glint).toEqual(night.sea.glint);
    expect(dusk.sea.glintRipple).toBeGreaterThan(0);
    const moonScale = (dusk.moon.light / night.moon.light) * dusk.dark;
    expect(dusk.sea.glintStrength).toBeCloseTo((1.5 + 1.4 * night.moon.light) * moonScale, 5);
    expect(dusk.sea.glintStrength).toBeGreaterThan(0);
    expect(dusk.sea.glintStrength).toBeLessThan(1);
  });

  it('glows the environment round the same moon, dimmed with it', () => {
    const moonScale = (dusk.moon.light / night.moon.light) * dusk.dark;
    expect(dusk.env.glow).toBe(night.env.glow);
    expect(dusk.env.glowStrength).toBeCloseTo(0.35 * moonScale, 5);
    expect(dusk.env.glowStrength).toBeGreaterThan(0);
    expect(dusk.env.glowStrength).toBeLessThan(0.35);
  });

  it('turns the key, the glint and the environment glow all off when the moon is down', () => {
    const moonless = presetFor('live', istDate('2026-12-14', '23:30'));
    expect(moonless.moon.visible).toBe(false);
    expect(moonless.key.intensity).toBe(0);
    expect(moonless.sea.glintStrength).toBe(0);
    expect(moonless.env.glowStrength).toBe(0);
  });

  it('keeps all three on the sun at midday', () => {
    const noon = presetFor('live', istDate('2026-12-14', '12:37'));
    expect(noon.key.direction).toEqual(noon.sun.direction);
    expect(noon.key.intensity).toBeGreaterThan(0);
    expect(noon.sea.glintStrength).toBeGreaterThan(0);
    expect(noon.env.glowStrength).toBeGreaterThan(0);
    expect(noon.lightDirection).toEqual(noon.sun.direction);
  });
});

describe('live and the camera (G1 fix 5)', () => {
  it('sees past its fog and the moon at every half hour of 2026-12-14, as every pinned preset does', () => {
    const pinned = ['golden', 'day', 'night'].map((time) => presetFor(time as 'golden' | 'day' | 'night'));
    const start = istDate('2026-12-14', '00:00').getTime();
    const live = Array.from({ length: 48 }, (_, k) => presetFor('live', new Date(start + k * 30 * 60_000)));
    for (const [name, preset] of [...pinned.map((p) => ['pinned', p] as const), ...live.map((p) => ['live', p] as const)]) {
      expect(preset.far, name).toBeGreaterThanOrEqual(preset.fog.far + 100);
      expect(preset.far, name).toBeGreaterThanOrEqual(600);
      if (preset.moon.visible) expect(preset.far, name).toBeGreaterThanOrEqual(4600);
    }
    const dusk = presetFor('live', istDate('2026-12-14', '18:16'));
    expect(dusk.far).toBe(5000);
  });
});

describe('every preset', () => {
  const presets = ['golden', 'day', 'night'].map((time) => presetFor(time as 'golden' | 'day' | 'night'));

  it('gives unit directions for the sun, the moon and the key light', () => {
    for (const preset of presets) {
      expect(LENGTH(preset.sun.direction)).toBeCloseTo(1, 5);
      expect(LENGTH(preset.moon.direction)).toBeCloseTo(1, 5);
      expect(LENGTH(preset.key.direction)).toBeCloseTo(1, 5);
      expect(LENGTH(preset.lightDirection)).toBeCloseTo(1, 5);
    }
  });

  it('has a positive exposure and a fog whose far plane is inside the camera’s range', () => {
    for (const preset of presets) {
      expect(preset.exposure).toBeGreaterThan(0);
      expect(preset.fog.far).toBeLessThan(preset.far);
      expect(preset.fog.near).toBeLessThan(preset.fog.far);
    }
  });

  it('has an environment key that is stable for a preset and different between presets', () => {
    const keys = presets.map((preset) => envKey(preset));
    expect(new Set(keys).size).toBe(keys.length);
    expect(envKey(presetFor('night'))).toBe(envKey(presetFor('night')));
  });
});
