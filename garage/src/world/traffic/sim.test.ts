// The traffic simulation (M2 T1): IDM following, lane routes over junctions, give-way with a 4 s timeout, the player
// as an obstacle, and a seeded population that spawns out of view and despawns far away.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { forward, ROAD_CLASSES, type Area } from '../format';
import { buildLanes, pointAt, type Lane, type LaneGraph } from './lanes';
import { createTraffic, type Player, type Traffic, type Vehicle } from './sim';
import { readPackedBuffer, readPackedJson } from '../../../tools/world/packed.ts'

const RESIDENTIAL = ROAD_CLASSES.indexOf('residential');
const CALM: Player = { x: -50, z: 80, heading: 0, speed: 0 };
/** A spawn observer west of a lane that runs east from x = 0. */
const SPAWN_WEST: Player = { x: -200, z: 0, heading: 0, speed: 0 };

const lanesOf = (graph: LaneGraph, road: number): Lane[] => graph.lanes.filter((lane) => lane.road === road);

/** Put a spawned vehicle on a lane at s, as if it had driven there; no speed factor is changed. */
function place(vehicle: Vehicle, lane: Lane, s: number, speed = 0): void {
  vehicle.lane = lane.id;
  vehicle.s = s;
  vehicle.speed = speed;
  const point = pointAt(lane, s);
  vehicle.x = point.x;
  vehicle.z = point.z;
  vehicle.yaw = point.yaw;
}

const byId = (traffic: Traffic, id: number): Vehicle | undefined => traffic.vehicles.find((vehicle) => vehicle.id === id);

const distance = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

/** A straight one-way residential lane, 800 m east from (0, 0). */
function straight(): LaneGraph {
  return buildLanes([[[0, 0], [800, 0]]], [1, 1, 0, RESIDENTIAL]);
}

function spawn(graph: LaneGraph, at: Player, count: number, seed = 1): Traffic {
  const traffic = createTraffic(graph, { seed, target: count });
  traffic.step(1 / 30, at);
  expect(traffic.vehicles.length).toBe(count);
  return traffic;
}

describe('car following (IDM)', () => {
  it('stops at least 2 m behind a stopped vehicle and never overlaps it', () => {
    const graph = straight();
    const lane = graph.lanes[0];
    const traffic = spawn(graph, SPAWN_WEST, 2, 3);
    const [leader, follower] = traffic.vehicles;
    place(leader, lane, 500);
    place(follower, lane, 400, 6);
    let closest = Infinity;
    let braked = false;
    for (let i = 0; i < 30 * 30; i++) {
      leader.s = 500;
      leader.speed = 0;
      traffic.step(1 / 30, CALM);
      if (byId(traffic, leader.id) === undefined || byId(traffic, follower.id) === undefined) break;
      const gap = leader.s - follower.s - (leader.length + follower.length) / 2;
      closest = Math.min(closest, gap);
      if (follower.braking) braked = true;
    }
    const finalGap = leader.s - follower.s - (leader.length + follower.length) / 2;
    expect(closest).toBeGreaterThanOrEqual(0);
    expect(finalGap).toBeGreaterThanOrEqual(2);
    expect(braked).toBe(true);
  });

  it('a free vehicle reaches 95% of the slowest speed it could desire', () => {
    const graph = straight();
    const lane = graph.lanes[0];
    const traffic = spawn(graph, SPAWN_WEST, 1, 5);
    const [vehicle] = traffic.vehicles;
    place(vehicle, lane, 0);
    let previous = 0;
    for (let i = 0; i < 30 * 60; i++) {
      traffic.step(1 / 30, CALM);
      previous = vehicle.speed;
    }
    // The personal factor is 0.85 to 1.1, so v0 is at least 0.85 of the lane speed.
    expect(previous).toBeGreaterThanOrEqual(0.95 * 0.85 * lane.speed);
    expect(previous).toBeLessThanOrEqual(1.1 * lane.speed + 0.01);
  });

  it('holds for a leader on the next lane, across a connector', () => {
    const graph = buildLanes(
      [[[0, 0], [100, 0]], [[100, 0], [200, 0]]],
      [1, 1, 0, RESIDENTIAL, 1, 1, 0, RESIDENTIAL],
    );
    const first = lanesOf(graph, 0)[0];
    const second = lanesOf(graph, 1)[0];
    const connector = graph.lanes[first.next[0]];
    const far: Player = { x: 1e6, z: 1e6, heading: 0, speed: 0 };
    const traffic = createTraffic(graph, { seed: 17, target: 2, spawnMin: 0, spawnMax: 1e9, clearOfView: 0, despawn: 1e9 });
    traffic.step(1 / 30, far);
    const [follower, leader] = traffic.vehicles;
    place(follower, first, 60, 8);
    place(leader, second, 10);
    let minGap = Infinity;
    for (let step = 0; step < 20 * 30; step++) {
      place(leader, second, 10);
      leader.speed = 0;
      traffic.step(1 / 30, far);
      if (byId(traffic, follower.id) === undefined) break;
      const gap =
        follower.lane === first.id
          ? first.length - follower.s + connector.length + leader.s - (follower.length + leader.length) / 2
          : follower.lane === connector.id
            ? connector.length - follower.s + leader.s - (follower.length + leader.length) / 2
            : leader.s - follower.s - (follower.length + leader.length) / 2;
      minGap = Math.min(minGap, gap);
    }
    expect(minGap).toBeGreaterThanOrEqual(0);
    expect(follower.speed).toBeLessThan(1);
  });

  it('brakes into a sharp turn instead of crawling the last 30 m to it (TR1fix)', () => {
    // Two straight one-way roads meeting at about 104°: the connector between them is a 2-3 m hairpin, whose curvature
    // limit is under half a metre a second. The vehicle must brake into that limit, not adopt it 30 m early: with the
    // old fixed lookahead a car crawled the whole approach at the bend's own speed, and the queue behind it looked
    // like gridlock in the soak.
    const turn = (104 * Math.PI) / 180;
    const graph = buildLanes(
      [
        [[0, 0], [200, 0]],
        [[200, 0], [200 + 200 * Math.cos(turn), 200 * Math.sin(turn)]],
      ],
      [1, 1, 0, RESIDENTIAL, 1, 1, 0, RESIDENTIAL],
    );
    const first = lanesOf(graph, 0)[0];
    const connector = graph.lanes[first.next[0]];
    expect(connector.connector).toBe(true);
    expect(Math.min(...connector.limit)).toBeLessThan(1.5);
    const far: Player = { x: 1e6, z: 1e6, heading: 0, speed: 0 };
    const traffic = createTraffic(graph, { seed: 23, target: 1, spawnMin: 0, spawnMax: 1e9, clearOfView: 0, despawn: 1e9 });
    traffic.step(1 / 30, far);
    const vehicle = traffic.vehicles[0]!;
    place(vehicle, first, 0, 12);
    // Its speed with 20 m still to run to the turn's mouth.
    let atTwenty = 0;
    let entrySpeed = 0;
    let fastestInTurn = 0;
    for (let i = 0; i < 40 * 30; i++) {
      traffic.step(1 / 30, far);
      if (byId(traffic, vehicle.id) === undefined) break;
      const before = first.length - vehicle.s;
      if (vehicle.lane === first.id && before >= 20) atTwenty = vehicle.speed;
      if (vehicle.lane !== first.id) {
        if (entrySpeed === 0) entrySpeed = vehicle.speed;
        fastestInTurn = Math.max(fastestInTurn, vehicle.speed);
      }
      if (vehicle.lane !== first.id && fastestInTurn > 0.1 && vehicle.lane !== connector.id) break;
    }
    // Twenty metres out it is still driving, braking into the turn over a braking distance; in the turn it is at the
    // turn's own pace (it enters at the plan's allowance and sheds the rest inside the 3 m bend).
    expect(atTwenty).toBeGreaterThan(4);
    // It meets the turn's own pace at the mouth (a little over, as IDM sheds speed, not exactly on the limit).
    expect(entrySpeed).toBeLessThan(connector.limit[0]! + 0.5);
    expect(entrySpeed).toBeGreaterThan(2);
  });

  it('slows below 5.2 m/s through a 90° bend of radius 10 m', () => {
    const radius = 10;
    const segments = 12;
    const points: [number, number][] = [[0, 0], [40, 0]];
    for (let k = 1; k <= segments; k++) {
      const t = (k * Math.PI) / 2 / segments;
      points.push([40 + radius * Math.sin(t), radius - radius * Math.cos(t)]);
    }
    points.push([50, 60]);
    const graph = buildLanes([points], [1, 1, 0, RESIDENTIAL]);
    const lane = graph.lanes[0];
    const traffic = createTraffic(graph, { seed: 11, target: 1 });
    traffic.step(1 / 30, { x: -300, z: 0, heading: 0, speed: 0 });
    expect(traffic.vehicles.length).toBe(1);
    const vehicle = traffic.vehicles[0];
    place(vehicle, lane, 0);
    let atBend = 0;
    let fastestAtBend = 0;
    for (let i = 0; i < 60 * 30; i++) {
      traffic.step(1 / 60, CALM);
      if (byId(traffic, vehicle.id) === undefined) break;
      if (vehicle.s > 41 && vehicle.s < 55) {
        atBend++;
        fastestAtBend = Math.max(fastestAtBend, vehicle.speed);
      }
    }
    expect(atBend).toBeGreaterThan(10);
    expect(fastestAtBend).toBeLessThan(5.2);
  });
});

describe('the player as an obstacle', () => {
  it('stops a vehicle behind the player instead of driving through', () => {
    const graph = straight();
    const lane = graph.lanes[0];
    const traffic = spawn(graph, SPAWN_WEST, 1, 9);
    const [vehicle] = traffic.vehicles;
    place(vehicle, lane, 100);
    const player: Player = { x: 120, z: pointAt(lane, 120).z, heading: -Math.PI / 2, speed: 0 };
    for (let i = 0; i < 30 * 20; i++) traffic.step(1 / 30, player);
    expect(vehicle.x).toBeLessThan(player.x);
    expect(vehicle.speed).toBeLessThan(1);
  });
});

describe('junctions', () => {
  const JUNCTION_VIEW: Player = { x: 100, z: -300, heading: 0, speed: 0 };
  // A T: a west arm, a north arm and a south arm all meet at (100, 0); every turn but the east one is a 90° turn.
  const roads: [number, number][][] = [
    [[0, 0], [100, 0]],
    [[100, -100], [100, 0]],
    [[100, 0], [100, 100]],
  ];
  const graph = buildLanes(roads, [0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL]);
  const west = lanesOf(graph, 0)[0]; // eastbound, into the junction
  const north = lanesOf(graph, 1)[0]; // southbound, into the junction
  const south = lanesOf(graph, 2)[1]; // northbound, into the junction
  const junction = graph.junctions[west.to];

  it('has three incoming roads', () => {
    expect(junction.roadsIn).toBe(3);
  });

  it('lets the first through, makes the second wait, and lets a vehicle that has waited 4 s go', () => {
    const traffic = spawn(graph, { x: 100, z: -300, heading: 0, speed: 0 }, 3, 21);
    const [first, second, third] = traffic.vehicles;
    // The first is close enough to clear inside the second's wait; the second starts far enough back that its
    // 4 s does not run out before the first clears; the third waits from the first step and times out.
    place(first, west, 85);
    place(second, north, 60);
    place(third, south, 90);

    const firstLane = first.lane;
    const secondLane = second.lane;
    const thirdLane = third.lane;
    let firstCrossed = false;
    let firstSpeed = Infinity;
    let firstClearedAt = Infinity;
    let slowestInTurn = Infinity;
    let secondCrossedAt = Infinity;
    let thirdCrossedAt = Infinity;
    let secondLeftEarly = false;
    let thirdWaitStart = Infinity;
    let thirdTimeoutAt = Infinity;

    for (let step = 0; step < 40 * 30; step++) {
      traffic.step(1 / 30, JUNCTION_VIEW);
      const time = (step + 1) / 30;
      if (third.waiting > 0 && thirdWaitStart === Infinity) thirdWaitStart = time;
      if (third.waiting >= 4 && thirdTimeoutAt === Infinity) thirdTimeoutAt = time;
      if (!firstCrossed && first.lane !== firstLane) {
        firstCrossed = true;
        firstSpeed = first.speed;
      }
      if (firstCrossed && graph.lanes[first.lane]!.connector) slowestInTurn = Math.min(slowestInTurn, first.speed);
      if (firstCrossed && firstClearedAt === Infinity) {
        if (byId(traffic, first.id) === undefined || first.s >= 8) firstClearedAt = time;
      }
      if (firstClearedAt === Infinity && second.lane !== secondLane) secondLeftEarly = true;
      if (thirdCrossedAt === Infinity && third.lane !== thirdLane) thirdCrossedAt = time;
      if (secondCrossedAt === Infinity && second.lane !== secondLane) secondCrossedAt = time;
    }

    expect(firstCrossed).toBe(true);
    // Every turn out of this junction is 90°, so the first takes the turn at curvature's pace, not the lane's 6.9 m/s:
    // it carries the plan's allowance into the mouth and is under 3.6 m/s in the turn itself.
    expect(firstSpeed).toBeLessThan(4.2);
    expect(slowestInTurn).toBeLessThan(3.6);
    expect(firstClearedAt).toBeLessThan(Infinity);
    expect(secondLeftEarly).toBe(false);
    expect(secondCrossedAt).toBeGreaterThan(firstClearedAt);
    // The third really waits: it starts waiting at once, reaches the 4 s timeout, and only then crosses.
    expect(thirdWaitStart).toBeLessThan(0.5);
    expect(thirdTimeoutAt).toBeLessThan(firstClearedAt);
    expect(thirdCrossedAt).toBeGreaterThan(thirdWaitStart + 3.9);
    expect(thirdCrossedAt).toBeLessThan(Infinity);
  });
});

describe('population', () => {
  /** A 2 km x 2 km grid of two-way roads, 200 m apart. */
  function grid(): LaneGraph {
    const roads: [number, number][][] = [];
    const info: number[] = [];
    for (let i = 0; i < 11; i++) {
      const x = -1000 + i * 200;
      roads.push([[x, -1000], [x, 1000]]);
      info.push(0, 1, 1, RESIDENTIAL);
    }
    for (let i = 0; i < 11; i++) {
      const z = -1000 + i * 200;
      roads.push([[-1000, z], [1000, z]]);
      info.push(0, 1, 1, RESIDENTIAL);
    }
    return buildLanes(roads, info);
  }

  const player: Player = { x: 0, z: 0, heading: 0, speed: 0 };

  it('fills the target on the first step, out of view and in range', () => {
    const graph = grid();
    const traffic = createTraffic(graph, { seed: 12345, target: 15 });
    traffic.step(1 / 30, player);
    expect(traffic.vehicles).toHaveLength(15);
    const [fx, fz] = [-Math.sin(player.heading), -Math.cos(player.heading)];
    for (const vehicle of traffic.vehicles) {
      const d = distance(vehicle, player);
      expect(d).toBeGreaterThanOrEqual(150);
      expect(d).toBeLessThanOrEqual(450);
      const dx = (vehicle.x - player.x) / d;
      const dz = (vehicle.z - player.z) / d;
      const angle = Math.acos(Math.max(-1, Math.min(1, dx * fx + dz * fz)));
      // Not within 300 m inside the forward 70° cone.
      expect(d > 300 || angle > (70 * Math.PI) / 180).toBe(true);
    }
  });

  const inView = (vehicle: Vehicle, from: Player) => {
    const [fx, fz] = forward(from.heading);
    const d = distance(vehicle, from);
    return d > 1e-6 && (vehicle.x - from.x) * fx + (vehicle.z - from.z) * fz > d * Math.cos((70 * Math.PI) / 180);
  };

  it('seeds its first population along the road ahead too, 35 to 450 m out, with safe gaps (seedInView)', () => {
    const graph = grid();
    const traffic = createTraffic(graph, { seed: 3, target: 80, seedInView: true });
    traffic.step(1 / 30, player);
    expect(traffic.vehicles).toHaveLength(80);
    const ahead = traffic.vehicles.filter((v) => inView(v, player) && distance(v, player) >= 25 && distance(v, player) <= 200);
    expect(ahead.length).toBeGreaterThanOrEqual(3);
    for (const v of traffic.vehicles) {
      expect(distance(v, player)).toBeGreaterThanOrEqual(25);
      expect(distance(v, player)).toBeLessThanOrEqual(450);
    }
    // Moving already, and not on top of one another.
    expect(ahead.every((v) => v.speed > 0)).toBe(true);
    for (const a of traffic.vehicles) for (const b of traffic.vehicles) if (a.id < b.id) expect(distance(a, b)).toBeGreaterThan(2);
  });

  it('tops up out of view only once it is running, even when it was seeded in view', () => {
    const graph = grid();
    const traffic = createTraffic(graph, { seed: 3, target: 80, seedInView: true });
    traffic.step(1 / 30, player);
    const known = new Set(traffic.vehicles.map((v) => v.id));
    traffic.setTarget(60);
    for (let i = 0; i < 30 * 120; i++) traffic.step(1 / 30, player);
    traffic.setTarget(80);
    for (let i = 0; i < 30 * 5; i++) {
      const before = new Set(traffic.vehicles.map((v) => v.id));
      traffic.step(1 / 30, player);
      for (const v of traffic.vehicles) {
        if (before.has(v.id) || known.has(v.id)) continue;
        expect(distance(v, player) >= 150 && (distance(v, player) > 300 || !inView(v, player))).toBe(true);
      }
    }
  }, 60_000);

  it('thins out of sight when the target is lowered: nothing within 60 m in view goes at once, and the count gets there', () => {
    const graph = grid();
    const traffic = createTraffic(graph, { seed: 5, target: 80, seedInView: true });
    traffic.step(1 / 30, player);
    // Two vehicles 40 m ahead on the road that runs through the start, one a lane each way.
    const [a, b] = lanesOf(graph, 5);
    place(traffic.vehicles[0]!, a!, 960);
    place(traffic.vehicles[1]!, b!, 1040);
    const pair = [traffic.vehicles[0]!, traffic.vehicles[1]!];
    for (const v of pair) expect(inView(v, player) && distance(v, player) <= 60).toBe(true);
    traffic.setTarget(0);
    let watched = 0;
    // Through the first second, whatever is within 60 m in view at the start of a step is still there after it.
    for (let i = 0; i < 30; i++) {
      const zone = traffic.vehicles.filter((v) => inView(v, player) && distance(v, player) <= 60).map((v) => v.id);
      watched += zone.length;
      traffic.step(1 / 30, player);
      for (const id of zone) expect(byId(traffic, id), `vehicle ${id} within 60 m in view vanished`).toBeDefined();
    }
    expect(watched).toBeGreaterThan(0);
    expect(traffic.vehicles.length).toBeLessThan(80);
    traffic.setTarget(15);
    for (let i = 0; i < 30 * 180 && traffic.vehicles.length > 15; i++) traffic.step(1 / 30, player);
    expect(traffic.vehicles.length).toBeLessThanOrEqual(15);
  }, 60_000);

  it('does not spawn while at or over the target', () => {
    const graph = grid();
    const traffic = createTraffic(graph, { seed: 5, target: 40, seedInView: true });
    traffic.step(1 / 30, player);
    const ids = new Set(traffic.vehicles.map((v) => v.id));
    traffic.setTarget(10);
    for (let i = 0; i < 30 * 20; i++) {
      traffic.step(1 / 30, player);
      if (traffic.vehicles.length >= 10) for (const v of traffic.vehicles) expect(ids.has(v.id)).toBe(true);
    }
  }, 60_000);

  it('removes a vehicle farther than 600 m', () => {
    const graph = grid();
    const traffic = createTraffic(graph, { seed: 7, target: 15 });
    traffic.step(1 / 30, player);
    expect(traffic.vehicles).toHaveLength(15);
    const far = traffic.vehicles[0];
    // The road at x = 0 runs from z = -1000 to z = 1000, so s = 1800 is 800 m south of the player.
    const vertical = lanesOf(graph, 5)[0];
    place(far, vertical, 1800);
    expect(distance(far, player)).toBeGreaterThan(600);
    traffic.step(1 / 30, player);
    expect(byId(traffic, far.id)).toBeUndefined();
  });

  it('setTarget(0) empties the vehicles on the next step', () => {
    const graph = grid();
    const traffic = createTraffic(graph, { seed: 7, target: 15 });
    traffic.step(1 / 30, player);
    expect(traffic.vehicles.length).toBe(15);
    traffic.setTarget(0);
    traffic.step(1 / 30, player);
    expect(traffic.vehicles).toHaveLength(0);
  });

  it('lowers the target by removing the farthest vehicles first', () => {
    const graph = grid();
    const traffic = createTraffic(graph, { seed: 7, target: 15 });
    traffic.step(1 / 30, player);
    const before = traffic.vehicles.map((vehicle) => ({ id: vehicle.id, d: distance(vehicle, player) }));
    const farthest = [...before].sort((a, b) => b.d - a.d)[0];
    traffic.setTarget(10);
    traffic.step(1 / 30, player);
    expect(traffic.vehicles.length).toBe(10);
    expect(byId(traffic, farthest.id)).toBeUndefined();
  });
});

  it('never spawns within 150 m of the player', () => {
    const graph = straight();
    const player: Player = { x: 0, z: 0, heading: 0, speed: 0 };
    const traffic = createTraffic(graph, { seed: 31, target: 20, spawnMax: 1e9 });
    traffic.step(1 / 30, player);
    expect(traffic.vehicles).toHaveLength(20);
    for (const vehicle of traffic.vehicles) expect(distance(vehicle, player)).toBeGreaterThanOrEqual(150);
  });

  it('keeps 25 m clear across a lane connection, not only on the same lane', () => {
    const graph = buildLanes([[[0, 0], [60, 0]]], [0, 1, 1, RESIDENTIAL]);
    const forwardLane = lanesOf(graph, 0)[0];
    const backwardLane = lanesOf(graph, 0)[1];
    const connector = graph.lanes[forwardLane.next[0]];
    const far: Player = { x: 1e6, z: 1e6, heading: 0, speed: 0 };
    const traffic = createTraffic(graph, {
      seed: 5,
      target: 1,
      spawnMin: 0,
      spawnMax: 1e9,
      clearOfView: 0,
      despawn: 1e9,
    });
    traffic.step(1 / 30, far);
    const blocker = traffic.vehicles[0];
    traffic.setTarget(25);
    for (let step = 0; step < 400; step++) {
      place(blocker, forwardLane, forwardLane.length - 5);
      traffic.step(1 / 30, far);
      for (const vehicle of traffic.vehicles) {
        if (vehicle === blocker || vehicle.lane !== backwardLane.id) continue;
        const gap = forwardLane.length - blocker.s + connector.length + vehicle.s;
        expect(gap, `vehicle ${vehicle.id} spawned too close across the junction`).toBeGreaterThanOrEqual(25);
      }
    }
  });

describe('determinism', () => {
  const roads: [number, number][][] = [
    [[0, 0], [400, 0]],
    [[400, 0], [400, 400]],
    [[0, 0], [0, 400]],
    [[0, 400], [400, 400]],
  ];
  const info = [0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL];
  const graph = buildLanes(roads, info);
  const playerAt = (step: number): Player => ({ x: -100 + step * 0.5, z: 200 + step * 0.1, heading: 0.4, speed: 8 });

  const trace = (): unknown[] => {
    const traffic = createTraffic(graph, { seed: 99, target: 12 });
    for (let step = 0; step < 300; step++) traffic.step(1 / 30, playerAt(step));
    return traffic.vehicles.map(({ id, kind, variant, lane, s, speed, length, width, x, z, yaw, braking, waiting }) => ({
      id,
      kind,
      variant,
      lane,
      s,
      speed,
      length,
      width,
      x,
      z,
      yaw,
      braking,
      waiting,
    }));
  };

  it('replays the same vehicles for the same seed and inputs', () => {
    const first = trace();
    const second = trace();
    expect(first.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });
});

describe('the real area', () => {
  const area: Area = readPackedJson(resolve(import.meta.dirname, '../../../public/world/mumbai/area.json'));
  const graph = buildLanes(area.roads, area.roadInfo);

  it('runs 80 vehicles for 300 steps under 1.5 s without NaN', () => {
    const spawn: Player = { x: area.spawn.position[0], z: area.spawn.position[2], heading: area.spawn.heading, speed: 0 };
    const traffic = createTraffic(graph, { seed: 4242, target: 80 });
    const started = performance.now();
    let steps = 0;
    let finite = true;
    for (; steps < 300; steps++) {
      traffic.step(1 / 30, spawn);
      for (const vehicle of traffic.vehicles) {
        if (
          !Number.isFinite(vehicle.s) ||
          !Number.isFinite(vehicle.speed) ||
          !Number.isFinite(vehicle.x) ||
          !Number.isFinite(vehicle.z) ||
          !Number.isFinite(vehicle.yaw) ||
          !Number.isFinite(vehicle.waiting)
        ) {
          finite = false;
        }
      }
    }
    const elapsed = performance.now() - started;
    console.log(`real area: ${graph.lanes.length} lanes, ${graph.junctions.length} junctions, ${steps} steps x 80 vehicles in ${elapsed.toFixed(0)} ms`);
    expect(steps).toBe(300);
    expect(finite).toBe(true);
    expect(elapsed).toBeLessThan(1500);
  });

  it('opens with a kaali-peeli that comes up alongside and passes in the first few seconds (TR1)', () => {
    const spawn: Player = { x: area.spawn.position[0], z: area.spawn.position[2], heading: area.spawn.heading, speed: 0 };
    const traffic = createTraffic(graph, { seed: 20261214, target: 60, seedInView: true });
    traffic.step(1 / 30, spawn);
    const [fx, fz] = forward(spawn.heading);
    const along = (v: Vehicle) => (v.x - spawn.x) * fx + (v.z - spawn.z) * fz;
    const lateral = (v: Vehicle) => Math.abs((v.x - spawn.x) * fz - (v.z - spawn.z) * fx);
    // The opening kaali-peeli is the population's first vehicle (it is placed before the seeder fills the rest): behind
    // the player in the next lane, clear of the reveal's 20 m.
    const taxi = traffic.vehicles[0];
    expect(taxi, 'no taxi seeded behind the start').toBeDefined();
    expect(taxi!.kind).toBe('taxi');
    expect(along(taxi!)).toBeLessThan(-25);
    expect(Math.hypot(taxi!.x - spawn.x, taxi!.z - spawn.z)).toBeGreaterThan(20);
    // It closes, comes alongside (within 4 m along, and a lane away sideways), then goes on ahead.
    let alongside = 0;
    let nearest = Infinity;
    for (let step = 0; step < 30 * 6; step++) {
      const vehicle = traffic.vehicles.find((v) => v.id === taxi!.id);
      if (!vehicle) break;
      // Only once it is up beside the player: far behind, the two lanes' lines have not diverged yet.
      if (Math.abs(along(vehicle)) < 15) nearest = Math.min(nearest, lateral(vehicle));
      if (Math.abs(along(vehicle)) < 4) {
        alongside++;
        // Never nearer than the lane allows: it keeps to its own lane's line.
        expect(lateral(vehicle)).toBeGreaterThan(2);
      }
      traffic.step(1 / 30, spawn);
    }
    // Beside the player for a few steps in the first six seconds, and it never came into the player's lane.
    expect(alongside).toBeGreaterThan(0);
    expect(nearest).toBeGreaterThan(2);
    const after = traffic.vehicles.find((v) => v.id === taxi!.id);
    expect(after, 'the taxi was dropped in the six seconds').toBeDefined();
    expect(along(after!)).toBeGreaterThan(4);
  });

  it('opens from the lane beside the player, not the one he is standing on (TR1fix)', () => {
    // The player stands on his own lane 2.5 m before its gentle bend. Read radially, that lane's nearest point (the bend
    // vertex) is 2.5 m away, inside the adjacent-lane range, and the old opening pass seeded the taxi *there*: on the
    // player's own line. Read across the lane, it is 0 m away, and the lane beside it (3.2 m) is the opening lane.
    const graph = buildLanes(
      [
        [[0, 300], [0, 2.5], [5, -97.5]],
        [[3.2, 300], [3.2, -300]],
      ],
      [1, 1, 0, RESIDENTIAL, 1, 1, 0, RESIDENTIAL],
    );
    const player: Player = { x: 0, z: 0, heading: 0, speed: 0 };
    const traffic = createTraffic(graph, { seed: 41, target: 8, seedInView: true });
    traffic.step(1 / 30, player);
    const taxi = traffic.vehicles[0]!;
    expect(taxi.kind).toBe('taxi');
    // Across the player's heading (he faces -z) the taxi's lane is a lane away, and the taxi is behind him.
    expect(Math.abs(taxi.x)).toBeGreaterThan(2);
    expect(Math.abs(taxi.x)).toBeLessThan(6);
    expect(taxi.z).toBeGreaterThan(20);
  });

  it('spawns buses only in lane index 0 of primary, secondary and link lanes, and about 55% taxis', () => {
    const far: Player = { x: 1e6, z: 1e6, heading: 0, speed: 0 };
    const traffic = createTraffic(graph, {
      seed: 202,
      target: 2000,
      spawnMin: 0,
      spawnMax: 1e9,
      clearOfView: 0,
      despawn: 1e9,
    });
    traffic.step(1 / 30, far);
    // The first step fills as many as the 25 m clearance allows; later steps add one each.
    for (let step = 0; step < 100 && traffic.vehicles.length < 2000; step++) traffic.step(1 / 30, far);
    expect(traffic.vehicles).toHaveLength(2000);
    let taxis = 0;
    let buses = 0;
    for (const vehicle of traffic.vehicles) {
      const lane = graph.lanes[vehicle.lane];
      expect(vehicle.variant).toBeGreaterThanOrEqual(0);
      // Ten variants since TR1 (ten paints for the cars, and each model has its own look).
      expect(vehicle.variant).toBeLessThanOrEqual(9);
      expect(Number.isInteger(vehicle.variant)).toBe(true);
      if (vehicle.kind === 'taxi') taxis++;
      if (vehicle.kind === 'bus') {
        buses++;
        expect(lane.index, `bus ${vehicle.id} is not in lane 0`).toBe(0);
        expect(['primary', 'secondary', 'link']).toContain(ROAD_CLASSES[lane.cls]);
      }
    }
    expect(buses).toBeGreaterThan(0);
    expect(taxis / traffic.vehicles.length).toBeGreaterThan(0.5);
    expect(taxis / traffic.vehicles.length).toBeLessThan(0.6);
  });

  const spawn: Player = { x: area.spawn.position[0], z: area.spawn.position[2], heading: area.spawn.heading, speed: 0 };

  /** True when the parked player is the vehicle's leader (the sim's rule). */
  function playerBlocks(vehicle: Vehicle): boolean {
    const [fx, fz] = forward(vehicle.yaw);
    const dx = spawn.x - vehicle.x;
    const dz = spawn.z - vehicle.z;
    const ahead = dx * fx + dz * fz;
    const lateral = Math.abs(dx * fz - dz * fx);
    return ahead > 0 && ahead <= 40 && lateral <= 2;
  }

  /** Follow same-lane leaders (and one junction) to see whether a stopped queue ends at the player. */
  function endsAtPlayer(start: Vehicle, vehicles: readonly Vehicle[]): boolean {
    let current = start;
    for (let depth = 0; depth < 30; depth++) {
      if (playerBlocks(current)) return true;
      let leader: Vehicle | undefined;
      let bestS = Infinity;
      for (const other of vehicles) {
        if (other.lane === current.lane && other.s > current.s && other.s < bestS) {
          bestS = other.s;
          leader = other;
        }
      }
      if (!leader) {
        let bestGap = Infinity;
        for (const connectorId of graph.lanes[current.lane].next) {
          for (const other of vehicles) {
            if (other.lane !== connectorId) continue;
            const gap = graph.lanes[current.lane].length - current.s + other.s - (current.length + other.length) / 2;
            if (gap < bestGap) {
              bestGap = gap;
              leader = other;
            }
          }
          for (const targetId of graph.lanes[connectorId].next) {
            for (const other of vehicles) {
              if (other.lane !== targetId) continue;
              const gap =
                graph.lanes[current.lane].length +
                graph.lanes[connectorId].length -
                current.s +
                other.s -
                (current.length + other.length) / 2;
              if (gap < bestGap) {
                bestGap = gap;
                leader = other;
              }
            }
          }
        }
      }
      if (!leader) return false;
      current = leader;
    }
    return false;
  }

  /** Ignore a pair on two connectors of one junction while both are at its mouth. */
  function exemptPair(a: Vehicle, b: Vehicle): boolean {
    const la = graph.lanes[a.lane];
    const lb = graph.lanes[b.lane];
    if (!la.connector || !lb.connector || la.from !== lb.from) return false;
    const near = (vehicle: Vehicle, lane: typeof la): boolean => Math.min(vehicle.s, lane.length - vehicle.s) <= 3;
    return near(a, la) && near(b, lb);
  }

  /** Drive 80 vehicles for five simulated minutes and hold every invariant the reviewer's run broke. */
  function soak(seed: number): void {
    for (const lane of graph.lanes) {
      expect(lane.next, `lane ${lane.id} lists itself`).not.toContain(lane.id);
      if (!lane.connector) expect(lane.from, `lane ${lane.id} is a self-loop`).not.toBe(lane.to);
    }
    const traffic = createTraffic(graph, { seed, target: 80 });
    const dt = 1 / 30;
    const previous = new Map<number, { x: number; z: number; yaw: number }>();
    const stopped = new Map<number, number>();
    const yawLimit = (25 * Math.PI) / 180;
    for (let step = 0; step < 9000; step++) {
      traffic.step(dt, spawn);
      const vehicles = traffic.vehicles;
      for (const vehicle of vehicles) {
        if (
          !Number.isFinite(vehicle.s) ||
          !Number.isFinite(vehicle.speed) ||
          !Number.isFinite(vehicle.x) ||
          !Number.isFinite(vehicle.z) ||
          !Number.isFinite(vehicle.yaw) ||
          !Number.isFinite(vehicle.waiting)
        ) {
          expect.fail(`seed ${seed} step ${step}: vehicle ${vehicle.id} has a non-finite value`);
        }
        const before = previous.get(vehicle.id);
        if (before) {
          const moved = Math.hypot(vehicle.x - before.x, vehicle.z - before.z);
          if (moved > vehicle.speed * dt + 0.3 + 1e-6) {
            expect.fail(
              `seed ${seed} step ${step}: vehicle ${vehicle.id} moved ${moved.toFixed(3)} m at ${vehicle.speed.toFixed(2)} m/s`,
            );
          }
          let turn = Math.abs(vehicle.yaw - before.yaw) % (Math.PI * 2);
          if (turn > Math.PI) turn = Math.PI * 2 - turn;
          if (turn > yawLimit + 1e-6) {
            expect.fail(
              `seed ${seed} step ${step}: vehicle ${vehicle.id} turned ${((turn * 180) / Math.PI).toFixed(1)}° in a step`,
            );
          }
        }
        previous.set(vehicle.id, { x: vehicle.x, z: vehicle.z, yaw: vehicle.yaw });
        if (vehicle.speed < 0.5) stopped.set(vehicle.id, (stopped.get(vehicle.id) ?? 0) + dt);
        else stopped.delete(vehicle.id);
      }

      const byLane = new Map<number, Vehicle[]>();
      for (const vehicle of vehicles) {
        const list = byLane.get(vehicle.lane);
        if (list) list.push(vehicle);
        else byLane.set(vehicle.lane, [vehicle]);
      }
      for (const list of byLane.values()) list.sort((a, b) => a.s - b.s);
      for (const [laneId, list] of byLane) {
        for (let k = 0; k + 1 < list.length; k++) {
          const a = list[k];
          const b = list[k + 1];
          const gap = b.s - a.s - (a.length + b.length) / 2;
          if (gap < -1e-6) {
            expect.fail(`seed ${seed} step ${step}: ${a.id} and ${b.id} overlap on lane ${laneId} by ${(-gap).toFixed(2)} m`);
          }
        }
        const lane = graph.lanes[laneId];
        for (const nextId of lane.next) {
          const other = byLane.get(nextId);
          if (!other) continue;
          for (const a of list) {
            for (const b of other) {
              const gap = lane.length - a.s + b.s - (a.length + b.length) / 2;
              if (gap >= -1e-6 || exemptPair(a, b)) continue;
              expect.fail(
                `seed ${seed} step ${step}: ${a.id} on lane ${laneId} and ${b.id} on ${nextId} overlap by ${(-gap).toFixed(2)} m`,
              );
            }
          }
        }
      }
    }
    const finalIds = new Set(traffic.vehicles.map((vehicle) => vehicle.id));
    for (const [id, seconds] of stopped) {
      if (seconds <= 30 || !finalIds.has(id)) continue;
      const vehicle = traffic.vehicles.find((candidate) => candidate.id === id);
      if (!vehicle || endsAtPlayer(vehicle, traffic.vehicles)) continue;
      expect.fail(`seed ${seed}: vehicle ${id} was stopped for ${seconds.toFixed(0)} s on lane ${vehicle.lane}`);
    }
  }

  it('soaks 80 vehicles for five minutes, seed 1', () => soak(1), 180_000);
  it('soaks 80 vehicles for five minutes, seed 2', () => soak(2), 180_000);
  it('soaks 80 vehicles for five minutes, seed 3', () => soak(3), 180_000);
});

describe('adopting a body the player has shoved (M2 fix D)', () => {
  const east = (lane: Lane) => lane.points[lane.points.length - 2]! > lane.points[0]!;

  it('re-seats the vehicle on the lane nearest the body, going its way, at the body speed', () => {
    const graph = buildLanes([[[0, 0], [800, 0]]], [0, 1, 1, RESIDENTIAL]);
    const [eastLane, westLane] = [graph.lanes.find(east)!, graph.lanes.find((lane) => !east(lane))!];
    const traffic = spawn(graph, SPAWN_WEST, 1, 5);
    const [vehicle] = traffic.vehicles;
    place(vehicle, eastLane, 100, 8);
    // Shoved 40 m on and onto the other side of the road, still pointing east: it goes on in the east lane.
    const lateral = westLane.points[1]!;
    expect(traffic.adopt(vehicle.id, { x: 140, z: lateral, heading: -Math.PI / 2, speed: 3 })).toBe(true);
    expect(vehicle.lane).toBe(eastLane.id);
    expect(vehicle.s).toBeCloseTo(140 - eastLane.points[0]!, 0);
    expect(vehicle.speed).toBeCloseTo(3, 5);
    expect(Math.abs(vehicle.x - 140)).toBeLessThan(0.5);
    expect(vehicle.z).toBeCloseTo(eastLane.points[1]!, 5);
    // And it drives on from there.
    for (let i = 0; i < 90; i++) traffic.step(1 / 30, CALM);
    expect(vehicle.x).toBeGreaterThan(145);
  });

  it('takes the lane going the way the body points, even when the other lane is nearer', () => {
    const graph = buildLanes([[[0, 0], [800, 0]]], [0, 1, 1, RESIDENTIAL]);
    const [eastLane, westLane] = [graph.lanes.find(east)!, graph.lanes.find((lane) => !east(lane))!];
    const traffic = spawn(graph, SPAWN_WEST, 1, 5);
    const [vehicle] = traffic.vehicles;
    place(vehicle, eastLane, 100, 8);
    // Spun round to face west, sitting in the west lane: the sim lets it be a west-going vehicle.
    expect(traffic.adopt(vehicle.id, { x: 130, z: westLane.points[1]!, heading: Math.PI / 2, speed: 2 })).toBe(true);
    expect(vehicle.lane).toBe(westLane.id);
  });

  it('keeps a spun-round vehicle on the road it was driving along, when no lane goes the way the body points', () => {
    const graph = straight();
    const traffic = spawn(graph, SPAWN_WEST, 1, 5);
    const [vehicle] = traffic.vehicles;
    place(vehicle, graph.lanes[0], 100, 8);
    // The car has turned it to face back down the one-way road: it is still carried east.
    expect(traffic.adopt(vehicle.id, { x: 150, z: 1.2, heading: Math.PI / 2, speed: 5 })).toBe(true);
    expect(vehicle.lane).toBe(graph.lanes[0].id);
    expect(vehicle.x).toBeCloseTo(150, 0);
    expect(vehicle.speed).toBeCloseTo(5, 5);
  });

  it('refuses a vehicle that is gone, or a body with no lane within reach', () => {
    const graph = straight();
    const traffic = spawn(graph, SPAWN_WEST, 1, 5);
    const [vehicle] = traffic.vehicles;
    place(vehicle, graph.lanes[0], 100, 8);
    expect(traffic.adopt(9999, { x: 140, z: 0, heading: -Math.PI / 2, speed: 3 })).toBe(false);
    expect(traffic.adopt(vehicle.id, { x: 140, z: 60, heading: -Math.PI / 2, speed: 3 })).toBe(false);
    expect(vehicle.s).toBe(100);
  });
});

describe('a body carried into a junction (C1 fix 7, round 2)', () => {
  const JUNCTION_VIEW: Player = { x: 100, z: -300, heading: 0, speed: 0 };
  // A T at (100, 0): the west arm runs into it, and the north and south arms leave it. Lanes are trimmed back 6 m from
  // a junction, so the west lane ends at x = 94 and a body on the connector inside the junction is past its end.
  const roads: [number, number][][] = [
    [[0, 0], [100, 0]],
    [[100, -100], [100, 0]],
    [[100, 0], [100, 100]],
  ];
  const graph = buildLanes(roads, [0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL, 0, 1, 1, RESIDENTIAL]);
  const west = lanesOf(graph, 0)[0]!;
  const end = pointAt(west, west.length);
  const connectors = graph.lanes.filter((lane) => lane.connector && lane.from === west.to);

  /** The shortest distance from a body to a lane's own line, over its points (how far the lane ends behind it). */
  const toLane = (lane: Lane, x: number, z: number): number => {
    let best = Infinity;
    for (let i = 0; i + 1 < lane.points.length; i += 2) best = Math.min(best, Math.hypot(x - lane.points[i]!, z - lane.points[i + 1]!));
    return best;
  };

  it('takes the connector under it, not the lane that ends behind it', () => {
    expect(connectors.length, 'the junction has connectors out of the west arm').toBeGreaterThan(0);
    // The longest connector out of the west arm, and a point on it that no ordinary lane comes within settle range of:
    // it is past the west lane's trimmed end, and clear of the lanes leaving the junction.
    const connector = connectors.reduce((a, b) => (b.length > a.length ? b : a));
    const at = pointAt(connector, connector.length * 0.57);
    expect(Math.hypot(at.x - end.x, at.z - end.z), 'the body is past the west lane’s end').toBeGreaterThan(5);
    for (const lane of graph.lanes.filter((candidate) => !candidate.connector)) {
      expect(toLane(lane, at.x, at.z), `lane ${lane.id} is not under the body`).toBeGreaterThan(5);
    }
    const traffic = spawn(graph, JUNCTION_VIEW, 1, 5);
    const [vehicle] = traffic.vehicles;
    place(vehicle, west, 40, 8);
    // Adopted onto the connector, not refused because the vehicle's own lane ends 6 m behind the body.
    expect(traffic.adopt(vehicle.id, { x: at.x, z: at.z, heading: at.yaw, speed: 3 })).toBe(true);
    expect(vehicle.lane).toBe(connector.id);
    expect(Math.hypot(vehicle.x - at.x, vehicle.z - at.z)).toBeLessThan(1e-6);
    expect(vehicle.speed).toBeCloseTo(3, 5);
  });

  it('does not refuse a body 7 m from its lane end because of that lane', () => {
    // Straight on past the trimmed end of the west lane, a metre to the side: 7 m from the lane's end, over the
    // junction. The old code ranked the lane first (its own lane, a bonus) and then refused the pose it landed on.
    const [x, z] = [end.x + 7, end.z - 1];
    expect(toLane(west, x, z)).toBeGreaterThan(5);
    const traffic = spawn(graph, JUNCTION_VIEW, 1, 5);
    const [vehicle] = traffic.vehicles;
    place(vehicle, west, 40, 8);
    expect(traffic.adopt(vehicle.id, { x, z, heading: -Math.PI / 2, speed: 4 })).toBe(true);
    // Seated on one of the junction's connectors: the lane that ends behind it did not shut them out.
    expect(connectors.map((lane) => lane.id)).toContain(vehicle.lane);
    expect(vehicle.speed).toBeGreaterThan(0);
  });
});
