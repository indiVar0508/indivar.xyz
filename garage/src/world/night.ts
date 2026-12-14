// How dark the drive world is, and which of the buildings' windows are lit (M2 N2).
import { MUMBAI, sunPosition } from './sky/moon';
import type { TimeOfDay } from './ui/Settings';

/** The share of windows that are lit at night. */
export const LIT_SHARE = 0.4;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** How dark each pinned preset is: how the fog, the glass and the sky's stars are read off the time of day. */
export const PRESET_DARK = { golden: 0.42, day: 0, night: 1 } as const;

/**
 * How night it looks, 0 (day) to 1 (night): the pinned presets are one or the other; Live follows the real sun over Mumbai,
 * from the sun's setting (where runek's own day turns to night) to about 6 degrees below, so the lamps come on as it sets and nothing pops.
 */
export function nightFactor(time: TimeOfDay, now: Date = new Date()): number {
  if (time !== 'live') return PRESET_DARK[time];
  const { altitude } = sunPosition(now, MUMBAI.lat, MUMBAI.lon);
  const t = clamp01((HORIZON - altitude) / 0.105);
  return t * t * (3 - 2 * t);
}

/** The factor the world's shaders read (`uNight`): how dark it is, shared by the windows' glass and the culling. */
export const night = { value: 1 };

/** The lamps' brightness, 0 to 1, from the preset (`uLamps`): their heads, glows, pools and real lights, never the fog
 *  or the daylight factor. */
export const lampLevel = { value: 1 };

const fract = (value: number): number => value - Math.floor(value);

/**
 * A number in [0, 1) for a window: its column `ix`, storey `iy` and wall `wall` (the wall's plane, so two walls don't
 * share their pattern), and a `salt` for a second, independent number. Float-only arithmetic, so the shader's copy
 * (`windowHash` in the building material's patch) gives the same on any GPU.
 */
export function windowHash(ix: number, iy: number, wall: number, salt = 0): number {
  let [x, y, z] = [fract((ix + salt * 17.31) * 0.1031), fract((iy + salt * 5.77) * 0.103), fract((wall + salt * 3.13) * 0.0973)];
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  return fract((x + y) * z);
}

/** Whether the window is lit: `LIT_SHARE` of them are. */
export const windowLit = (ix: number, iy: number, wall: number): boolean => windowHash(ix, iy, wall) < LIT_SHARE;

/** What the garage's quality tier (and a touch screen) pay for at night. */
export type NightTier = {
  /** Real lights, through runek's pool: the lamps nearest the camera. */
  lights: number;
  /** How far from the camera (m) a lamp has a pool of light on the road. */
  poolRange: number;
  /** The lamp kinds that have a glow (0 necklace, 1 median, 2 major roads, 3 minor roads). */
  glowKinds: number[];
  /** Bloom (only ever on a desktop at high quality, and only if it is cheap). */
  bloom: boolean;
};

export function nightTier(quality: 'high' | 'low', touch: boolean): NightTier {
  if (quality === 'low') return { lights: 4, poolRange: 120, glowKinds: [0, 1, 2], bloom: false };
  return { lights: touch ? 6 : 8, poolRange: touch ? 180 : 250, glowKinds: [0, 1, 2, 3], bloom: false };
}

/** Altitude of the sun's centre at sunrise and sunset (rad): -50 arcminutes, for its radius and refraction. */
const HORIZON = -0.0145;
const MINUTE = 60_000;
const upAt = (time: number): boolean => sunPosition(new Date(time), MUMBAI.lat, MUMBAI.lon).altitude > HORIZON;

/** The time the sun's state last changed before `from` (or next changes after it, going `step` ms at a time), to the minute. */
function turn(from: number, step: number): number {
  const state = upAt(from);
  let at = from;
  for (let k = 0; k < 24 * 60 && upAt(at) === state; k++) at += step;
  return at;
}

/**
 * Live's time of day as runek's clock reads it (0 to 24): runek's sun rises at 06:00 and sets at 18:00 whatever the day
 * and the place, so Live gives it the hour at which its sun would be where the real one is: 06:00 at Mumbai's sunrise,
 * 18:00 at its sunset, in proportion between. Its sky, its day and night and the world's lights then turn over at the
 * real sunrise and sunset, in step with the moon and the lamps.
 */
export function liveHours(now: Date): number {
  const time = now.getTime();
  const [before, after] = [turn(time, -MINUTE), turn(time, MINUTE)];
  const share = (time - before) / Math.max(after - before, MINUTE);
  const hours = upAt(time) ? 6 + 12 * share : 18 + 12 * share;
  return hours % 24;
}
