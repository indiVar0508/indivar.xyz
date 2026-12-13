import { describe, expect, it } from 'vitest';
import { departure, DOOR_SECONDS, ROLL_BACK } from './departure';

describe('the departure', () => {
  it('raises the door, then rolls the car back 3 m, all within 2 s of Drive out', () => {
    expect(DOOR_SECONDS).toBe(2);
    expect(ROLL_BACK).toBe(3);
    expect(departure(0, false)).toEqual({ door: 0, roll: 0 });
    // The door is on its way before the car moves, and up before the car is halfway.
    const early = departure(0.4, false);
    expect(early.door).toBeGreaterThan(0.2);
    expect(early.roll).toBe(0);
    expect(departure(1.25, false).door).toBe(1);
    expect(departure(1.25, false).roll).toBeLessThan(ROLL_BACK / 2);
    expect(departure(DOOR_SECONDS, false)).toEqual({ door: 1, roll: ROLL_BACK });
    expect(departure(60, false)).toEqual({ door: 1, roll: ROLL_BACK });
  });

  it('moves smoothly, never backwards', () => {
    let last = departure(0, false);
    for (let t = 0.02; t <= DOOR_SECONDS + 0.1; t += 0.02) {
      const now = departure(t, false);
      expect(now.door).toBeGreaterThanOrEqual(last.door);
      expect(now.roll).toBeGreaterThanOrEqual(last.roll);
      expect(now.door - last.door).toBeLessThan(0.05);
      expect(now.roll - last.roll).toBeLessThan(0.1);
      last = now;
    }
  });

  it('skips to the end with reduced motion', () => {
    expect(departure(0, true)).toEqual({ door: 1, roll: ROLL_BACK });
  });
});
