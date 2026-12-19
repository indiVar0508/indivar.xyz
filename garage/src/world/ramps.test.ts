// The keyboard's ramps on their own: no React, no physics, one fixed step at a time.
import { describe, expect, it } from 'vitest';
import { createRamps, BRAKE, HANDBRAKE, STEER_IN, STEER_OUT, THROTTLE } from './ramps';

const STEP = 1 / 120;
const still = { throttle: 0, brake: 0, steer: 0 };

/** Runs `seconds` of steps with `wanted`, and gives the ramps' state. */
function run(seconds: number, wanted = still, ramps = createRamps(), enabled = true) {
  for (let i = 0; i < Math.round(seconds / STEP); i++) ramps.step(STEP, wanted, enabled);
  return ramps;
}

describe('the keyboard ramps', () => {
  it('winds the steering on over 0.15 s and brings it back over 0.1 s', () => {
    expect([STEER_IN, STEER_OUT]).toEqual([0.15, 0.1]);
    // Halfway through the wind-on it is halfway there.
    expect(run(STEER_IN / 2, { ...still, steer: 1 }).steer).toBeCloseTo(0.5, 2);
    expect(run(STEER_IN, { ...still, steer: 1 }).steer).toBeCloseTo(1, 6);
    const ramps = run(STEER_IN, { ...still, steer: 1 });
    expect(run(STEER_OUT / 2, still, ramps).steer).toBeCloseTo(0.5, 2);
    expect(run(STEER_OUT + STEP, still, ramps).steer).toBeCloseTo(0, 6);
    // And to the other side.
    expect(run(STEER_IN, { ...still, steer: -1 }).steer).toBeCloseTo(-1, 6);
  });

  it('reverses through centre at the return rate', () => {
    const ramps = run(STEER_IN, { ...still, steer: 1 });
    // Half of a return: halfway down from +1, still on the left.
    expect(run(STEER_OUT / 2, { ...still, steer: -1 }, ramps).steer).toBeCloseTo(0.5, 2);
    // One return's worth of travel takes it through centre, whatever it is going to on the other side.
    const ramps2 = run(STEER_IN, { ...still, steer: 1 });
    expect(run(STEER_OUT, { ...still, steer: -1 }, ramps2).steer).toBeCloseTo(0, 2);
    // Past centre it winds on to the new side at the wind-on rate.
    expect(run(STEER_IN / 2, { ...still, steer: -1 }, ramps2).steer).toBeCloseTo(-0.5, 2);
  });

  it('winds the throttle on over 0.3 s and the brake over 0.12 s', () => {
    expect([THROTTLE, BRAKE]).toEqual([0.3, 0.12]);
    expect(run(THROTTLE / 2, { ...still, throttle: 1 }).throttle).toBeCloseTo(0.5, 2);
    expect(run(THROTTLE, { ...still, throttle: 1 }).throttle).toBeCloseTo(1, 6);
    expect(run(BRAKE / 2, { ...still, brake: 1 }).brake).toBeCloseTo(0.5, 1);
    expect(run(BRAKE + 2 * STEP, { ...still, brake: 1 }).brake).toBeCloseTo(1, 6);
    // The throttle comes off as quickly as it goes on; so does the brake.
    const gas = run(THROTTLE, { ...still, throttle: 1 });
    expect(run(THROTTLE / 2, still, gas).throttle).toBeCloseTo(0.5, 2);
    const stopping = run(BRAKE + 2 * STEP, { ...still, brake: 1 });
    expect(run(BRAKE / 2, still, stopping).brake).toBeCloseTo(0.5, 1);
  });

  it('takes one step to reach a part-way analogue value', () => {
    // A keyboard asks for 0 or 1; anything between (a scripted driver, a test) is reached as the travel allows.
    expect(run(STEP, { ...still, throttle: 0.1 }).throttle).toBeCloseTo(STEP / THROTTLE, 6);
  });

  it('is bypassed with the assists off: the keys go straight through', () => {
    const wanted = { throttle: 1, brake: 0.5, steer: -1 };
    const ramps = run(0, still, createRamps(), false);
    ramps.step(STEP, wanted, false);
    expect({ throttle: ramps.throttle, brake: ramps.brake, steer: ramps.steer }).toEqual(wanted);
    // And back on, it starts from there.
    const off = run(1, { throttle: 1, brake: 0, steer: 1 }, createRamps(), false);
    expect(off.throttle).toBe(1);
    expect(run(STEP, still, off).steer).toBeCloseTo(1 - STEP / STEER_OUT, 3);
  });

  it('winds the handbrake on and off over a fifth of a second, not in one step', () => {
    const ramps = createRamps();
    // One step at a switch: the lever has barely moved, so the rears are not snapped out from under the car.
    ramps.step(1 / 120, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    expect(ramps.handbrake).toBeGreaterThan(0);
    expect(ramps.handbrake).toBeLessThan(0.1);
    // All the way on inside HANDBRAKE seconds.
    for (let n = 0; n < Math.ceil(HANDBRAKE * 120) + 1; n++) ramps.step(1 / 120, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
    expect(ramps.handbrake).toBeCloseTo(1, 2);
    // And it lets go at the same rate: still on a step after the switch, off within the same fifth of a second.
    ramps.step(1 / 120, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    expect(ramps.handbrake).toBeGreaterThan(0.9);
    for (let n = 0; n < Math.ceil(HANDBRAKE * 120) + 1; n++) ramps.step(1 / 120, { throttle: 0, brake: 0, steer: 0, handbrake: 0 });
    expect(ramps.handbrake).toBeCloseTo(0, 2);
    // With the assists off there is no ramp at all: the raw car takes the switch as it comes.
    const raw = createRamps();
    raw.step(1 / 120, { throttle: 0, brake: 0, steer: 0, handbrake: 1 }, false);
    expect(raw.handbrake).toBe(1);
  });
});
