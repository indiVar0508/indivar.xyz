import { describe, expect, it } from 'vitest';
import { createBlender, decode, encode, F, HEADER, STRIDE, stepOf, type SnapshotVehicle } from './snapshot';

const v = (over: Partial<SnapshotVehicle> = {}): SnapshotVehicle => ({
  id: 1,
  kind: 'car',
  variant: 3,
  x: 10,
  z: 20,
  yaw: 0.5,
  speed: 8,
  braking: false,
  indicator: 0,
  ...over,
});

describe('snapshot encode/decode', () => {
  it('round-trips the vehicles a step holds, in one transferable Float32Array', () => {
    const list = [
      v(),
      v({
        id: 2,
        kind: 'taxi',
        variant: 0,
        x: -5.5,
        z: 7.25,
        yaw: -2,
        speed: 0,
        braking: true,
      }),
      v({ id: 3, kind: 'bus', variant: 7 }),
    ];
    const snap = encode(list);
    expect(snap).toBeInstanceOf(Float32Array);
    expect(snap.length).toBe(HEADER + list.length * STRIDE);
    expect(snap[0]).toBe(3);
    expect(decode(snap)).toEqual(list);
  });

  it('stamps the sim step in the header', () => {
    const snap = encode([v()], 1234);
    expect(snap[1]).toBe(1234);
    expect(stepOf(snap)).toBe(1234);
    expect(stepOf(encode([]))).toBe(0);
  });

  it('encodes an empty population', () => {
    expect(decode(encode([]))).toEqual([]);
  });
});

describe('interpolation between two snapshots', () => {
  const rows = (blender: ReturnType<typeof createBlender>, alpha: number) => {
    const { out, count } = blender.blend(alpha);
    return Array.from({ length: count }, (_, i) => decode(out.subarray(0, HEADER + count * STRIDE))[i]!);
  };

  it('uses the only snapshot as it is until a second arrives', () => {
    const b = createBlender();
    b.push(encode([v({ x: 4 })]));
    expect(rows(b, 0.5)[0]!.x).toBe(4);
  });

  it('is the earlier pose at 0 and the later at 1, and linear between', () => {
    const b = createBlender();
    b.push(encode([v({ x: 0, z: 0, speed: 0 })]));
    b.push(encode([v({ x: 10, z: -20, speed: 10 })]));
    expect(rows(b, 0)[0]).toMatchObject({ x: 0, z: 0 });
    expect(rows(b, 1)[0]).toMatchObject({ x: 10, z: -20 });
    expect(rows(b, 0.25)[0]).toMatchObject({ x: 2.5, z: -5, speed: 2.5 });
  });

  it('turns the short way round the circle', () => {
    const b = createBlender();
    b.push(encode([v({ yaw: 3.0 })]));
    b.push(encode([v({ yaw: -3.0 })]));
    const yaw = rows(b, 0.5)[0]!.yaw;
    // Half way between 3.0 and -3.0 through pi, not through 0.
    expect(Math.abs(Math.abs(yaw) - Math.PI)).toBeLessThan(0.01);
  });

  it('shows a vehicle that appears at its first pose, and drops one that disappears', () => {
    const b = createBlender();
    b.push(encode([v({ id: 1, x: 0 }), v({ id: 2, x: 100 })]));
    b.push(encode([v({ id: 1, x: 10 }), v({ id: 3, x: 50 })]));
    const out = rows(b, 0.5);
    expect(out.map((r) => r.id).sort()).toEqual([1, 3]);
    expect(out.find((r) => r.id === 1)!.x).toBe(5);
    expect(out.find((r) => r.id === 3)!.x).toBe(50);
  });

  it('takes braking from the later snapshot, and grows its buffer without churning it', () => {
    const b = createBlender();
    b.push(encode([v({ braking: false })]));
    b.push(encode([v({ braking: true })]));
    expect(rows(b, 0.1)[0]!.braking).toBe(true);
    const first = b.blend(0.5).out;
    expect(b.blend(0.6).out).toBe(first);
  });

  it('blends at a sim step: 0 at the earlier snapshot, 1 at the later, clamped outside', () => {
    const b = createBlender();
    b.push(encode([v({ x: 0 })], 10));
    b.push(encode([v({ x: 10 })], 11));
    const x = (step: number) => decode(b.blendAt(step).out.subarray(0, HEADER + STRIDE))[0]!.x;
    expect(x(10)).toBe(0);
    expect(x(10.5)).toBeCloseTo(5, 4);
    expect(x(11)).toBe(10);
    expect(x(9)).toBe(0);
  });

  it('carries a vehicle on along its heading and speed when the clock is past the newest snapshot (a late arrival), for half a second at most', () => {
    const b = createBlender();
    // Heading pi/2 is -x in the forward() convention, at 6 m/s.
    const at = (x: number) => v({ x, z: 0, yaw: -Math.PI / 2, speed: 6 });
    b.push(encode([at(0)], 10));
    b.push(encode([at(6 / 30)], 11));
    const x = (step: number) => decode(b.blendAt(step).out.subarray(0, HEADER + STRIDE))[0]!.x;
    const edge = 6 / 30;
    // 3 steps late: 0.1 s at 6 m/s is 0.6 m on, along +x (heading -pi/2 is +x).
    expect(x(14)).toBeCloseTo(edge + 0.6, 3);
    expect(x(11)).toBeCloseTo(edge, 5);
    // And no farther than 15 steps' worth.
    expect(x(100)).toBeCloseTo(edge + 3, 3);
  });

  it('exposes field offsets', () => {
    expect(F.x).toBe(3);
    expect(F.indicator).toBe(8);
    expect(STRIDE).toBe(9);
  });

  it('carries the route’s indicator beside the braking flag', () => {
    const left = v({ id: 4, indicator: 1 });
    const right = v({ id: 5, indicator: 2 });
    expect(decode(encode([left, right])).map((row) => row.indicator)).toEqual([1, 2]);
    // A vehicle built without the field (an older answer) reads as no indicator, never as undefined.
    expect(decode(encode([{ ...v(), indicator: undefined }]))[0]!.indicator).toBe(0);
  });
});
