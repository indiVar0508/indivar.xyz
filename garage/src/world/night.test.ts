// The night factor, and the hash that lights the buildings' windows (M2 N2).
import { describe, expect, it } from 'vitest';
import { liveHours, nightFactor, nightTier, PRESET_DARK, starTarget, windowHash, windowLit, LIT_SHARE } from './night';
import { istDate } from './sky/moon';

describe('the night factor', () => {
  it('is 1 at the Night preset and 0 at the Day preset, whatever the clock says', () => {
    for (const now of [istDate('2026-12-14', '03:00'), istDate('2026-12-14', '13:00')]) {
      expect(nightFactor('night', now)).toBe(1);
      expect(nightFactor('day', now)).toBe(0);
    }
  });

  it('is a fixed half-light at golden hour, whatever the clock says', () => {
    for (const now of [istDate('2026-12-14', '03:00'), istDate('2026-12-14', '13:00')]) {
      expect(nightFactor('golden', now)).toBe(PRESET_DARK.golden);
      expect(nightFactor('golden', now)).toBeGreaterThan(0);
      expect(nightFactor('golden', now)).toBeLessThan(1);
    }
  });

  it('follows the real sun in Live: dark at 21:00 and 04:00 IST, bright at 13:00', () => {
    expect(nightFactor('live', istDate('2026-12-14', '21:00'))).toBe(1);
    expect(nightFactor('live', istDate('2026-12-14', '04:00'))).toBe(1);
    expect(nightFactor('live', istDate('2026-12-14', '13:00'))).toBe(0);
  });

  it('is in between across Live dusk, and only ever goes one way', () => {
    // Mumbai's sunset on 14 December is about 18:08 IST.
    const values = ['17:40', '17:55', '18:10', '18:25', '18:40', '19:00'].map((t) => nightFactor('live', istDate('2026-12-14', t)));
    expect(values[0]).toBeLessThan(0.2);
    expect(values.at(-1)).toBeGreaterThan(0.8);
    for (let k = 1; k < values.length; k++) expect(values[k]).toBeGreaterThanOrEqual(values[k - 1]!);
    expect(values.some((v) => v > 0.05 && v < 0.95)).toBe(true);
  });
});

describe('the window hash', () => {
  it('is deterministic: the same window, the same number', () => {
    expect(windowHash(12, 7, 3)).toBe(windowHash(12, 7, 3));
    expect(windowHash(12, 7, 3, 1)).toBe(windowHash(12, 7, 3, 1));
  });

  it('differs by window and by salt, and stays in [0, 1)', () => {
    expect(windowHash(12, 7, 3)).not.toBe(windowHash(13, 7, 3));
    expect(windowHash(12, 7, 3)).not.toBe(windowHash(12, 8, 3));
    expect(windowHash(12, 7, 3)).not.toBe(windowHash(12, 7, 3, 1));
    for (let k = 0; k < 1000; k++) {
      const h = windowHash(k, k * 3 - 500, k % 17);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
    }
  });

  it('lights 25% of 10,000 windows, give or take 5% (C1 fix 9: 40% read as a checkerboard)', () => {
    let lit = 0;
    for (let ix = 0; ix < 100; ix++) for (let iy = 0; iy < 100; iy++) if (windowLit(ix - 50, iy, 7)) lit++;
    expect(LIT_SHARE).toBe(0.25);
    expect(Math.abs(lit / 10_000 - 0.25)).toBeLessThan(0.05);
  });
});

describe('the night sky\'s crossfade (C1 fix 6)', () => {
  it('has no stars by day, all of them at night, and a smooth band between', () => {
    expect(starTarget(0)).toBe(0);
    expect(starTarget(0.6)).toBe(0);
    expect(starTarget(1)).toBe(1);
    expect(starTarget(0.82)).toBeGreaterThan(0.2);
    expect(starTarget(0.82)).toBeLessThan(0.8);
    let last = -1;
    for (let dark = 0; dark <= 1.0001; dark += 0.01) {
      const share = starTarget(dark);
      expect(share).toBeGreaterThanOrEqual(last);
      last = share;
    }
  });

  it('has the pinned presets at its two ends, so only Live ever crosses it', () => {
    expect(starTarget(PRESET_DARK.day)).toBe(0);
    expect(starTarget(PRESET_DARK.golden)).toBe(0);
    expect(starTarget(PRESET_DARK.night)).toBe(1);
  });
});

describe('the lamp tiers', () => {
  it('gives 8 real lights on a desktop at high quality, 6 on a touch screen at high, 4 at low', () => {
    expect(nightTier('high', false).lights).toBe(8);
    expect(nightTier('high', true).lights).toBe(6);
    expect(nightTier('low', false).lights).toBe(4);
    expect(nightTier('low', true).lights).toBe(4);
  });

  it('draws fewer pools and glows at low', () => {
    const [high, low] = [nightTier('high', false), nightTier('low', true)];
    expect(low.poolRange).toBeLessThan(high.poolRange);
    expect(low.glowKinds.length).toBeLessThan(high.glowKinds.length);
    expect(low.bloom).toBe(false);
  });
});

describe("Live's clock for runek", () => {
  const day = (hours: number) => hours >= 6 && hours < 18;
  const at = (hhmm: string) => liveHours(istDate('2026-12-14', hhmm));

  it('puts runek’s sunrise and sunset (06:00, 18:00) at the real ones over Mumbai', () => {
    // On 14 December the sun rises at about 07:07 IST and sets at about 18:08.
    expect(day(at('06:50'))).toBe(false);
    expect(day(at('07:25'))).toBe(true);
    expect(day(at('18:00'))).toBe(true);
    expect(day(at('18:25'))).toBe(false);
    expect(day(at('21:00'))).toBe(false);
    expect(day(at('03:00'))).toBe(false);
  });

  it('only runs forward, from 0 to 24', () => {
    let last = -1;
    for (let minutes = 7 * 60 + 15; minutes < 31 * 60; minutes += 17) {
      const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const date = minutes >= 24 * 60 ? '2026-12-15' : '2026-12-14';
      const hours = liveHours(istDate(date, hhmm(minutes)));
      expect(hours).toBeGreaterThanOrEqual(0);
      expect(hours).toBeLessThan(24);
      // Across midnight it wraps from just under 24 to just over 0.
      if (last >= 0 && hours < last) expect(last).toBeGreaterThan(23);
      last = hours;
    }
  });

  it('is noon at about solar noon: 12:00 runek hours around 12:37 IST in December', () => {
    expect(Math.abs(at('12:37') - 12)).toBeLessThan(0.5);
  });
});

describe('the night factor and runek\'s day', () => {
  it('is 0 wherever runek still has day, so nothing pops when it flips at sunset', () => {
    for (let minutes = 16 * 60; minutes < 18 * 60 + 40; minutes += 3) {
      const now = istDate('2026-12-14', `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
      const hours = liveHours(now);
      if (hours < 18) expect(nightFactor('live', now)).toBeLessThan(0.02);
    }
  });
});
