import { describe, expect, it } from 'vitest';
import { departure, DOOR_SECONDS, homecoming, RETURN_SECONDS, ROLL_BACK } from './departure';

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

describe('the way back after Cancel or a failed load', () => {
  it('starts where the departure had got to, rolls the car back onto the rollers, then lowers the door', () => {
    const from = departure(1.4, false);
    expect(homecoming(0, from, false)).toEqual(from);
    const midway = homecoming(0.7, from, false);
    expect(midway.roll).toBeLessThan(from.roll);
    expect(midway.door).toBeGreaterThan(0.9 * from.door);
    expect(homecoming(RETURN_SECONDS, from, false)).toEqual({ door: 0, roll: 0 });
  });

  it('moves smoothly, never back out again', () => {
    const from = departure(DOOR_SECONDS, false);
    let last = homecoming(0, from, false);
    for (let t = 0.02; t <= RETURN_SECONDS + 0.1; t += 0.02) {
      const now = homecoming(t, from, false);
      expect(now.door).toBeLessThanOrEqual(last.door);
      expect(now.roll).toBeLessThanOrEqual(last.roll);
      expect(last.door - now.door).toBeLessThan(0.05);
      expect(last.roll - now.roll).toBeLessThan(0.1);
      last = now;
    }
  });

  it('is home at once with reduced motion', () => {
    expect(homecoming(0, { door: 1, roll: ROLL_BACK }, true)).toEqual({ door: 0, roll: 0 });
  });
});
