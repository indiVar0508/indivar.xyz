// The velocity servo that keeps a traffic vehicle's physics body on its sim pose (M2 T2 fix round). A vehicle near the car is
// a dynamic body, so a hit shoves it like a hit shoves a car; each physics step this pulls it back toward where the sim has it,
// by no more than a capped change of velocity: low enough that a hit is visible and a pinned vehicle doesn't shake.
export const SERVO = {
  /** 1/s: correction speed per metre off the pose. */
  kp: 2,
  /** m/s: the most the correction asks for. */
  corrMax: 3,
  /** m/s^2: the most a step may change a body's velocity. */
  accel: 3,
  /** rad/s^2 and rad/s: the same for turning. */
  spin: 8,
  spinMax: 2,
};

export type Body2D = { x: number; z: number; vx: number; vz: number; /** three's rotation.y. */ theta: number; /** Turning rate about y (rad/s). */ w: number };
export type Pose2D = { x: number; z: number; /** The sim's heading, as `forward()` takes it. */ yaw: number; speed: number };

const clampLength = (x: number, z: number, max: number): [number, number] => {
  const length = Math.hypot(x, z);
  return length > max ? [(x / length) * max, (z / length) * max] : [x, z];
};

/** The body's velocity and turning rate for the next step. */
export function servoStep(body: Body2D, target: Pose2D, dt: number): { vx: number; vz: number; w: number } {
  const [ex, ez] = clampLength((target.x - body.x) * SERVO.kp, (target.z - body.z) * SERVO.kp, SERVO.corrMax);
  const wantX = -Math.sin(target.yaw) * target.speed + (Number.isFinite(ex) ? ex : 0);
  const wantZ = -Math.cos(target.yaw) * target.speed + (Number.isFinite(ez) ? ez : 0);
  const [dx, dz] = clampLength(wantX - body.vx, wantZ - body.vz, SERVO.accel * dt);
  const turn = Math.atan2(Math.sin(target.yaw + Math.PI - body.theta), Math.cos(target.yaw + Math.PI - body.theta));
  const wantW = Math.max(-SERVO.spinMax, Math.min(SERVO.spinMax, turn * 6));
  const dw = Math.max(-SERVO.spin * dt, Math.min(SERVO.spin * dt, wantW - body.w));
  return { vx: body.vx + dx, vz: body.vz + dz, w: body.w + dw };
}
