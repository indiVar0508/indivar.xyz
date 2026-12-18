// The QA-only start override (M3 S2, stage 1): `?qa&start=<id>` opens the drive at one of S2's candidate opening views
// instead of the bake's start. It is applied to area.json as it arrives and before anything that depends on the start is
// decided — Area's near and ready sets, which are worked out from `area.spawn` and its heading (Area.tsx, and
// startView.ts's openingTiles for the start camera), the car's own pose (Car.tsx's `spawn`), and the traffic, which the
// worker seeds around the car's first position — so a candidate loads exactly as a real start would, with its own opening
// view fully loaded at the reveal.
//
// The spots are on Marine Drive's sea-side carriageway, northbound, on its classic stretch (the sea face from Nariman
// Point to Girgaum Chowpatty). The bake writes that stretch's seaward kerb line (area.json's `seaface.kerb`), so a
// candidate is placed by a station along that kerb — metres from its SOUTHERN end, found from the line's own coordinates
// (the larger z), never from the default start, so baking a different start cannot reverse the stations — and a lane,
// without needing the OSM snapshot in the browser: the road nearest the kerb there whose left side is the sea is the
// sea-side carriageway, and the lane's offset comes from traffic's measured layout (lane.ts's `measuredLane`), the same
// the bake and the traffic use. Each candidate also carries the way and the distance along it that the same spot has in
// the snapshot, which is what stage 2 bakes; the bake's tests check the two describe the same point.
//
// Nothing here runs without `?qa` and a `start` the table names: production opens the bake's start, and stage 1 changes no
// default.

import { QA } from '../qa';
import type { Area } from './format';
import { roadInfoOf } from './format';
import { measuredLane, type LaneChoice } from './lane';

/** The sea-side carriageway's centreline runs this far from the sea face's kerb (the promenade is 8 m, the lane half-width
 *  about 4 m); the inland carriageway is a promenade and a carriageway farther, and the kerb is on its right. */
const ROAD_REACH = 30; // m

/** A candidate, as S2 measures it. */
export type StartCandidate = {
  id: string;
  /** Metres along the sea face's kerb from its southern (Nariman Point) end: how the browser places it. */
  kerb: number;
  /** Which lane of the carriageway; null for the centreline (today's start). */
  lane: LaneChoice | null;
  /** The OSM way it stands on, and metres along that way from its first node: the same spot for stage 2's bake. */
  way: number;
  along: number;
  /** What the spot is, for the report. */
  note: string;
};

/**
 * S2's candidates, all northbound on the sea-side carriageway's classic stretch (the sea face from Nariman Point to
 * Girgaum Chowpatty), at Golden hour. (a) is today's start, on the centreline; (b) to (d) are three more places along the
 * stretch, each in the inner and the outer lane; (e) stands where the bay's curve turns ahead towards Malabar Hill. The
 * stations are metres along the sea face's kerb from its southern end.
 */
export const STARTS: readonly StartCandidate[] = [
  { id: 'a-today', kerb: 38.06, lane: null, way: 22846055, along: 25, note: "today's start: 25 m along way 22846055, on the centreline" },
  { id: 'b-outer', kerb: 300.65, lane: 'outer', way: 1422597186, along: 16, note: 'the southern arc, a little past Nariman Point, in the sea-side lane' },
  { id: 'b-inner', kerb: 300.65, lane: 'inner', way: 1422597186, along: 16, note: 'the southern arc, a little past Nariman Point, in the median-side lane' },
  { id: 'c-outer', kerb: 699.57, lane: 'outer', way: 1136639105, along: 201, note: 'the middle of the bay, the sea broad on the left, in the sea-side lane' },
  { id: 'c-inner', kerb: 699.57, lane: 'inner', way: 1136639105, along: 201, note: 'the middle of the bay, in the median-side lane' },
  { id: 'd-outer', kerb: 1148.91, lane: 'outer', way: 1444852906, along: 224, note: 'where the bay starts to bend, in the sea-side lane' },
  { id: 'd-inner', kerb: 1148.91, lane: 'inner', way: 1444852906, along: 224, note: 'where the bay starts to bend, in the median-side lane' },
  { id: 'e-outer', kerb: 1428.25, lane: 'outer', way: 1444852906, along: 504, note: "the bay's curve ahead, towards Malabar Hill, in the sea-side lane" },
  { id: 'e-inner', kerb: 1428.25, lane: 'inner', way: 1444852906, along: 504, note: "the bay's curve ahead, towards Malabar Hill, in the median-side lane" },
];

/** The candidate `id` names, or null. */
export function startById(id: string): StartCandidate | null {
  return STARTS.find((candidate) => candidate.id === id) ?? null;
}

/** Where a QA start is asked for: the page's own address by default, or an explicit one in a test. */
export type StartAddress = { qa?: boolean; search?: string };

export function addressOf(ask: StartAddress = {}): { qa: boolean; search: string } {
  return { qa: ask.qa ?? QA, search: ask.search ?? (typeof location === 'undefined' ? '' : location.search) };
}

/** The start the page asks for (`?start=<id>`), or null when it asks for none. `?start=` without `?qa` is ignored. */
export function startAsked(ask: StartAddress = {}): string | null {
  const { qa, search } = addressOf(ask);
  if (!qa) return null;
  return new URLSearchParams(search).get('start');
}

export type StartPose = { position: [number, number, number]; heading: number };

/** Where a point `s` metres along a polyline is, and the direction it runs there. */
function alongLine(line: readonly [number, number][], s: number): { point: [number, number]; dir: [number, number]; total: number } {
  const lengths = [0];
  for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  const total = lengths[lengths.length - 1] ?? 0;
  const want = Math.max(0, Math.min(total, s));
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const length = lengths[i]! - lengths[i - 1]!;
    if (want <= lengths[i]! || i === line.length - 1) {
      const t = length > 1e-9 ? (want - lengths[i - 1]!) / length : 0;
      const [dx, dz] = length > 1e-9 ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [0, -1];
      return { point: [a[0] + dx * length * t, a[1] + dz * length * t], dir: [dx, dz], total };
    }
  }
  const [x, z] = line[line.length - 1]!;
  return { point: [x, z], dir: [0, -1], total };
}

/** The kerb's points from its southern end north. The southern end is the larger z (z runs south), so the stations do
 *  not move when the default start is rebaked somewhere else along the kerb. */
function southToNorth(kerb: readonly [number, number][]): [number, number][] {
  const first = kerb[0]!;
  const last = kerb[kerb.length - 1]!;
  return first[1] >= last[1] ? [...kerb] : [...kerb].reverse();
}

/** The sea-side carriageway's road nearest a point: one-way, with the point on its LEFT (the sea side of the road). */
function roadByKerbside(area: Pick<Area, 'roads' | 'roadInfo'>, point: [number, number]): { road: number; along: number; dir: [number, number] } | null {
  let best: { road: number; along: number; dir: [number, number]; d: number } | null = null;
  area.roads.forEach((road, index) => {
    const info = roadInfoOf(area, index);
    if (info.dir !== 1 || info.lanesBackward > 0) return;
    let walked = 0;
    for (let i = 1; i < road.length; i++) {
      const [a, b] = [road[i - 1]!, road[i]!];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 1e-9) continue;
      const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / length));
      const [qx, qz] = [a[0] + dx * length * t, a[1] + dz * length * t];
      const d = Math.hypot(point[0] - qx, point[1] - qz);
      // The left of the direction of travel is (dz, -dx): the kerb must stand on the road's sea side, not the median's.
      const lateral = (point[0] - qx) * dz + (point[1] - qz) * -dx;
      if (d <= ROAD_REACH && lateral >= 0.5 * d && (!best || d < best.d)) best = { road: index, along: walked + length * t, dir: [dx, dz], d };
      walked += length;
    }
  });
  return best;
}

/**
 * A candidate's pose from the baked area: the lane's centre beside the sea-side carriageway at its station on the kerb,
 * facing the way the road runs there. A centreline candidate (today's start) stands on the centreline. Null if the area
 * has no road there.
 */
export function poseOf(area: Pick<Area, 'roads' | 'roadInfo' | 'seaface' | 'spawn'>, candidate: StartCandidate): StartPose | null {
  const kerb = southToNorth(area.seaface.kerb);
  const { point } = alongLine(kerb, candidate.kerb);
  const road = roadByKerbside(area, point);
  if (!road) return null;
  const lane = alongLine(area.roads[road.road]!, road.along);
  const info = roadInfoOf(area, road.road);
  // To the left of travel (the sea side), from traffic's measured lane layout. The centreline candidates (today's start)
  // stand on the centreline, placed by their kerb station like every other candidate so they no longer follow the default.
  const offset = candidate.lane
    ? measuredLane(info.halfWidth / 10, info.dir === 1, info.lanesForward, info.lanesBackward, candidate.lane).offset
    : 0;
  const [dx, dz] = lane.dir;
  return {
    position: [lane.point[0] + dz * offset, area.spawn.position[1], lane.point[1] - dx * offset],
    heading: Math.atan2(-dx, -dz),
  };
}

/**
 * The area with its spawn moved to the start the page asks for, or the area untouched when it asks for none. Thrown for a
 * `?start=` that names no candidate: a QA page with a bad address should say so rather than quietly open today's start.
 */
export function started(area: Area, ask: StartAddress = {}): Area {
  const { qa, search } = addressOf(ask);
  const id = startAsked({ qa, search });
  if (!id) return area;
  let candidate = startById(id);
  if (!candidate) throw new Error(`?start=${id} is not one of S2's starts (${STARTS.map(({ id }) => id).join(', ')})`);
  // A fine-tuning address (`?qa&start=c-outer&at=204`) moves the candidate along its way by the difference from the
  // distance it was measured at. The kerb station moves with it, as the two metres are metres along the same road.
  const rawAt = new URLSearchParams(search).get('at');
  const at = rawAt === null ? NaN : Number(rawAt);
  if (Number.isFinite(at)) candidate = { ...candidate, kerb: candidate.kerb + (at - candidate.along), along: at };
  const pose = poseOf(area, candidate);
  if (!pose) throw new Error(`?start=${id} has no sea-side carriageway ${candidate.kerb} m along the sea face's kerb`);
  if (qa && typeof window !== 'undefined') Object.assign(window, { garageStart: { ...candidate, ...pose } });
  return { ...area, spawn: { position: pose.position, heading: pose.heading } };
}
