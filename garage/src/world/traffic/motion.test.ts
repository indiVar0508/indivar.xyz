// The traffic's motion maths (S3): a wheel's spin is distance over radius, a body leans after the brakes rather than with
// them, the lean is capped, and a teleport (a pool slot, an adoption, the sim putting a body back) is not a braking event.
import { describe, expect, it } from 'vitest';
import { apply, bodyBasis, bobOf, createMotion, MAX_PITCH, MAX_ROLL, stepMotion, wheelBasis, writeBasis, writeQuad, writeWheel, yawBasis } from './motion';

const FRAME = 1 / 60;

/** Step a motion history for `seconds` at a constant speed and yaw. */
function run(m: ReturnType<typeof createMotion>, seconds: number, speed: number, yaw = 0, radius = 0.3): void {
  for (let t = 0; t < seconds; t += FRAME) stepMotion(m, speed, yaw, FRAME, radius);
}

describe('a wheel turns by the distance it has covered', () => {
  it('is distance over radius, whatever the frame rate splits it into', () => {
    const radius = 0.31;
    const a = createMotion(0, 10);
    for (let i = 0; i < 120; i++) stepMotion(a, 10, 0, 1 / 60, radius);
    // The spin is kept in 0..2pi (it is an angle), so it is checked against the distance it stands for.
    expect(a.distance).toBeCloseTo(20, 0);
    expect(a.spin).toBeCloseTo((20 / radius) % (Math.PI * 2), 2);
    const b = createMotion(0, 10);
    for (let i = 0; i < 60; i++) stepMotion(b, 10, 0, 1 / 30, radius);
    expect(b.distance).toBeCloseTo(a.distance, 1);
    expect(b.spin).toBeCloseTo(a.spin, 2);
    // And a stationary vehicle's wheels do not turn.
    const still = createMotion(0, 0);
    run(still, 1, 0);
    expect(still.spin).toBe(0);
  });

  it('spins the same way forward whichever way the body points', () => {
    // The spin is a scalar about the axle: a car turning round does not reverse its wheels.
    const m = createMotion(0, 5);
    run(m, 0.5, 5, Math.PI / 2);
    expect(m.spin).toBeGreaterThan(0);
  });
});

describe('the body leans after the brakes, not with them', () => {
  it('pitches nose-down under braking and nose-up under acceleration, within the cap', () => {
    const braking = createMotion(0, 20);
    run(braking, 0.5, 20);
    // Braking from 20 m/s to 10 over half a second: about 1.7 g, as hard as the car can stop.
    for (let i = 0; i < 30; i++) stepMotion(braking, 20 - (i * 10) / 30, 0, FRAME, 0.3);
    expect(braking.accel).toBeLessThan(0);
    expect(braking.pitch).toBeGreaterThan(0); // nose down
    expect(braking.pitch).toBeLessThanOrEqual(MAX_PITCH + 1e-9);
    const pulling = createMotion(0, 2);
    for (let i = 0; i < 30; i++) stepMotion(pulling, 2 + i * 0.3, 0, FRAME, 0.3);
    expect(pulling.accel).toBeGreaterThan(0);
    expect(pulling.pitch).toBeLessThan(0); // nose up
  });

  it('rolls outward in a turn and never past a few degrees', () => {
    const left = createMotion(0, 12);
    for (let i = 0; i < 60; i++) stepMotion(left, 12, i * 0.02, FRAME, 0.3);
    expect(left.yawRate).toBeGreaterThan(0);
    expect(left.roll).toBeGreaterThan(0); // the left side comes up, the body leans right
    expect(left.roll).toBeLessThanOrEqual(MAX_ROLL + 1e-9);
    const hard = createMotion(0, 30);
    for (let i = 0; i < 60; i++) stepMotion(hard, 30, i * 1.2, FRAME, 0.3);
    expect(Math.abs(hard.roll)).toBeLessThanOrEqual(MAX_ROLL + 1e-9);
  });

  it('ignores a teleport instead of leaning into it', () => {
    const m = createMotion(0, 10);
    run(m, 0.5, 10);
    const before = m.accel;
    // 40 m in a frame, and half a radian of yaw: a pool reset or an adoption, not a braking event.
    stepMotion(m, 50, Math.PI / 2, FRAME, 0.3);
    expect(Math.abs(m.accel - before)).toBeLessThan(1);
    expect(m.pitch).toBeLessThan(MAX_PITCH);
  });

  it('bobs by centimetres, not decimetres', () => {
    const m = createMotion(0, 10);
    for (let i = 0; i < 200; i++) {
      stepMotion(m, 10, 0, FRAME, 0.3);
      expect(Math.abs(bobOf(m))).toBeLessThan(0.01);
    }
  });
});

describe('the bases the drawing writes', () => {
  it('turns the body yaw, pitch and roll without moving the origin', () => {
    const basis = bodyBasis(0, -1, 0.02, 0.03);
    const identity = yawBasis(0, -1);
    expect(basis.length).toBe(9);
    // Every column is a unit vector and the basis is a rotation (its determinant is 1).
    const det =
      basis[0] * (basis[4] * basis[8] - basis[5] * basis[7]) - basis[3] * (basis[1] * basis[8] - basis[2] * basis[7]) + basis[6] * (basis[1] * basis[5] - basis[2] * basis[4]);
    expect(det).toBeCloseTo(1, 6);
    expect(apply(identity, [1, 0, 0])[0]).toBeCloseTo(0, 6);
  });

  it('steers a wheel and spins it about its own axle, not the body', () => {
    const straight = wheelBasis(0, -1, 0, 0);
    const steered = wheelBasis(0, -1, 0.3, 0);
    // The wheel's forward (its third column) turns toward the model's left for a positive steer: this yaw faces -x, so
    // its left is +z, and the steered column gains +z where the straight one has none.
    expect(straight[8]!).toBeCloseTo(0, 6);
    expect(steered[8]!).toBeGreaterThan(0.2);
    // Half a turn of spin puts the wheel's up axis down: the tyre has rotated, the axle has not.
    const spun = wheelBasis(0, -1, 0, Math.PI);
    expect(spun[4]!).toBeCloseTo(-1, 5);
    expect(spun[0]!).toBeCloseTo(straight[0]!, 5);
  });

  it('writes a 4x4 the instance buffer takes', () => {
    const out = new Float32Array(32);
    writeBasis(out, 1, [1, 2, 3], yawBasis(0, -1));
    // Left, up, forward for c = 0, s = -1: (0,0,1), (0,1,0), (-1,0,0).
    expect([...out.slice(16, 20)]).toEqual([0, 0, 1, 0]);
    expect([...out.slice(28, 32)]).toEqual([1, 2, 3, 1]);
    writeQuad(out, 0, [0, 1, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
    expect([...out.slice(12, 16)]).toEqual([0, 1, 0, 1]);
  });

  it('writes a wheel with no allocation that agrees with the matrix form, and mirrors the far side', () => {
    const [c, sn] = [Math.cos(0.7), Math.sin(0.7)];
    const out = new Float32Array(32);
    writeWheel(out, 0, 1, 2, 3, c, sn, 0.25, 1.1, false);
    const expected = wheelBasis(c, sn, 0.25, 1.1);
    for (let k = 0; k < 9; k++) expect(out[(k < 3 ? 0 : k < 6 ? 4 : 8) + (k % 3)]!).toBeCloseTo(expected[k]!, 5);
    expect([...out.slice(12, 16)]).toEqual([1, 2, 3, 1]);
    // The far side: a half turn about y on the geometry, so the face that pointed to +x points to -x, the wheel stays a
    // proper rotation (determinant 1), and its top still moves forward when it spins the same way.
    writeWheel(out, 1, 0, 0, 0, c, sn, 0.25, 1.1, true);
    const m = [...out.slice(16, 32)];
    const det = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
    expect(det).toBeCloseTo(1, 5);
    // The flipped x column is the unflipped one reversed, and the up column is the same.
    expect(m[0]!).toBeCloseTo(-out[0]!, 5);
    expect(m[2]!).toBeCloseTo(-out[2]!, 5);
    expect(m[5]!).toBeCloseTo(out[5]!, 5);
    // Facing the other way, a wheel with no steer and no spin has its x axis along -left.
    writeWheel(out, 0, 0, 0, 0, 1, 0, 0, 0, true);
    expect(out[0]!).toBeCloseTo(-1, 6);
    expect(out[1]!).toBeCloseTo(0, 6);
    expect(out[2]!).toBeCloseTo(0, 6);
  });
});
