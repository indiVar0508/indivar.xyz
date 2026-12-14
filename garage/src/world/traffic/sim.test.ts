// The traffic simulation (M2 T1): IDM following, lane routes over junctions, give-way with a 4 s timeout, the player
// as an obstacle, and a seeded population that spawns out of view and despawns far away.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROAD_CLASSES, type Area } from '../format';
import { buildLanes, pointAt, type Lane, type LaneGraph } from './lanes';
import { createTraffic, type Player, type Traffic, type Vehicle } from './sim';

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
    place(first, west, 90);
    place(second, north, 90);
    place(third, south, 90);
    // The third has already waited past the timeout before the simulation starts.
    third.waiting = 4.1;

    const firstLane = first.lane;
    const secondLane = second.lane;
    const thirdLane = third.lane;
    let firstCrossed = false;
    let firstSpeed = Infinity;
    let firstClearedAt = Infinity;
    let secondCrossedAt = Infinity;
    let thirdCrossedAt = Infinity;
    let secondLeftEarly = false;

    for (let step = 0; step < 40 * 30; step++) {
      traffic.step(1 / 30, JUNCTION_VIEW);
      const time = (step + 1) / 30;
      if (!firstCrossed && first.lane !== firstLane) {
        firstCrossed = true;
        firstSpeed = first.speed;
      }
      if (firstCrossed && firstClearedAt === Infinity) {
        if (byId(traffic, first.id) === undefined || first.s >= 8) firstClearedAt = time;
      }
      if (firstClearedAt === Infinity && second.lane !== secondLane) secondLeftEarly = true;
      if (thirdCrossedAt === Infinity && third.lane !== thirdLane) thirdCrossedAt = time;
      if (secondCrossedAt === Infinity && second.lane !== secondLane) secondCrossedAt = time;
    }

    expect(firstCrossed).toBe(true);
    // Every turn out of this junction is 90°, so the first is capped at 3.3 m/s.
    expect(firstSpeed).toBeLessThan(3.6);
    expect(firstClearedAt).toBeLessThan(Infinity);
    expect(secondLeftEarly).toBe(false);
    expect(secondCrossedAt).toBeGreaterThan(firstClearedAt);
    expect(thirdCrossedAt).toBeLessThan(Infinity);
    // The third goes anyway, before the first has cleared the junction.
    expect(thirdCrossedAt).toBeLessThan(firstClearedAt);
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
  const area: Area = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../public/world/mumbai/area.json'), 'utf8'));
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
});
