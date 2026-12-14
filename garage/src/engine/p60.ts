/**
 * p60.wasm, the engine's own Rust crate (crates/p60): the P60B40's timing and kinematics, its synthesized sound, and
 * the car on the road. The same bytes run twice: in an AudioWorklet for the sound (audio/engineSound.ts) and here for
 * the moving parts and, while driving, the car.
 */

import type { Gearbox } from '../drive/gears';

export const P60_WASM_URL = `${import.meta.env.BASE_URL}wasm/p60.wasm`;

export type P60Exports = {
  memory: WebAssembly.Memory;
  kin_update(crank: number, load: number, rpm: number): number;
  kin_len(): number;
  p60_fire_angle(cylinder: number): number;
  p60_valve_centre(cylinder: number, exhaust: number): number;
  p60_bank_angle(cylinder: number): number;
  p60_pin_phase(cylinder: number): number;
  p60_constant(id: number): number;
  p60_gearbox(id: number): number;
  drive_init(): void;
  drive_start(rpm: number): void;
  drive_io(): number;
  drive_io_len(): number;
  drive_prepare(dt: number): void;
  drive_step(dt: number): void;
};

/** Indexes for `p60_constant`. */
export const P60_CONSTANT = { crankRadius: 0, rodLength: 1, compressionHeight: 2, valveLift: 3, valveDuration: 4, camBaseRadius: 5, idleRpm: 6, limitRpm: 7, tyreRadius: 8, shiftSeconds: 9, efficiency: 10, suspensionRest: 11, mass: 12, stoppedSpeed: 13, turnPedal: 14, frontBrake: 15, rearBrake: 16, stabilityBrake: 17 } as const;

/** Where each value sits in a kinematics frame. Cylinder indexes are 0–7 for cylinders 1–8. */
export const FRAME = {
  crank: 0,
  cam: 1,
  piston: (i: number) => 2 + i * 4,
  pinX: (i: number) => 3 + i * 4,
  pinY: (i: number) => 4 + i * 4,
  rod: (i: number) => 5 + i * 4,
  intakeLift: (i: number) => 34 + i * 2,
  exhaustLift: (i: number) => 35 + i * 2,
  glow: (i: number) => 50 + i,
  spark: (i: number) => 58 + i,
  injection: (i: number) => 66 + i,
  /** How far the exhaust pulse has run down the header (0 to 1), or -1. */
  exhaustPulse: (i: number) => 74 + i,
  length: 82,
} as const;

/**
 * Where each value sits in the array the page shares with its car (`drive_io`; crates/p60/src/lib.rs and car.rs).
 * Wheels are 0–3: front left, front right, rear left, rear right. In the chassis' frame (y up, z forward, x the car's
 * left), a wheel's forward axis is +z turned by its steering angle about +y, and its side axis +x turned the same way;
 * positive steering turns the front wheels toward +x.
 * - Inputs, written before `drive_prepare`: pedals 0 to 1, steer −1 to 1, shift −1, 0 or 1 (each move away from 0 is
 *   one change, used without the automatic box), auto 0 or 1 (the automatic box chooses the gears), assists 0 or 1 (the
 *   driving assists: off leaves the raw car).
 * - Contacts, written before `drive_step`: hit 0 or 1; compression, metres shortened from the suspension's rest length
 *   (never negative); compressionSpeed, m/s, positive while compressing; forwardSpeed and sideSpeed, the wheel's
 *   velocity over the ground at its contact along its axes (forward at v gives +v), filled even when it doesn't hit.
 * - Forces, read after `drive_step` (N): suspension along the contact normal, away from the ground; forward and side
 *   along the wheel's axes, at the contact.
 * - State: steering angle (rad), rpm, load (what the engine gets, 0 to 1), gear (−1 reverse, 0 neutral, 1–6), wheel
 *   spins (rad/s, positive rolling forward), speed over the ground (m/s), the accelerator as the engine takes it (0 to
 *   1, before the throttle body follows it: the brake pedal while the automatic box reverses), the spark cut (1 while
 *   the limiter or an upshift cuts it), the torque through the clutch (N·m), and backward (1 while the automatic box
 *   reverses: its pedals swap, and the accelerator held at a standstill turns the car round again). While driving, the
 *   engine sound follows rpm, load, gear, pedal, cut and clutch (`audio.follow`).
 * - Assists (read after a step): each wheel's slip ratio (its tyre's, in the last sub-step), the service brake torque
 *   each wheel actually gets after ABS (N·m), the traction control's drive-torque scale (0 cut, 1 full), and the
 *   stability assist's corrective brake torque on each wheel (N·m). They are what the handling tests log to prove an
 *   assist ramps rather than yanks.
 */
export const DRIVE_IO = {
  throttle: 0,
  brake: 1,
  steer: 2,
  handbrake: 3,
  shift: 4,
  auto: 5,
  assists: 6,
  hit: (wheel: number) => 7 + wheel * 5,
  compression: (wheel: number) => 8 + wheel * 5,
  compressionSpeed: (wheel: number) => 9 + wheel * 5,
  forwardSpeed: (wheel: number) => 10 + wheel * 5,
  sideSpeed: (wheel: number) => 11 + wheel * 5,
  suspension: (wheel: number) => 27 + wheel * 3,
  forward: (wheel: number) => 28 + wheel * 3,
  side: (wheel: number) => 29 + wheel * 3,
  steerAngle: 39,
  rpm: 40,
  load: 41,
  gear: 42,
  spin: (wheel: number) => 43 + wheel,
  speed: 47,
  pedal: 48,
  cut: 49,
  clutch: 50,
  backward: 51,
  slip: (wheel: number) => 52 + wheel,
  brakeTorque: (wheel: number) => 56 + wheel,
  traction: 60,
  stabilityTorque: (wheel: number) => 61 + wheel,
  length: 65,
} as const;

/** The gearbox behind the engine, from the crate (crates/p60/src/drivetrain.rs). */
export function readGearbox(wasm: P60Exports): Gearbox {
  const teeth = (id: number) => wasm.p60_gearbox(id);
  return {
    constantMesh: [teeth(0), teeth(1)],
    gears: Array.from({ length: 6 }, (_, k) => [teeth(2 + 2 * k), teeth(3 + 2 * k)] as const),
    finalDrive: [teeth(14), teeth(15)],
    tyreRadius: wasm.p60_constant(P60_CONSTANT.tyreRadius),
    shiftSeconds: wasm.p60_constant(P60_CONSTANT.shiftSeconds),
    efficiency: wasm.p60_constant(P60_CONSTANT.efficiency),
    limitRpm: wasm.p60_constant(P60_CONSTANT.limitRpm),
  };
}

let bytes: Promise<ArrayBuffer> | null = null;

/** The wasm file, fetched once. A failed fetch is forgotten, so the next caller tries again. */
export function p60Bytes(): Promise<ArrayBuffer> {
  bytes ??= fetch(P60_WASM_URL)
    .then((response) => {
      if (!response.ok) throw new Error(`p60.wasm: HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .catch((error: unknown) => {
      bytes = null;
      throw error;
    });
  return bytes;
}

export async function instantiateP60(source: BufferSource): Promise<P60Exports> {
  const { instance } = await WebAssembly.instantiate(source, {});
  return instance.exports as unknown as P60Exports;
}

/** Kinematics frames for the moving parts, computed by the crate. */
export class Kinematics {
  readonly fireAngles: number[];
  /** The gearbox behind the engine (drive/gears.ts). */
  readonly gearbox: Gearbox;
  private readonly wasm: P60Exports;
  private view: Float32Array | null = null;

  constructor(wasm: P60Exports) {
    if (wasm.kin_len() !== FRAME.length) throw new Error(`p60.wasm frames hold ${wasm.kin_len()} values, not ${FRAME.length}`);
    this.wasm = wasm;
    this.fireAngles = Array.from({ length: 8 }, (_, i) => wasm.p60_fire_angle(i + 1));
    this.gearbox = readGearbox(wasm);
  }

  /** The frame for a crank angle in degrees, at an engine load (0 to 1) and speed. The view is reused by the next call. */
  frame(crank: number, load = 0, rpm = 0): Float32Array {
    const at = this.wasm.kin_update(crank, load, rpm);
    if (this.view?.buffer !== this.wasm.memory.buffer || this.view.byteOffset !== at) this.view = new Float32Array(this.wasm.memory.buffer, at, FRAME.length);
    return this.view;
  }

  /** The cylinder that fired most recently at this crank angle (1–8). */
  firing(crank: number): number {
    let best = 0;
    let since = Infinity;
    this.fireAngles.forEach((angle, i) => {
      const d = (((crank - angle) % 720) + 720) % 720;
      if (d < since) [best, since] = [i, d];
    });
    return best + 1;
  }
}

let kinematics: Promise<Kinematics> | null = null;

export function loadKinematics(): Promise<Kinematics> {
  kinematics ??= p60Bytes()
    .then(instantiateP60)
    .then((wasm) => new Kinematics(wasm))
    .catch((error: unknown) => {
      kinematics = null;
      throw error;
    });
  return kinematics;
}
