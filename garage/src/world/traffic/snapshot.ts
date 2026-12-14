// What the traffic worker sends the page each step, and how the page blends the last two (M2 T2): one Float32Array
// (transferable, no copy) of a count and then one row of numbers per vehicle.
import type { VehicleKind } from './sim';

/** The fields of one vehicle's row, as offsets. */
export const F = {
  id: 0,
  kind: 1,
  variant: 2,
  x: 3,
  z: 4,
  yaw: 5,
  speed: 6,
  braking: 7,
} as const;
/** Numbers per vehicle. */
export const STRIDE = 8;
/** Numbers before the first row: how many vehicles. */
export const HEADER = 1;

export const KINDS: VehicleKind[] = ['taxi', 'bus', 'car'];

/** What a snapshot says of a vehicle: a subset of the sim's own Vehicle. */
export type SnapshotVehicle = {
  id: number;
  kind: VehicleKind;
  variant: number;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  braking: boolean;
};

/** The rows of `vehicles`, in a new array the worker can transfer. */
export function encode(vehicles: readonly SnapshotVehicle[]): Float32Array {
  const out = new Float32Array(HEADER + vehicles.length * STRIDE);
  out[0] = vehicles.length;
  vehicles.forEach((vehicle, i) => {
    const at = HEADER + i * STRIDE;
    out[at + F.id] = vehicle.id;
    out[at + F.kind] = KINDS.indexOf(vehicle.kind);
    out[at + F.variant] = vehicle.variant;
    out[at + F.x] = vehicle.x;
    out[at + F.z] = vehicle.z;
    out[at + F.yaw] = vehicle.yaw;
    out[at + F.speed] = vehicle.speed;
    out[at + F.braking] = vehicle.braking ? 1 : 0;
  });
  return out;
}

export function decode(snapshot: Float32Array): SnapshotVehicle[] {
  return Array.from({ length: snapshot[0]! }, (_, i) => {
    const at = HEADER + i * STRIDE;
    return {
      id: snapshot[at + F.id]!,
      kind: KINDS[snapshot[at + F.kind]!]!,
      variant: snapshot[at + F.variant]!,
      x: snapshot[at + F.x]!,
      z: snapshot[at + F.z]!,
      yaw: snapshot[at + F.yaw]!,
      speed: snapshot[at + F.speed]!,
      braking: snapshot[at + F.braking] === 1,
    };
  });
}

/** Keeps the last two snapshots and gives the poses between them, in a buffer it reuses (the same layout as a snapshot). */
export function createBlender() {
  let prev: Float32Array | null = null;
  let curr: Float32Array | null = null;
  const prevAt = new Map<number, number>();
  let out = new Float32Array(HEADER + 128 * STRIDE);
  return {
    push(snapshot: Float32Array): void {
      prev = curr;
      curr = snapshot;
      prevAt.clear();
      if (prev) for (let i = 0; i < prev[0]!; i++) prevAt.set(prev[HEADER + i * STRIDE + F.id]!, HEADER + i * STRIDE);
    },
    /** The poses `alpha` (0 to 1) of the way from the earlier snapshot to the later. A vehicle only in the later one is at its first pose; one only in the earlier is gone. */
    blend(alpha: number): { out: Float32Array; count: number } {
      const count = curr ? curr[0]! : 0;
      if (out.length < HEADER + count * STRIDE) out = new Float32Array(HEADER + Math.ceil(count * 1.5) * STRIDE);
      out[0] = count;
      for (let i = 0; i < count; i++) {
        const at = HEADER + i * STRIDE;
        const from = prevAt.get(curr![at + F.id]!);
        for (let k = 0; k < STRIDE; k++) out[at + k] = curr![at + k]!;
        if (from === undefined || !prev) continue;
        out[at + F.x] = prev[from + F.x]! + (curr![at + F.x]! - prev[from + F.x]!) * alpha;
        out[at + F.z] = prev[from + F.z]! + (curr![at + F.z]! - prev[from + F.z]!) * alpha;
        out[at + F.speed] = prev[from + F.speed]! + (curr![at + F.speed]! - prev[from + F.speed]!) * alpha;
        const turn = Math.atan2(Math.sin(curr![at + F.yaw]! - prev[from + F.yaw]!), Math.cos(curr![at + F.yaw]! - prev[from + F.yaw]!));
        out[at + F.yaw] = prev[from + F.yaw]! + turn * alpha;
      }
      return { out, count };
    },
  };
}
