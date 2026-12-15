// The car's lights, from the pedals and the lamps' level (M3 V1).
import { describe, expect, it } from 'vitest';
import { CAR_LIGHTS, carLights, effectiveBrake } from './lights';
import { presetFor } from './sky/presets';

const coast = { throttle: 0, brake: 0, backward: false, automatic: true };
const braking = { throttle: 0, brake: 1, backward: false, automatic: true };
const manual = { automatic: false };

describe('the effective brake', () => {
  it('is the brake pedal while the car drives forwards', () => {
    expect(effectiveBrake({ throttle: 0.6, brake: 0.3, backward: false, automatic: true })).toBeCloseTo(0.3);
    expect(effectiveBrake({ throttle: 0.6, brake: 0, backward: false, automatic: false })).toBe(0);
  });

  it('is the accelerator while the automatic box is in reverse', () => {
    expect(effectiveBrake({ throttle: 0.8, brake: 0.1, backward: true, automatic: true })).toBeCloseTo(0.8);
    // The brake pedal, in reverse, drives: it is not the brake.
    expect(effectiveBrake({ throttle: 0, brake: 0.9, backward: true, automatic: true })).toBe(0);
  });

  it('keeps the ordinary pedals when the manual box is in reverse', () => {
    // A manual reverse publishes backward = true, but its pedals are not swapped: the accelerator accelerates, the
    // brake brakes.
    expect(effectiveBrake({ throttle: 0.8, brake: 0, backward: true, ...manual })).toBe(0);
    expect(effectiveBrake({ throttle: 0, brake: 0.7, backward: true, ...manual })).toBeCloseTo(0.7);
    const accelerating = carLights({ throttle: 0.8, brake: 0, backward: true, ...manual }, presetFor('night').lamps);
    const brakingBack = carLights({ throttle: 0, brake: 0.7, backward: true, ...manual }, presetFor('night').lamps);
    expect(accelerating.braking).toBe(false);
    expect(accelerating.spill).toBe(0);
    expect(brakingBack.braking).toBe(true);
    expect(brakingBack.spill).toBeGreaterThan(0);
  });

  it('swaps both reverse pedals when the automatic box is in reverse', () => {
    const lamps = presetFor('night').lamps;
    const accelerating = carLights({ throttle: 0.8, brake: 0, backward: true, automatic: true }, lamps);
    const brakingBack = carLights({ throttle: 0, brake: 0.7, backward: true, automatic: true }, lamps);
    expect(accelerating.braking).toBe(true);
    expect(accelerating.spill).toBeGreaterThan(0);
    expect(brakingBack.braking).toBe(false);
    expect(brakingBack.spill).toBe(0);
  });

  it('is clamped to the pedals', () => {
    expect(effectiveBrake({ throttle: 2, brake: -1, backward: false, automatic: true })).toBe(0);
    expect(effectiveBrake({ throttle: Number.NaN, brake: 3, backward: false, automatic: true })).toBe(1);
  });
});

describe('the car lights', () => {
  it('keeps the running lights on whatever the time of day', () => {
    for (const time of ['golden', 'day', 'night'] as const) expect(carLights(coast, presetFor(time).lamps).running).toBeGreaterThan(0.3);
    expect(carLights(coast, presetFor('night').lamps).running).toBeGreaterThan(carLights(coast, presetFor('day').lamps).running);
  });

  it('follows the lamps: tail lights off by day, dim at golden hour, on at night', () => {
    const [day, golden, night] = (['day', 'golden', 'night'] as const).map((time) => carLights(coast, presetFor(time).lamps));
    expect(day!.tail).toBe(0);
    expect(golden!.tail).toBeGreaterThan(0);
    expect(golden!.tail).toBeLessThan(night!.tail);
    expect(night!.tail).toBeCloseTo(CAR_LIGHTS.tail);
  });

  it('lights the brake lights above 5% of the effective brake, and not below it', () => {
    const lamps = presetFor('night').lamps;
    // The pedal arrives from the page as a Float32: 0.05 itself must stay dark, and the next Float32 above it must light.
    const just = carLights({ throttle: 0, brake: Math.fround(0.05), backward: false, automatic: true }, lamps);
    const over = carLights({ throttle: 0, brake: Math.fround(Math.fround(0.05) + 1e-4), backward: false, automatic: true }, lamps);
    expect(CAR_LIGHTS.brakeOn).toBe(Math.fround(0.05));
    expect(just.braking).toBe(false);
    expect(just.brakeLight).toBe(0);
    expect(over.braking).toBe(true);
    expect(over.brakeLight).toBeGreaterThan(0);
  });

  it('brightens the brake lights about three times from the tail lights', () => {
    for (const time of ['golden', 'night'] as const) {
      const lamps = presetFor(time).lamps;
      expect(carLights(braking, lamps).brakeLight / carLights(coast, lamps).tail).toBeCloseTo(CAR_LIGHTS.brakeGain, 2);
    }
    expect(carLights(coast, presetFor('night').lamps).brakeLight).toBe(0);
  });

  it('keeps the brake lights lit, though dimmer than a tail light, by day', () => {
    const day = carLights(braking, presetFor('day').lamps);
    expect(day.tail).toBe(0);
    expect(day.brakeLight).toBe(CAR_LIGHTS.brakeFloor);
  });

  it('follows the automatic box’s reverse pedals: the accelerator brakes, the brake pedal does not', () => {
    const lamps = presetFor('night').lamps;
    const acceleratingInReverse = carLights({ throttle: 0.7, brake: 0, backward: true, automatic: true }, lamps);
    const brakingInReverse = carLights({ throttle: 0, brake: 0.7, backward: true, automatic: true }, lamps);
    expect(acceleratingInReverse.braking).toBe(true);
    expect(acceleratingInReverse.brake).toBeCloseTo(0.7);
    expect(acceleratingInReverse.spill).toBeGreaterThan(0);
    expect(brakingInReverse.braking).toBe(false);
    expect(brakingInReverse.spill).toBe(0);
  });

  it('throws the brake lights’ red on the road harder at night than by day', () => {
    const [day, night] = [carLights(braking, 0).spill, carLights(braking, 1).spill];
    expect(day).toBeGreaterThan(0);
    expect(night).toBeGreaterThan(day);
    expect(carLights(coast, 1).spill).toBe(0);
  });
});
