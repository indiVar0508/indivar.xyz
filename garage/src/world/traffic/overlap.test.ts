// C2fix item 5: "a vehicle over the player at the start?" The screenshot it came from (SDD/shots/TR1fix-after-traffic-
// close.png) was taken with the QA hook `window.garageTraffic.ram(kind, 9, 0, 0, 1)`: that TELEPORTS a vehicle to the
// car's place (9 m behind the nearest one, facing it) — a set-up, not the world. This probe checks the world instead, on
// the sim and the committed spawn: for traffic seeds 1-8 at traffic=high, from the spawn and over a 20 s drive, no vehicle's
// footprint ever intersects the player's car or the camera's box.
//
// The boxes are the traffic models' own SIZE and the car's own collider plan (carPhysics.ts's CHASSIS), the camera's
// CHASE placement (chaseRig.ts) with a generous half-metre box around its near plane.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Area } from '../format';
import { CHASSIS } from '../carPhysics';
import { CHASE } from '../chaseRig';
import { readPackedJson } from '../../../tools/world/packed.ts';
import { buildLanes, pointAt, type Lane, type LaneGraph } from './lanes';
import { createTraffic, type Player, type Vehicle } from './sim';
import { SIZE } from './sizes';

const area: Area = readPackedJson(resolve(import.meta.dirname, '../../../public/world/mumbai/area.json'));
const graph: LaneGraph = buildLanes(area.roads, area.roadInfo);

/** A footprint in the ground plane: its centre, its travel direction (a unit vector) and its half-extents. */
type Box = { x: number; z: number; fx: number; fz: number; half: number; side: number };

const boxOf = (x: number, z: number, yaw: number, length: number, width: number): Box => ({ x, z, fx: -Math.sin(yaw), fz: -Math.cos(yaw), half: length / 2, side: width / 2 });

/** Two rectangles overlap in the plane, by the separating axis theorem: two axes each, and no gap on all four. */
function overlap(a: Box, b: Box): boolean {
  const axes: [number, number][] = [
    [a.fx, a.fz],
    [-a.fz, a.fx],
    [b.fx, b.fz],
    [-b.fz, b.fx],
  ];
  const radius = (box: Box, [ax, az]: [number, number]): number => Math.abs(box.fx * ax + box.fz * az) * box.half + Math.abs(-box.fz * ax + box.fx * az) * box.side;
  for (const axis of axes) {
    const gap = Math.abs((a.x - b.x) * axis[0] + (a.z - b.z) * axis[1]);
    if (gap > radius(a, axis) + radius(b, axis)) return false;
  }
  return true;
}

/** The player's car: the chassis' own plan, its heading its travel direction. */
const carBox = (player: Player): Box => ({ x: player.x, z: player.z, fx: -Math.sin(player.heading), fz: -Math.cos(player.heading), half: CHASSIS.half[2], side: CHASSIS.half[0] });
/** The camera's box: the chase placement behind and above the car, half a metre about its near plane, in the car's frame. */
const cameraBox = (player: Player): Box => {
  const [fx, fz] = [-Math.sin(player.heading), -Math.cos(player.heading)];
  return { x: player.x - fx * CHASE.back, z: player.z - fz * CHASE.back, fx, fz, half: 0.5, side: 0.5 };
};
const vehicleBox = (vehicle: Vehicle): Box => {
  const size = SIZE[vehicle.kind];
  return boxOf(vehicle.x, vehicle.z, vehicle.yaw, size.length, size.width);
};

/** The lane the spawn stands on: the lane point nearest it whose direction is the spawn's (within 15 degrees). */
function spawnLane(spawn: Player): { lane: Lane; s: number } {
  let best: { lane: Lane; s: number; distance: number } | null = null;
  const [fx, fz] = [-Math.sin(spawn.heading), -Math.cos(spawn.heading)];
  for (const lane of graph.lanes) {
    for (let s = 0; s <= lane.length; s += 2) {
      const point = pointAt(lane, s);
      const distance = Math.hypot(point.x - spawn.x, point.z - spawn.z);
      if (distance > 4) continue;
      // The lane goes the player's way: the spawn's own carriageway, not the one across the median.
      const [lx, lz] = [-Math.sin(point.yaw), -Math.cos(point.yaw)];
      if (lx * fx + lz * fz < Math.cos((15 * Math.PI) / 180)) continue;
      if (!best || distance < best.distance) best = { lane, s, distance };
    }
  }
  if (!best) throw new Error('the spawn is not on a lane going its way');
  return { lane: best.lane, s: best.s };
}

describe('the traffic never stands over the player (C2fix item 5)', () => {
  const spawn: Player = { x: area.spawn.position[0], z: area.spawn.position[2], heading: area.spawn.heading, speed: 0 };
  const { lane, s: start } = spawnLane(spawn);

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('seed %i: no vehicle over the car or the camera, from the spawn and for 20 s', (seed) => {
    const traffic = createTraffic(graph, { seed, target: 80 });
    // The player drives off along its own lane at 12 m/s (43 km/h), so the probe sees a moving start, not a parked car.
    const player: Player = { ...spawn };
    let s = start;
    let steps = 0;
    let nearest = Infinity;
    const hits: string[] = [];
    traffic.step(1 / 30, player);
    for (let step = 0; step < 30 * 20; step++) {
      const point = pointAt(lane, s);
      player.x = point.x;
      player.z = point.z;
      player.heading = point.yaw;
      player.speed = 12;
      traffic.step(1 / 30, player);
      s += 12 / 30;
      steps++;
      const car = carBox(player);
      const camera = cameraBox(player);
      for (const vehicle of traffic.vehicles) {
        const box = vehicleBox(vehicle);
        const gap = Math.max(0, Math.abs(vehicle.x - player.x) - (SIZE[vehicle.kind].length + CHASSIS.half[2]) / 2);
        nearest = Math.min(nearest, Math.hypot(vehicle.x - player.x, vehicle.z - player.z) - gap);
        if (overlap(car, box)) hits.push(`step ${step}: ${vehicle.kind} ${vehicle.id} on the car`);
        if (overlap(camera, box)) hits.push(`step ${step}: ${vehicle.kind} ${vehicle.id} on the camera`);
      }
    }
    console.log(`seed ${seed}: ${steps} steps, ${traffic.vehicles.length} vehicles, nearest ${nearest.toFixed(2)} m from the car`);
    expect(steps).toBe(600);
    expect(hits).toEqual([]);
  });
});
