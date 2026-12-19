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
 *  degrees by the time the car is at `full` m/s (200 km/h). The widening is eased (smoothstep), so it is gentle at a
 *  crawl and does most of its work between 60 and 160 km/h, where the road starts to stream; at rest it is exactly
 *  runek's 60°, so the opening view's composition does not move. */
export const CHASE_FOV = { base: 60, gain: 8, full: 200 / 3.6 } as const;

/** How far the camera hangs back per m/s² of acceleration along the car's nose (s), how far it may (m), and the time
 *  constant it eases in and out with (s). At a steady speed, and at rest, it is 0: a car at a constant speed is watched
 *  from the same place it always was. */
export const LAG = { perAccel: 0.09, most: 0.9, seconds: 0.35 } as const;

/** The fine shake at speed: none below `from` m/s (80 km/h), a few millimetres at `full`, and never more than `most`. It
 *  is smoothed noise over the rig's own clock, so it is the same at any frame rate and it stops when the car does. */
export const SHAKE = { from: 80 / 3.6, full: 200 / 3.6, hz: 26, most: 0.005 } as const;

/** In a slide, how far toward the direction of travel the camera's yaw goes, and the speeds (m/s) the blend fades in
 *  between: none below `from`, all of it above `to`. Half way at about 10 m/s. */
export const BLEND = { yaw: 0.3, from: 8, to: 12 } as const;

/**
 * The opening view's sea bias (M3 SF2): the sea is the point of this drive and from the car it was a thin band at the top
 * left, so while the car is slow enough that the view is a view rather than a lane, the camera sits `up` metres higher
 * (it looks over the sitting wall and down onto the water), turns up to `yaw` radians TOWARD THE SEA and drops its look
 * target `drop` metres, so the lens looks over the wall rather than at the car's roof. All of it eases out by `full` m/s
 * (40 km/h) — at speed the camera is the driving camera and nothing else — and eases back in as the car stops.
 *
 * The height and the turn are the brief's own 0.5–0.8 m and 5–8°; the drop is the third element of the same pose, and it
 * is what keeps the car's tail out of the frame's bottom edge once the camera has climbed (SF2's measurement: without it
 * the car's near-bottom corner sits at NDC y −0.990, about four pixels from clipping, and with it at −0.901).
 *
 * `bearing` is the sea's own bearing as this module's yaw (a heading with 0 facing +z). It is the shore normal of the sea
 * face near the start, about (-0.994, -0.112) — measured from area.json's own revetment line by `swell.test.ts` and
 * `chaseRig.test.ts`, not chosen by hand: the bay faces roughly west-south-west here, and the road runs north along it.
 *
 * `yaw` is 5° (SF2fix: 8° read as a crooked car — its tail sat left of centre while the road vanished to its right; the
 * lift and the drop are unchanged, they are what gives the sea the frame). `fade` is how far the view can turn from the
 * sea's own bearing before the turn starts giving up (SF2fix): at the bearing opposite the sea the clamped turn used to
 * flip sign and snap the view 2 × `yaw` in one frame, so it now fades to nothing as the view faces straight inland.
 * `reverseSeconds` is how long the bias takes to go when the driver selects R (SF2fix): a ramp, not a step, and short
 * enough that it is gone before the car has moved a metre.
 */
export const SEA = {
  up: 0.8,
  yaw: (5 * Math.PI) / 180,
  drop: 0.5,
  bearing: Math.atan2(-0.994, -0.112),
  full: 40 / 3.6,
  seconds: 0.7,
  reverseSeconds: 0.25,
  fade: (120 * Math.PI) / 180,
} as const;

/**
 * How much of the turn is still worth having at a view's `yaw`: all of it while the sea's bearing is within `SEA.fade` of
 * the way the camera looks (so a car along the shore gets the whole turn), and nothing at all as the view comes round to
 * face straight inland — where the clamped turn's sign flips, and multiplying by this weight is what keeps it continuous.
 */
export const seaWeight = (yaw: number): number => {
  const angle = Math.abs(shortest(yaw, SEA.bearing));
  if (angle <= SEA.fade) return 1;
  const x = clamp((angle - SEA.fade) / (Math.PI - SEA.fade), 0, 1);
  return 1 - x * x * (3 - 2 * x);
};

/** The turn the sea bias adds to the camera's `yaw` at `bias` (0..1): up to `SEA.yaw` toward the sea's bearing, whichever
 *  side of the nose it is on — so the view leans seaward whichever way the car is pointed along the shore, and sits still
 *  when the car already looks at the sea. Weighted by `seaWeight`, so the turn eases to nothing as the view comes round
 *  to face inland instead of snapping from one side to the other (SF2fix). */
export const seaTurn = (yaw: number, bias: number): number => clamp(shortest(yaw, SEA.bearing), -SEA.yaw, SEA.yaw) * seaWeight(yaw) * bias;

/** The camera's time constants (s): how quickly its yaw swings round after the car, and its field of view after the speed. */
export const SWING = 0.3;
export const WIDEN = 0.6;

/**
 * The kick an impact gives the camera (S1): the car's speed loss in one frame becomes `perSpeed` metres of shove toward
 * the car per m/s, held to `most`, and it is damped away over `seconds` — so a wall hit is felt as a nudge and a shunt is
 * a smaller one, and neither is a jump. Below `least` (m/s of speed lost in a frame) nothing happens: braking hard, a
 * kerb, the road's own bumps. The shove also lifts the camera a little, by `rise` of itself, so it reads as the car being
 * hit rather than the lens sliding.
 */
export const KICK = { perSpeed: 0.06, most: 0.5, least: 3, seconds: 0.4, rise: 0.25 } as const;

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
  /** How far behind the placement the camera hangs, from the car's acceleration along its nose (m), eased, and the
   *  target it is easing toward. */
  lag: number;
  lagTo: number;
  /** The speed along the nose last frame (m/s), for this frame's acceleration. */
  along: number;
  /** How much of the sea bias the camera has now, and the share it is easing toward (SF2): the pose's own share, 1 while
   *  the view is the slow view's and 0 while the car reverses; the speed envelope is applied on top of it, to the final
   *  bias the camera is drawn with (SF2fix), so at 40 km/h it is 0 however fast the car got there. */
  sea: number;
  seaTo: number;
  /** The share of the pose this frame actually uses: `sea` × the speed envelope (`seaEnvelope`). */
  bias: number;
  /** The rig's own clock (s): the shake's phase, so it is the same at any frame rate. */
  time: number;
  /** The fine shake this frame, in the camera's own frame (m, right and up): the camera adds it, the pose does not
   *  carry it, so the rig's own position stays the exact one the tests pin. */
  shake: [number, number];
  /** The impact's kick this frame (m toward the car, `KICK`'s own damping) and the target it is easing toward. */
  kick: number;
  kickTo: number;
  position: Vector3;
  lookAt: Vector3;
};

export const createRig = (): ChaseRig => ({
  yaw: 0,
  yawTo: 0,
  at: null,
  fov: CHASE_FOV.base,
  fovTo: CHASE_FOV.base,
  lag: 0,
  lagTo: 0,
  along: 0,
  sea: 0,
  seaTo: 0,
  bias: 0,
  time: 0,
  shake: [0, 0],
  kick: 0,
  kickTo: 0,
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

/** The chase camera's field of view at `speed` (m/s): runek's 60° widened, eased, by up to `CHASE_FOV.gain` degrees at
 *  `CHASE_FOV.full`. */
export const fovAt = (speed: number): number => {
  const x = clamp(speed / CHASE_FOV.full, 0, 1);
  return CHASE_FOV.base + CHASE_FOV.gain * x * x * (3 - 2 * x);
};

/**
 * The speed's own share of the sea bias (SF2fix): all of it at rest, eased out by `SEA.full` (40 km/h), none above. It is
 * applied to the FINAL bias — after the damping — so a car that got to 40 km/h in two seconds has no bias at all, which is
 * what the opening view promised: the bias is a view at a standstill, not a memory of one.
 *
 * A curve rather than a step: smoothstep on the speed, with a zero slope at both ends, so crossing 40 km/h (either way)
 * changes the camera's yaw by well under a degree in a frame.
 */
export function seaEnvelope(speed: number): number {
  const x = clamp(speed / SEA.full, 0, 1);
  return 1 - x * x * (3 - 2 * x);
}

/** How far the camera hangs back this frame (m): the acceleration along the car's nose, over `LAG`, held to `LAG.most`
 *  while it eases in and out over `LAG.seconds`. `along` is this frame's speed along the nose, `before` last frame's. */
export function lagAt(accel: number): number {
  return clamp(accel * LAG.perAccel, -LAG.most, LAG.most);
}

/** The shake's size at `speed` (m/s), m: none below 80 km/h, a smoothstep of speed up to `SHAKE.most` at 200 (RD1 fix 5: the
 *  amplitude round 1 used was the square of the speed's share, which is not the smoothstep the brief asked for). */
export const shakeSize = (speed: number): number => {
  const x = clamp((speed - SHAKE.from) / (SHAKE.full - SHAKE.from), 0, 1);
  return x > 0 ? SHAKE.most * x * x * (3 - 2 * x) : 0;
};

/** The shake at `speed` (m/s) and `time` (s), as the camera's own offset in x and y (m): none below 80 km/h, up to a
 *  few millimetres at 200, and smoothed noise rather than a jitter, so it reads as the road's surface, not as a fault.
 *  Written into `out` (the rig's own tuple), so a frame of driving allocates nothing; it is returned for a caller that has
 *  no tuple of its own. */
export function shakeAt(speed: number, time: number, out: [number, number] = [0, 0]): [number, number] {
  const size = shakeSize(speed);
  if (!(size > 0)) {
    out[0] = 0;
    out[1] = 0;
    return out;
  }
  const phase = time * SHAKE.hz;
  out[0] = size * smoothNoise(phase);
  out[1] = size * smoothNoise(phase + 41.7);
  return out;
}

/** Smoothed value noise in -1..1: a hash at each whole step, eased between them. */
function smoothNoise(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
}

const hash = (n: number): number => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return (v - Math.floor(v)) * 2 - 1;
};

/**
 * One frame of the chase camera: `rig` moved `dt` seconds on after `car`, writing the next position, look-at point and
 * field of view into it. The car's position is followed exactly; its yaw is swung round to, blended toward its travel as
 * the blend says; its roll and pitch not at all. A car that jumped (a reset, or the start of the drive) takes the camera
 * with it at once, rather than swinging and sliding across the world after it.
 */
export function chase(rig: ChaseRig, car: CarMotion, dt: number, place: { back: number; up: number; ahead: number; lift: number } = CHASE): ChaseRig {
  const speed = Math.hypot(car.velocity.x, car.velocity.z);
  // The speed along the car's nose: what the camera hangs back from when the car is gathering pace.
  const along = car.velocity.x * Math.sin(car.heading) + car.velocity.z * Math.cos(car.heading);
  const travel = Math.atan2(car.velocity.x, car.velocity.z);
  const yawTo = car.heading + shortest(car.heading, travel) * blendOf(car);
  // The target, unwrapped from the last one: a car turning through ±180° gives a heading that jumps a whole turn, and the
  // damping follows the turn, not the jump (the camera would otherwise be flung the long way round through the seam).
  const target = rig.at ? rig.yawTo + shortest(rig.yawTo, yawTo) : yawTo;
  const fovTo = fovAt(speed);
  // The camera goes with a car that jumped (a reset, the start of the drive), and neither keeps its lag nor takes the
  // jump's own deceleration as a new one (RD1 fix 5: the reset target was overwritten a few lines below). A car standing
  // still has no acceleration to hang back from, so its lag is cleared at once rather than eased out over a third of a
  // second: stopping used to leave the camera hanging back, or leaning in, after the car had stopped.
  const snap = !rig.at || rig.at.distanceTo(car.at) > JUMP;
  const rest = speed < STILL;
  const lagTo = snap || rest ? 0 : lagAt(dt > 0 ? (along - rig.along) / dt : 0);
  if (snap) {
    rig.yaw = target;
    rig.fov = fovTo;
    rig.time = 0;
  } else {
    rig.yaw = damp(rig.yaw, rig.yawTo, target, dt, SWING);
    rig.fov = damp(rig.fov, rig.fovTo, fovTo, dt, WIDEN);
    rig.time = clamp(rig.time + dt, 0, 1e6);
  }
  if (snap || rest) {
    rig.lag = 0;
    rig.lagTo = 0;
  } else {
    rig.lag = damp(rig.lag, rig.lagTo, lagTo, dt, LAG.seconds);
    rig.lagTo = lagTo;
  }
  rig.along = along;
  rig.yawTo = target;
  rig.fovTo = fovTo;
  // The sea bias (SF2, SF2fix): `sea` is the pose's own eased share — all of it while the car is not reversing, and
  // ramped to none over `reverseSeconds` when it is, so selecting R takes the view back to the nose without a snap. The
  // speed envelope is then applied to the FINAL bias, so at 40 km/h there is no yaw and no lift however fast the car got
  // there: this is the guarantee the old order (envelope into the damped target) could not keep. A car that jumped (a
  // reset, the start) takes it at once.
  const reversing = along < -STILL;
  const seaTo = reversing ? 0 : 1;
  if (snap) rig.sea = seaTo;
  else if (seaTo < rig.sea) rig.sea = Math.max(0, rig.sea - dt / SEA.reverseSeconds);
  else rig.sea = damp(rig.sea, rig.seaTo, seaTo, dt, SEA.seconds);
  rig.seaTo = seaTo;
  const bias = (rig.bias = rig.sea * seaEnvelope(speed));
  const yaw = rig.yaw + seaTurn(rig.yaw, bias);
  const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
  // The impact's kick: the camera is shoved toward the car when the car loses speed in one frame, and eased back.
  if (snap) {
    rig.kick = 0;
    rig.kickTo = 0;
  } else {
    rig.kick = damp(rig.kick, rig.kickTo, rig.kickTo, dt, KICK.seconds);
    rig.kickTo = 0;
  }
  // A few millimetres of shake, in the camera's own frame, none when the car is stopped. ChaseCamera applies it: the
  // rig's own pose stays the one a composition is pinned to.
  shakeAt(speed, rig.time, rig.shake);
  const back = place.back + rig.lag - rig.kick;
  rig.position.set(car.at.x - back * sin, car.at.y + place.up + SEA.up * bias + rig.kick * KICK.rise, car.at.z - back * cos);
  rig.lookAt.set(car.at.x + place.ahead * sin, car.at.y + place.lift - SEA.drop * bias, car.at.z + place.ahead * cos);
  (rig.at ??= new Vector3()).copy(car.at);
  return rig;
}

/**
 * An impact, as the camera hears it: `lost` m/s of the car's speed gone in one frame kicks the camera toward the car by
 * `KICK.perSpeed` metres per m/s, held to `KICK.most`, and it eases back over `KICK.seconds`. A speed loss under
 * `KICK.least` is braking or a kerb, not an impact, and does nothing.
 */
export function bump(rig: ChaseRig, lost: number): void {
  if (!(lost >= KICK.least)) return;
  rig.kickTo = Math.min(KICK.most, Math.max(rig.kickTo, lost * KICK.perSpeed));
  rig.kick = Math.max(rig.kick, rig.kickTo * 0.5);
}

/** One frame of the bumper camera: on the nose, looking the way the car does, leaning with it. */
export function bumper(rig: BumperRig, car: { at: Vector3; turn: Quaternion }): BumperRig {
  rig.position.set(...BUMPER).applyQuaternion(car.turn).add(car.at);
  rig.turn.copy(car.turn).multiply(HALF_TURN); // a camera looks down its -z
  rig.fov = BUMPER_FOV;
  return rig;
}
