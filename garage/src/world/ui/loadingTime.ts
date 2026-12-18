// The loading screen's time label (L2): the drive's time of day in the words the HUD uses, Live read off Mumbai's clock.
import type { TimeOfDay } from './Settings';

/** The pinned times of day, as DriveWorld's CLOCKS sets them. */
const PINNED: Record<'golden' | 'night' | 'day', string> = {
  golden: '17:30 · Golden hour',
  night: '21:00 · Night',
  day: '16:00 · Day',
};

/** Mumbai's wall clock as hh:mm on a 24-hour clock, whatever the browser's own zone (and 00, never 24, after midnight). */
const istClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** "17:30 · Golden hour", "21:00 · Night", "16:00 · Day" or "09:07 · Live" for the drive's time of day; `now` is read
 *  only by Live. */
export function timeLabel(time: TimeOfDay, now: Date = new Date()): string {
  return time === 'live' ? `${istClock.format(now)} · Live` : PINNED[time];
}
