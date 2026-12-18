// The moon over Marine Drive, against published events and geometry a night driver can check by looking up
// (M2 N2: the disc's phase, its direction and its light all come from the time). Times are UTC unless the test
// builds them in IST, and the phase events are the standard published times for January 2025.
import { describe, expect, it } from 'vitest'
import { istDate, MUMBAI, moonIllumination, moonPosition, skyDirection, sunPosition } from './moon';

const DEG = 180 / Math.PI;
const deg = (radians: number): number => radians * DEG;
/** The angle between two azimuths, 0 to 180 degrees. */
const separation = (a: number, b: number): number => Math.abs((((deg(a - b) % 360) + 540) % 360) - 180);

describe('the phase of the moon', () => {
  it('is full on 2025-01-13 22:27 UTC', () => {
    const { fraction, phase } = moonIllumination(new Date('2025-01-13T22:27:00Z'));
    expect(fraction).toBeGreaterThan(0.99);
    expect(Math.abs(phase - 0.5)).toBeLessThan(0.02);
  });

  it('is new on 2025-01-29 12:36 UTC', () => {
    const { fraction } = moonIllumination(new Date('2025-01-29T12:36:00Z'));
    expect(fraction).toBeLessThan(0.01);
  });

  it('is at first quarter on 2025-01-06 23:56 UTC', () => {
    const { fraction, phase } = moonIllumination(new Date('2025-01-06T23:56:00Z'));
    expect(Math.abs(fraction - 0.5)).toBeLessThan(0.04);
    expect(Math.abs(phase - 0.25)).toBeLessThan(0.03);
  });

  it('is at last quarter on 2025-01-21 20:31 UTC', () => {
    const { phase } = moonIllumination(new Date('2025-01-21T20:31:00Z'));
    expect(Math.abs(phase - 0.75)).toBeLessThan(0.03);
  });
});

describe('the full moon over Mumbai', () => {
  it('stands high at local midnight, with the sun far below the horizon', () => {
    const midnight = istDate('2025-01-14', '00:00');
    const moon = moonPosition(midnight, MUMBAI.lat, MUMBAI.lon);
    const sun = sunPosition(midnight, MUMBAI.lat, MUMBAI.lon);
    expect(deg(moon.altitude)).toBeGreaterThan(60);
    expect(deg(sun.altitude)).toBeLessThan(-60);
  });

  it('rises in the east as the sun goes down in the west', () => {
    const sunset = istDate('2025-01-13', '18:00');
    const moon = moonPosition(sunset, MUMBAI.lat, MUMBAI.lon);
    const sun = sunPosition(sunset, MUMBAI.lat, MUMBAI.lon);
    // The full moon is opposite the sun: one rising in the east, the other setting in the west.
    expect(separation(moon.azimuth, sun.azimuth)).toBeGreaterThan(165);
    expect(separation(moon.azimuth, sun.azimuth)).toBeLessThan(180);
    expect(deg(sun.azimuth)).toBeGreaterThan(180); // west of the meridian
    expect(deg(moon.azimuth)).toBeLessThan(180); // east of it
  });
});

describe('the sun over Mumbai', () => {
  it('is high and nearly south at noon on the equinox (2025-03-20 12:30 IST)', () => {
    const noon = istDate('2025-03-20', '12:30');
    const sun = sunPosition(noon, MUMBAI.lat, MUMBAI.lon);
    expect(deg(sun.altitude)).toBeGreaterThan(65);
    expect(Math.abs(deg(sun.azimuth) - 180)).toBeLessThan(30);
  });
});

describe('skyDirection', () => {
  it('puts north on -z and east on +x at the horizon', () => {
    expect(skyDirection(0, 0)).toEqual([0, 0, -1]);
    const [x, y, z] = skyDirection(Math.PI / 2, 0);
    expect(x).toBeCloseTo(1, 12);
    expect(y).toBeCloseTo(0, 12);
    expect(z).toBeCloseTo(0, 12);
  });

  it('puts the zenith on +y, and gives unit vectors for any direction', () => {
    const zenith = skyDirection(1.234, Math.PI / 2);
    expect(zenith[1]).toBeCloseTo(1, 12);
    for (const [azimuth, altitude] of [[0.3, 0.7], [2.9, -0.4], [5.5, 1.2]]) {
      expect(Math.hypot(...skyDirection(azimuth, altitude))).toBeCloseTo(1, 12);
    }
  });
});

describe('istDate', () => {
  it('reads an IST wall clock as UTC+5:30', () => {
    expect(istDate('2025-01-13', '21:00').toISOString()).toBe('2025-01-13T15:30:00.000Z');
    expect(istDate('2025-01-14', '00:00').toISOString()).toBe('2025-01-13T18:30:00.000Z');
  });
});
