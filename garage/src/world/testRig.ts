// The car's body in a real Rapier world (Rapier's normal build, as the page runs it) on its own page engine
// (p60.wasm), over a flat floor 2 km square at y = 0: the rig the physics and handling tests drive it on. Not a test
// itself: carPhysics.test.ts and handling.test.ts both use it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as RAPIER from '@dimforge/rapier3d/rapier.js';
import { DRIVE_IO, type P60Exports } from '../engine/p60';
import type { Vec3 } from '../math';
import { CHASSIS, chassisMass, createCarSim, driveIo, REST_HEIGHT, STEP, stepCar, type CarSim } from './carPhysics';

const WASM = readFileSync(resolve(import.meta.dirname, '../../public/wasm/p60.wasm'));

/** The car model's Marker_Wheel_* (m3-gtr.glb): front left, front right, rear left, rear right. */
export const MARKERS: Vec3[] = [
  [0.8158, 0.3133, 1.4474],
  [-0.8158, 0.3133, 1.4474],
  [0.8018, 0.3219, -1.1987],
  [-0.8018, 0.3219, -1.1987],
];

/** Half the floor's side (m): the car drives tens of metres in a test, and 2 km keeps the edge out of reach. */
const FLOOR = 1_000;

export type Rig = {
  world: RAPIER.World;
  body: RAPIER.RigidBody;
  sim: CarSim;
  io: () => Float32Array;
  /** Runs one fixed step (1/120 s): the car's inputs and forces, then the world. */
  step(): void;
  /** Runs `seconds` of fixed steps. */
  run(seconds: number): void;
  /** The seconds of fixed steps run so far. */
  time: number;
};

/** The wasm module, compiled once for the suite; each rig instantiates its own, so two rigs have two page engines. */
const module = WebAssembly.compile(WASM);
const pageEngine = async (): Promise<P60Exports> => (await WebAssembly.instantiate(await module, {})).exports as unknown as P60Exports;

/**
 * A car on its wheels at rest height (raised by `drop`), facing +z, in a world with a flat 2 km floor unless `ground`
 * is false, and a pavement 0.15 m high from z = 10 on with `kerb`.
 */
export async function rig({ drop = 0, ground = true, gravity = -9.81, kerb = false, assists = false } = {}): Promise<Rig> {
  const engine = await pageEngine();
  const world = new RAPIER.World({ x: 0, y: gravity, z: 0 });
  world.timestep = STEP;
  if (ground) {
    const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    world.createCollider(RAPIER.ColliderDesc.cuboid(FLOOR, 1, FLOOR).setTranslation(0, -1, 0), floor);
    if (kerb) world.createCollider(RAPIER.ColliderDesc.cuboid(20, 0.075, 20).setTranslation(0, 0.075, 30), floor);
  }
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true).setTranslation(0, REST_HEIGHT + drop, 0));
  const sim = createCarSim(engine, MARKERS);
  // Set the fixture's assist explicitly: the crate's default is the assisted car (as the Settings page has it), but
  // these tests measure the raw car unless they say otherwise (the handling driver writes it every step).
  driveIo(sim)[DRIVE_IO.assists] = assists ? 1 : 0;
  // As @react-three/rapier builds the collider from its props: the shape, then its mass properties.
  const collider = world.createCollider(RAPIER.ColliderDesc.cuboid(...CHASSIS.half).setTranslation(...CHASSIS.centre), body);
  const mass = chassisMass(sim);
  collider.setMassProperties(mass.mass, mass.centerOfMass, mass.principalAngularInertia, mass.angularInertiaLocalFrame);
  // Rapier would take the collider's mass into the body only at its first step, after the car's first push.
  body.recomputeMassPropertiesFromColliders();
  const state: Rig = {
    world,
    body,
    sim,
    io: () => driveIo(sim),
    time: 0,
    step() {
      stepCar(sim, world, body, STEP);
      world.step();
      state.time += STEP;
    },
    run(seconds) {
      for (let i = 0; i < Math.round(seconds / STEP); i++) state.step();
    },
  };
  return state;
}

/** The body's axes in the world: its forward (+z), left (+x) and up (+y). */
export function axes(body: RAPIER.RigidBody) {
  const { x, y, z, w } = body.rotation();
  const turn = (v: Vec3): Vec3 => {
    // v + 2w(q × v) + 2q × (q × v)
    const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
    return [v[0] + w * t[0]! + (y * t[2]! - z * t[1]!), v[1] + w * t[1]! + (z * t[0]! - x * t[2]!), v[2] + w * t[2]! + (x * t[1]! - y * t[0]!)];
  };
  return { forward: turn([0, 0, 1]), left: turn([1, 0, 0]), up: turn([0, 1, 0]) };
}

export const dot = (a: Vec3, b: { x: number; y: number; z: number }) => a[0] * b.x + a[1] * b.y + a[2] * b.z;
