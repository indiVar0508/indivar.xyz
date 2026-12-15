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
/** Numbers before the first row: how many vehicles, and the sim step (30 a second) the snapshot is of. */
export const HEADER = 2;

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

/** The rows of `vehicles`, in a new array the worker can transfer. `answers` are the sim's replies to the page's
 *  adoption requests since the last snapshot (vehicle id, 1 adopted or 0 refused), carried in a block after the rows: the
 *  page asks one vehicle at most once a snapshot, and waits for that answer (C1 fix 7). */
export function encode(vehicles: readonly SnapshotVehicle[], step = 0, answers: readonly [number, number][] = []): Float32Array {
  const out = new Float32Array(HEADER + vehicles.length * STRIDE + (answers.length ? 1 + answers.length * 2 : 0));
  out[0] = vehicles.length;
  out[1] = step;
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
  if (answers.length) {
    const at = HEADER + vehicles.length * STRIDE;
    out[at] = answers.length;
    answers.forEach(([id, ok], i) => {
      out[at + 1 + i * 2] = id;
      out[at + 2 + i * 2] = ok;
    });
  }
  return out;
}

/** The adoption answers a snapshot carries (vehicle id, 1 adopted or 0 refused): empty when it has none. */
export function answersOf(snapshot: Float32Array): { id: number; ok: boolean }[] {
  const at = HEADER + (snapshot[0] ?? 0) * STRIDE;
  const count = at < snapshot.length ? snapshot[at]! : 0;
  return Array.from({ length: count }, (_, i) => ({ id: snapshot[at + 1 + i * 2]!, ok: snapshot[at + 2 + i * 2] === 1 }));
}

/** The sim step a snapshot is of. */
/** The sim's rate (Hz), and how many of its steps a late snapshot is made up for. */
const SIM_HZ = 30;
const MAX_LATE_STEPS = 15;
export const stepOf = (snapshot: Float32Array): number => snapshot[1]!;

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
    /** Forgets both snapshots. */
    reset(): void {
      prev = curr = null;
      prevAt.clear();
    },
    /**
     * A newer copy of the newest snapshot's step (the worker's flush after an adoption) takes that snapshot's place, so
     * the blend keeps its span instead of collapsing onto one step; a snapshot of another step is a push.
     */
    replace(snapshot: Float32Array): void {
      if (curr && stepOf(snapshot) === stepOf(curr)) curr = snapshot;
      else this.push(snapshot);
    },
    push(snapshot: Float32Array): void {
      prev = curr;
      curr = snapshot;
      prevAt.clear();
      if (prev) for (let i = 0; i < prev[0]!; i++) prevAt.set(prev[HEADER + i * STRIDE + F.id]!, HEADER + i * STRIDE);
    },
    /** The poses at sim step `step` (fractions between): the earlier snapshot's at its own step, the later's at its, held outside. */
    blendAt(step: number): { out: Float32Array; count: number } {
      if (!prev || !curr) return this.blend(1);
      const span = stepOf(curr) - stepOf(prev);
      // Past the newest snapshot (it is late: the page was busy), vehicles go on as they were heading, for a short while.
      const late = Math.min(Math.max(0, step - stepOf(curr)), MAX_LATE_STEPS) / SIM_HZ;
      return this.blend(span > 0 ? (step - stepOf(prev)) / span : 1, late);
    },
    /** The poses `alpha` (0 to 1) of the way from the earlier snapshot to the later. A vehicle only in the later one is at its first pose; one only in the earlier is gone. */
    blend(alpha: number, late = 0): { out: Float32Array; count: number } {
      alpha = Math.min(1, Math.max(0, alpha));
      const count = curr ? curr[0]! : 0;
      if (out.length < HEADER + count * STRIDE) out = new Float32Array(HEADER + Math.ceil(count * 1.5) * STRIDE);
      out[0] = count;
      out[1] = curr ? stepOf(curr) : 0;
      for (let i = 0; i < count; i++) {
        const at = HEADER + i * STRIDE;
        const from = prevAt.get(curr![at + F.id]!);
        for (let k = 0; k < STRIDE; k++) out[at + k] = curr![at + k]!;
        if (from !== undefined && prev) {
          out[at + F.x] = prev[from + F.x]! + (curr![at + F.x]! - prev[from + F.x]!) * alpha;
          out[at + F.z] = prev[from + F.z]! + (curr![at + F.z]! - prev[from + F.z]!) * alpha;
          out[at + F.speed] = prev[from + F.speed]! + (curr![at + F.speed]! - prev[from + F.speed]!) * alpha;
          const turn = Math.atan2(Math.sin(curr![at + F.yaw]! - prev[from + F.yaw]!), Math.cos(curr![at + F.yaw]! - prev[from + F.yaw]!));
          out[at + F.yaw] = prev[from + F.yaw]! + turn * alpha;
        }
        if (late > 0) {
          const [yaw, ahead] = [out[at + F.yaw]!, out[at + F.speed]! * late];
          out[at + F.x] = out[at + F.x]! - Math.sin(yaw) * ahead;
          out[at + F.z] = out[at + F.z]! - Math.cos(yaw) * ahead;
        }
      }
      return { out, count };
    },
  };
}
