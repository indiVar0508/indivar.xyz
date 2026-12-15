// The chase camera's maths (spec 2026-11-28 §4): given the car's pose and velocity, the previous camera state and the
// frame's time, the camera's next position, the point it looks at and its field of view. Nothing here needs React or a
// renderer: ChaseCamera.tsx reads the car and applies the answer to the world's camera, and the tests run this alone.
//
// The car's heading is an angle about +y (0 facing +z, +x to its left), which is also the camera's yaw: 0 puts the
// camera behind a car driving +z and looking +z. The car's frame is the body's (carPhysics.ts): x across, y up, z out
// through the nose.

import { Quaternion, Vector3 } from 'three';
import { clamp } from '../math';

/** The chase camera's placement (m): `back` behind the car's origin and `up` above it, looking at a point `ahead` of that
 *  origin and `lift` above its wheels. */
export const CHASE = { back: 6.2, up: 2.5, ahead: 6.0, lift: 1.0 } as const;

/**
 * The chase camera's placement on a portrait screen (C1 fix 10): 0.7 m further back and 0.35 m higher than the landscape
 * one, so a car that filled two thirds of the phone's width leaves the touch controls its corners and the sea its horizon.
 * The look-at point is unchanged, so the car sits a little lower in the frame.
 */
export const CHASE_PORTRAIT = { ...CHASE, back: 6.9, up: 2.85 } as const;

/** The field of view: runek's <World> gives the canvas a 60° perspective camera, and the chase camera widens it by `gain`
 *  degrees by the time the car is at `full` m/s (200 km/h). */
export const CHASE_FOV = { base: 60, gain: 6, full: 200 / 3.6 } as const;

/** In a slide, how far toward the direction of travel the camera's yaw goes, and the speeds (m/s) the blend fades in
 *  between: none below `from`, all of it above `to`. Half way at about 10 m/s. */
export const BLEND = { yaw: 0.3, from: 8, to: 12 } as const;

/** The camera's time constants (s): how quickly its yaw swings round after the car, and its field of view after the speed. */
export const SWING = 0.3;
export const WIDEN = 0.6;

/** A car whose velocity is below this along its own nose (m/s) is standing or reversing: there is no travel to follow. */
const STILL = 1;

/** A car that moved farther than this between frames (m) was put somewhere, not driven: the camera goes with it. */
export const JUMP = 15;

/** The bumper camera, in the car's frame (x its left, y up, z forward): on the nose, just ahead of the bumper. Its field of
 *  view is its own, and the chase camera's widening never reaches it. */
export const BUMPER: [number, number, number] = [0, 0.6, 2.3];
export const BUMPER_FOV = 60;

/** The car's motion, as the rig needs it: where its origin is, the way its nose points (radians about +y), and its
 *  velocity (the horizontal part is what the rig reads). */
export type CarMotion = { at: Vector3; heading: number; velocity: Vector3 };

/** Whether a screen is a phone held upright: a touch screen (a coarse pointer) taller than it is wide. A tall desktop
 *  window — a QA probe's 800x4000, a browser dragged narrow — keeps the landscape camera: it is not a phone. */
export const isPortrait = (aspect: number, coarse: boolean): boolean => coarse && aspect < 1;

/**
 * The placement a screen shape gets: the portrait one for a phone held upright (C1 fix 10), where the car would otherwise
 * fill two thirds of the width. Everything else keeps the chase camera it always had.
 */
export const placedFor = (aspect: number, coarse = false): { back: number; up: number; ahead: number; lift: number } =>
  isPortrait(aspect, coarse) ? CHASE_PORTRAIT : CHASE;

/** What the chase camera carries between frames: the yaw it has swung round to and the one it was heading for, the same
 *  pair for its field of view, and where the car was. `position` and `lookAt` are the frame's answer.
 *
 *  The targets are kept so that the damping is exact for a target that moved over the frame (see `damp`), not just for
 *  one that stood still: a car cornering at 25 m/s hands the camera a yaw that climbs the whole time, and a frame-rate
 *  independent camera must follow it at the same rate whatever the frame rate. */
export type ChaseRig = {
  yaw: number;
  yawTo: number;
  at: Vector3 | null;
  fov: number;
  fovTo: number;
  position: Vector3;
  lookAt: Vector3;
};

export const createRig = (): ChaseRig => ({
  yaw: 0,
  yawTo: 0,
  at: null,
  fov: CHASE_FOV.base,
  fovTo: CHASE_FOV.base,
  position: new Vector3(),
  lookAt: new Vector3(),
});

/** What the bumper camera carries between frames: its place on the nose, the car's own turn (roll and pitch included),
 *  and its field of view. */
export type BumperRig = { position: Vector3; turn: Quaternion; fov: number };

export const createBumper = (): BumperRig => ({ position: new Vector3(), turn: new Quaternion(), fov: BUMPER_FOV });

const FORWARD = new Vector3();
const HALF_TURN = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);

/** The signed angle (radians, -π..π) from one heading to another, the short way round: the seam at ±180° isn't a turn. */
export const shortest = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** The heading of a car turned by `turn`, or `fallback` when its nose is too close to vertical to have one (a car on its
 *  side or its roof, if one ever gets there). */
export function headingOf(turn: Quaternion, fallback = 0): number {
  const forward = FORWARD.set(0, 0, 1).applyQuaternion(turn);
  return Math.hypot(forward.x, forward.z) > 1e-3 ? Math.atan2(forward.x, forward.z) : fallback;
}

/**
 * `current` damped one frame of `dt` seconds toward a target that moved from `from` (last frame's) to `to` (this frame's),
 * exponentially, so the time it takes doesn't change with the frame rate. For a target that moved over the frame it is
 * the exact solution of the damping, not one frame's share of it: a target climbing steadily is followed with the same
 * lag (its own, `seconds`) at 30 frames a second as at 144, where damping toward each frame's own target instead would
 * lag half a frame longer at 30, and the camera's pose would drift a centimetre between the two rates.
 */
export function damp(current: number, from: number, to: number, dt: number, seconds: number): number {
  if (!(dt > 0)) return current;
  const slope = (to - from) / dt;
  return to - slope * seconds + (current - from + slope * seconds) * Math.exp(-dt / seconds);
}

/**
 * How far toward the direction of travel the camera's yaw goes: nothing while the car is standing or reversing (its
 * velocity along its own nose below `STILL`, where the travel direction is noise or the wrong way round), then
 * `BLEND.yaw`, faded in over `BLEND.from`..`BLEND.to` m/s, so that a car sliding at speed is watched along the road it
 * is actually taking and a car parking is watched along its nose.
 */
export function blendOf(car: CarMotion): number {
  const { x, z } = car.velocity;
  const along = Math.sin(car.heading) * x + Math.cos(car.heading) * z;
  if (along < STILL) return 0;
  return BLEND.yaw * clamp((Math.hypot(x, z) - BLEND.from) / (BLEND.to - BLEND.from), 0, 1);
}

/** The chase camera's field of view at `speed` (m/s): runek's 60°, widening by degrees up to `CHASE_FOV.full`. */
export const fovAt = (speed: number): number => CHASE_FOV.base + CHASE_FOV.gain * clamp(speed / CHASE_FOV.full, 0, 1);

/**
 * One frame of the chase camera: `rig` moved `dt` seconds on after `car`, writing the next position, look-at point and
 * field of view into it. The car's position is followed exactly; its yaw is swung round to, blended toward its travel as
 * the blend says; its roll and pitch not at all. A car that jumped (a reset, or the start of the drive) takes the camera
 * with it at once, rather than swinging and sliding across the world after it.
 */
export function chase(rig: ChaseRig, car: CarMotion, dt: number, place: { back: number; up: number; ahead: number; lift: number } = CHASE): ChaseRig {
  const speed = Math.hypot(car.velocity.x, car.velocity.z);
  const travel = Math.atan2(car.velocity.x, car.velocity.z);
  const yawTo = car.heading + shortest(car.heading, travel) * blendOf(car);
  // The target, unwrapped from the last one: a car turning through ±180° gives a heading that jumps a whole turn, and the
  // damping follows the turn, not the jump (the camera would otherwise be flung the long way round through the seam).
  const target = rig.at ? rig.yawTo + shortest(rig.yawTo, yawTo) : yawTo;
  const fovTo = fovAt(speed);
  if (!rig.at || rig.at.distanceTo(car.at) > JUMP) {
    rig.yaw = target;
    rig.fov = fovTo;
  } else {
    rig.yaw = damp(rig.yaw, rig.yawTo, target, dt, SWING);
    rig.fov = damp(rig.fov, rig.fovTo, fovTo, dt, WIDEN);
  }
  rig.yawTo = target;
  rig.fovTo = fovTo;
  const [sin, cos] = [Math.sin(rig.yaw), Math.cos(rig.yaw)];
  rig.position.set(car.at.x - place.back * sin, car.at.y + place.up, car.at.z - place.back * cos);
  rig.lookAt.set(car.at.x + place.ahead * sin, car.at.y + place.lift, car.at.z + place.ahead * cos);
  (rig.at ??= new Vector3()).copy(car.at);
  return rig;
}

/** One frame of the bumper camera: on the nose, looking the way the car does, leaning with it. */
export function bumper(rig: BumperRig, car: { at: Vector3; turn: Quaternion }): BumperRig {
  rig.position.set(...BUMPER).applyQuaternion(car.turn).add(car.at);
  rig.turn.copy(car.turn).multiply(HALF_TURN); // a camera looks down its -z
  rig.fov = BUMPER_FOV;
  return rig;
}
