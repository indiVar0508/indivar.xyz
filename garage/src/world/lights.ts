// The car's lights, as values (M3 V1): a pure function of the driver's pedals and the lamps' level, so what the tail
// lights show can be tested without a renderer. The effective brake is the pedal the car is actually braked with: the
// automatic box swaps the pedals while it is in reverse (crates/p60/src/car.rs, `Gearbox::pedals`), so a thumb on the
// accelerator, in reverse, is a foot on the brake. A manual box in reverse publishes `backward` too, but keeps ordinary
// pedals: only the automatic box's swap applies.

/** The driver's inputs, as the page shares them with the car (`DRIVE_IO`). */
export type CarLightInputs = {
  /** The accelerator pedal, 0 to 1. */
  throttle: number;
  /** The brake pedal, 0 to 1. */
  brake: number;
  /** The box is in reverse (the automatic box also swaps its pedals; the manual box does not). */
  backward: boolean;
  /** The automatic box is choosing the gears, so its reverse pedals are swapped. */
  automatic: boolean;
};

/** What the car's lamps show, 0 to 1 each (0: black, 1: as bright as the material goes). */
export type CarLightState = {
  /** The brake the car is actually using, 0 to 1, after the automatic box's swap. */
  brake: number;
  /** The brake pedal is far enough down to light the brake lights. */
  braking: boolean;
  /** The running lights: always on, whatever the time of day. */
  running: number;
  /** The tail lights: the lamps' level (0 by day, 0.4 at golden hour, 1 at night). */
  tail: number;
  /** The brake lights: about three times the tail lights, and never nothing by day. */
  brakeLight: number;
  /** The red spill the brake lights throw on the road behind the car, 0 to 1. */
  spill: number;
};

/** How the car's lights are made: the brake's threshold, its multiplier, and the brightnesses around it. */
export const CAR_LIGHTS = {
  /** A brake pedal this far down lights the brake lights (5%; floats are compared at float precision). */
  brakeOn: Math.fround(0.05),
  /** The brake lights are this many times the tail lights. */
  brakeGain: 3,
  /** The brake lights' floor: a tail light that is dark by day would make ×3 nothing, and a red lens in daylight still
   *  reads. Below the tail lights' ×3 at golden hour, so it never changes the ratio. */
  brakeFloor: 0.3,
  /** The running lights, by day and how much brighter they are at night. */
  running: 0.35,
  runningAtNight: 0.45,
  /** The tail lights at full lamp level. C1 fix 8 brightens the red core through the lens's own emissive colour
   *  (`LAMP_COLOURS.tail`), not here: the brake lights are three times the tail lights, and at 0.46 that product clamps. */
  tail: 0.33,
  /** The spill at full brake, and how much of it the daylight washes out. */
  spill: 0.55,
  spillByDay: 0.3,
} as const;

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/**
 * The brake the car is using: its own brake pedal, unless the automatic box is in reverse, when the accelerator drives
 * and the brake brakes (`Gearbox::pedals`). A manual box in reverse keeps the ordinary pedals.
 */
export function effectiveBrake({ throttle, brake, backward, automatic }: CarLightInputs): number {
  return clamp01(automatic && backward ? throttle : brake);
}

/**
 * The car's lights from its pedals and the live lamp level (`lampLevel.value`: 0 by day, 0.4 at golden hour, 1 at
 * night — the preset's own brightness, eased). The running lights are always on; the tail lights follow the lamps for
 * all the car's lamps, so a car at golden hour and at night is seen from behind, and goes on being seen by day.
 */
export function carLights(inputs: CarLightInputs, lamps: number): CarLightState {
  const level = clamp01(lamps);
  const brake = effectiveBrake(inputs);
  const braking = brake > Math.fround(CAR_LIGHTS.brakeOn);
  const [running, tail] = [clamp01(CAR_LIGHTS.running + CAR_LIGHTS.runningAtNight * level), clamp01(CAR_LIGHTS.tail * level)];
  const brakeLight = braking ? Math.max(CAR_LIGHTS.brakeFloor, clamp01(CAR_LIGHTS.brakeGain * tail)) : 0;
  return {
    brake,
    braking,
    running,
    tail,
    brakeLight,
    spill: braking ? clamp01(brake) * CAR_LIGHTS.spill * (CAR_LIGHTS.spillByDay + (1 - CAR_LIGHTS.spillByDay) * level) : 0,
  };
}
