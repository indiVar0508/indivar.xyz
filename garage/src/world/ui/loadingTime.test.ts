// The loading screen's time label (L2): the drive's time of day in the words the HUD uses, and Live read off Mumbai's
// clock whatever the browser's zone is.
import { describe, expect, it } from 'vitest';
import { istDate } from '../sky/moon';
import { timeLabel } from './loadingTime';

describe('timeLabel', () => {
  it('names the three pinned times of day as the world does, golden hour first', () => {
    expect(timeLabel('golden')).toBe('17:30 · Golden hour');
    expect(timeLabel('night')).toBe('21:00 · Night');
    expect(timeLabel('day')).toBe('16:00 · Day');
  });

  it('reads Live off Mumbai’s clock, not the browser’s', () => {
    expect(timeLabel('live', istDate('2026-12-14', '09:07'))).toBe('09:07 · Live');
    expect(timeLabel('live', istDate('2026-12-14', '21:45'))).toBe('21:45 · Live');
    // Just past midnight, the hour is 00, never 24.
    expect(timeLabel('live', istDate('2026-12-14', '00:05'))).toBe('00:05 · Live');
  });

  it('ignores the moment for the pinned times of day', () => {
    expect(timeLabel('golden', istDate('2026-12-14', '09:07'))).toBe('17:30 · Golden hour');
    expect(timeLabel('night', istDate('2026-12-14', '09:07'))).toBe('21:00 · Night');
    expect(timeLabel('day', istDate('2026-12-14', '21:45'))).toBe('16:00 · Day');
  });
});
