// The M3 GTR's body in the drive world (spec 2026-11-28 §6.1). Each physics step (120 Hz) the wheels feel the road
// with Rapier ray-casts, the page's own p60.wasm turns those contacts into each wheel's suspension and tyre forces
// (crates/p60/src/car.rs), and the forces push the body at the contact points through the step. Nothing here needs
// React: Car.tsx runs it inside the world, and the tests run it on a Rapier world of their own.
//
// The forces are Rapier forces held for one step, not impulses. Rapier adds gravity in its solver's sub-steps, so an
// impulse at the start of a step and gravity through it leave the reported velocity 0.375 g·dt (0.031 m/s) below the
// body's real motion: at rest the dampers then push 490 N against a sinking that isn't happening, and the car rides
// 2 mm high. A force integrates in the same sub-steps as gravity, so the car comes to rest exactly.
//
// The body's frame is the car model's: x across (+x is the car's left), y up, z forward, the origin on the ground
// under the car's middle when it stands at rest, so the model hangs off the body unmoved. The wheel conventions are
// the crate's (car.rs, and DRIVE_IO in engine/p60.ts): a wheel's forward axis is the body's +z turned by its
// steering angle about the body's +y, its side axis the body's +x turned the same way, and a positive angle steers
// toward +x, the left.

import { CAR_SOLIDS } from '../car/shots';
import { DRIVE_IO, P60_CONSTANT, type P60Exports } from '../engine/p60';
import { add, dot, scale, type Vec3 } from '../math';
import type { Area } from './format';

/** The physics step (s), and the most steps one frame may run (R32: real time down to 15 frames a second). A longer
 *  frame drops the rest of its time. */
export const STEP = 1 / 120;
export const MAX_STEPS = 8;
/** m/s², as the drive world's Rapier gravity. */
export const GRAVITY = 9.81;
/** Each suspension's spring rate (N/m) and the car's aerodynamic drag (N per (m/s)²), as the crate has them (car.rs
 *  SPRING, drivetrain.rs DRAG). The crate applies no drag on the road; rolling resistance it does apply, inside the
 *  tyres (0.015 × each tyre's load against its wheel's spin), so none is added here. */
export const SPRING = 42_000;
export const DRAG = 0.48;
/** The assists' downforce (N per (m/s)²), and the shares of it at the front and rear axles: applied as body forces at
 *  the axles, so the springs carry the extra load and the tyres get no extra grip from it. */
export const DOWNFORCE = 0.65;
export const DOWNFORCE_FRONT = 0.4;
/** How long the downforce takes to ramp fully in or out when the assists are switched (s): about a fifth of a second,
 *  so it never changes by more than a twelfth of its value in one 1/120 s step. */
export const DOWNFORCE_SECONDS = 0.2;
/**
 * The car may slide, spin and be shoved; it may not cartwheel off a wall. Past `rate` rad/s of roll or pitch the body gets
 * a restoring torque that grows with the excess, up to `most` N·m — a bound, not a stop: nothing is zeroed and nothing is
 * moved. A wall hit at 80 km/h handed the body 2–3.5 rad/s of roll before this existed; 2.0 rad/s is about where a car
 * that has climbed a kerb and come down again stops looking like a car.
 */
export const CARTWHEEL = { rate: 2.0, gain: 2_500, most: 12_000 } as const;
/**
 * S1b: a wall hit is mostly YAW, which CARTWHEEL does not touch — at 100 km/h the car met the sea wall at 144 °/s and took
 * 2.3 s to stop turning. A step that loses `lost` m/s in one step is a hit (the hardest braking is about 1 g); for `seconds`
 * after it the same kind of bound applies about the car's own up axis, at `rate` rad/s (92 °/s, well above a handbrake's
 * 70 and a corner's 35), so a hit is a shove the driver can gather up instead of a spin. It grows with `gain` and stops at
 * `most`; nothing is zeroed and the body is never moved.
 */
export const IMPACT = { lost: 3.0, seconds: 0.6, rate: 1.6, gain: 20_000, most: 30_000 } as const;
/** Each body's last step and the hit it is still recovering from (a body outlives a page, and a test makes many). */
const impacts = new WeakMap<object, { speed: number; until: number }>();
/**
 * S1c: the bound on a slide the handbrake started. Once the lever is let go, the car's own rear tyres were not enough to
 * stop the yaw a handbrake pull had built: at 75 km/h the pull left it rotating at 78 °/s and sliding at 15°, and the
 * tyres' restoring moment (about 6 kN·m, at the limit of the rear's grip) took half a second to overcome the front's, so
 * the car went 90° round on its own before the driver could catch it. So the assists, once the lever is off and the car is
 * sliding, damp the yaw about `rate` rad/s (5 °/s) with a moment that grows with the excess — ramped in, bounded, never
 * applied while the lever is held (the pull itself must turn the car) and never to a car that is not sliding (a normal
 * corner's sideslip is 6° at most; `beta` is 7°). This is the same kind of bound as CARTWHEEL and IMPACT: nothing is
 * zeroed and the body is never moved.
 */
export const SLIDE = { rate: 0.08, gain: 34_000, most: 18_000, seconds: 0.12, beta: 0.12, speed: 4 } as const;
/** Each body's slide-damping moment now, which eases toward the one it wants (see `SLIDE`). */
const slides = new WeakMap<object, { applied: number }>();

/** Where the body's origin stands at rest: the ground under its tyres, as in the model. */
export const REST_HEIGHT = 0;

const [LOWER] = CAR_SOLIDS; // the solid lower body, from the ground to its waist
/** The chassis' underside (m): at the axles, so that kerbs (0.15 m) and pavement edges meet the wheels, not the box. */
const UNDERSIDE = 0.32;

/**
 * The chassis' collider, in the body's frame: a box fitted to the lower body's plan and waist (CAR_SOLIDS; its -x
 * side is widened by the source's steered front wheel, so +x's width serves both sides), from the axles up. Its
 * centre of mass sits 0.15 m below the box's centre (in the box's own frame, as Rapier takes it), and its inertia is
 * that of the whole lower body as a solid block.
 */
export const CHASSIS = {
  half: [LOWER.max[0], (LOWER.max[1] - UNDERSIDE) / 2, LOWER.max[2]] as Vec3,
  centre: [0, (LOWER.max[1] + UNDERSIDE) / 2, 0] as Vec3,
  centreOfMass: [0, -0.15, 0] as Vec3,
};

type Vector = { x: number; y: number; z: number };
type Rotation = Vector & { w: number };

/** What the car needs of its rigid body: @react-three/rapier's, or Rapier's own in the tests. */
export interface CarBody {
  translation(): Vector;
  rotation(): Rotation;
  linvel(): Vector;
  velocityAtPoint(point: Vector): Vector;
  resetForces(wakeUp: boolean): void;
  resetTorques(wakeUp: boolean): void;
  addForce(force: Vector, wakeUp: boolean): void;
  addForceAtPoint(force: Vector, point: Vector, wakeUp: boolean): void;
  addTorque(torque: Vector, wakeUp: boolean): void;
  angvel(): Vector;
  setTranslation(translation: Vector, wakeUp: boolean): void;
  setRotation(rotation: Rotation, wakeUp: boolean): void;
  setLinvel(velocity: Vector, wakeUp: boolean): void;
  setAngvel(velocity: Vector, wakeUp: boolean): void;
}

/** Rapier's QueryFilterFlags.EXCLUDE_DYNAMIC: a ray that passes dynamic bodies. */
const EXCLUDE_DYNAMIC = 4;

/** What the wheels need of the physics world: Rapier's ray-cast, which leaves the car's own body out. */
export interface CarWorld {
  castRayAndGetNormal(
    ray: { origin: Vector; dir: Vector },
    maxToi: number,
    solid: boolean,
    filterFlags?: number,
    filterGroups?: number,
    filterExcludeCollider?: unknown,
    filterExcludeRigidBody?: CarBody,
  ): { timeOfImpact: number; normal: Vector } | null;
}

/** What a wheel shows: the front wheels' steering angle (rad), its angle about its axle (rad), and how far it sits
 *  above where the model has it (m; the suspension's travel from rest). */
export type WheelPose = { steer: number; spin: number; lift: number };

/** The page's car: its p60.wasm and the geometry the wheels feel the road with. Wheels go FL, FR, RL, RR. */
export type CarSim = {
  wasm: P60Exports;
  /** The car's mass (kg) and its body's principal moments of inertia (kg·m²) about x, y and z. */
  mass: number;
  inertia: Vec3;
  /** Each wheel's mount in the body's frame: where its ray starts, straight above its contact. */
  mounts: Vec3[];
  /** How far the rear axle sits behind the centre of mass (m, along the car's own z): Rapier's linvel is the centre of
   *  mass's velocity, and the slide bound reads the rear axle's sideslip from it. */
  rearAxle: number;
  /** How far each wheel's ray reaches (m): the suspension's rest length and the tyre's radius. */
  reach: number;
  /** How far each spring is compressed with the car at rest (m). */
  sag: number[];
  wheels: WheelPose[];
  /** How much of the assists' downforce is applied now (0 to 1), ramped as the setting moves. */
  downforce: number;
};

/**
 * The car for a page engine and the model's wheel centres (Marker_Wheel_*, in the body's frame). Each mount sits so
 * that at rest, with its spring carrying its share of the weight, its ray meets the ground at the model's ground
 * (y = 0) under the wheel: the body then rests at REST_HEIGHT, level, and the wheels where the model has them. It
 * only reads the page engine, so it can be made during a render; the car starts it with `restartEngine` (R39).
 */
export function createCarSim(wasm: P60Exports, wheels: readonly Vec3[]): CarSim {
  const mass = wasm.p60_constant(P60_CONSTANT.mass);
  const reach = wasm.p60_constant(P60_CONSTANT.suspensionRest) + wasm.p60_constant(P60_CONSTANT.tyreRadius);
  const axle = (a: number, b: number) => (wheels[a]![2] + wheels[b]![2]) / 2;
  const [front, rear] = [axle(0, 1), axle(2, 3)];
  const share = (CHASSIS.centre[2] + CHASSIS.centreOfMass[2] - rear) / (front - rear); // of the weight on the front axle
  const sag = wheels.map((_, i) => ((i < 2 ? share : 1 - share) * mass * GRAVITY) / 2 / SPRING);
  const [w, h, l] = [2 * LOWER.max[0], LOWER.max[1] - LOWER.min[1], LOWER.max[2] - LOWER.min[2]];
  return {
    wasm,
    mass,
    inertia: [(mass * (h * h + l * l)) / 12, (mass * (w * w + l * l)) / 12, (mass * (w * w + h * h)) / 12],
    mounts: wheels.map(([x, , z], i) => [x, reach - sag[i]!, z]),
    rearAxle: CHASSIS.centre[2] + CHASSIS.centreOfMass[2] - rear,
    reach,
    sag,
    wheels: wheels.map(() => ({ steer: 0, spin: 0, lift: 0 })),
    downforce: 0,
  };
}

/**
 * Starts the page engine afresh (R33): in neutral, idling, its wheels still, whatever an earlier car left it doing. A
 * mounted car does it once, in an effect (R39), and again when R puts it back on the road.
 */
export function restartEngine(sim: CarSim): void {
  sim.wasm.drive_init();
}

/** The chassis collider's mass properties, as @react-three/rapier's `massProperties` (and Rapier's) take them. */
export function chassisMass(sim: CarSim) {
  const [cx, cy, cz] = CHASSIS.centreOfMass;
  const [ix, iy, iz] = sim.inertia;
  return { mass: sim.mass, centerOfMass: { x: cx, y: cy, z: cz }, principalAngularInertia: { x: ix, y: iy, z: iz }, angularInertiaLocalFrame: { x: 0, y: 0, z: 0, w: 1 } };
}

/**
 * A scripted driver for the QA probes (SDD/scripts/handling-probe.mjs): while it is set, its pedals, steering and
 * handbrake are written every step in place of the driver's, so a probe can step one input exactly and repeat the same
 * manoeuvre on two builds. The world never sets it; `?qa` exposes it as `garageWorld.driveTest`.
 */
export const scripted: { inputs: { throttle: number; brake: number; steer: number; handbrake: number } | null } = { inputs: null };

/** The array the page shares with its car (DRIVE_IO's layout): write the inputs here before a step. */
export function driveIo(sim: CarSim): Float32Array {
  return new Float32Array(sim.wasm.memory.buffer, sim.wasm.drive_io(), DRIVE_IO.length);
}

/** v turned by the unit quaternion q. */
function rotate(q: Rotation, [x, y, z]: Vec3): Vec3 {
  const t: Vec3 = [2 * (q.y * z - q.z * y), 2 * (q.z * x - q.x * z), 2 * (q.x * y - q.y * x)];
  return [x + q.w * t[0] + q.y * t[2] - q.z * t[1], y + q.w * t[1] + q.z * t[0] - q.x * t[2], z + q.w * t[2] + q.x * t[1] - q.y * t[0]];
}
const tuple = (v: Vector): Vec3 => [v.x, v.y, v.z];
const vector = ([x, y, z]: Vec3): Vector => ({ x, y, z });

/**
 * One physics step of `dt` seconds, before the world steps: the crate takes the inputs (and sets the steering), each
 * wheel's ray finds the road below its mount, the crate turns the contacts into forces, and they push the body at
 * the contacts through the world's next step, with the air's drag at its centre of mass. Wheels in the air report
 * their speeds too. The body's forces are its own: each step replaces the last step's.
 */
export function stepCar(sim: CarSim, world: CarWorld, body: CarBody, dt: number): void {
  const { wasm } = sim;
  const io = driveIo(sim);
  if (scripted.inputs) {
    io[DRIVE_IO.throttle] = scripted.inputs.throttle;
    io[DRIVE_IO.brake] = scripted.inputs.brake;
    io[DRIVE_IO.steer] = scripted.inputs.steer;
    io[DRIVE_IO.handbrake] = scripted.inputs.handbrake;
  }
  wasm.drive_prepare(dt);
  const steer = io[DRIVE_IO.steerAngle]!;
  const at = tuple(body.translation());
  const q = body.rotation();
  const velocity = tuple(body.linvel());
  const [left, up, ahead] = [rotate(q, [1, 0, 0]), rotate(q, [0, 1, 0]), rotate(q, [0, 0, 1])];
  const down = scale(up, -1);
  const contacts = sim.mounts.map((mount, i) => {
    const angle = i < 2 ? steer : 0;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const forward = add(scale(ahead, c), scale(left, s));
    const side = add(scale(left, c), scale(ahead, -s));
    const origin = add(at, rotate(q, mount));
    // The road is fixed: the traffic's dynamic bodies are no ground (a wheel over a taxi's roof would stand on it).
    const hit = world.castRayAndGetNormal({ origin: vector(origin), dir: vector(down) }, sim.reach, true, EXCLUDE_DYNAMIC, undefined, undefined, body);
    const reach = hit ? hit.timeOfImpact : sim.reach;
    const point = add(origin, scale(down, reach));
    const motion = tuple(body.velocityAtPoint(vector(point)));
    io[DRIVE_IO.hit(i)] = hit ? 1 : 0;
    io[DRIVE_IO.compression(i)] = hit ? sim.reach - reach : 0;
    io[DRIVE_IO.compressionSpeed(i)] = hit ? dot(motion, down) : 0;
    io[DRIVE_IO.forwardSpeed(i)] = dot(motion, forward);
    io[DRIVE_IO.sideSpeed(i)] = dot(motion, side);
    // The ground's normal, facing the wheel whichever way the surface was wound.
    const normal = hit ? tuple(hit.normal) : up;
    return { hit: hit !== null, point, normal: dot(normal, down) > 0 ? scale(normal, -1) : normal, forward, side };
  });
  wasm.drive_step(dt);
  body.resetForces(true);
  body.resetTorques(true);
  contacts.forEach(({ hit, point, normal, forward, side }, i) => {
    if (hit) {
      const force = add(add(scale(normal, io[DRIVE_IO.suspension(i)]!), scale(forward, io[DRIVE_IO.forward(i)]!)), scale(side, io[DRIVE_IO.side(i)]!));
      body.addForceAtPoint(vector(force), vector(point), true);
    }
    const wheel = sim.wheels[i]!;
    wheel.steer = i < 2 ? steer : 0;
    wheel.spin = (wheel.spin + io[DRIVE_IO.spin(i)]! * dt) % (2 * Math.PI);
    wheel.lift = io[DRIVE_IO.compression(i)]! - sim.sag[i]!;
  });
  const speed = Math.hypot(...velocity);
  const memory = impacts.get(body) ?? { speed, until: 0 };
  if (memory.speed - speed > IMPACT.lost) memory.until = IMPACT.seconds;
  memory.speed = speed;
  memory.until = Math.max(0, memory.until - dt);
  impacts.set(body, memory);
  body.addForce(vector(scale(velocity, -DRAG * speed)), true);
  // The bound on tumbling (CARTWHEEL): a torque against any roll or pitch rate past the limit, about the car's own axes.
  const spin = tuple(body.angvel());
  for (const [rate, axis] of [[dot(spin, ahead), ahead], [dot(spin, left), left]] as const) {
    const excess = Math.abs(rate) - CARTWHEEL.rate;
    if (excess > 0) body.addTorque(vector(scale(axis, -Math.sign(rate) * Math.min(excess * CARTWHEEL.gain, CARTWHEEL.most))), true);
  }
  // The bound on an impact's yaw kick (IMPACT): the same torque, about the car's up axis, for a moment after a hit.
  if (memory.until > 0) {
    const rate = dot(spin, up);
    const excess = Math.abs(rate) - IMPACT.rate;
    if (excess > 0) body.addTorque(vector(scale(up, -Math.sign(rate) * Math.min(excess * IMPACT.gain, IMPACT.most))), true);
  }
  // The bound on a slide's yaw (SLIDE): a moment against the yaw rate once the lever is off, eased in and out.
  const slide = slides.get(body) ?? { applied: 0 };
  const yaw = dot(spin, up);
  // Sliding is read at the REAR AXLE, not the body's centre: in a tight, grippy turn the centre's sideslip is the turn's
  // own geometry (10°+ at full lock and walking pace) while the rear axle barely slips, and a bound that read the centre
  // damped U-turns to half their yaw rate. In a slide the rear axle is what swings out. Its velocity is the body's plus
  // the yaw's sweep of the axle's offset behind the origin (sim.rearAxle, m along the car's own z).
  const rearSweep = yaw * sim.rearAxle;
  const beta = Math.atan2(dot(left, velocity) - rearSweep, dot(ahead, velocity));
  const sliding = io[DRIVE_IO.assists]! > 0 && io[DRIVE_IO.handbrake]! < 0.05 && speed > SLIDE.speed && Math.abs(beta) > SLIDE.beta;
  const want = sliding && Math.abs(yaw) > SLIDE.rate ? Math.min(SLIDE.most, (Math.abs(yaw) - SLIDE.rate) * SLIDE.gain) : 0;
  const most = (SLIDE.most * dt) / SLIDE.seconds;
  slide.applied += Math.max(-most, Math.min(most, want - slide.applied));
  slides.set(body, slide);
  if (slide.applied > 0) body.addTorque(vector(scale(up, -Math.sign(yaw) * slide.applied)), true);
  // The assists' downforce at the axles: the springs take it, so it is load rather than a grip multiplier. It ramps in
  // and out with the setting, so switching the assists can't drop 500 N on the body in one step.
  const wantDownforce = io[DRIVE_IO.assists] ? 1 : 0;
  sim.downforce = Math.max(0, Math.min(1, sim.downforce + Math.max(-dt / DOWNFORCE_SECONDS, Math.min(dt / DOWNFORCE_SECONDS, wantDownforce - sim.downforce))));
  if (sim.downforce > 0) {
    const force = DOWNFORCE * speed * speed * sim.downforce;
    const axle = (a: number, b: number) => (sim.mounts[a]![2] + sim.mounts[b]![2]) / 2;
    for (const [share, z] of [
      [DOWNFORCE_FRONT, axle(0, 1)],
      [1 - DOWNFORCE_FRONT, axle(2, 3)],
    ] as const) {
      const point = add(at, rotate(q, [0, 0, z]));
      body.addForceAtPoint(vector(scale(down, share * force)), vector(point), true);
    }
  }
}

/**
 * How many steps a frame of `dt` seconds runs, from a clock that carries the time not yet stepped (`lag`, s): what
 * has built up, at most MAX_STEPS. A frame that owes more drops what it can't run, so a stalled tab neither
 * replays the stall nor falls behind for good.
 */
export function fixedSteps(clock: { lag: number }, dt: number): number {
  clock.lag += Math.max(dt, 0);
  const owed = Math.floor(clock.lag / STEP + 1e-6);
  const steps = Math.min(owed, MAX_STEPS);
  clock.lag = owed > MAX_STEPS ? 0 : Math.max(clock.lag - steps * STEP, 0);
  return steps;
}

/** Stands the car on its wheels at (x, z), at rest height, turned `yaw` about +y (0 faces +z), standing still. */
export function place(body: CarBody, x: number, z: number, yaw: number): void {
  body.setTranslation({ x, y: REST_HEIGHT, z }, true);
  body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
  body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  body.setAngvel({ x: 0, y: 0, z: 0 }, true);
}

/**
 * Puts the car where the area starts it: at the spawn's x and z, on its wheels, facing `forward(heading)`. Its height
 * is the body's at rest (REST_HEIGHT); the spawn's own y (the bake's guess at a rest height) isn't used.
 */
export function spawnCar(body: CarBody, { position: [x, , z], heading }: Area['spawn']): void {
  place(body, x, z, Math.atan2(-Math.sin(heading), -Math.cos(heading)));
}

/** The point on the area's roads nearest (x, z), and the way its road runs there. */
export function nearestRoad(roads: Area['roads'], x: number, z: number): { point: [number, number]; along: [number, number] } | null {
  let best: { point: [number, number]; along: [number, number] } | null = null;
  let nearest = Infinity;
  for (const road of roads) {
    for (let k = 1; k < road.length; k++) {
      const [[ax, az], [bx, bz]] = [road[k - 1]!, road[k]!];
      const [dx, dz] = [bx - ax, bz - az];
      const length = Math.hypot(dx, dz);
      if (length === 0) continue;
      const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (length * length), 0), 1);
      const point: [number, number] = [ax + t * dx, az + t * dz];
      const distance = Math.hypot(x - point[0], z - point[1]);
      if (distance < nearest) [nearest, best] = [distance, { point, along: [dx / length, dz / length] }];
    }
  }
  return best;
}

/** R: back on its wheels on the nearest road, facing along it (the way nearer the car's heading), at rest. */
export function resetCar(body: CarBody, area: Area): void {
  const { x, z } = body.translation();
  const [fx, , fz] = rotate(body.rotation(), [0, 0, 1]);
  const road = nearestRoad(area.roads, x, z);
  if (!road) return place(body, x, z, Math.atan2(fx, fz));
  const [[px, pz], [dx, dz]] = [road.point, road.along];
  const way = dx * fx + dz * fz < 0 ? -1 : 1;
  place(body, px, pz, Math.atan2(way * dx, way * dz));
}
