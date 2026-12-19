// How a traffic body moves on its springs (S3): the wheel's turn, the body's roll in a turn, its pitch under braking and
// acceleration and a little bob, all derived from the poses the worker sends and filtered so a snapshot's step does not
// jolt them. Pure maths on plain numbers, so it is tested on its own (motion.test.ts) and the drawing code only writes the
// matrices it gives back.
import type { V3 } from '../runek/vehicles/geom';

/** Per-vehicle motion history, kept by the traffic for each vehicle id and reset when the id takes a new body or teleports. */
export type Motion = {
  /** Radians the wheels have turned: distance travelled over the radius. */
  spin: number;
  /** Metres travelled, for the bob's phase. */
  distance: number;
  /** The speed and yaw the last step saw (m/s, radians). */
  speed: number;
  yaw: number;
  /** The filtered longitudinal acceleration (m/s²) and yaw rate (rad/s). */
  accel: number;
  yawRate: number;
  /** The body's roll and pitch actually applied (radians), eased toward their targets. */
  roll: number;
  pitch: number;
};

/** How hard a body may roll, pitch and bob: a few degrees and a centimetre, or a bus looks like a boat. */
export const MAX_ROLL = 0.07;
export const MAX_PITCH = 0.05;
const BOB = 0.006;

/** A fresh history for a vehicle that has just been placed: no spin, no lean. */
export const createMotion = (yaw: number, speed: number): Motion => ({ spin: 0, distance: 0, speed, yaw, accel: 0, yawRate: 0, roll: 0, pitch: 0 });

const clamp = (v: number, lim: number): number => Math.max(-lim, Math.min(lim, v));
/** The short way round from a to b (radians). */
const wrap = (v: number): number => Math.atan2(Math.sin(v), Math.cos(v));

/**
 * Advance one vehicle's history by a rendered frame: `speed` and `yaw` are the pose being drawn and `dt` is the frame's
 * time. The acceleration and the yaw rate are filtered with a ~0.25 s time constant so they lag the real thing a little
 * (a body leans after the brakes bite, not before), and the roll and pitch ease toward their targets so a snapshot's step
 * cannot snap the body over.
 */
export function stepMotion(m: Motion, speed: number, yaw: number, dt: number, radius: number): void {
  const step = Math.min(0.5, Math.max(1e-3, dt));
  // The wheel turns by the distance covered this frame, so its spin is the same at any frame rate.
  m.spin = (m.spin + (speed * step) / Math.max(0.05, radius)) % (Math.PI * 2);
  m.distance += speed * step;
  const k = Math.min(1, step / 0.25);
  // A teleport (a pool reset, an adoption, the sim putting a body back) is not an acceleration or a turn: a jump of more
  // than 8 m/s in a frame, or of 0.6 rad of heading, is dropped rather than leaned into.
  const jump = Math.abs(speed - m.speed) > 8 || Math.abs(wrap(yaw - m.yaw)) > 0.6;
  const rawAccel = jump ? 0 : (speed - m.speed) / step;
  const rawYawRate = jump ? 0 : wrap(yaw - m.yaw) / step;
  m.accel += (rawAccel - m.accel) * k;
  m.yawRate += (rawYawRate - m.yawRate) * k;
  m.speed = speed;
  m.yaw = yaw;
  // Braking (a negative acceleration) dips the nose: a positive pitch is nose-down in the body's own frame.
  const targetPitch = clamp(-m.accel * 0.014, MAX_PITCH);
  // A real car rolls about a degree for 2 m/s² of cornering; the traffic is seen from a chase camera, so it is shown at
  // about twice that (still capped at 4°), or no turn would ever read as one.
  const targetRoll = clamp(speed * m.yawRate * 0.016, MAX_ROLL);
  const ease = Math.min(1, step / 0.12);
  m.pitch += (targetPitch - m.pitch) * ease;
  m.roll += (targetRoll - m.roll) * ease;
}

/** The body's vertical bob (m), a centimetre on its springs, phased by the distance it has travelled. */
export const bobOf = (m: Motion): number => (Math.sin(m.distance * 3.4) - 1) * BOB * 0.5;

/** A 3x3 rotation, column-major like three's matrices: columns are the body's left, up and forward. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** The identity. */
export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** The three's own yaw basis the traffic instances have always used: left (c, 0, -s), up, forward (s, 0, c). */
export function yawBasis(c: number, s: number): Mat3 {
  return [c, 0, -s, 0, 1, 0, s, 0, c];
}

/** `a * b` for two column-major 3x3 rotations. */
export function multiply(a: Mat3, b: Mat3): Mat3 {
  const out = new Array(9) as Mat3;
  for (let col = 0; col < 3; col++)
    for (let row = 0; row < 3; row++) out[col * 3 + row] = a[row]! * b[col * 3]! + a[3 + row]! * b[col * 3 + 1]! + a[6 + row]! * b[col * 3 + 2]!;
  return out;
}

/** A rotation about the body's own left axis (pitch: nose down for a positive angle) and its forward axis (roll: the
 *  left side up for a positive angle). */
export function bodyBasis(c: number, s: number, pitch: number, roll: number): Mat3 {
  const [cp, sp, cr, sr] = [Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  const rx: Mat3 = [1, 0, 0, 0, cp, sp, 0, -sp, cp];
  const rz: Mat3 = [cr, sr, 0, -sr, cr, 0, 0, 0, 1];
  return multiply(multiply(yawBasis(c, s), rx), rz);
}

/** `rotation * v`, for placing a lamp or a wheel mount in the world. */
export function apply(m: Mat3, v: V3): V3 {
  return [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
}

/** A wheel's rotation: the vehicle's yaw, the steering angle on the front axle and the spin about the axle, in that
 *  order (yaw * steer * spin), as the columns of a 3x3. */
export function wheelBasis(c: number, s: number, steer: number, spin: number): Mat3 {
  const [cs, ss, cb, sb] = [Math.cos(steer), Math.sin(steer), Math.cos(spin), Math.sin(spin)];
  const steerM: Mat3 = [cs, 0, -ss, 0, 1, 0, ss, 0, cs];
  const spinM: Mat3 = [1, 0, 0, 0, cb, sb, 0, -sb, cb];
  return multiply(multiply(yawBasis(c, s), steerM), spinM);
}

/**
 * Write a wheel's pose straight into an InstancedMesh's buffer, with no allocation (it runs for every wheel of every drawn
 * vehicle every frame). The pose is yaw * steer * spin * flip: `flip` is the half turn about y that turns a wheel built for
 * the left of the car (its face toward +x) to face outward on the right. The spin is about the world's own x axis (a wheel
 * rolls forward whichever side it is on), so the flip goes on the geometry's side of it.
 * `(c, s)` is the vehicle's yaw, `steer` and `spin` are radians.
 */
export function writeWheel(out: Float32Array, i: number, x: number, y: number, z: number, c: number, s: number, steer: number, spin: number, flip: boolean): void {
  const [cs, ss, cb, sb] = [Math.cos(steer), Math.sin(steer), Math.cos(spin), Math.sin(spin)];
  // yaw * steer is one turn about y by the two angles' sum.
  const c2 = c * cs - s * ss;
  const s2 = s * cs + c * ss;
  const g = flip ? -1 : 1;
  const o = i * 16;
  out[o] = c2 * g;
  out[o + 1] = 0;
  out[o + 2] = -s2 * g;
  out[o + 3] = 0;
  out[o + 4] = s2 * sb;
  out[o + 5] = cb;
  out[o + 6] = c2 * sb;
  out[o + 7] = 0;
  out[o + 8] = s2 * cb * g;
  out[o + 9] = -sb * g;
  out[o + 10] = c2 * cb * g;
  out[o + 11] = 0;
  out[o + 12] = x;
  out[o + 13] = y;
  out[o + 14] = z;
  out[o + 15] = 1;
}

/** Write a 3x3 basis and a translation into an InstancedMesh's column-major 4x4 buffer at instance `i`. */
export function writeBasis(out: Float32Array, i: number, at: V3, basis: Mat3): void {
  const o = i * 16;
  out[o] = basis[0];
  out[o + 1] = basis[1];
  out[o + 2] = basis[2];
  out[o + 3] = 0;
  out[o + 4] = basis[3];
  out[o + 5] = basis[4];
  out[o + 6] = basis[5];
  out[o + 7] = 0;
  out[o + 8] = basis[6];
  out[o + 9] = basis[7];
  out[o + 10] = basis[8];
  out[o + 11] = 0;
  out[o + 12] = at[0];
  out[o + 13] = at[1];
  out[o + 14] = at[2];
  out[o + 15] = 1;
}

/** Write a quad (three axes, each scaled) into an InstancedMesh's buffer: a lamp face, a window's glow. The axes are the
 *  body's own, so a lamp leans and rolls with the body it is bolted to. */
export function writeQuad(out: Float32Array, i: number, at: V3, x: V3, y: V3, z: V3): void {
  const o = i * 16;
  out[o] = x[0];
  out[o + 1] = x[1];
  out[o + 2] = x[2];
  out[o + 3] = 0;
  out[o + 4] = y[0];
  out[o + 5] = y[1];
  out[o + 6] = y[2];
  out[o + 7] = 0;
  out[o + 8] = z[0];
  out[o + 9] = z[1];
  out[o + 10] = z[2];
  out[o + 11] = 0;
  out[o + 12] = at[0];
  out[o + 13] = at[1];
  out[o + 14] = at[2];
  out[o + 15] = 1;
}
