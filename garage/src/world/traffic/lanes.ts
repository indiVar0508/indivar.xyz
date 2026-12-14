// The traffic core's lane graph (M2 T1). Roads are centrelines; lanes are the polylines vehicles drive, one per lane
// per travel direction, offset to the left of the direction of travel as India drives. Road ends closer than the snap
// distance become one junction, and a lane connects to the lanes leaving that junction, never against a one-way road
// and never with a U-turn unless the junction is a dead end.
import { ROAD_CLASSES } from '../format';

/** The width of one lane, in metres. */
export const LANE_WIDTH = 3.2;

/** The left of a travel direction (dx, dz) on the ground: x east, z south. */
export function leftOf(dx: number, dz: number): [number, number] {
  return [dz === 0 ? 0 : dz, dx === 0 ? 0 : -dx];
}

/** One lane, its points in travel order. */
export type Lane = {
  id: number;
  road: number;
  index: number;
  points: Float32Array; // x, z pairs, in travel order
  lengths: Float32Array; // cumulative arc length per point, lengths[0] = 0
  length: number;
  speed: number; // desired m/s
  cls: number;
  from: number;
  to: number; // junction ids
  next: number[]; // lane ids
  limit: Float32Array; // speed limit per point from curvature, m/s
};

/** One junction: a cluster of road ends. */
export type Junction = {
  id: number;
  x: number;
  z: number;
  in: number[];
  out: number[];
  roadsIn: number; // distinct incoming roads
};

/** The lane graph the simulation drives. */
export type LaneGraph = { lanes: Lane[]; junctions: Junction[] };

const KMH: Record<string, number> = {
  motorway: 70,
  primary: 50,
  secondary: 40,
  tertiary: 35,
  residential: 25,
  unclassified: 25,
  link: 30,
  service: 15,
  living_street: 15,
};

const desiredSpeed = (cls: number): number => (KMH[ROAD_CLASSES[cls]] ?? 25) / 3.6;

/** A signed offset polyline: each vertex moves along the miter of its two segments' left normals, clamped to 2x. */
function offsetPoints(points: Float32Array, offset: number): Float32Array {
  const count = points.length / 2;
  const out = new Float32Array(points.length);
  if (count === 0) return out;
  if (count === 1 || offset === 0) {
    out.set(points);
    return out;
  }
  const nx = new Float32Array(count - 1);
  const nz = new Float32Array(count - 1);
  const lens = new Float32Array(count - 1);
  for (let i = 0; i + 1 < count; i++) {
    const dx = points[2 * i + 2] - points[2 * i];
    const dz = points[2 * i + 3] - points[2 * i + 1];
    const len = Math.hypot(dx, dz);
    lens[i] = len;
    if (len > 1e-9) {
      nx[i] = dz / len;
      nz[i] = -dx / len;
    }
  }
  const clamp = 2 * Math.abs(offset);
  for (let i = 0; i < count; i++) {
    const hasPrev = i > 0 && lens[i - 1] > 1e-9;
    const hasNext = i + 1 < count && lens[i] > 1e-9;
    let mx = 0;
    let mz = 0;
    if (hasPrev && hasNext) {
      let ux = nx[i - 1] + nx[i];
      let uz = nz[i - 1] + nz[i];
      const len = Math.hypot(ux, uz);
      if (len < 1e-9) {
        ux = nx[i];
        uz = nz[i];
      } else {
        ux /= len;
        uz /= len;
      }
      const denom = ux * nx[i] + uz * nz[i];
      let miter = offset / (Math.abs(denom) < 1e-6 ? 1 : denom);
      if (Math.abs(miter) > clamp) miter = Math.sign(miter) * clamp;
      mx = ux * miter;
      mz = uz * miter;
    } else if (hasNext) {
      mx = nx[i] * offset;
      mz = nz[i] * offset;
    } else if (hasPrev) {
      mx = nx[i - 1] * offset;
      mz = nz[i - 1] * offset;
    }
    out[2 * i] = points[2 * i] + mx;
    out[2 * i + 1] = points[2 * i + 1] + mz;
  }
  return out;
}

/** Cumulative arc length per point, lengths[0] = 0; returns the total to the last point. */
function cumulative(points: Float32Array): Float32Array {
  const count = points.length / 2;
  const lengths = new Float32Array(count);
  for (let i = 1; i < count; i++) {
    lengths[i] = lengths[i - 1] + Math.hypot(points[2 * i] - points[2 * i - 2], points[2 * i + 1] - points[2 * i - 1]);
  }
  return lengths;
}

/** The curvature limit per point: min(speed, sqrt(2.5 / curvature)); ends use the speed. */
function limits(points: Float32Array, lengths: Float32Array, speed: number): Float32Array {
  const count = points.length / 2;
  const limit = new Float32Array(count);
  if (count === 0) return limit;
  limit.fill(speed);
  for (let k = 1; k + 1 < count; k++) {
    const ax = points[2 * k] - points[2 * k - 2];
    const az = points[2 * k + 1] - points[2 * k - 1];
    const bx = points[2 * k + 2] - points[2 * k];
    const bz = points[2 * k + 3] - points[2 * k + 1];
    const la = Math.hypot(ax, az);
    const lb = Math.hypot(bx, bz);
    if (la < 1e-9 || lb < 1e-9) continue;
    const curvature = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz)) / ((la + lb) / 2);
    if (curvature > 1e-9) limit[k] = Math.min(speed, Math.sqrt(2.5 / curvature));
  }
  return limit;
}

/** Union-find over road ends. */
function find(parent: Int32Array, i: number): number {
  let root = i;
  while (parent[root] !== root) root = parent[root];
  while (parent[i] !== root) {
    const next = parent[i];
    parent[i] = root;
    i = next;
  }
  return root;
}

/** Build the lane graph of a set of roads and their `roadInfo` (stride 4: dir, lanesForward, lanesBackward, cls). */
export function buildLanes(
  roads: [number, number][][],
  roadInfo: number[],
  opts: { laneWidth?: number; snap?: number } = {},
): LaneGraph {
  const laneWidth = opts.laneWidth ?? LANE_WIDTH;
  const snap = opts.snap ?? 2;
  const cell = Math.max(snap, 1e-6);

  // Road ends, in endpoint order: road r contributes its first point at 2r and its last at 2r + 1.
  const ends = roads.length * 2;
  const endX = new Float64Array(ends);
  const endZ = new Float64Array(ends);
  for (let road = 0; road < roads.length; road++) {
    const points = roads[road];
    endX[2 * road] = points[0][0];
    endZ[2 * road] = points[0][1];
    endX[2 * road + 1] = points[points.length - 1][0];
    endZ[2 * road + 1] = points[points.length - 1][1];
  }

  const parent = new Int32Array(ends);
  for (let i = 0; i < ends; i++) parent[i] = i;
  const buckets = new Map<string, number[]>();
  const key = (x: number, z: number): string => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  const snap2 = snap * snap;
  for (let i = 0; i < ends; i++) {
    const cx = Math.floor(endX[i] / cell);
    const cz = Math.floor(endZ[i] / cell);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = buckets.get(`${cx + ox},${cz + oz}`);
        if (!list) continue;
        for (const j of list) {
          const dx = endX[i] - endX[j];
          const dz = endZ[i] - endZ[j];
          if (dx * dx + dz * dz <= snap2) {
            const ri = find(parent, i);
            const rj = find(parent, j);
            if (ri !== rj) parent[rj] = ri;
          }
        }
      }
    }
    const k = key(endX[i], endZ[i]);
    const list = buckets.get(k);
    if (list) list.push(i);
    else buckets.set(k, [i]);
  }

  const sumX = new Float64Array(ends);
  const sumZ = new Float64Array(ends);
  const count = new Int32Array(ends);
  for (let i = 0; i < ends; i++) {
    const root = find(parent, i);
    sumX[root] += endX[i];
    sumZ[root] += endZ[i];
    count[root]++;
  }
  const rootToJunction = new Map<number, number>();
  const junctions: Junction[] = [];
  for (let i = 0; i < ends; i++) {
    const root = find(parent, i);
    if (rootToJunction.has(root)) continue;
    const id = junctions.length;
    rootToJunction.set(root, id);
    junctions.push({ id, x: sumX[root] / count[root], z: sumZ[root] / count[root], in: [], out: [], roadsIn: 0 });
  }
  const endpointJunction = new Int32Array(ends);
  for (let i = 0; i < ends; i++) endpointJunction[i] = rootToJunction.get(find(parent, i))!;

  const lanes: Lane[] = [];
  const backward: boolean[] = []; // whether a lane runs against its road's points

  const add = (
    road: number,
    index: number,
    cls: number,
    source: Float32Array,
    isBackward: boolean,
    offset: number,
    from: number,
    to: number,
  ): void => {
    const points = offsetPoints(source, offset);
    const lengths = cumulative(points);
    const speed = desiredSpeed(cls);
    const lane: Lane = {
      id: lanes.length,
      road,
      index,
      points,
      lengths,
      length: lengths.length ? lengths[lengths.length - 1] : 0,
      speed,
      cls,
      from,
      to,
      next: [],
      limit: limits(points, lengths, speed),
    };
    lanes.push(lane);
    backward.push(isBackward);
  };

  for (let road = 0; road < roads.length; road++) {
    const at = road * 4;
    const dir = roadInfo[at];
    const lanesForward = Math.max(1, roadInfo[at + 1] || 0);
    const lanesBackward = dir === 0 ? Math.max(1, roadInfo[at + 2] || 0) : 0;
    const cls = roadInfo[at + 3];
    const source = roads[road];
    const flat = new Float32Array(source.length * 2);
    for (let i = 0; i < source.length; i++) {
      flat[2 * i] = source[i][0];
      flat[2 * i + 1] = source[i][1];
    }
    const from = endpointJunction[2 * road];
    const to = endpointJunction[2 * road + 1];

    for (let index = 0; index < lanesForward; index++) {
      const offset =
        dir === 1 ? ((lanesForward - 1) / 2 - index) * laneWidth : (lanesForward - index - 0.5) * laneWidth;
      add(road, index, cls, flat, false, offset, from, to);
    }
    if (dir === 0 && lanesBackward > 0) {
      const reversed = new Float32Array(flat.length);
      for (let i = 0; i < flat.length / 2; i++) {
        reversed[2 * i] = flat[2 * (flat.length / 2 - 1 - i)];
        reversed[2 * i + 1] = flat[2 * (flat.length / 2 - 1 - i) + 1];
      }
      for (let index = 0; index < lanesBackward; index++) {
        const offset = (lanesBackward - index - 0.5) * laneWidth;
        add(road, index, cls, reversed, true, offset, to, from);
      }
    }
  }

  for (const lane of lanes) {
    junctions[lane.from].out.push(lane.id);
    junctions[lane.to].in.push(lane.id);
  }
  for (const junction of junctions) {
    const roads = new Set<number>();
    for (const id of junction.in) roads.add(lanes[id].road);
    junction.roadsIn = roads.size;
  }
  for (const lane of lanes) {
    const junction = junctions[lane.to];
    const uturn: number[] = [];
    const through: number[] = [];
    for (const id of junction.out) {
      const other = lanes[id];
      if (other.road === lane.road && backward[id] !== backward[lane.id]) uturn.push(id);
      else through.push(id);
    }
    lane.next = through.length ? through : uturn;
  }

  return { lanes, junctions };
}

/** A point on a lane at arc length s, clamped to [0, length]; yaw is in the forward() heading convention. */
export function pointAt(lane: Lane, s: number): { x: number; z: number; yaw: number } {
  const count = lane.points.length / 2;
  if (count === 0) return { x: 0, z: 0, yaw: 0 };
  const clamped = Math.max(0, Math.min(lane.length, s));
  let i = 0;
  if (lane.length > 0 && clamped >= lane.length) i = count - 2;
  else while (i + 2 < count && lane.lengths[i + 1] < clamped) i++;
  const j = Math.min(i + 1, count - 1);
  const span = lane.lengths[j] - lane.lengths[i];
  const t = span > 1e-9 ? (clamped - lane.lengths[i]) / span : 0;
  const x = lane.points[2 * i] + (lane.points[2 * j] - lane.points[2 * i]) * t;
  const z = lane.points[2 * i + 1] + (lane.points[2 * j + 1] - lane.points[2 * i + 1]) * t;
  const dx = lane.points[2 * j] - lane.points[2 * i];
  const dz = lane.points[2 * j + 1] - lane.points[2 * i + 1];
  const yaw = dx === 0 && dz === 0 ? 0 : Math.atan2(-dx, -dz);
  return { x, z, yaw };
}
