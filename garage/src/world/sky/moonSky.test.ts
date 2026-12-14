// The moon the drive world draws: live from the sky, or the pleasant one the Night preset always has (M2 N2).
import { describe, expect, it } from 'vitest';
import { moonSky } from './moonSky';
import { istDate } from './moon';

const ALT = (direction: number[]) => (Math.asin(direction[1]!) * 180) / Math.PI;

describe('the Night preset\'s moon', () => {
  const moon = moonSky('night', istDate('2026-12-14', '21:00'));

  it('is up, above the horizon, whatever the date', () => {
    for (const date of ['2026-01-02', '2026-06-15', '2026-12-14']) {
      const preset = moonSky('night', istDate(date, '21:00'));
      expect(preset.visible).toBe(true);
      expect(ALT(preset.direction)).toBeGreaterThan(8);
      expect(ALT(preset.direction)).toBeLessThan(40);
    }
  });

  it('is over the bay (the sea side of the start, west of north), and a waxing gibbous', () => {
    expect(moon.direction[0]).toBeLessThan(0);
    expect(moon.direction[2]).toBeLessThan(-0.5);
    expect(moon.fraction).toBeCloseTo(0.8, 1);
    expect(Math.hypot(...moon.direction)).toBeCloseTo(1, 5);
  });

  it('is lit on its sunward side, the sun being down in the west', () => {
    expect(Math.hypot(moon.limb[0], moon.limb[1])).toBeCloseTo(1, 5);
    // Down on the screen: the sun is below the horizon.
    expect(moon.limb[1]).toBeLessThan(0);
  });
});

describe('the other times', () => {
  it('has no moon by day, nor at golden hour (both are daylight skies)', () => {
    expect(moonSky('day', istDate('2026-12-14', '16:00')).visible).toBe(false);
    expect(moonSky('golden', istDate('2026-12-14', '17:30')).visible).toBe(false);
    expect(moonSky('golden', istDate('2026-12-14', '17:30')).light).toBe(0);
  });

  it('follows the real moon in Live: full on 2025-01-13 22:27 UTC, up at 02:00 IST on the 14th', () => {
    const when = new Date('2025-01-13T22:27:00Z'); // 03:57 IST on the 14th: the full moon is setting in the west
    const moon = moonSky('live', when);
    expect(moon.fraction).toBeGreaterThan(0.99);
    const evening = moonSky('live', istDate('2025-01-13', '21:00'));
    expect(evening.visible).toBe(true);
    expect(ALT(evening.direction)).toBeGreaterThan(20);
  });

  it('hides a Live moon that is below the horizon or in the daytime sky', () => {
    // 2025-01-13 around 13:00 IST: broad day, the moon not yet risen.
    expect(moonSky('live', istDate('2025-01-13', '13:00')).visible).toBe(false);
  });
});
