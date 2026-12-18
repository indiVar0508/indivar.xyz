// The traffic core's lane graph (M2 T1). Roads are centrelines; lanes are the polylines vehicles drive, one per lane
// per travel direction, offset to the left of the direction of travel as India drives. Road ends closer than the snap
// distance become one junction. Every lane is trimmed back from its junctions and joined to the lanes leaving them by
// a short connector lane (a quadratic Bezier, tangent to both), so vehicles never jump at a junction. Lanes never
// connect against a one-way road and never U-turn unless the junction is a dead end.
import { ROAD_CLASSES } from '../format.ts';
import { HALF_BUS } from './sizes.ts';

/** The width of one lane, in metres. */
export const LANE_WIDTH = 3.2;
/** Lanes are never packed tighter than this, in metres, whatever the carriageway. */
export const MIN_LANE_WIDTH = 2;
/** The lane's line keeps this far from the kerb besides half the widest vehicle (a bus, 2.5 m): the baked carriageway's margin, in metres. */
export const KERB_MARGIN = 0.3;
/** Re-exported for the lane tests: half the widest body that drives, from the one size table (sizes.ts). */
export { HALF_BUS };
/** A road whose baked carriageway reaches less than this far from its centreline (m) carries no traffic: a car's half-width and a little more. */
export const MIN_HALF_WIDTH = 1;

/**
 * The lanes a road keeps, and the width between their lines, on a carriageway reaching `halfWidth` m from the road's
 * centreline (0: unknown, so all of them at `fallback`). The outer lane's vehicles stay KERB_MARGIN clear of the kerb: a
 * one-way road's outer lane lies (lanes - 1) / 2 widths out, a two-way road's (the larger side's lanes - 0.5) widths. The
 * lanes are drawn in to fit, to no less than MIN_LANE_WIDTH apart; past that lanes are dropped from the outside in, down
 * to one a direction; and an alley with no room even for that has one lane, forward, along its middle.
 */
export function laneLayout(
  halfWidth: number,
  oneWay: boolean,
  forward: number,
  backward: number,
  fallback = LANE_WIDTH,
): { width: number; forward: number; backward: number; oneWay?: boolean } {
  if (!(halfWidth > 0)) return { width: fallback, forward, backward };
  const room = Math.max(0, halfWidth - KERB_MARGIN - HALF_BUS);
  const outer = (lanes: number) => (oneWay ? (lanes - 1) / 2 : lanes - 0.5);
  let lanes = Math.max(forward, backward);
  while (lanes > 1 && outer(lanes) * MIN_LANE_WIDTH > room + 1e-9) lanes--;
  if (outer(lanes) <= 0) return { width: fallback, forward: Math.min(forward, lanes), backward: Math.min(backward, lanes) };
  let width = room / outer(lanes);
  // An alley with no room for a lane each way, with a car's margin, has one lane, along its middle, forward.
  if (width < MIN_LANE_WIDTH && lanes === 1 && !oneWay) return { width: fallback, forward: 1, backward: 0, oneWay: true };
  width = Math.max(MIN_LANE_WIDTH, width);
  width = Math.min(fallback, width);
  return { width, forward: Math.min(forward, lanes), backward: Math.min(backward, lanes) };
}

/** How far (m) lane `index` lies to the LEFT of a road's centreline in a layout of `lanes` lanes `width` m apart:
 *  one-way lanes are spread either side of the centreline, two-way forward lanes sit on its left. The spawn's lane
 *  (src/world/lane.ts) and the traffic's own lanes both come from this one rule. */
export function laneCentreOffset(lanes: number, width: number, dir: 0 | 1, index: number): number {
  return dir === 1 ? ((lanes - 1) / 2 - index) * width : (lanes - index - 0.5) * width;
}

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
  /** A connector is a short lane inside one junction, from a lane's trimmed end to its next lane's trimmed start. */
  connector?: boolean;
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

/** Roads shorter than this are dropped: they are snap-cluster artefacts and cannot hold a vehicle. */
const MIN_ROAD_LENGTH = 3;
/** How far a lane is trimmed back from a junction, at a junction of two or more roads and at any other. */
const JUNCTION_TRIM = 6;
const MINOR_TRIM = 2;
/** Trimming never takes more than this fraction of a lane. */
const MAX_TRIM_FRACTION = 0.3;
/** The tangent intersection is ignored when it is farther than this many times the gap between the trimmed ends. */
const MAX_CONTROL_RATIO = 3;
/** Connector sampling: about a metre, but never coarse enough to turn more than this per vertex. */
const CONNECTOR_STEP = 0.5;
const MAX_TURN_PER_POINT = (9 * Math.PI) / 180;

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

/** The length of a centreline. */
function roadLength(points: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return total;
}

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

/** Cumulative arc length per point, lengths[0] = 0; the total is the last entry. */
function cumulative(points: Float32Array): Float32Array {
  const count = points.length / 2;
  const lengths = new Float32Array(count);
  for (let i = 1; i < count; i++) {
    lengths[i] = lengths[i - 1] + Math.hypot(points[2 * i] - points[2 * i - 2], points[2 * i + 1] - points[2 * i - 1]);
  }
  return lengths;
}

/** The point and direction at arc length s on an offset polyline. */
function pointOn(points: Float32Array, s: number): { x: number; z: number; dx: number; dz: number } {
  const count = points.length / 2;
  if (count === 0) return { x: 0, z: 0, dx: 1, dz: 0 };
  if (count === 1) return { x: points[0], z: points[1], dx: 1, dz: 0 };
  let acc = 0;
  let best = { x: points[0], z: points[1], dx: 1, dz: 0 };
  for (let i = 1; i < count; i++) {
    const dx = points[2 * i] - points[2 * i - 2];
    const dz = points[2 * i + 1] - points[2 * i - 1];
    const len = Math.hypot(dx, dz);
    if (acc + len >= s) {
      const t = len > 1e-12 ? Math.max(0, Math.min(1, (s - acc) / len)) : 0;
      return {
        x: points[2 * i - 2] + dx * t,
        z: points[2 * i - 1] + dz * t,
        dx: len > 1e-12 ? dx / len : 1,
        dz: len > 1e-12 ? dz / len : 0,
      };
    }
    acc += len;
    best = { x: points[2 * i], z: points[2 * i + 1], dx: len > 1e-12 ? dx / len : 1, dz: len > 1e-12 ? dz / len : 0 };
  }
  return best;
}

/** The part of an offset polyline between two arc lengths, with endpoints inserted. */
function slicePolyline(points: Float32Array, total: number, start: number, end: number): Float32Array {
  const a = Math.max(0, Math.min(total, start));
  const b = Math.max(a, Math.min(total, end));
  const out: number[] = [];
  const first = pointOn(points, a);
  out.push(first.x, first.z);
  let acc = 0;
  for (let i = 1; i < points.length / 2; i++) {
    acc += Math.hypot(points[2 * i] - points[2 * i - 2], points[2 * i + 1] - points[2 * i - 1]);
    if (acc > a + 1e-6 && acc < b - 1e-6) out.push(points[2 * i], points[2 * i + 1]);
  }
  const last = pointOn(points, b);
  const n = out.length;
  if (Math.hypot(out[n - 2] - last.x, out[n - 1] - last.z) > 1e-6) out.push(last.x, last.z);
  return Float32Array.from(out);
}

/** The braking deceleration (m/s^2) the sim's speed plan assumes for a limit ahead (sim.ts). */
export const CURVE_DECEL = 1.4;

/** The curvature limit per point: min(speed, sqrt(2.5 / curvature)); ends use the speed. */
function limits(points: Float32Array, speed: number): Float32Array {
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

/** A lane's direction in its first or last segment. */
function directionAt(lane: Lane, atEnd: boolean): [number, number] {
  const count = lane.points.length / 2;
  if (count < 2) return [1, 0];
  const i = atEnd ? count - 2 : 0;
  const dx = lane.points[2 * i + 2] - lane.points[2 * i];
  const dz = lane.points[2 * i + 3] - lane.points[2 * i + 1];
  const len = Math.hypot(dx, dz);
  return len > 1e-9 ? [dx / len, dz / len] : [1, 0];
}

/** Sample a parametric curve, about a metre apart or finely enough to keep each vertex's turn under the cap. */
function sampleCurve(
  evaluate: (t: number) => [number, number],
  approxLength: number,
  totalTurn: number,
  minimum: number,
): Float32Array {
  const count = Math.max(2, minimum, Math.ceil(approxLength / CONNECTOR_STEP), Math.ceil(totalTurn / MAX_TURN_PER_POINT));
  const xs: number[] = [];
  const zs: number[] = [];
  for (let k = 0; k <= count; k++) {
    const [x, z] = evaluate(k / count);
    const n = xs.length;
    if (n > 0 && Math.hypot(xs[n - 1] - x, zs[n - 1] - z) < 1e-7) continue;
    xs.push(x);
    zs.push(z);
  }
  if (xs.length < 2) return Float32Array.from([xs[0] ?? 0, zs[0] ?? 0, xs[0] ?? 0, zs[0] ?? 0]);
  // Resample by arc length. Uniform t can bunch samples where the curve starts slowly, making the first
  // segment a few centimetres long and its direction nearly random; uniform metres keeps the tangent honest.
  const cum: number[] = [0];
  for (let i = 1; i < xs.length; i++) cum.push(cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]));
  const total = cum[cum.length - 1];
  if (total < 1e-6) return Float32Array.from([xs[0], zs[0], xs[xs.length - 1], zs[zs.length - 1]]);
  const out: number[] = [];
  let segment = 0;
  for (let k = 0; k <= count; k++) {
    const target = (total * k) / count;
    while (segment + 2 < cum.length && cum[segment + 1] < target) segment++;
    const span = cum[segment + 1] - cum[segment];
    const t = span > 1e-12 ? Math.max(0, Math.min(1, (target - cum[segment]) / span)) : 0;
    const x = xs[segment] + (xs[segment + 1] - xs[segment]) * t;
    const z = zs[segment] + (zs[segment + 1] - zs[segment]) * t;
    const n = out.length;
    if (n >= 2 && Math.hypot(out[n - 2] - x, out[n - 1] - z) < 1e-7) continue;
    out.push(x, z);
  }
  return Float32Array.from(out);
}

/** A cubic Hermite connector: tangent to both lanes, used when a straight quadratic control point would be behind. */
function cubicPoints(
  p0: { x: number; z: number },
  p2: { x: number; z: number },
  ax: number,
  az: number,
  bx: number,
  bz: number,
  gap: number,
): Float32Array {
  const d = Math.max(gap / 2, 0.4);
  const p1x = p0.x + ax * d;
  const p1z = p0.z + az * d;
  const p3x = p2.x - bx * d;
  const p3z = p2.z - bz * d;
  const polygon = Math.hypot(p1x - p0.x, p1z - p0.z) + Math.hypot(p3x - p1x, p3z - p1z) + Math.hypot(p2.x - p3x, p2.z - p3z);
  return sampleCurve(
    (t) => {
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const e = t * t * t;
      return [a * p0.x + b * p1x + c * p3x + e * p2.x, a * p0.z + b * p1z + c * p3z + e * p2.z];
    },
    polygon,
    Math.PI,
    24,
  );
}

/** The points of the connector from the end of `from` to the start of `to`, tangent to both. */
function connectorPoints(from: Lane, to: Lane): Float32Array {
  const p0 = pointOn(from.points, from.length);
  const p2 = pointOn(to.points, 0);
  const [ax, az] = directionAt(from, true);
  const [bx, bz] = directionAt(to, false);
  const gap = Math.hypot(p2.x - p0.x, p2.z - p0.z);
  const dot = ax * bx + az * bz;
  const cross = ax * bz - az * bx;

  // Collinear ends: a straight connector is exactly tangent. A parallel but sideways shift needs the cubic.
  if (Math.abs(cross) < 1e-6 && dot > 0.9) {
    const lateral = Math.abs((p2.x - p0.x) * -az + (p2.z - p0.z) * ax);
    const ahead = (p2.x - p0.x) * ax + (p2.z - p0.z) * az;
    if ((lateral < 0.2 && ahead > 0) || gap < 1e-6) {
      const mx = (p0.x + p2.x) / 2;
      const mz = (p0.z + p2.z) / 2;
      return sampleCurve(
        (t) => {
          const u = 1 - t;
          return [u * u * p0.x + 2 * u * t * mx + t * t * p2.x, u * u * p0.z + 2 * u * t * mz + t * t * p2.z];
        },
        gap,
        0,
        2,
      );
    }
  }

  // The intersection of the two tangent lines is the quadratic's control point, when it is ahead of both.
  if (Math.abs(cross) > 1e-6) {
    const rx = p2.x - p0.x;
    const rz = p2.z - p0.z;
    const t = (rx * bz - rz * bx) / cross;
    const u = (rz * ax - rx * az) / cross;
    // A control point hugging an end makes the quadratic start almost stationary: the first sampled chord can
    // point back across the corner. Keep it well away from both ends, or let the cubic handle the turn.
    const away = 0.1 * Math.max(gap, 1e-6);
    if (t > away && u > away && t <= MAX_CONTROL_RATIO * Math.max(gap, 1e-6)) {
      const cx = p0.x + ax * t;
      const cz = p0.z + az * t;
      const turn = Math.abs(Math.atan2(cross, dot));
      return sampleCurve(
        (t2) => {
          const w = 1 - t2;
          return [w * w * p0.x + 2 * w * t2 * cx + t2 * t2 * p2.x, w * w * p0.z + 2 * w * t2 * cz + t2 * t2 * p2.z];
        },
        Math.hypot(cx - p0.x, cz - p0.z) + Math.hypot(p2.x - cx, p2.z - cz),
        turn,
        2,
      );
    }
  }

  // Parallel with a sideways shift, or an intersection behind one end: a cubic keeps the tangents.
  return cubicPoints(p0, p2, ax, az, bx, bz, gap);
}

/** Build the lane graph of a set of roads and their `roadInfo` (stride ROAD_INFO: dir, lanesForward, lanesBackward, cls, half-width in dm; a stride of 4 has no half-width, so no limit on the lanes). */
export function buildLanes(
  roads: [number, number][][],
  roadInfo: number[],
  opts: { laneWidth?: number; snap?: number } = {},
): LaneGraph {
  const snap = opts.snap ?? 2;
  const cell = Math.max(snap, 1e-6);

  // Drop roads too short to hold a vehicle; their ends must not become junctions either.
  // And roads whose baked carriageway is narrower than a car (a footpath the bake counts as a service road).
  const stride = Math.round(roadInfo.length / Math.max(1, roads.length));
  const holdsACar = (road: number) => stride < 5 || !roadInfo[road * stride + 4] || roadInfo[road * stride + 4] / 10 >= MIN_HALF_WIDTH;
  const kept: number[] = [];
  for (let road = 0; road < roads.length; road++) if (roadLength(roads[road]) >= MIN_ROAD_LENGTH && holdsACar(road)) kept.push(road);
  const ends = kept.length * 2;

  // Road ends, in endpoint order: kept road k contributes its first point at 2k and its last at 2k + 1.
  const endX = new Float64Array(ends);
  const endZ = new Float64Array(ends);
  for (let k = 0; k < kept.length; k++) {
    const points = roads[kept[k]];
    endX[2 * k] = points[0][0];
    endZ[2 * k] = points[0][1];
    endX[2 * k + 1] = points[points.length - 1][0];
    endZ[2 * k + 1] = points[points.length - 1][1];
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

  type Candidate = { lane: Lane; backward: boolean };
  const candidates: Candidate[] = [];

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
    candidates.push({
      backward: isBackward,
      lane: {
        id: candidates.length,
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
        limit: limits(points, speed),
      },
    });
  };

  for (let k = 0; k < kept.length; k++) {
    const road = kept[k];
    const at = road * stride;
    const wantForward = Math.max(1, roadInfo[at + 1] || 0);
    const wantBackward = roadInfo[at] === 0 ? Math.max(1, roadInfo[at + 2] || 0) : 0;
    const cls = roadInfo[at + 3];
    const halfWidth = stride > 4 ? (roadInfo[at + 4] || 0) / 10 : 0;
    const layout = laneLayout(halfWidth, roadInfo[at] === 1, wantForward, wantBackward, opts.laneWidth ?? LANE_WIDTH);
    const { width: laneWidth, forward: lanesForward, backward: lanesBackward } = layout;
    const dir: 0 | 1 = layout.oneWay ? 1 : (roadInfo[at] as 0 | 1);
    const source = roads[road];
    const flat = new Float32Array(source.length * 2);
    for (let i = 0; i < source.length; i++) {
      flat[2 * i] = source[i][0];
      flat[2 * i + 1] = source[i][1];
    }
    const from = endpointJunction[2 * k];
    const to = endpointJunction[2 * k + 1];

    for (let index = 0; index < lanesForward; index++) {
      const offset = laneCentreOffset(lanesForward, laneWidth, dir, index);
      add(road, index, cls, flat, false, offset, from, to);
    }
    if (dir === 0 && lanesBackward > 0) {
      const reversed = new Float32Array(flat.length);
      for (let i = 0; i < flat.length / 2; i++) {
        reversed[2 * i] = flat[2 * (flat.length / 2 - 1 - i)];
        reversed[2 * i + 1] = flat[2 * (flat.length / 2 - 1 - i) + 1];
      }
      for (let index = 0; index < lanesBackward; index++) {
        const offset = laneCentreOffset(lanesBackward, laneWidth, 0, index);
        add(road, index, cls, reversed, true, offset, to, from);
      }
    }
  }

  // A lane that starts and ends at the same junction is a tiny loop: drop it, it would be its own next lane.
  const real = candidates.filter((candidate) => candidate.lane.from !== candidate.lane.to);
  const lanes: Lane[] = [];
  const backward: boolean[] = [];
  for (const candidate of real) {
    candidate.lane.id = lanes.length;
    lanes.push(candidate.lane);
    backward.push(candidate.backward);
  }

  for (const junction of junctions) {
    junction.in.length = 0;
    junction.out.length = 0;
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

  // Trim each lane back from its junctions, so a connector has room to bend.
  for (const lane of lanes) {
    const trimAt = (junctionId: number): number => {
      const base = junctions[junctionId].roadsIn >= 2 ? JUNCTION_TRIM : MINOR_TRIM;
      return Math.min(base, lane.length * MAX_TRIM_FRACTION);
    };
    const start = trimAt(lane.from);
    const end = trimAt(lane.to);
    if (start > 1e-6 || end > 1e-6) {
      const points = slicePolyline(lane.points, lane.length, start, lane.length - end);
      lane.points = points;
      lane.lengths = cumulative(points);
      lane.length = lane.lengths.length ? lane.lengths[lane.lengths.length - 1] : 0;
      lane.limit = limits(points, lane.speed);
    }
  }

  // Every connection gets its own connector lane. A lane's next are its connectors; a connector's next is its target.
  const connectors: Lane[] = [];
  for (const lane of lanes) {
    const junction = junctions[lane.to];
    const uturn: number[] = [];
    const through: number[] = [];
    for (const id of junction.out) {
      const other = lanes[id];
      if (other.road === lane.road && backward[id] !== backward[lane.id]) uturn.push(id);
      else through.push(id);
    }
    const targets = through.length ? through : uturn;
    const ids: number[] = [];
    for (const target of targets) {
      const to = lanes[target];
      const points = connectorPoints(lane, to);
      const lengths = cumulative(points);
      const speed = Math.min(lane.speed, to.speed);
      const connector: Lane = {
        id: lanes.length + connectors.length,
        road: to.road,
        index: to.index,
        points,
        lengths,
        length: lengths.length ? lengths[lengths.length - 1] : 0,
        speed,
        cls: to.cls,
        from: lane.to,
        to: to.from,
        next: [target],
        limit: limits(points, speed),
        connector: true,
      };
      connectors.push(connector);
      ids.push(connector.id);
    }
    lane.next = ids;
  }
  for (const connector of connectors) lanes.push(connector);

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
