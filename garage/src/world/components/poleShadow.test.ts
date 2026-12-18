// The posts' projected shadows (C1 fix 4): where a post's shadow lies, how long it is, and how dark, from the sun's own
// direction — long at golden hour, short by day, none at night.
import { describe, expect, it } from 'vitest';
import { POLE_SHADOW, poleAim, poleAimAt } from './poleShadow';
import { LAMP } from '../lampGrid';
import { DAY_SUN, GOLDEN_SUN } from '../sky/presets';
import { skyDirection } from '../sky/moon';

/** A sun direction as `poleAim` takes it (a plain vector record) from a sky direction (a tuple). */
const sunAt = (azimuth: number, altitude: number): { x: number; y: number; z: number } => {
  const [x, y, z] = skyDirection(azimuth, altitude);
  return { x, y, z };
};

const DEG = Math.PI / 180;

describe("a post's shadow", () => {
  it('is long under a low sun and short under a high one', () => {
    const golden = poleAim(sunAt(GOLDEN_SUN.azimuth, GOLDEN_SUN.altitude))!;
    const day = poleAim(sunAt(DAY_SUN.azimuth, DAY_SUN.altitude))!;
    expect(golden.length).toBeGreaterThan(day.length * 3);
    // 7°: the pole's height over the tangent, cut at its longest.
    expect(golden.length).toBe(POLE_SHADOW.longest);
    // 40°: about 1.19 heights, and nowhere near the cut.
    expect(day.length).toBeCloseTo(LAMP.height / Math.tan(DAY_SUN.altitude), 5);
    expect(day.length).toBeLessThan(POLE_SHADOW.longest);
  });

  it('is aimed away from the sun, on the ground', () => {
    const sun = sunAt(GOLDEN_SUN.azimuth, GOLDEN_SUN.altitude);
    const aim = poleAim(sun)!;
    // The decal's local +z, turned by `yaw`, must point away from the sun's own horizontal direction.
    const flat = Math.hypot(sun.x, sun.z);
    expect(Math.sin(aim.yaw)).toBeCloseTo(-sun.x / flat, 5);
    expect(Math.cos(aim.yaw)).toBeCloseTo(-sun.z / flat, 5);
  });

  it('fades as the sun sinks, and is not drawn at all at night', () => {
    const day = poleAim(sunAt(DAY_SUN.azimuth, DAY_SUN.altitude))!;
    const golden = poleAim(sunAt(GOLDEN_SUN.azimuth, GOLDEN_SUN.altitude))!;
    expect(golden.dark).toBeGreaterThan(0);
    expect(golden.dark).toBeLessThan(day.dark);
    // The sun below the horizon (the Night preset's, and the moon's hour): no shadow.
    expect(poleAim(sunAt(240 * DEG, -40 * DEG))).toBeNull();
    expect(poleAim({ x: 0, y: 0, z: -1 })).toBeNull();
    // Within two degrees of the horizon it is all but gone.
    expect(poleAim(sunAt(GOLDEN_SUN.azimuth, 0.5 * DEG))!.dark).toBeLessThan(0.06);
    expect(poleAim(sunAt(GOLDEN_SUN.azimuth, 0.5 * DEG))!.dark).toBeLessThan(golden.dark * 0.25);
  });

  it('is as long as its own post is tall: the shorter kinds scale to 78%', () => {
    const sun = sunAt(GOLDEN_SUN.azimuth, 20 * DEG);
    const tall = poleAim(sun, LAMP.height)!;
    const short = poleAim(sun, LAMP.height * 0.78)!;
    // Under a 20° sun both are below the cut, so the lengths are the posts' own heights over the tangent.
    expect(short.length).toBeCloseTo(tall.length * 0.78, 5);
    expect(short.dark).not.toBe(tall.dark);
    // The reusable form writes the same aim into its own object, and allocates nothing.
    const out = { yaw: 0, length: 0, width: 0, dark: 0 };
    expect(poleAimAt(sun, LAMP.height, out)).toBe(out);
    expect(out.length).toBe(tall.length);
  });

  it('is laid on the paving, not under it: the pavements and the promenade top out at 0.15 m', () => {
    expect(POLE_SHADOW.seat).toBeGreaterThan(0.15);
    expect(POLE_SHADOW.seat).toBeLessThan(0.2);
  });

  it('stays within its bounds, wider at the tip than at the foot', () => {
    for (const altitude of [3, 7, 20, 60]) {
      const aim = poleAim(sunAt(GOLDEN_SUN.azimuth, altitude * DEG))!;
      expect(aim.length).toBeGreaterThanOrEqual(POLE_SHADOW.shortest);
      expect(aim.length).toBeLessThanOrEqual(POLE_SHADOW.longest);
      expect(aim.width).toBeGreaterThan(POLE_SHADOW.width[0]);
      expect(aim.dark).toBeGreaterThan(0);
      expect(aim.dark).toBeLessThanOrEqual(POLE_SHADOW.shade);
    }
  });
});
