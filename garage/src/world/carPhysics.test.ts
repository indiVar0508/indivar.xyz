// The car's body in a real Rapier world (Rapier's normal build, as the page runs it) on its own page engine
// (p60.wasm), over a flat floor at y = 0 (testRig.ts).
import { describe, expect, it } from 'vitest';
import { DRIVE_IO, P60_CONSTANT } from '../engine/p60';
import type { Area } from './format';
import { CHASSIS, createCarSim, driveIo, fixedSteps, MAX_STEPS, resetCar, REST_HEIGHT, restartEngine, spawnCar, SPRING, STEP } from './carPhysics';
import * as RAPIER from '@dimforge/rapier3d/rapier.js';
import { axes, dot, MARKERS, rig } from './testRig';

describe('the fixed step', () => {
  it('runs 1/120 s steps, at most eight a frame, and drops the time beyond them', () => {
    const clock = { lag: 0 };
    expect(fixedSteps(clock, 1)).toBe(8);
    expect(MAX_STEPS).toBe(8);
    expect(clock.lag).toBe(0);
    // Down to 15 frames a second the world keeps real time: eight steps a frame, nothing dropped.
    expect(Array.from({ length: 15 }, () => fixedSteps(clock, 1 / 15)).every((n) => n === 8)).toBe(true);
    expect(clock.lag).toBeLessThan(STEP);
    expect(fixedSteps(clock, STEP)).toBe(1);
    // 60 Hz frames take two steps each; 144 Hz frames 120 a second between them, carrying the rest over.
    expect(Array.from({ length: 60 }, () => fixedSteps(clock, 1 / 60)).every((n) => n === 2)).toBe(true);
    const steps = Array.from({ length: 144 }, () => fixedSteps(clock, 1 / 144));
    expect(steps.reduce((sum, n) => sum + n, 0)).toBe(120);
    expect(Math.max(...steps)).toBe(1);
    expect(clock.lag).toBeGreaterThanOrEqual(0);
    expect(clock.lag).toBeLessThan(STEP);
  });
});

describe('the car on its wheels', () => {
  it("uses the crate's spring rate for its rest height", async () => {
    const { sim, io } = await rig();
    const view = io();
    // All four wheels alike, so the anti-roll bars have nothing to move across either axle: this is the spring alone.
    for (let wheel = 0; wheel < 4; wheel++) {
      view[DRIVE_IO.hit(wheel)] = 1;
      view[DRIVE_IO.compression(wheel)] = 0.1;
    }
    sim.wasm.drive_step(STEP);
    expect(view[DRIVE_IO.suspension(0)]).toBeCloseTo(SPRING * 0.1, 0);
  });

  it('moves load across an axle with its anti-roll bars, and never makes a wheel push down', async () => {
    const { sim, io } = await rig();
    const view = io();
    // Left front compressed 5 cm more than right front: the bar loads the left wheel and takes the same off the right.
    for (const [wheel, compression] of [[0, 0.1], [1, 0.05], [2, 0.075], [3, 0.075]] as const) {
      view[DRIVE_IO.hit(wheel)] = 1;
      view[DRIVE_IO.compression(wheel)] = compression;
    }
    sim.wasm.drive_step(STEP);
    const [left, right] = [view[DRIVE_IO.suspension(0)]!, view[DRIVE_IO.suspension(1)]!];
    expect(left).toBeGreaterThan(right);
    expect(left + right).toBeCloseTo(SPRING * 0.15, 0);
    // A bar can unload a wheel completely, but a tyre can never pull the car down: the force stops at nothing.
    view[DRIVE_IO.compression(0)] = 0.0;
    view[DRIVE_IO.compression(1)] = 0.2;
    sim.wasm.drive_step(STEP);
    expect(view[DRIVE_IO.suspension(1)]).toBeGreaterThanOrEqual(0);
  });

  it('settles at rest height within 2 s of being dropped, level and still', async () => {
    const car = await rig({ drop: 0.25 });
    let settled: number | null = null;
    let lowest = Infinity;
    while (car.time < 3) {
      car.run(STEP);
      const { y } = car.body.translation();
      lowest = Math.min(lowest, y);
      const still = Math.abs(y - REST_HEIGHT) < 0.005 && Math.abs(car.body.linvel().y) < 0.02;
      settled = still ? (settled ?? car.time) : null;
    }
    expect(car.body.mass()).toBeCloseTo(car.sim.mass, 3);
    expect(settled).not.toBeNull();
    expect(settled!).toBeLessThan(2);
    expect(car.body.translation().y).toBeCloseTo(REST_HEIGHT, 3);
    expect(axes(car.body).up[1]).toBeGreaterThan(Math.cos((0.2 * Math.PI) / 180));
    // The chassis stays clear of the ground: only the wheels carry it.
    expect(lowest + CHASSIS.centre[1] - CHASSIS.half[1]).toBeGreaterThan(0.1);
    const view = car.io();
    for (let wheel = 0; wheel < 4; wheel++) {
      expect(view[DRIVE_IO.hit(wheel)]).toBe(1);
      expect(view[DRIVE_IO.compression(wheel)]).toBeCloseTo(car.sim.sag[wheel]!, 3);
      expect(car.sim.wheels[wheel]!.lift).toBeCloseTo(0, 3);
    }
  });

  it('fills the contacts of wheels in the air: no hit, and their speeds along the wheel axes', async () => {
    const car = await rig({ ground: false, gravity: 0 });
    car.body.setLinvel({ x: 2, y: 0, z: 5 }, true);
    car.run(STEP);
    const view = car.io();
    for (let wheel = 0; wheel < 4; wheel++) {
      expect(view[DRIVE_IO.hit(wheel)]).toBe(0);
      expect(view[DRIVE_IO.compression(wheel)]).toBe(0);
      expect(view[DRIVE_IO.forwardSpeed(wheel)]).toBeCloseTo(5, 4);
      expect(view[DRIVE_IO.sideSpeed(wheel)]).toBeCloseTo(2, 4);
    }
    // Steering toward +x turns the front wheels' axes with it.
    view[DRIVE_IO.steer] = 1;
    car.run(0.5);
    car.body.setLinvel({ x: 2, y: 0, z: 5 }, true); // as it was before the air slowed it
    car.run(STEP);
    const angle = view[DRIVE_IO.steerAngle]!;
    expect(angle).toBeGreaterThan(0.3);
    expect(car.sim.wheels[0]!.steer).toBe(angle);
    for (const wheel of [0, 1]) {
      expect(view[DRIVE_IO.forwardSpeed(wheel)]).toBeCloseTo(5 * Math.cos(angle) + 2 * Math.sin(angle), 3);
      expect(view[DRIVE_IO.sideSpeed(wheel)]).toBeCloseTo(2 * Math.cos(angle) - 5 * Math.sin(angle), 3);
    }
    expect(view[DRIVE_IO.forwardSpeed(2)]).toBeCloseTo(5, 4);
  });

  it('slows under its aerodynamic drag, 0.48 N per (m/s)²', async () => {
    const car = await rig({ ground: false, gravity: 0 });
    car.body.setLinvel({ x: 0, y: 0, z: 50 }, true);
    car.run(1);
    const k = 0.48 / car.sim.mass;
    expect(car.body.linvel().z).toBeCloseTo(50 / (1 + k * 50), 2);
  });

  it('drives forward at full throttle', async () => {
    const car = await rig();
    car.run(0.5);
    car.io()[DRIVE_IO.throttle] = 1;
    car.run(2);
    const { forward, left } = axes(car.body);
    const velocity = car.body.linvel();
    expect(dot(forward, velocity)).toBeGreaterThan(5);
    expect(Math.abs(dot(left, velocity))).toBeLessThan(0.5);
    expect(car.body.translation().z).toBeGreaterThan(3);
    expect(car.io()[DRIVE_IO.gear]).toBeGreaterThanOrEqual(1);
    // The rear wheels roll forward, and their visuals turn with them.
    expect(car.io()[DRIVE_IO.spin(2)]).toBeGreaterThan(0);
    expect(car.sim.wheels[2]!.spin).toBeGreaterThan(0);
  });

  it('starts from rest on a page engine that has been driving, as a car mounted again does', async () => {
    const car = await rig();
    car.io()[DRIVE_IO.throttle] = 1;
    car.run(2);
    expect(car.io()[DRIVE_IO.gear]).toBeGreaterThanOrEqual(1);
    // Making the car's sim (during a render) leaves the page engine alone (R39); its mount starts it afresh.
    const again = createCarSim(car.sim.wasm, MARKERS);
    expect(driveIo(again)[DRIVE_IO.gear]).toBeGreaterThanOrEqual(1);
    restartEngine(again);
    const io = driveIo(again);
    expect(io[DRIVE_IO.gear]).toBe(0);
    expect(io[DRIVE_IO.throttle]).toBe(0);
    expect(io[DRIVE_IO.rpm]).toBe(again.wasm.p60_constant(P60_CONSTANT.idleRpm));
    for (let wheel = 0; wheel < 4; wheel++) expect(io[DRIVE_IO.spin(wheel)]).toBe(0);
  });

  for (const [steer, side] of [
    [1, 'left'],
    [-1, 'right'],
  ] as const) {
    it(`steering ${side} turns it ${side}`, async () => {
      const car = await rig();
      car.run(0.25);
      car.body.setLinvel({ x: 0, y: 0, z: 15 }, true);
      car.run(0.25);
      car.io()[DRIVE_IO.steer] = steer;
      car.run(1);
      // +x is the car's left: turning left yaws it anticlockwise seen from above, about +y.
      expect(Math.sign(car.body.angvel().y)).toBe(steer);
      expect(axes(car.body).forward[0] * steer).toBeGreaterThan(0.2);
      expect(axes(car.body).up[1]).toBeGreaterThan(0.99);
    });
  }

  it('climbs a kerb on its wheels rather than stopping against it', async () => {
    const car = await rig({ kerb: true });
    car.run(0.25);
    car.body.setLinvel({ x: 0, y: 0, z: 5 }, true);
    car.io()[DRIVE_IO.throttle] = 0.2;
    car.run(4);
    // Up on the pavement (its top at 0.15 m), well past its edge at z = 10, still rolling and upright.
    expect(car.body.translation().z).toBeGreaterThan(15);
    expect(car.body.translation().y).toBeCloseTo(REST_HEIGHT + 0.15, 2);
    expect(car.body.linvel().z).toBeGreaterThan(4);
    expect(axes(car.body).up[1]).toBeGreaterThan(0.999);
  });

  it('slows when braking, far faster than coasting', async () => {
    const coast = await rig();
    const brake = await rig();
    for (const car of [coast, brake]) {
      car.run(0.25);
      car.body.setLinvel({ x: 0, y: 0, z: 20 }, true);
    }
    brake.io()[DRIVE_IO.brake] = 1;
    coast.run(1);
    brake.run(1);
    expect(coast.body.linvel().z).toBeGreaterThan(18);
    expect(brake.body.linvel().z).toBeLessThan(10);
    expect(brake.body.linvel().z).toBeGreaterThan(0);
  });
});

describe('placing the car', () => {
  const area: Area = {
    version: 8,
    tile: 256,
    bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    tiles: [],
    spawn: { position: [5, 0.5, 6], heading: Math.PI / 2 },
    roads: [
      [
        [0, 0],
        [10, 0],
      ],
      [
        [20, 5],
        [20, 30],
      ],
    ],
    roadInfo: [0, 1, 1, 4, 40],
    lamps: [],
    median: [],
    people: [],
    street: [],
    tanks: [],
    seaface: { kerb: [], wall: [], revetment: [] },
    credit: '© OpenStreetMap contributors',
  };

  it('spawns at rest height facing the way the area says', async () => {
    const { body } = await rig();
    spawnCar(body, area.spawn);
    expect(body.translation()).toEqual({ x: 5, y: REST_HEIGHT, z: 6 });
    // Heading π/2 faces west, -x.
    const { forward, up } = axes(body);
    expect(forward[0]).toBeCloseTo(-1, 6);
    expect(up[1]).toBeCloseTo(1, 6);
  });

  it('puts it back on its wheels on the nearest road, facing along it the way it was going, at rest', async () => {
    const { body, run } = await rig({ drop: 2 });
    // Upside down (rolled over about its length), still facing +z, near the second road.
    body.setTranslation({ x: 18, y: 1.5, z: 12 }, true);
    body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
    body.setLinvel({ x: 3, y: 1, z: -2 }, true);
    body.setAngvel({ x: 1, y: 2, z: 3 }, true);
    resetCar(body, area);
    expect(body.translation()).toEqual({ x: 20, y: REST_HEIGHT, z: 12 });
    const { forward, up } = axes(body);
    expect(up[1]).toBeCloseTo(1, 6);
    expect(forward[2]).toBeCloseTo(1, 6);
    expect(body.linvel()).toEqual({ x: 0, y: 0, z: 0 });
    expect(body.angvel()).toEqual({ x: 0, y: 0, z: 0 });
    // Facing back down the road when it was heading that way.
    body.setRotation({ x: 0, y: Math.sin(1.4), z: 0, w: Math.cos(1.4) }, true); // yawed 160°, toward -z
    resetCar(body, area);
    expect(axes(body).forward[2]).toBeCloseTo(-1, 6);
    // And it stays put on its wheels.
    run(1);
    expect(body.translation().y).toBeCloseTo(REST_HEIGHT, 2);
    expect(Math.hypot(body.translation().x - 20, body.translation().z - 12)).toBeLessThan(0.05);
  });

  it('takes a 60 km/h wall hit without flipping or launching', async () => {
    // A real Rapier world with the wall's own collider, as the drive has the sea wall: the car drives into it flat out.
    const car = await rig({ assists: true });
    const wall = car.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, 0.55, 18));
    car.world.createCollider(RAPIER.ColliderDesc.cuboid(4, 0.55, 0.3), wall);
    driveIo(car.sim)[DRIVE_IO.assists] = 1;
    car.body.setLinvel({ x: 0, y: 0, z: 60 / 3.6 }, true);
    let height = 0;
    let roll = 0;
    let pitch = 0;
    let spin = 0;
    let hit = false;
    for (let step = 0; step < 240; step++) {
      car.step();
      const { forward, left, up } = axes(car.body);
      const at = car.body.translation();
      const w = car.body.angvel();
      const rollNow = Math.abs(Math.atan2(left[1], up[1]));
      const pitchNow = Math.abs(Math.atan2(-forward[1], up[1]));
      // The hit: the wall has taken a good part of the car's speed.
      if (Math.hypot(car.body.linvel().x, car.body.linvel().z) < 10) hit = true;
      height = Math.max(height, at.y);
      roll = Math.max(roll, rollNow);
      pitch = Math.max(pitch, pitchNow);
      spin = Math.max(spin, Math.hypot(w.x, w.y, w.z));
    }
    expect(hit).toBe(true);
    // It never leaves the road: the body's origin starts on the ground and stays within a few centimetres of it.
    expect(height).toBeLessThan(0.25);
    // And it neither rolls over nor cartwheels: well inside a quarter turn about either axis, and no wild spin.
    expect((roll * 180) / Math.PI).toBeLessThan(20);
    expect((pitch * 180) / Math.PI).toBeLessThan(20);
    expect(spin).toBeLessThan(4);
  });
});
