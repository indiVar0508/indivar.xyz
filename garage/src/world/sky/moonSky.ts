// The moon the drive world draws (M2 N2): the real one over Mumbai, or, at the Night preset, a pleasant one that is
// always over the bay, so the default view has it. The Day preset has none.
import type { TimeOfDay } from '../ui/Settings';
import { nightFactor } from '../night';
import { MUMBAI, moonIllumination, moonPosition, skyDirection, sunPosition } from './moon';

const RAD = Math.PI / 180;

export type MoonSky = {
  visible: boolean;
  /** A unit vector toward it, in the world's axes (x east, y up, z south). */
  direction: [number, number, number];
  /** How much of the disc is lit, 0 to 1. */
  fraction: number;
  /** Toward the lit limb on the screen as it is seen (x right, y up): a unit vector. */
  limb: [number, number];
  /** How brightly it lights the world, 0 to 1: by its phase and its height. */
  light: number;
};

/**
 * The Night preset's moon: a waxing gibbous (0.8 lit), 11 degrees up in the north-north-west, over the bay (left of the
 * road at S2's start). The start faces about 6 degrees east of north with the sea on the left, so a moon in the
 * west-south-west would be behind the car; this one is in the chase camera's view at the start. The sun it is lit by is
 * down in the west-south-west (below the horizon).
 *
 * One constant for both the moon the sky draws and the light the Night preset gives it (presets.ts imports this): the two
 * cannot drift apart, and presets.test pins the 333° that S2 chose.
 */
export const NIGHT_MOON = { azimuth: 333, altitude: 11, sunAzimuth: 240, sunAltitude: -40, fraction: 0.8 };
const PRESET = {
  moon: { azimuth: NIGHT_MOON.azimuth * RAD, altitude: NIGHT_MOON.altitude * RAD },
  sun: { azimuth: NIGHT_MOON.sunAzimuth * RAD, altitude: NIGHT_MOON.sunAltitude * RAD },
  fraction: NIGHT_MOON.fraction,
};

/** The unit direction in the moon's own screen, x right and y up, of where `sun` (a direction) lies from `moon`. */
function limbOf(moon: [number, number, number], sun: [number, number, number]): [number, number] {
  const [mx, my, mz] = moon;
  // Screen right is d × up, and screen up is right × d.
  const right = [-mz, 0, mx];
  const length = Math.hypot(right[0]!, right[2]!) || 1;
  const r = [right[0]! / length, 0, right[2]! / length];
  const up = [r[1]! * mz - r[2]! * my, r[2]! * mx - r[0]! * mz, r[0]! * my - r[1]! * mx];
  const [x, y] = [sun[0] * r[0]! + sun[2] * r[2]!, sun[0] * up[0]! + sun[1] * up[1]! + sun[2] * up[2]!];
  const norm = Math.hypot(x, y) || 1;
  return [x / norm, y / norm];
}

const light = (fraction: number, altitude: number): number => {
  const t = Math.min(1, Math.max(0, (altitude + 0.02) / 0.25));
  return fraction * t * t * (3 - 2 * t);
};

/** The moon for the time of day: `now` is read only by Live. Golden hour and Day are daylight, and have no moon. */
export function moonSky(time: TimeOfDay, now: Date = new Date()): MoonSky {
  if (time === 'day' || time === 'golden') return { visible: false, direction: skyDirection(PRESET.moon.azimuth, PRESET.moon.altitude), fraction: 0, limb: [1, 0], light: 0 };
  if (time === 'night') {
    const direction = skyDirection(PRESET.moon.azimuth, PRESET.moon.altitude);
    return { visible: true, direction, fraction: PRESET.fraction, limb: limbOf(direction, skyDirection(PRESET.sun.azimuth, PRESET.sun.altitude)), light: light(PRESET.fraction, PRESET.moon.altitude) };
  }
  const { azimuth, altitude } = moonPosition(now, MUMBAI.lat, MUMBAI.lon);
  const { fraction } = moonIllumination(now);
  const sun = sunPosition(now, MUMBAI.lat, MUMBAI.lon);
  const direction = skyDirection(azimuth, altitude);
  return {
    visible: altitude > -0.03 && nightFactor('live', now) > 0.15,
    direction,
    fraction,
    limb: limbOf(direction, skyDirection(sun.azimuth, sun.altitude)),
    light: light(fraction, altitude) * nightFactor('live', now),
  };
}
