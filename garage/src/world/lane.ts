// Where a lane's centre lies on a carriageway (M3 S2): the drive can start in the inner or the outer lane of a way, not
// only on its centreline. Marine Drive's classic stretch is a one-way, three-lane, northbound carriageway with the sea on
// the driver's LEFT, and the traffic's own lanes are offset to the left of travel too (src/world/traffic/lanes.ts: India
// drives on the left), so a lane is a distance to the LEFT of the way's centreline:
//
//   outer  the lane by the left kerb — on the sea-side carriageway, the lane beside the promenade and the sea;
//   inner  the lane by the right-hand edge — the one beside the median.
//
// The width of a lane comes from the way: its `width` tag (kerb to kerb) split between its `lanes`, clamped the way the
// traffic clamps it (never wider than LANE_WIDTH, never narrower than MIN_LANE_WIDTH), and LANE_WIDTH when the snapshot
// doesn't say. The snapshot gives Marine Drive no width, so its lanes are LANE_WIDTH today.
//
// The bake (tools/world/spawn.ts, which places a start) and the QA start override (src/world/startQa.ts, which opens one
// of S2's candidate views) both use this one rule, so a candidate measured here is the start stage 2 bakes.

import { laneCentreOffset, laneLayout } from './traffic/lanes.ts';

/** Which lane of a one-way carriageway the car starts in: the outer one by the left (sea-side) kerb, or the inner one by
 *  the median. */
export type LaneChoice = 'outer' | 'inner';

/** One lane's width, in metres, when the way doesn't say (the traffic's own LANE_WIDTH, src/world/traffic/lanes.ts). */
export const LANE_WIDTH = 3.2;
/** Lanes are never drawn narrower than this (the traffic's MIN_LANE_WIDTH). */
export const MIN_LANE_WIDTH = 2;

/** The lanes a carriageway is driven in: its OSM `lanes` tag, at least one. */
export const laneCount = (lanes: number): number => Math.max(1, Math.floor(Number.isFinite(lanes) ? lanes : 1));

/** The width (m) of one lane of `lanes` lanes on a carriageway `width` m across (kerb to kerb; 0 or undefined when the
 *  snapshot doesn't say, which leaves LANE_WIDTH). */
export function laneWidth(lanes: number, width = 0): number {
  const count = laneCount(lanes);
  if (!(width > 0)) return LANE_WIDTH;
  return Math.max(MIN_LANE_WIDTH, Math.min(LANE_WIDTH, width / count));
}

/** Which lane of the carriageway, counting from its left kerb: 0 is the outer lane, the last one the inner. */
export function laneIndex(lanes: number, lane: LaneChoice): number {
  return lane === 'outer' ? 0 : laneCount(lanes) - 1;
}

/** How far (m) a lane's centre stands to the LEFT of a one-way carriageway's centreline: the lanes are spread evenly
 *  either side of it, the outer lane first from the left kerb. */
export function laneOffset(lanes: number, lane: LaneChoice, width = 0): number {
  const count = laneCount(lanes);
  return ((count - 1) / 2 - laneIndex(count, lane)) * laneWidth(count, width);
}

/**
 * The lane layout the traffic drives on a MEASURED carriageway (area.json's `roadInfo.halfWidth`, metres, and its lane
 * counts), and one lane's centre in it. `laneLayout` is the traffic's own function: it draws the lanes in to fit and
 * drops lanes when the baked carriageway is too narrow, so the start, the QA override and the traffic cannot disagree.
 * The lane `lane` asks for is counted from the left kerb: 0 is the outer lane, the last one the inner.
 */
export function measuredLane(
  halfWidth: number,
  oneWay: boolean,
  lanesForward: number,
  lanesBackward: number,
  lane: LaneChoice,
  fallback = LANE_WIDTH,
): { width: number; lanes: number; index: number; offset: number } {
  const layout = laneLayout(halfWidth, oneWay, lanesForward, lanesBackward, fallback);
  const lanes = Math.max(1, Math.floor(layout.forward));
  const index = lane === 'outer' ? 0 : lanes - 1;
  const dir: 0 | 1 = layout.oneWay || oneWay ? 1 : 0;
  return { width: layout.width, lanes, index, offset: laneCentreOffset(lanes, layout.width, dir, index) };
}
