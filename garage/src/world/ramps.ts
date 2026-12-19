// The keyboard's ramps (spec 2026-12-14 §1, the H1 plan): a key is a switch, but a driver's hands and feet are not, so
// the keyboard's steering, throttle and brake move toward what the keys ask instead of jumping. The ramps belong to the
// keyboard source alone and run once per fixed physics step, before input.ts merges the sources, so a gamepad or a thumb
// on the touch screen still passes straight through and the merge's arbitration (which source steers) is untouched.
// With the assists off there are no ramps at all: the raw car, as it was.
//
// Times are the travel from one end to the other: steering takes STEER.in to wind on and STEER.out to come back, so a
// reversal passes through centre at the return rate, quicker than it went on (a countersteer has to be quick); the
// throttle winds on over THROTTLE and the brake over BRAKE, both quicker off than on is worth having too.

/** Seconds for full travel: steering wound on, steering back to centre (and through it), throttle, brake, handbrake. */
export const STEER_IN = 0.15;
export const STEER_OUT = 0.1;
export const THROTTLE = 0.3;
export const BRAKE = 0.12;
/** The handbrake is a lever, not a switch: it goes on over a fifth of a second (and comes off as fast), which is what the
 *  crate's own ramp holds it to as well — here so the keyboard's lever is felt from the first frame. */
export const HANDBRAKE = 0.2;

/** What a source asks for: the pedals 0-1 and steering -1..1 (+1 left, as the crate takes it). */
export type Wanted = { throttle: number; brake: number; steer: number; handbrake?: number };

/** A ramped source: the values the keyboard gives this step, and the state they move from. */
export type Ramps = Required<Wanted> & {
  /**
   * Moves toward `wanted` by one step of `dt` seconds, at the rates above, or snaps to it when `enabled` is false (the
   * assists are off). Returns itself, so the same object is the source each step.
   */
  step(dt: number, wanted: Wanted, enabled?: boolean): Ramps;
};

/** `current` moved toward `target` by as much as `seconds` of travel per second allows, without passing it. */
function approach(current: number, target: number, seconds: number, dt: number): number {
  const most = Math.max(dt, 0) / seconds;
  return target > current ? Math.min(current + most, target) : Math.max(current - most, target);
}

/**
 * The steering's rate: winding on away from centre takes STEER_IN, while returning to centre, or reversing through it
 * to the other side, takes STEER_OUT.
 */
function steerTo(current: number, target: number, dt: number): number {
  const windingOn = target !== 0 && (current === 0 || Math.sign(target) === Math.sign(current));
  return approach(current, target, windingOn ? STEER_IN : STEER_OUT, dt);
}

export function createRamps(): Ramps {
  const ramps: Ramps = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: 0,
    step(dt, wanted, enabled = true) {
      if (!enabled) {
        ramps.throttle = wanted.throttle;
        ramps.brake = wanted.brake;
        ramps.steer = wanted.steer;
        ramps.handbrake = wanted.handbrake ?? 0;
        return ramps;
      }
      ramps.throttle = approach(ramps.throttle, wanted.throttle, THROTTLE, dt);
      ramps.brake = approach(ramps.brake, wanted.brake, BRAKE, dt);
      ramps.steer = steerTo(ramps.steer, wanted.steer, dt);
      ramps.handbrake = approach(ramps.handbrake, wanted.handbrake ?? 0, HANDBRAKE, dt);
      return ramps;
    },
  };
  return ramps;
}
