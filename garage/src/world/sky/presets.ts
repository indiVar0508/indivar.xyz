// The drive's times of day, as light (M3 G1): one source of truth for the sun and moon, the sky, the fill light, the
// exposure, the haze, the lamps, the lit windows, the sea and the environment map. Runek's own clock fixes the sun's
// azimuth (its sun state has one direction per hour and no place), so the world gives runek's components directions of
// its own and keeps its clock only for the HUD's time and Live's hour.
//
// The place is Marine Drive (docs/research/2026-12-14-marine-drive-reference.md):
//   - the road faces west-south-west and the start looks north-north-east (029°);
//   - the sun sets at an azimuth of about 245° at the December solstice and about 295° in June;
//   - the Queen's Necklace is warm yellow LED (about 2200–2700 K), not sodium orange;
//   - the sea is murky grey-green to blue-grey, never postcard turquoise.
//
// Golden hour picks an azimuth in the middle of the sunset's range (see GOLDEN_SUN): the sun is behind the driver's
// left shoulder, so it front-lights the Art Deco row on the right and Malabar Hill ahead, while the sea on the left is
// lit from beside — the spec's success picture. It is close to 7° up, warm, and the lamps have just come on.
import { Color } from 'three';
import { smoothstep } from '../../math';
import { LIT_SHARE, nightFactor, PRESET_DARK } from '../night';
import type { TimeOfDay } from '../ui/Settings';
import { MUMBAI, skyDirection, sunPosition } from './moon';
import { moonSky, NIGHT_MOON, type MoonSky } from './moonSky';

export type Vec3 = [number, number, number];

/** The device class the world's distances are sized for: a phone's haze is shorter, so the bay still reads at the start. */
export type FogTier = 'desktop' | 'phone';

/** A fog's distances: where it starts, in metres, and where it is fully opaque. */
export type FogRange = { near: number; far: number };

const DEG = Math.PI / 180;
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** `a` and `b` (hex, sRGB) mixed in linear light, `t` from 0 to 1, as a hex colour. */
const blend = (a: string, b: string, t: number): string => `#${new Color(a).lerp(new Color(b), t).getHexString()}`;
const blend3 = (a: Vec3, b: Vec3, t: number): Vec3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/** A unit vector toward (`azimuth`, `altitude`) in radians, world axes (x east, y up, z south). */
const toward = (azimuth: number, altitude: number): Vec3 => skyDirection(azimuth, altitude);

/** A light that lights the world: the sun above the horizon, or the moon at night. */
export type KeyLight = { direction: Vec3; color: string; intensity: number };

/** The sky the sky shader draws (three's Preetham model): haze and how thick the air is. */
export type SkyLook = { turbidity: number; rayleigh: number; mieCoefficient: number };

/** The environment map's gradient, before it is baked to a PMREM: a dome, a warm horizon band and a broad highlight. */
export type EnvLook = {
  zenith: string;
  horizon: string;
  ground: string;
  /** The broad glow around the light direction (the sun by day, the moon at night). */
  glow: string;
  glowPower: number;
  glowStrength: number;
  /** A warm city-glow band just above the horizon (only the night needs it). */
  city: string;
  cityStrength: number;
};

export type SeaLook = {
  deep: string;
  shallow: string;
  /** The sky's tint on the water at grazing angles (linear RGB). */
  tint: Vec3;
  /** The glint's colour (linear RGB), its tightness and brightness, and how much it ripples. */
  glint: Vec3;
  glintPower: number;
  glintStrength: number;
  glintRipple: number;
  /** How much fine ripple varies the surface's normal across the water (C1 fix 7): 0 is the smooth swell alone. */
  ripple: number;
  /** The white water where the sea meets the sea face's stone (src/world/runek/foam.ts): its colour (linear RGB) and how
   *  much of it there is. Bright by day, a faint grey-blue at night. */
  foam: Vec3;
  foamStrength: number;
};

export type SkyPreset = {
  /** How night it looks, 0 (day) to 1 (night): the fog's reach, the glass, the cull. */
  dark: number;
  /** Whether the stars are drawn (the sky itself is hidden at night, as M2 had it). */
  stars: boolean;
  /** The renderer's exposure, applied to one tone mapping for every preset. */
  exposure: number;
  /** How strongly the environment map lights and reflects (`scene.environmentIntensity`): the sky is a mirror as well as
   *  a lamp, and at golden hour a bright one would flatten the low sun's modelling. */
  environment: number;
  sky: SkyLook;
  /** The sun: where it is (a unit vector and its angles, degrees), its tint and how hard it lights. */
  sun: { direction: Vec3; azimuth: number; altitude: number; color: string; intensity: number };
  moon: MoonSky;
  /** The directional light the world is lit by: the sun by day, the moon at night. */
  key: KeyLight;
  ambient: { color: string; intensity: number };
  hemisphere: { sky: string; ground: string; intensity: number };
  fog: { color: string; near: number; far: number };
  /** The camera's far plane: past the fog, and at night across the bay. */
  far: number;
  /** The necklace lamps' brightness, 0 to 1 (0.4 is just switched on). */
  lamps: number;
  windows: { share: number; glow: number };
  sea: SeaLook;
  env: EnvLook;
  /** Toward the light in the sky: the sun by day, and by night the moon (what the environment glows around and the sea
   *  glints from). */
  lightDirection: Vec3;
};

/**
 * How much of the light on the water is the sun's (SF2fix), 1 by day and 0 at night: the sea's silt at the stones and the
 * light through a crest are sunlight, and the night preset — whose key light is the moon 11° up — turned them into a khaki
 * glow beside the stones. Live fades between over the same dusk the lamps come on in.
 */
export const sunlightOf = (preset: { dark: number }): number => 1 - smoothstep(0.6, 0.95, preset.dark);

/** Where the golden-hour sun is: 6–8° up at an azimuth of 285°, within the plan's 245–295° sunset range. */
export const GOLDEN_SUN = { azimuth: 285 * DEG, altitude: 7 * DEG };
/** Day's sun: 40° up in the south-west. */
export const DAY_SUN = { azimuth: 225 * DEG, altitude: 40 * DEG };
/** The Night preset's moon and the sun that lights it, in radians: the one constant moonSky.ts draws it from (C1 fix 9),
 *  so the sky's moon and the light it throws can never point two ways. A waxing gibbous 11° up, ahead-left over open
 *  water: S2 moved the opening view from 29° to about 6° east of north, and the moon with it (333°). */
const NIGHT_MOON_AT = { azimuth: NIGHT_MOON.azimuth * DEG, altitude: NIGHT_MOON.altitude * DEG };
/** The sun the Night preset's moon is lit by: below the horizon, down in the west-south-west. */
const NIGHT_SUN = { azimuth: NIGHT_MOON.sunAzimuth * DEG, altitude: NIGHT_MOON.sunAltitude * DEG };

/**
 * The haze (G2). By day it is a bay-fog: it starts just past the near city and swallows the far shore, so the coast's curve
 * fades out rather than ending at a drawn edge. It reaches much further on a desktop than on a phone, where the view is
 * smaller and the sea has to stay legible from the start (and where every extra 100 m of city is a frame's budget).
 * Night keeps M2's fog: far enough to show the Queen's Necklace across the bay, which is the whole point of the night look.
 */
/** The day's fog on a tier: the widest the haze is, and the one Live travels from as the sun goes. */
export const DAY_FOG: Record<FogTier, FogRange> = {
  desktop: { near: 100, far: 650 },
  phone: { near: 75, far: 400 },
};
const NIGHT_FOG: Record<FogTier, FogRange> = {
  desktop: { near: 150, far: 3500 },
  phone: { near: 150, far: 3500 },
};

/** Golden hour's haze: a warm grey, not an orange (G2 review): an orange stripe at the horizon separated the teal sea from
 *  the pink-grey sky, and the distant buildings could not be told from the sunlit façades. */
const GOLDEN_FOG = '#c5b1a7';

/** The fog's opacity at `distance` metres: three's linear fog's own smoothstep, which its shaders mix with. */
export function fogOpacity(fog: FogRange, distance: number): number {
  const t = clamp01((distance - fog.near) / (fog.far - fog.near));
  return t * t * (3 - 2 * t);
}

/**
 * The distance at which the fog is `share` opaque (80% unless asked otherwise): where the world may stop drawing, in the
 * fog's own terms. The inverse of `fogOpacity`, so a cutoff and the haze it is hiding in can never disagree.
 */
export function fogLimit(fog: FogRange, share = 0.8): number {
  const t = 0.5 - Math.sin(Math.asin(1 - 2 * clamp01(share)) / 3);
  return fog.near + t * (fog.far - fog.near);
}

/** The Night preset's moon light: what Live's moon strengths are scaled against. */
const NIGHT_MOON_LIGHT = moonSky('night').light;

/** How far past the fog's end the camera's far plane sits (m): past the haze, so nothing is clipped while it can be seen. */
const FAR_MARGIN = 100;

/** The camera's far plane: a margin past the fog (and the moon, drawn at 4,500 m, and the bay at night), never nearer than 600 m. */
const farOf = (fog: FogRange, moonVisible: boolean, dark: number): number =>
  Math.max(fog.far + FAR_MARGIN, 600, moonVisible || dark > 0.5 ? 5000 : 0);

/** The sea's palette: a murky grey-green by day, near-black by night, warm under a low sun. */
const SEA_DAY = { deep: '#1c4350', shallow: '#5b8886' };
const SEA_NIGHT = { deep: '#02060d', shallow: '#06121f' };
const SEA_GOLDEN = { deep: '#142b39', shallow: '#4a6a67' };
/** The white water's colour (linear RGB): the sun's warmth at golden hour, a bright grey by day, a faint grey-blue at night
 *  (the moon on broken water, not a white line). */
const FOAM_GOLDEN: Vec3 = [0.86, 0.82, 0.72];
const FOAM_DAY: Vec3 = [0.9, 0.91, 0.9];
// The night's white water, 50% brighter than round 1's [0.035, 0.05, 0.075]: the foam at the stone is a lit thing on a dark
// sea, and at the old value it was barely a smudge.
const FOAM_NIGHT: Vec3 = [0.0525, 0.075, 0.1125];
/** The sky's tint on the water at grazing angles (linear RGB). */
const TINT_DAY: Vec3 = [0.34, 0.55, 0.72];
const TINT_NIGHT: Vec3 = [0.004, 0.01, 0.03];
const TINT_GOLDEN: Vec3 = [0.24, 0.32, 0.34];
/** The moonlight's glint: cool, and narrower and dimmer than C1's (C1 fix 7) — the broad white sheet on the bay read as a
 *  floodlight, not a moon path. */
const MOON_GLINT: Vec3 = [0.34, 0.45, 0.68];

/** A colour as the linear RGB the shaders take. */
export const linear = (hex: string): Vec3 => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};

/** The golden hour's moon: none in the sky (it is daylight), and it lights nothing. */
const noMoon = (): MoonSky => ({ visible: false, direction: toward(NIGHT_MOON_AT.azimuth, NIGHT_MOON_AT.altitude), fraction: 0, limb: [1, 0], light: 0 });

const golden = (tier: FogTier): SkyPreset => {
  const direction = toward(GOLDEN_SUN.azimuth, GOLDEN_SUN.altitude);
  const sun = { direction, azimuth: GOLDEN_SUN.azimuth / DEG, altitude: GOLDEN_SUN.altitude / DEG };
  const fog = { color: GOLDEN_FOG, ...DAY_FOG[tier] };
  return {
    dark: PRESET_DARK.golden,
    stars: false,
    exposure: 0.9,
    environment: 0.65,
    sky: { turbidity: 6, rayleigh: 2.4, mieCoefficient: 0.004 },
    sun: { ...sun, color: '#ffb271', intensity: 3.2 },
    moon: noMoon(),
    key: { direction, color: '#ffbb80', intensity: 3.2 },
    ambient: { color: '#ffd9b8', intensity: 0.08 },
    hemisphere: { sky: '#ffd6b2', ground: '#4a3a2e', intensity: 0.22 },
    fog,
    far: farOf(fog, false, PRESET_DARK.golden),
    lamps: 0.4,
    windows: { share: 0.16, glow: 0.5 },
    sea: {
      ...SEA_GOLDEN,
      tint: TINT_GOLDEN,
      glint: linear('#ffd2a0'),
      glintPower: 90,
      glintStrength: 1.0,
      glintRipple: 0,
      ripple: 0.55,
      foam: FOAM_GOLDEN,
      foamStrength: 1,
    },
    env: {
      zenith: '#54759b',
      horizon: '#efc39d',
      ground: '#3b322a',
      glow: '#ffd3a2',
      glowPower: 5,
      glowStrength: 0.9,
      city: '#ffb377',
      cityStrength: 0,
    },
    lightDirection: direction,
  };
};

const day = (tier: FogTier): SkyPreset => {
  const direction = toward(DAY_SUN.azimuth, DAY_SUN.altitude);
  const sun = { direction, azimuth: DAY_SUN.azimuth / DEG, altitude: DAY_SUN.altitude / DEG };
  const fog = { color: '#b9c9d6', ...DAY_FOG[tier] };
  return {
    dark: PRESET_DARK.day,
    stars: false,
    exposure: 0.82,
    environment: 0.7,
    sky: { turbidity: 4, rayleigh: 2, mieCoefficient: 0.004 },
    sun: { ...sun, color: '#fff4e2', intensity: 3.2 },
    moon: noMoon(),
    key: { direction, color: '#fff4e2', intensity: 3.2 },
    ambient: { color: '#cfe0f5', intensity: 0.14 },
    hemisphere: { sky: '#c8dcf5', ground: '#5a5248', intensity: 0.4 },
    fog,
    far: farOf(fog, false, PRESET_DARK.day),
    lamps: 0,
    windows: { share: 0, glow: 0 },
    sea: {
      ...SEA_DAY,
      tint: TINT_DAY,
      glint: linear('#fff0d8'),
      glintPower: 80,
      glintStrength: 0.85,
      glintRipple: 0,
      ripple: 0.6,
      foam: FOAM_DAY,
      foamStrength: 1.05,
    },
    env: {
      zenith: '#4d7fae',
      horizon: '#c6d7e2',
      ground: '#4a4a44',
      glow: '#fff4e0',
      glowPower: 8,
      glowStrength: 0.8,
      city: '#fff0d8',
      cityStrength: 0,
    },
    lightDirection: direction,
  };
};

const night = (tier: FogTier): SkyPreset => {
  const moon = moonSky('night');
  // The Night preset's sun is below the horizon: the sky shader is hidden and the moon is the key.
  const direction = toward(NIGHT_SUN.azimuth, NIGHT_SUN.altitude);
  const fog = { color: '#0a0f1a', ...NIGHT_FOG[tier] };
  return {
    dark: PRESET_DARK.night,
    stars: true,
    exposure: 1.3,
    environment: 1,
    sky: { turbidity: 4, rayleigh: 0.6, mieCoefficient: 0.005 },
    sun: { direction, azimuth: NIGHT_SUN.azimuth / DEG, altitude: NIGHT_SUN.altitude / DEG, color: '#9fb2e6', intensity: 0 },
    moon,
    key: { direction: moon.direction, color: '#9fb2e6', intensity: 0.35 },
    ambient: { color: '#151d33', intensity: 0.1 },
    hemisphere: { sky: '#1e2b4d', ground: '#0a0a12', intensity: 0.16 },
    fog,
    far: farOf(fog, moon.visible, PRESET_DARK.night),
    lamps: 1,
    windows: { share: LIT_SHARE, glow: 1 },
    sea: {
      ...SEA_NIGHT,
      tint: TINT_NIGHT,
      glint: MOON_GLINT,
      // Narrower and softer than C1's 150 at 0.09 (C1 fix 7): the path is a moon's, not a floodlight's.
      glintPower: 190,
      glintStrength: moon.visible ? 1.3 + 1.2 * moon.light : 0,
      glintRipple: 0.075,
      ripple: 0.22,
      foam: FOAM_NIGHT,
      foamStrength: 1.25,
    },
    env: {
      zenith: '#05070f',
      // C1 fix 8: a little more ground and horizon, so the car's lower half is still a body at night rather than a shadow
      // cut off at the sill. The asphalt stays dark: this is the environment map's dim reflection, not a light.
      horizon: '#33456b',
      ground: '#0b0e17',
      glow: '#8fa6d8',
      glowPower: 6,
      glowStrength: 0.35,
      city: '#3a2a18',
      cityStrength: 0.6,
    },
    lightDirection: moon.direction,
  };
};

/**
 * Live: the real sun and moon over Mumbai on `now` (or the browser's clock). Its look follows the real sun: as it
 * passes the golden hour's height the palette warms, and as it sets the fog, the lamps and the windows turn over, so
 * the lamps come on as the sun goes and nothing pops.
 */
const live = (now: Date, tier: FogTier): SkyPreset => {
  const dark = nightFactor('live', now);
  const { azimuth, altitude } = sunPosition(now, MUMBAI.lat, MUMBAI.lon);
  const moon = moonSky('live', now);
  const direction = toward(azimuth, altitude);
  // Warm below about 12° above the horizon, neutral above it.
  const warm = clamp01(1 - altitude / (12 * DEG));
  const up = altitude > 0;
  const sunColor = blend('#fff4e2', '#ffb271', warm);
  const sunIntensity = up ? mix(3.0, 1.6, warm) : 0;
  // One source at a time (G1 fix): the sun while it is up; otherwise the moon when it is visible, its strengths scaled
  // by how brightly it lights the world against the Night preset's moon and faded in with `dark`; otherwise nothing.
  // The key, the sea's glint and the environment's glow are all chosen together, so they never disagree at dusk.
  const moonLight = moon.light / NIGHT_MOON_LIGHT;
  const moonStrength = moon.visible ? moonLight * dark : 0;
  const byMoon = !up && moon.visible;
  const key = up
    ? { direction, color: sunColor, intensity: sunIntensity }
    : { direction: moon.direction, color: '#9fb2e6', intensity: byMoon ? 0.35 * moonStrength : 0 };
  const seaGlint = up
    ? { glint: linear(blend('#fff0d8', '#ffd2a0', warm)), power: 80, strength: mix(0.85, 1.0, warm), ripple: 0 }
    : { glint: MOON_GLINT, power: mix(150, 190, dark), strength: byMoon ? (1.3 + 1.2 * NIGHT_MOON_LIGHT) * moonStrength : 0, ripple: byMoon ? 0.075 : 0 };
  const envGlow = up
    ? { glow: blend('#fff4e0', '#ffd3a2', warm), power: mix(8, 5, warm), strength: mix(0.8, 0.35, dark) }
    : { glow: '#8fa6d8', power: 6, strength: byMoon ? 0.35 * moonStrength : 0 };
  const fog = {
    color: blend(blend('#b9c9d6', GOLDEN_FOG, warm), '#0a0f1a', dark),
    near: mix(DAY_FOG[tier].near, NIGHT_FOG[tier].near, dark),
    far: mix(DAY_FOG[tier].far, NIGHT_FOG[tier].far, dark),
  };
  return {
    dark,
    stars: dark > 0.8,
    exposure: mix(0.82, 1.3, dark),
    environment: mix(0.7, 1, dark),
    sky: { turbidity: mix(4, 6, warm), rayleigh: mix(2, 2.4, warm), mieCoefficient: 0.004 },
    sun: { direction, azimuth: azimuth / DEG, altitude: altitude / DEG, color: sunColor, intensity: sunIntensity },
    moon,
    key,
    ambient: { color: blend('#cfe0f5', '#151d33', dark), intensity: mix(0.16, 0.1, dark) },
    hemisphere: { sky: blend('#c8dcf5', '#1e2b4d', dark), ground: blend('#5a5248', '#0a0a12', dark), intensity: mix(0.45, 0.16, dark) },
    fog,
    far: farOf(fog, moon.visible, dark),
    lamps: clamp01((dark - 0.15) / 0.5),
    windows: { share: LIT_SHARE * dark, glow: dark },
    sea: {
      deep: blend(blend(SEA_DAY.deep, SEA_GOLDEN.deep, warm), SEA_NIGHT.deep, dark),
      shallow: blend(blend(SEA_DAY.shallow, SEA_GOLDEN.shallow, warm), SEA_NIGHT.shallow, dark),
      tint: blend3(blend3(TINT_DAY, TINT_GOLDEN, warm), TINT_NIGHT, dark),
      glint: seaGlint.glint,
      glintPower: seaGlint.power,
      glintStrength: seaGlint.strength,
      glintRipple: seaGlint.ripple,
      ripple: mix(0.6, 0.22, dark),
      foam: blend3(blend3(FOAM_DAY, FOAM_GOLDEN, warm), FOAM_NIGHT, dark),
      foamStrength: mix(1.05, 1.25, dark),
    },
    env: {
      zenith: blend(blend('#4d7fae', '#54759b', warm), '#05070f', dark),
      horizon: blend(blend('#c6d7e2', '#efc39d', warm), '#33456b', dark),
      ground: blend('#4a4a44', '#0b0e17', dark),
      glow: envGlow.glow,
      glowPower: envGlow.power,
      glowStrength: envGlow.strength,
      city: '#3a2a18',
      cityStrength: 0.6 * dark,
    },
    lightDirection: up ? direction : moon.direction,
  };
};

/** The preset for a time of day on a tier; `now` is read only by Live. */
export function presetFor(time: TimeOfDay, now: Date = new Date(), tier: FogTier = 'desktop'): SkyPreset {
  if (time === 'golden') return golden(tier);
  if (time === 'day') return day(tier);
  if (time === 'night') return night(tier);
  return live(now, tier);
}

/** A signature of what the environment map is made of: it is rebuilt when this changes, and never otherwise. */
export function envKey(preset: SkyPreset): string {
  const { env, lightDirection } = preset;
  return [env.zenith, env.horizon, env.ground, env.glow, env.glowPower, env.glowStrength, env.city, env.cityStrength, ...lightDirection].join('|');
}

export type { MoonSky };
