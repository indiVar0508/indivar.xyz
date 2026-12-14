import { describe, expect, it } from 'vitest';
import { SERVO, servoStep } from './servo';

const DT = 1 / 120;
// A vehicle heading north (-z), the sim's yaw 0, whose body (three's rotation.y) is then pi.
const target = { x: 0, z: 0, yaw: 0, speed: 8 };
const rest = { x: 0, z: 0, vx: 0, vz: -8, theta: Math.PI, w: 0 };

describe('the velocity servo that keeps a dynamic vehicle on its sim pose', () => {
  it('leaves a vehicle on its pose, at the sim speed, as it is', () => {
    const out = servoStep(rest, target, DT);
    expect(out.vx).toBeCloseTo(0, 6);
    expect(out.vz).toBeCloseTo(-8, 6);
    expect(out.w).toBeCloseTo(0, 6);
  });

  it('changes velocity by no more than its acceleration cap in a step, so a hit shoves it', () => {
    const shoved = { ...rest, vz: -8 - 6, vx: 4 };
    const out = servoStep(shoved, target, DT);
    expect(Math.hypot(out.vx - shoved.vx, out.vz - shoved.vz)).toBeLessThanOrEqual(SERVO.accel * DT + 1e-9);
    // It is still being shoved after one step, and it comes back over time, to the sim pose.
    expect(out.vx).toBeGreaterThan(3);
    let b = { ...shoved, theta: Math.PI };
    for (let i = 0; i < 120 * 6; i++) {
      const v = servoStep(b, target, DT);
      b = { ...b, vx: v.vx, vz: v.vz, w: v.w, x: b.x + v.vx * DT, z: b.z + v.vz * DT };
      target.z -= 8 * DT;
    }
    target.z = 0;
    expect(Math.hypot(b.vx, b.vz + 8)).toBeLessThan(1.5);
  });

  it('pulls back toward the pose at no more than its correction speed, and does not oscillate when pinned off it', () => {
    const away = { ...rest, x: 5, vx: 0, vz: -8 };
    const v = away;
    let b = { ...v };
    let maxSpeed = 0;
    for (let i = 0; i < 120; i++) {
      const out = servoStep(b, { ...target, z: b.z - 8 * DT * 0 }, DT);
      maxSpeed = Math.max(maxSpeed, Math.abs(out.vx));
      b = { ...b, vx: out.vx, vz: out.vz, w: out.w, x: b.x + out.vx * DT };
    }
    expect(maxSpeed).toBeLessThanOrEqual(SERVO.corrMax + 1e-6);
    expect(b.x).toBeLessThan(5);
    expect(b.x).toBeGreaterThan(-0.5);
    // Pinned (it can't move): the push never exceeds the correction speed, so no jitter from a bigger demand.
    const pinned = servoStep({ ...away, vx: 0 }, target, DT);
    expect(Math.abs(pinned.vx)).toBeLessThanOrEqual(SERVO.accel * DT + 1e-9);
  });

  it('turns a skewed vehicle back toward the sim heading by the short way, within its spin cap', () => {
    const skew = servoStep({ ...rest, theta: Math.PI + 0.5 }, target, DT);
    expect(skew.w).toBeLessThan(0);
    expect(Math.abs(skew.w)).toBeLessThanOrEqual(SERVO.spin * DT + 1e-9);
    const wrapped = servoStep({ ...rest, theta: -Math.PI + 0.1 }, target, DT);
    expect(wrapped.w).toBeLessThan(0);
  });

  it('stays finite', () => {
    const out = servoStep({ x: NaN, z: 0, vx: 0, vz: 0, theta: 0, w: 0 }, target, DT);
    expect(Number.isFinite(out.vx) && Number.isFinite(out.vz) && Number.isFinite(out.w)).toBe(true);
  });
});
