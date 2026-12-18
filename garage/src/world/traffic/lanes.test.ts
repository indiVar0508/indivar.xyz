// The lane graph (M2 T1): lanes sit left of their own travel direction, junctions come from road ends within 2 m,
// connections respect one-way roads and only allow U-turns at dead ends, and curvature caps the per-point speed limit.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROAD_CLASSES, roadInfoOf, type Area } from '../format';
import { KERB_MARGIN, HALF_BUS, laneLayout } from './lanes';
import { buildLanes, LANE_WIDTH, leftOf, pointAt, type Lane, type LaneGraph } from './lanes';
import { readPackedBuffer, readPackedJson } from '../../../tools/world/packed.ts'

const RESIDENTIAL = ROAD_CLASSES.indexOf('residential');

/** The real lanes of a graph that belong to a road, forward ones first (they are built in that order). */
const lanesOf = (graph: LaneGraph, road: number): Lane[] =>
  graph.lanes.filter((lane) => lane.road === road && !lane.connector);

/** The lanes a lane's connectors lead to (the real lanes, not the connectors themselves). */
const targetsOf = (graph: LaneGraph, lane: Lane): number[] => lane.next.map((id) => graph.lanes[id].next[0]);

/** The mean of a lane's two endpoint values, for comparing synthetic offsets. */
const zs = (lane: Lane): number[] => Array.from({ length: lane.points.length / 2 }, (_, i) => lane.points[2 * i + 1]);

describe('leftOf', () => {
  it('turns a travel direction to its left', () => {
    expect(leftOf(1, 0)).toEqual([0, -1]);
    // North (0, -1) leaves the west (-1, 0) on the left, as India drives.
    expect(leftOf(0, -1)).toEqual([-1, 0]);
    expect(leftOf(0, 1)).toEqual([1, 0]);
    expect(leftOf(-1, 0)).toEqual([0, 1]);
  });
});

describe('lanes on a road', () => {
  it('puts a two-way 1+1 road’s forward lane left of centre and its backward lane right of it', () => {
    const graph = buildLanes([[[0, 0], [100, 0]]], [0, 1, 1, RESIDENTIAL]);
    expect(lanesOf(graph, 0)).toHaveLength(2);
    const [forward, backward] = lanesOf(graph, 0);
    // Each end is trimmed 2 m at this minor junction, but the lane still lies on its own side of the centreline.
    expect(forward.points[0]).toBeCloseTo(2, 5);
    expect(forward.points[1]).toBeCloseTo(-LANE_WIDTH / 2, 5);
    for (const z of zs(forward)) expect(z).toBeCloseTo(-LANE_WIDTH / 2, 5);
    expect(backward.points[0]).toBeCloseTo(98, 5);
    expect(backward.points[1]).toBeCloseTo(LANE_WIDTH / 2, 5);
    for (const z of zs(backward)) expect(z).toBeCloseTo(LANE_WIDTH / 2, 5);
  });

  it('centres a one-way road’s lanes, index 0 on the kerb side (the left)', () => {
    const graph = buildLanes([[[0, 0], [0, -100]]], [1, 2, 0, RESIDENTIAL]);
    expect(graph.lanes).toHaveLength(2);
    const [kerb, inner] = lanesOf(graph, 0);
    expect(kerb.index).toBe(0);
    expect(inner.index).toBe(1);
    for (const x of [0, 1]) expect(kerb.points[2 * x]).toBeCloseTo(-LANE_WIDTH / 2, 5);
    for (const x of [0, 1]) expect(inner.points[2 * x]).toBeCloseTo(LANE_WIDTH / 2, 5);
  });

  it('increases lane index toward the right, so index 0 is the furthest left', () => {
    const graph = buildLanes([[[0, 0], [100, 0]]], [0, 2, 2, RESIDENTIAL]);
    const forward = lanesOf(graph, 0).slice(0, 2);
    expect(forward[0].index).toBe(0);
    expect(forward[1].index).toBe(1);
    // Right of a westbound... eastbound road is +z; index 1 is closer to the centreline.
    expect(forward[0].points[1]).toBeCloseTo(-1.5 * LANE_WIDTH, 5);
    expect(forward[1].points[1]).toBeCloseTo(-0.5 * LANE_WIDTH, 5);
    expect(forward[0].points[1]).toBeLessThan(forward[1].points[1]);
  });

  it('records cumulative arc length and per-point curvature limits', () => {
    const graph = buildLanes([[[0, 0], [30, 0], [60, 0]]], [1, 1, 0, RESIDENTIAL]);
    const [lane] = lanesOf(graph, 0);
    // The road's two ends are minor junctions, so the lane is trimmed 2 m at each end.
    expect(Array.from(lane.lengths)).toEqual([0, 28, 56]);
    expect(lane.length).toBe(56);
    expect(lane.limit[0]).toBeCloseTo(lane.speed, 5);
    expect(lane.limit[2]).toBeCloseTo(lane.speed, 5);
  });

  it('slows for a 90° bend of radius 10 m to about 5 m/s at the bend, but not at the ends', () => {
    const radius = 10;
    const segments = 12;
    const points: [number, number][] = [[0, 0], [40, 0]];
    for (let k = 1; k <= segments; k++) {
      const t = (k * Math.PI) / 2 / segments;
      points.push([40 + radius * Math.sin(t), radius - radius * Math.cos(t)]);
    }
    points.push([50, 60]);
    const graph = buildLanes([points], [1, 1, 0, RESIDENTIAL]);
    const [lane] = lanesOf(graph, 0);
    const interior = Array.from(lane.limit).slice(1, -1);
    const lowest = Math.min(...interior);
    expect(lowest).toBeLessThan(5.2);
    expect(lowest).toBeGreaterThan(3);
    expect(lane.limit[0]).toBeCloseTo(lane.speed, 5);
    expect(lane.limit[lane.limit.length - 1]).toBeCloseTo(lane.speed, 5);
  });

  it('sets desired speed by class', () => {
    const kmh: Record<string, number> = {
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
    for (const name of ROAD_CLASSES) {
      const cls = ROAD_CLASSES.indexOf(name);
      const graph = buildLanes([[[0, 0], [100, 0]]], [1, 1, 0, cls]);
      expect(lanesOf(graph, 0)[0].speed, name).toBeCloseTo(kmh[name] / 3.6, 6);
    }
  });
});

describe('junctions', () => {
  const twoWay = (from: [number, number], to: [number, number]): [number, number][] => [from, to];

  it('joins road ends closer than 2 m into one junction, at their average', () => {
    const graph = buildLanes([twoWay([0, 0], [100, 0]), twoWay([101.5, 0], [200, 0])], [0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL]);
    const a = lanesOf(graph, 0)[0];
    const b = lanesOf(graph, 1)[0];
    expect(a.to).toBe(b.from);
    const junction = graph.junctions[a.to];
    expect(junction.x).toBeCloseTo(100.75, 5);
    expect(junction.z).toBeCloseTo(0, 5);
    expect(junction.in).toContain(a.id);
    expect(junction.out).toContain(b.id);
  });

  it('keeps road ends 3 m apart as separate junctions', () => {
    const graph = buildLanes([twoWay([0, 0], [100, 0]), twoWay([103, 0], [200, 0])], [0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL]);
    const a = lanesOf(graph, 0)[0];
    const b = lanesOf(graph, 1)[0];
    expect(a.to).not.toBe(b.from);
  });

  it('does not U-turn at a junction when another road leaves it', () => {
    const graph = buildLanes(
      [twoWay([0, 0], [100, 0]), twoWay([100, 0], [100, 100])],
      [0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL],
    );
    const [aForward, aBackward] = lanesOf(graph, 0);
    const [bForward] = lanesOf(graph, 1);
    expect(aForward.to).toBe(aBackward.from);
    expect(targetsOf(graph, aForward)).toContain(bForward.id);
    expect(targetsOf(graph, aForward)).not.toContain(aBackward.id);
    const junction = graph.junctions[aForward.to];
    expect(junction.roadsIn).toBe(2);
  });

  it('allows a U-turn only at a dead end', () => {
    const graph = buildLanes([twoWay([0, 0], [100, 0])], [0, 1, 1, RESIDENTIAL]);
    const [forward, backward] = lanesOf(graph, 0);
    expect(targetsOf(graph, forward)).toEqual([backward.id]);
    expect(targetsOf(graph, backward)).toEqual([forward.id]);
  });

  it('never connects into a one-way road against its direction', () => {
    const graph = buildLanes(
      [twoWay([0, 0], [100, 0]), twoWay([200, 0], [100, 0])],
      [0, 1, 1, RESIDENTIAL, 1, 1, 0, RESIDENTIAL],
    );
    const oneWay = lanesOf(graph, 1);
    expect(oneWay).toHaveLength(1); // a one-way road has no backward lane
    const oneWayIds = new Set(oneWay.map((lane) => lane.id));
    for (const lane of graph.lanes) for (const target of targetsOf(graph, lane)) expect(oneWayIds.has(target)).toBe(false);
  });

  it('has no U-turn among the lanes a one-way road offers', () => {
    // A one-way road ending at a junction with another one-way road: the outgoing lane is the other road's.
    const graph = buildLanes(
      [twoWay([0, 0], [100, 0]), twoWay([100, 0], [200, 0])],
      [1, 1, 0, RESIDENTIAL, 1, 1, 0, RESIDENTIAL],
    );
    const [first] = lanesOf(graph, 0);
    const [second] = lanesOf(graph, 1);
    expect(targetsOf(graph, first)).toEqual([second.id]);
    // The second road ends at a dead end, so it has no lane to offer and no U-turn either.
    expect(second.next).toEqual([]);
  });
});

describe('pointAt', () => {
  it('gives the forward() heading, so a lane heading east has yaw -π/2', () => {
    const graph = buildLanes([[[0, 0], [100, 0]]], [0, 1, 1, RESIDENTIAL]);
    const [forward] = lanesOf(graph, 0);
    const point = pointAt(forward, 25);
    // The lane starts 2 m in from its road's minor junction.
    expect(point.x).toBeCloseTo(27, 5);
    expect(point.z).toBeCloseTo(-LANE_WIDTH / 2, 5);
    expect(point.yaw).toBeCloseTo(-Math.PI / 2, 5);
  });

  it('clamps s to the lane', () => {
    const graph = buildLanes([[[0, 0], [100, 0]]], [1, 1, 0, RESIDENTIAL]);
    const [lane] = lanesOf(graph, 0);
    const start = pointAt(lane, -20);
    expect(start.x).toBeCloseTo(2, 5);
    const end = pointAt(lane, 500);
    expect(end.x).toBeCloseTo(98, 5);
  });
});

describe('connectors', () => {
  it('puts a connector between every connection, tangent to both lanes and continuous', () => {
    const graph = buildLanes(
      [[[0, 0], [100, 0]], [[100, 0], [100, 100]]],
      [0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL],
    );
    let connections = 0;
    for (const lane of graph.lanes) {
      expect(lane.next).not.toContain(lane.id);
      if (lane.connector) continue; // a connector's next is its one real target lane
      for (const id of lane.next) {
        connections++;
        const connector = graph.lanes[id];
        expect(connector.connector, `connector ${id}`).toBe(true);
        expect(connector.next).toHaveLength(1);
        // The connector starts at the lane's end and finishes at its target's start.
        const from = pointAt(lane, lane.length);
        const start = pointAt(connector, 0);
        expect(Math.hypot(start.x - from.x, start.z - from.z)).toBeLessThan(1e-4);
        const target = graph.lanes[connector.next[0]];
        const end = pointAt(connector, connector.length);
        const targetStart = pointAt(target, 0);
        expect(Math.hypot(end.x - targetStart.x, end.z - targetStart.z)).toBeLessThan(1e-4);
        // Tangent at both ends: the boundary poses do not spin the connector round.
        const before = pointAt(lane, lane.length);
        const after = pointAt(connector, 0);
        const startTurn = Math.atan2(Math.sin(after.yaw - before.yaw), Math.cos(after.yaw - before.yaw));
        expect(Math.abs(startTurn)).toBeLessThan((20 * Math.PI) / 180);
        const endBefore = pointAt(connector, connector.length);
        const endAfter = pointAt(target, 0);
        const endTurn = Math.atan2(Math.sin(endAfter.yaw - endBefore.yaw), Math.cos(endAfter.yaw - endBefore.yaw));
        expect(Math.abs(endTurn)).toBeLessThan((20 * Math.PI) / 180);
      }
    }
    expect(connections).toBeGreaterThan(0);
  });
});

describe('the miter clamp', () => {
  it('clamps a sharp vertex to twice the offset from the centreline', () => {
    // A nearly 180° turn at (100, 0): the miter would be enormous without the clamp.
    const graph = buildLanes([[[0, 0], [100, 0], [100.1, 0.2]]], [0, 1, 1, RESIDENTIAL]);
    const [forward] = lanesOf(graph, 0);
    // The middle point is the sharp vertex.
    const x = forward.points[2];
    const z = forward.points[3];
    const distance = Math.hypot(x - 100, z);
    expect(distance).toBeLessThanOrEqual(2 * (LANE_WIDTH / 2) + 1e-4);
    expect(distance).toBeGreaterThan(LANE_WIDTH / 2);
  });
});

describe('the real area', () => {
  const area: Area = readPackedJson(resolve(import.meta.dirname, '../../../public/world/mumbai/area.json'));
  const graph = buildLanes(area.roads, area.roadInfo);

  it('gives every road of at least 3 m and a carriageway a car fits at least one lane, and drops the others', () => {
    const length = (road: [number, number][]): number => {
      let total = 0;
      for (let i = 1; i < road.length; i++) total += Math.hypot(road[i][0] - road[i - 1][0], road[i][1] - road[i - 1][1]);
      return total;
    };
    const kept = area.roads.filter((road, r) => length(road) >= 3 && !(roadInfoOf(area, r).halfWidth > 0 && roadInfoOf(area, r).halfWidth < 10)).length;
    const roads = new Set(graph.lanes.map((lane) => lane.road));
    expect(roads.size).toBe(kept);
    expect(kept).toBeLessThan(area.roads.length);
    console.log(
      `area.json: ${area.roads.length} roads (${area.roads.length - kept} shorter than 3 m), ${graph.lanes.length} lanes, ${graph.junctions.length} junctions`,
    );
  });

  it('puts every lane of a two-way road to the left of its travel direction', () => {
    let checked = 0;
    for (const lane of graph.lanes) {
      if (lane.connector) continue;
      if (roadInfoOf(area, lane.road).dir !== 0) continue;
      // An alley too narrow for a lane each way has one, along its middle.
      if (graph.lanes.filter((other) => other.road === lane.road && !other.connector).length < 2) continue;
      const road = area.roads[lane.road];
      const middle = pointAt(lane, lane.length / 2);
      // The nearest centreline point and the direction of the segment it lies on.
      let best = { x: road[0][0], z: road[0][1], dx: 1, dz: 0, d2: Infinity };
      for (let i = 0; i + 1 < road.length; i++) {
        const [x0, z0] = road[i];
        const [x1, z1] = road[i + 1];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const l2 = dx * dx + dz * dz;
        const t = l2 ? Math.max(0, Math.min(1, ((middle.x - x0) * dx + (middle.z - z0) * dz) / l2)) : 0;
        const x = x0 + dx * t;
        const z = z0 + dz * t;
        const d2 = (middle.x - x) ** 2 + (middle.z - z) ** 2;
        if (d2 < best.d2) best = { x, z, dx, dz, d2 };
      }
      // The lane's own travel direction, which for a backward lane is the reverse of the road's point order.
      const [fdx, fdz] = [-Math.sin(middle.yaw), -Math.cos(middle.yaw)];
      const [lx, lz] = leftOf(fdx, fdz);
      const side = (middle.x - best.x) * lx + (middle.z - best.z) * lz;
      expect(side, `lane ${lane.id} of road ${lane.road} is right of its travel direction`).toBeGreaterThan(0.05);
      checked++;
    }
    expect(checked).toBeGreaterThan(1000);
  });
});

describe('lanes drawn in to the carriageway', () => {
  it('leaves a road with no measured carriageway at the full width', () => {
    expect(laneLayout(0, true, 3, 0)).toEqual({ width: 3.2, forward: 3, backward: 0 });
  });

  it('keeps the outer lane of a 3-lane one-way road a bus width and a margin inside the kerb', () => {
    const { width, forward } = laneLayout(4, true, 3, 0);
    expect(forward).toBe(3);
    expect(width).toBeLessThan(3.2);
    expect(width + HALF_BUS + KERB_MARGIN).toBeLessThanOrEqual(4 + 1e-9);
  });

  it('drops lanes that cannot fit, outside in, down to one each way', () => {
    expect(laneLayout(4, false, 3, 3).forward).toBeLessThan(3);
    expect(laneLayout(4, false, 3, 3).forward).toBeGreaterThanOrEqual(1);
    const wide = laneLayout(20, true, 2, 0);
    expect(wide).toEqual({ width: 3.2, forward: 2, backward: 0 });
  });

  it('makes an alley with no room for two lanes one lane, forward', () => {
    expect(laneLayout(1.5, false, 1, 1)).toMatchObject({ forward: 1, backward: 0, oneWay: true });
  });

  it('puts the lane lines of a built road inside the kerb, and drops a road a car does not fit', () => {
    const info = [1, 3, 0, 1, 40, 1, 1, 0, 1, 8];
    const graph = buildLanes([[[0, 0], [100, 0]], [[0, 50], [100, 50]]], info);
    const wide = graph.lanes.filter((lane) => lane.road === 0 && !lane.connector);
    expect(wide).toHaveLength(3);
    const outer = Math.max(...wide.map((lane) => Math.abs(pointAt(lane, lane.length / 2).z)));
    expect(outer + HALF_BUS + KERB_MARGIN).toBeLessThanOrEqual(4 + 1e-6);
    expect(graph.lanes.filter((lane) => lane.road === 1)).toHaveLength(0);
  });
});
