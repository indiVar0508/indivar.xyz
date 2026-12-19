// Mumbai's traffic in the drive world (M2 T2): the worker's vehicles drawn as one InstancedMesh a model (and one for the
// headlights, one for the tail lights), and a kinematic Rapier body each, from a pool, that the car can bump.
import { useFrame, useThree } from '@react-three/fiber';
import { useAfterPhysicsStep, useBeforePhysicsStep, useRapier, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { DynamicDrawUsage, Frustum, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, Sphere, Vector3, type BufferGeometry } from 'three';
import { QA } from '../../qa';
import { useArea } from '../Area';
import { bodyBasis, createMotion, stepMotion, bobOf, wheelBasis, writeBasis, writeQuad, yawBasis, apply, type Mat3, type Motion } from './motion';
import { patchTrafficBody, setTrafficSky } from './trafficMaterial';
import type { CarHandle } from '../Car';
import { STEP } from '../carPhysics';
import { TRAFFIC_GROUPS } from '../groups';
import { night } from '../night';
import { askAdoption, adoptionIdle, resetAdoption, type Adoption } from './adoption';
import { createTrafficClient, workerStats, type WorkerLike } from './client';
import { trafficGate } from './gate';
import { colliderPlacement, fitCollider, LIFT } from './collider';
import { buildFarGeometry, FAR_ENTER, GLOW, isFar, LIGHTS, lookOf, MASS, MODEL_OF_KIND, MODEL_SIZE, MODEL_NAMES as NAMES, partsOf, wheelMounts, type BusGlow, type ModelName } from './models';
import { createPool } from './pool';
import { packRoads } from './roads';
import { servoStep } from './servo';
import { F, HEADER, KINDS, STRIDE } from './snapshot';
import type { Player, VehicleKind } from './sim';
import { poleSun } from '../components/poleShadow';
import { contactShadowMesh, releaseShadowMesh, trackShadow } from '../components/ContactShadows';
import { EXCLUDE_DYNAMIC, writeShadowPose } from '../components/contactShadow';

/** Vehicles the meshes have room for: above the largest target (80). */
const CAPACITY = 96;
const MODEL_NAMES = [...NAMES] as ModelName[];
/** One seed for every visit (QA may pick another with `?trafficSeed=`, to find a bus for a screenshot). */
const SEED = (QA && Number(new URLSearchParams(location.search).get('trafficSeed'))) || 20261214;
/** Vehicles within this many metres of the car are dynamic bodies (until 10 m farther), so it can shove them; the rest have none awake. */
const PHYSICS_RANGE = 25;
const PHYSICS_LEAVE = 35;
/**
 * A body the car has shoved this many metres off its sim pose (with the car within ADOPT_NEAR m) is handed to the sim: it takes the body's place and
 * speed on its lane, and goes on from there. Then nothing slides away from its lane and gets put back.
 */
const ADOPT_OFF = 1;
const ADOPT_NEAR = 15;
/** An adopted body still off its pose (the lane is not where the body lies: the servo is bringing it over) is adopted again past this. */
const ADOPT_AGAIN = 3;
/** A body the car isn't near that is this many metres off its pose (the physics fell behind the sim's clock, or something else pushed it) is set back on it. */
const SNAP_OFF = 3;
/** A body this many metres off its sim pose is put back on it (unless the car is there: it would be placed inside it). */
const RESET_OFF = 20;

/** What tests read of the traffic, as `window.garageTraffic` (with `?qa`). */
export interface GarageTrafficQa {
  /** Vehicles drawn now. */
  count: () => number;
  /** Milliseconds the traffic's callbacks have taken in all: per physics step, per frame before it, and drawing. */
  spent: () => { frame: number; step: number; draw: number };
  /** The target the world last asked for. */
  target: () => number;
  /** The worker's state: off (none), loading, running or failed. */
  state: () => string;
  /** Workers started and ended over the page's life. */
  workers: () => { started: number; terminated: number };
  /** Vehicles within `range` m (200) of the car and in front of it (within 70 degrees of its heading). */
  ahead: (range?: number) => number;
  /** Distance (m) from the car to each vehicle drawn. */
  distances: () => number[];
  /** What the last drawn frame culled and drew: frustum culls, near bodies, wheel instances. */
  drawn: () => { culled: number; near: number; wheels: number };
  /** A vehicle's motion history (S3): wheel spin (rad), filtered acceleration (m/s²), roll and pitch (rad), or null. */
  motion: (id: number) => { spin: number; accel: number; roll: number; pitch: number; yawRate: number; distance: number } | null;
  /** Distance (m) from the car to the nearest vehicle, and its pose, or null. */
  nearest: (kind?: string, pick?: number) => {
    distance: number;
    x: number;
    z: number;
    yaw: number;
    kind: string;
    id: number;
    /** The model it is drawn with ('decker' and 'bus' are both 'bus' kind). */
    model: ModelName;
  } | null;
  /**
   * Puts the car `gap` m (10) behind the `pick`th nearest vehicle (0: the nearest, -1: the slowest of the six nearest, 1000 + n: the one with id n; of `kind`, if given), facing it, at `speed` m/s (30): a bump
   * to test, or a close-up. Whether there was one. It also starts recording `steps` (180) physics steps of the bump (see `recording`).
   */
  ram: (kind?: string, gap?: number, speed?: number, pick?: number, steps?: number) => boolean;
  /**
   * The last ram's record, a row a physics step: the car's speed (m/s), its distance to the rammed vehicle's body (m), that body's
   * offset from its sim pose (m), what it touched (the car, other traffic by id, lamp posts, static walls and kerbs), and the sim's vehicles
   * within 6 m of it that have no body. `done` when all the steps are in.
   */
  recording: () => { id: number; done: boolean; rows: { speed: number; gap: number; off: number; touching: string[]; bodiless: number[]; carTouching: string[]; body: string; sim: number; adopts: number; yaw: number; vec: number[] }[] };
  /** Bodies put back on their poses since the last `ram`, and how many of those were in the car's view (within 60 degrees of its heading, 80 m). */
  resets: () => { all: number; inView: number; adopts: number };
  /** Moves the placed body nearest the car but 17 m or more from it `metres` m sideways (as a hit or a stall would): its id, or -1. */
  displace: (metres: number) => number;
  /** How far (ms) the traffic's physics clock is behind the page's now. */
  lag: () => number;
  /** The car's speed over the ground (m/s). */
  carSpeed: () => number;
  /** The most any vehicle has been shoved off its sim pose (m) since the last `ram`. */
  shoved: () => number;
  /** Per vehicle with a body: id, metres off its pose, body speed, sim speed, metres from the car. */
  shoves: () => number[][];
  /**
   * Of the vehicles within `range` m of the car, how many have a corner of their footprint, at their sim pose, over
   * fixed ground higher than 0.1 m (a kerb, a post, a wall: ground is 0, kerbs 0.15), and which (id, kind, x, z).
   */
  pavement: (range?: number) => { vehicles: number; over: number; at: [number, string, number, number][] };
  /** Physics bodies in use now, and made over the page's life. */
  bodies: () => { active: number; made: number; strays: number };
  /** The ground rays the last drawn frame cast, and the vehicles that have a placed body (only those need one). */
  rays: () => { cast: number; placed: number };
  /** Whether the world opened on the traffic gate's 3 s cap instead of the first snapshot (it never should). */
  timedOut: () => boolean;
}

/** The world's ground query result (what `castRayAndGetNormal` returns). */
type GroundHit = ReturnType<ReturnType<typeof useRapier>['world']['castRayAndGetNormal']>;

type Slot = {
  body: RapierRigidBody;
  /** The model whose box the collider was last sized to (each model of a kind has its own length and height). */
  size: ModelName | null;
  /** Drawn with the far model: switched at FAR_ENTER m out and back at FAR_LEAVE m, so a car on the line does not flicker. */
  far: boolean;
  placed: boolean;
  /** Adopted, and not yet back on its pose: it is let be pulled back by the servo, and adopted again only if shoved far again. */
  adopted: boolean;
  /** The adoption asked for this slot: the sim step it is outstanding at, and the back-off after a refusal (C1 fix 7). */
  adoption: Adoption;
};
/** The most any vehicle has been shoved off its sim pose since the last `ram` (m): QA reads it. */
const shove = { max: 0, by: new Map<number, number[]>() };
/** QA's record of a bump, the collider each traffic id has, the poses the bodies were driven to, and the resets. */
const bump = { adopts: 0, id: -1, kind: 'taxi', left: 0, rows: [] as { speed: number; gap: number; off: number; touching: string[]; bodiless: number[]; carTouching: string[]; body: string; sim: number; adopts: number; yaw: number; vec: number[] }[], resets: { all: 0, inView: 0 } };
const owner = new Map<number, number>();
const madeSlots: Slot[] = [];
const poseOf = new Map<number, [number, number]>();

// The worker counts outlive the world, so a test can see its workers were ended with it.
if (QA) Object.assign(window, { garageTrafficWorkers: () => ({ ...workerStats }) });

/** A body no vehicle has: out of the simulation until it is next placed. */
const free = (slot: Slot): void => {
  if (QA) owner.delete(slot.body.collider(0).handle);
  // Disabled where it stood, a body still stopped the car dead (a wall nobody could see): put it far below the ground first.
slot.body.setTranslation({ x: 0, y: -100, z: 0 }, false);
  slot.body.setEnabled(false);
  slot.placed = false;
};
const SIDES = [1, -1];
/** Milliseconds the traffic's own callbacks have taken on the page's thread (QA reads it). */
const spent = { frame: 0, step: 0, draw: 0 };
/** Per-model instance counts, reused every frame (an object literal a frame was a garbage-collector visit a frame). */
const usedNear: Record<ModelName, number> = { taxi: 0, bus: 0, decker: 0, hatchback: 0, sedan: 0, suv: 0 };
const countsFar: Record<ModelName, number> = { taxi: 0, bus: 0, decker: 0, hatchback: 0, sedan: 0, suv: 0 };
const countsWheel: Record<ModelName, number> = { taxi: 0, bus: 0, decker: 0, hatchback: 0, sedan: 0, suv: 0 };
/** What the last drawn frame left out and drew: the frustum's culls, the near bodies, and the wheels on them (QA reads it). */
const drawn = { culled: 0, near: 0, wheels: 0 };
/** The frame's frustum test, reused every frame (no per-frame matrices). */
const view = { frustum: new Frustum(), projections: new Matrix4(), sphere: new Sphere() };
const sun = new Vector3();
/**
 * Each vehicle's motion history (wheel spin, filtered acceleration, roll and pitch), by vehicle id. It is reset when a
 * vehicle's id takes a new body (a pool slot handed out, an adoption, a body put back on its pose): a history that
 * belonged to another vehicle's journey would spin the wheels and lean the body of a vehicle that has not moved.
 */
const motion = new Map<number, Motion>();
function motionOf(id: number, yaw: number, speed: number): Motion {
  let m = motion.get(id);
  if (!m) {
    m = createMotion(yaw, speed);
    motion.set(id, m);
  }
  return m;
}
/**
 * The ground rays the last drawn frame cast, and the vehicles that had a placed body in it (C1 fix 8): a vehicle without
 * a body is drawn at y = 0 on the ground, so it needs no ray, and the one `rapier.Ray` is reused for every cast.
 */
const rays = { cast: 0, placed: 0 };

/** Column-major 4x4 for a pose turned `yaw` (the sim's heading) with the model's +z along forward(yaw), scaled (sx, sy, sz). */
function write(m: Float32Array, i: number, x: number, y: number, z: number, c: number, s: number, sx = 1, sy = 1, sz = 1): void {
  const o = i * 16;
  m[o] = c * sx;
  m[o + 1] = 0;
  m[o + 2] = -s * sx;
  m[o + 3] = 0;
  m[o + 4] = 0;
  m[o + 5] = sy;
  m[o + 6] = 0;
  m[o + 7] = 0;
  m[o + 8] = s * sz;
  m[o + 9] = 0;
  m[o + 10] = c * sz;
  m[o + 11] = 0;
  m[o + 12] = x;
  m[o + 13] = y;
  m[o + 14] = z;
  m[o + 15] = 1;
}

/**
 * A bus's glowing parts as quads in the glow mesh, after the lamps: the interior light in each window bay down both sides
 * (warm at night, dark by day) and an amber destination board front and rear. S3: the light is drawn a bay at a time, in
 * the bay's own opening, so the mullions and the frames between them stay dark and the interior reads as a row of windows
 * rather than one lit band. The quads ride the sprung body: their axes and their centre go through the body's own basis.
 * Returns the next free index.
 */
function busGlow(m: Float32Array, colours: Float32Array, i: number, x: number, y: number, z: number, basis: Mat3, dark: number, glow: BusGlow): number {
  const [lx, ly, lz] = [basis[0]!, basis[1]!, basis[2]!];
  const [ux, uy, uz] = [basis[3]!, basis[4]!, basis[5]!];
  const [fx, fy, fz] = [basis[6]!, basis[7]!, basis[8]!];
  const lit = [0.02 + 0.8 * dark, 0.03 + 0.6 * dark, 0.04 + 0.32 * dark];
  const amber = [0.35 + 0.65 * dark, (0.35 + 0.65 * dark) * 0.52, 0.03];
  const quad = (local: [number, number, number], ax: [number, number, number], ay: [number, number, number], colour: number[]): void => {
    const at = apply(basis, local);
    writeQuad(m, i, [x + at[0], y + at[1], z + at[2]], ax, ay, [fx, fy, fz]);
    colours[i * 3] = colour[0]!;
    colours[i * 3 + 1] = colour[1]!;
    colours[i * 3 + 2] = colour[2]!;
    i++;
  };
  // A bay a quad, in the rows the design glazed: the light sits just outside the pane's face, so each bay is lit to its
  // own frame and the body-coloured mullions between bays stay in shadow.
  if (glow.rows) {
    for (const row of glow.rows) {
      const side = Math.sign(row.x);
      for (const [za, zb] of row.bays) {
        const [z0, z1] = [Math.min(za, zb) + 0.04, Math.max(za, zb) - 0.04];
        const length = z1 - z0;
        const height = row.y1 - row.y0 - 0.05;
        const mid = (z0 + z1) / 2;
        const midY = (row.y0 + row.y1) / 2;
        const xOut = Math.abs(row.x) * side;
        quad([xOut, midY, mid], [-lx * length * side, -ly * length * side, -lz * length * side], [ux * height, uy * height, uz * height], lit);
      }
    }
  }
  const { board } = glow;
  // The destination board's face, front and rear, a little outboard of the body.
  const [bw, bh] = [board.w, board.h];
  quad([0, board.y, board.z], [lx * bw, ly * bw, lz * bw], [ux * bh, uy * bh, uz * bh], amber);
  quad([0, board.y, -board.z], [-lx * bw, -ly * bw, -lz * bw], [ux * bh, uy * bh, uz * bh], amber);
  return i;
}

function instanced(geometry: BufferGeometry, material: MeshBasicMaterial | MeshLambertMaterial, capacity = CAPACITY * 2): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
  mesh.instanceColor.setUsage(DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Traffic at `target` vehicles (0 is off: no worker, nothing drawn, no bodies awake), around the car. It must sit inside
 * <DrivePhysics>. `car` gives the player's pose to the worker and is what the vehicles are bumped by.
 */
export function Traffic({ car, target, live }: { car: RefObject<CarHandle | null>; target: number; live: boolean }) {
  const { world, rapier } = useRapier();
  const { area } = useArea();
  const parts = useMemo(() => {
    // The instance's paint is applied only where a vertex is paintable: glass, plates, lamps and bumpers are baked, so a
    // red car does not come with red glass. The patch is the world's one instanced-Lambert program (instancedLambert.ts):
    // the stone, the tanks and the median take the same one, so this material adds no program of its own.
    // One program for every traffic body (near and far): the shared paint flag, the glass's sky reflection and the
    // paint's highlight (trafficMaterial.ts). It is its own program key, so the stone, the tanks, the median and the
    // people keep the shared instanced-Lambert program unchanged.
    const body = patchTrafficBody(new MeshLambertMaterial({ vertexColors: true }));
    // Pulled toward the eye a little, so a lit strip over the bus's glass doesn't fight it.
    const glow = new MeshBasicMaterial({ fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    // Near bodies and their wheels are separate instances: the body takes the roll, the pitch and the bob, the wheels take
    // the steering and the spin and stay on the road. A model's wheel is one geometry at its own radius and width, so an
    // instance needs no scale.
    const models = Object.fromEntries(
      MODEL_NAMES.map((name) => {
        const mesh = instanced(partsOf(name).body, body);
        mesh.name = `traffic-${name}-near`;
        return [name, mesh];
      }),
    ) as Record<ModelName, InstancedMesh>;
    const wheels = Object.fromEntries(
      MODEL_NAMES.map((name) => {
        const mesh = instanced(partsOf(name).wheel, body, CAPACITY * 6);
        mesh.name = `traffic-${name}-wheel`;
        return [name, mesh];
      }),
    ) as Record<ModelName, InstancedMesh>;
    // Past FAR_LOD m a vehicle is drawn with its far model: the same silhouette, a fifth of the triangles, the same material.
    const far = Object.fromEntries(
      MODEL_NAMES.map((name) => {
        const mesh = instanced(buildFarGeometry(name), body);
        mesh.name = `traffic-${name}-far`;
        return [name, mesh];
      }),
    ) as Record<ModelName, InstancedMesh>;
    const quad = new PlaneGeometry(1, 1);
    return {
      body,
      glow,
      models,
      far,
      wheels,
      heads: instanced(quad, glow, CAPACITY * 8),
      tails: instanced(quad, glow),
      // The indicators: an amber face at each corner of a vehicle whose route turns, blinking (S3).
      ind: instanced(quad, glow, CAPACITY * 4),
      // One instanced mesh's worth of contact shadows under the traffic, from the poses drawn each frame.
      shadows: contactShadowMesh(CAPACITY),
    };
  }, []);
  useEffect(() => {
    trackShadow(parts.shadows);
    return () => {
      for (const mesh of [...Object.values(parts.models), ...Object.values(parts.wheels), ...Object.values(parts.far), parts.heads, parts.tails, parts.ind]) mesh.dispose();
      for (const mesh of [...Object.values(parts.models), ...Object.values(parts.wheels), ...Object.values(parts.far)]) mesh.geometry.dispose();
      parts.heads.geometry.dispose();
      releaseShadowMesh(parts.shadows);
      parts.body.dispose();
      parts.glow.dispose();
    };
  }, [parts]);

  // Each model's wheel mounts, its wheelbase (front axle to rear) and the radius its spin divides by: the mounts the design
  // declares are the one source of truth (geometry, instances and the tests all read them).
  const wheelInfo = useMemo(() => {
    const out = {} as Record<ModelName, { mounts: readonly ReturnType<typeof wheelMounts>[number][]; base: number }>;
    for (const name of MODEL_NAMES) {
      const mounts = wheelMounts(name);
      const front = Math.max(...mounts.map((m) => m.z));
      const rear = Math.min(...mounts.map((m) => m.z));
      out[name] = { mounts, base: front - rear };
    }
    return out;
  }, []);
  const wheelR = useMemo(() => Object.fromEntries(MODEL_NAMES.map((n) => [n, wheelMounts(n)[0]!.radius])) as Record<ModelName, number>, []);
  const state = useRef({
    client: null as ReturnType<typeof createTrafficClient> | null,
    count: 0,
    target,
    live,
    made: 0,
    time: performance.now(),
  });
  state.current.target = target;
  state.current.live = live;
  // One pool of bodies a kind, each made once and disabled while no vehicle has it.
  const pools = useMemo(() => {
    const make = (kind: VehicleKind): Slot => {
      // Dynamic, so a hit shoves it (the servo brings it back); kept level and on the ground plane, so it can't be launched or tipped.
      const body = world.createRigidBody(
        rapier.RigidBodyDesc.dynamic()
          .setTranslation(0, -100, 0)
          .enabledTranslations(true, false, true)
          .enabledRotations(false, true, false)
          .setCanSleep(false)
          .setEnabled(false),
      );
      // The kind's first model is the envelope the pool is made from; a slot that is handed another model is refitted.
      const { half, centre } = colliderPlacement(MODEL_OF_KIND[kind][0]!);
      world.createCollider(
        rapier.ColliderDesc.cuboid(half.x, half.y, half.z)
          .setTranslation(centre.x, centre.y, centre.z)
          .setCollisionGroups(TRAFFIC_GROUPS)
          .setMass(MASS[kind])
          .setRestitution(0.1)
          .setFriction(0.4),
        body,
      );
      state.current.made++;
      const slot: Slot = { body, size: MODEL_OF_KIND[kind][0]!, far: false, placed: false, adopted: false, adoption: adoptionIdle() };
      if (QA) madeSlots.push(slot);
      return slot;
    };
    return Object.fromEntries(KINDS.map((kind) => [kind, createPool(() => make(kind))])) as Record<VehicleKind, ReturnType<typeof createPool<Slot>>>;
  }, [world, rapier]);
  // One ray for the traffic's life, reused for every vehicle's ground query (C1 fix 8): no per-frame allocation.
  const groundRay = useMemo(() => new rapier.Ray({ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }), [rapier]);
  // Where the car stands when the world opens: the worker seeds around it at once (C1 fix 3), so traffic is there at the
  // reveal even if the compile has held every page frame since.
  const spawnPose = useMemo<Player>(() => ({ x: area.spawn.position[0], z: area.spawn.position[2], heading: area.spawn.heading, speed: 0 }), [area]);
  // The worker: there while the target is above 0, and gone otherwise (and with the world).
  const enabled = target > 0;
  useEffect(() => {
    if (!enabled) return;
    const client = createTrafficClient({
      spawn: () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
      seed: SEED,
    });
    // The world isn't ready until traffic has its first snapshot (or a few seconds have passed): no cars pop in as it opens.
    trafficGate.begin(performance.now());
    client.start(state.current.target, packRoads(area.roads), area.roadInfo, spawnPose);
    client.setHold(!state.current.live);
    state.current.client = client;
    return () => {
      client.dispose();
      trafficGate.release();
      state.current.client = null;
      state.current.count = 0;
      for (const name of MODEL_NAMES) {
        parts.models[name].count = 0;
        parts.wheels[name].count = 0;
        parts.far[name].count = 0;
      }
      parts.heads.count = 0;
      parts.tails.count = 0;
      parts.ind.count = 0;
      parts.shadows.count = 0;
      motion.clear();
    };
  }, [enabled, parts, area, spawnPose]);
  // Off puts every body to sleep (not on the world's closing, when the physics world is already gone).
  useEffect(() => {
    if (!enabled) for (const kind of KINDS) pools[kind].sync([], free);
  }, [enabled, pools]);
  useEffect(() => {
    state.current.client?.setTarget(target);
  }, [target]);
  // Until the world is live (drawn, the door up) the sim stands still after its first step: nothing drives up to the car unseen.
  useEffect(() => {
    state.current.client?.setHold(!live);
  }, [live]);

  const player = useMemo<Player>(() => ({ ...spawnPose }), [spawnPose]);
  const ids = useMemo(() => ({ taxi: [] as number[], bus: [] as number[], car: [] as number[] }), []);
  // The worker has failed: nothing is placed or drawn from what it last said, and every body is let go.
  const failed = () => {
    const client = state.current.client;
    if (client?.state !== 'failed') return false;
    trafficGate.release();
    for (const kind of KINDS) pools[kind].sync([], free);
    return true;
  };
  // The physics clock follows the display's, advancing a step's worth each step, so a body's velocity is a step's own.
  useFrame(() => {
    const { client } = state.current;
    if (!client || failed()) return;
    const now = performance.now();
    spent.frame -= now;
    const body = car.current?.body;
    if (body) {
      const [at, q, v] = [body.translation(), body.rotation(), body.linvel()];
      const [fx, fz] = [2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)];
      player.x = at.x;
      player.z = at.z;
      player.heading = Math.atan2(-fx, -fz);
      player.speed = v.x * fx + v.z * fz;
      client.setPlayer(player, now);
    }
    if (client.arrived(now)) {
      trafficGate.release();
      const { out, count } = client.blend(now);
      for (const kind of KINDS) ids[kind].length = 0;
      for (let i = 0; i < count; i++) ids[KINDS[out[HEADER + i * STRIDE + F.kind]!]!].push(out[HEADER + i * STRIDE + F.id]!);
      for (const kind of KINDS) pools[kind].sync(ids[kind], free);
    }
    const clock = state.current;
    clock.time = Math.abs(now - clock.time) > 60 ? now : clock.time + (now - clock.time) * 0.1;
    spent.frame += performance.now();
  }, -3);

  useBeforePhysicsStep(() => {
    const { client } = state.current;
    if (!client || failed()) return;
    spent.step -= performance.now();
    state.current.time += STEP * 1000;
    const { out, count } = client.blend(state.current.time);
    for (let i = 0; i < count; i++) {
      const at = HEADER + i * STRIDE;
      const slot = pools[KINDS[out[at + F.kind]!]!].acquire(out[at + F.id]!);
      if (QA) poseOf.set(out[at + F.id]!, [out[at + F.x]!, out[at + F.z]!]);
      const [x, z, yaw, speed] = [out[at + F.x]!, out[at + F.z]!, out[at + F.yaw]!, out[at + F.speed]!];
      const { model } = lookOf(KINDS[out[at + F.kind]!]!, out[at + F.variant]!, out[at + F.id]!);
      // Each model of a kind has its own box (a double-decker is 2 m shorter and 1.6 m taller than a single-decker): the
      // collider is sized to the model the vehicle is drawn with as it is placed, not to its kind's envelope. Its height
      // goes through the *parent* (collider.ts): `setTranslation` left the previous model's offset behind, 0.625 m under
      // the road when a single-decker's slot took a double-decker.
      if (slot.size !== model) {
        fitCollider(slot.body.collider(0), model, MASS[KINDS[out[at + F.kind]!]!]);
        slot.size = model;
      }
      // Only vehicles near the car are in the physics world: a body costs the broad phase, and nothing far can be hit.
      const apart = Math.hypot(x - player.x, z - player.z);
      if (apart > (slot.placed ? PHYSICS_LEAVE : PHYSICS_RANGE)) {
        if (slot.placed) free(slot);
        continue;
      }
      const half = (yaw + Math.PI) / 2;
      if (!slot.placed) {
        slot.body.setEnabled(true);
        slot.body.setTranslation({ x, y: 0, z }, true);
        slot.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
        slot.body.setLinvel({ x: -Math.sin(yaw) * speed, y: 0, z: -Math.cos(yaw) * speed }, true);
        slot.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        slot.placed = true;
        slot.adopted = false;
        // A fresh body: the wheel spin and the lean of whatever vehicle had this slot before are not this one's.
        motion.delete(out[at + F.id]!);
        resetAdoption(slot.adoption);
        if (QA) owner.set(slot.body.collider(0).handle, out[at + F.id]!);
      } else {
        const [p, v, q, w] = [slot.body.translation(), slot.body.linvel(), slot.body.rotation(), slot.body.angvel()];
        const off = Math.hypot(p.x - x, p.z - z);
        // Shoved by the car: the sim takes the body's place and speed on its lane. One request a vehicle is outstanding at
        // a time, and its answer comes back in the worker's next snapshot (C1 fix 7): the page asks again only once that
        // answer is in, so however fast the physics runs a shove cannot cost a lane-graph scan a step. A refusal is not
        // re-sent until the back-off has passed (a body the sim will not seat stays under the servo until then).
        if (off < ADOPT_OFF / 2) {
          slot.adopted = false;
          resetAdoption(slot.adoption);
        }
        const apartCar = Math.hypot(p.x - player.x, p.z - player.z);
        if (askAdoption(slot.adoption, client.step, client.answer(out[at + F.id]!), off, slot.adopted ? ADOPT_AGAIN : ADOPT_OFF, apartCar < ADOPT_NEAR)) {
          slot.adopted = true;
          // Heading by where it is going if it is going anywhere (the car can spin it right round), else by where it points.
          const going = Math.hypot(v.x, v.z);
          const heading = going > 2 ? Math.atan2(-v.x, -v.z) : 2 * Math.atan2(q.y, q.w) - Math.PI;
          client.adopt(out[at + F.id]!, { x: p.x, z: p.z, heading, speed: going });
          // The sim has taken the body's pose and speed: the rendered speed jumps to the sim's, which is not a braking
          // or an acceleration event to lean into.
          motion.delete(out[at + F.id]!);
          if (QA) bump.adopts++;
        }
        if (off > SNAP_OFF && apartCar >= ADOPT_NEAR) {
          // Put back on its pose: a jump of metres in one frame, not a wheel spin of metres.
          motion.delete(out[at + F.id]!);
          slot.body.setTranslation({ x, y: 0, z }, true);
          slot.body.setLinvel({ x: -Math.sin(yaw) * speed, y: 0, z: -Math.cos(yaw) * speed }, true);
          continue;
        }
        const next = servoStep({ x: p.x, z: p.z, vx: v.x, vz: v.z, theta: 2 * Math.atan2(q.y, q.w), w: w.y }, { x, z, yaw, speed }, STEP);
        slot.body.setLinvel({ x: next.vx, y: 0, z: next.vz }, true);
        slot.body.setAngvel({ x: 0, y: next.w, z: 0 }, true);
        shove.max = Math.max(shove.max, off);
        if (QA) shove.by.set(out[at + F.id]!, [off, Math.hypot(v.x, v.z), speed, apart]);
        // Shoved far from its lane (the sim knows nothing of it): put it back on its pose, out of the way of whatever pushed it.
        if (off > RESET_OFF && apart > 15) {
          if (QA) {
            bump.resets.all++;
            const [dx, dz] = [x - player.x, z - player.z];
            const [fx, fz] = [-Math.sin(player.heading), -Math.cos(player.heading)];
            if (apart < 80 && (dx * fx + dz * fz) / apart > Math.cos(Math.PI / 3)) bump.resets.inView++;
          }
          free(slot);
        }
      }
    }
    spent.step += performance.now();
  });

  // QA's record of a bump: each physics step after the ram, until `bump.left` runs out.
  useAfterPhysicsStep(() => {
    if (!QA || bump.left <= 0) return;
    const [slot, drive] = [pools[bump.kind as VehicleKind].get(bump.id), car.current?.body];
    if (!drive) return;
    bump.left--;
    const v = drive.linvel();
    const [row, at] = [{ speed: Math.hypot(v.x, v.z), gap: Infinity, off: 0, touching: [] as string[], bodiless: [] as number[], carTouching: [] as string[], body: slot ? (slot.placed ? 'placed' : 'unplaced') : 'none', sim: shove.by.get(bump.id)?.[2] ?? -1, adopts: bump.adopts, yaw: 0, vec: [] as number[] }, drive.translation()];
    const mineCar = drive.collider(0);
    const near = new Set<string>();
    world.contactPairsWith(mineCar, (other) => {
      let live = false;
      world.contactPair(mineCar, other, (m) => {
        if (m.numSolverContacts() > 0) live = true;
      });
      if (!live) return;
      const [parent, who] = [other.parent(), owner.get(other.handle)];
      const b = who !== undefined ? KINDS.map((k) => pools[k].get(who)).find((q) => q?.placed)?.body : undefined;
      const pose = who !== undefined ? poseOf.get(who) : undefined;
      near.add(b && pose ? `traffic:${who}(off ${Math.hypot(b.translation().x - pose[0], b.translation().z - pose[1]).toFixed(1)},v ${Math.hypot(b.linvel().x, b.linvel().z).toFixed(1)})` : who !== undefined ? `traffic:${who}(stale)` : !parent ? 'lamp' : parent.isFixed() ? 'static' : `other(h${other.handle},${parent.isEnabled() ? 'on' : 'off'},${parent.translation().x.toFixed(0)},${parent.translation().z.toFixed(0)},away ${Math.hypot(parent.translation().x - drive.translation().x, parent.translation().z - drive.translation().z).toFixed(1)})`);
    });
    row.carTouching = [...near].sort();
    if (slot?.placed) {
      const [p, pose] = [slot.body.translation(), poseOf.get(bump.id)];
      row.gap = Math.hypot(p.x - at.x, p.z - at.z);
      const qb = slot.body.rotation();
      row.yaw = Math.round(((2 * Math.atan2(qb.y, qb.w) - Math.PI) * 180) / Math.PI);
      row.off = pose ? Math.hypot(p.x - pose[0], p.z - pose[1]) : 0;
      const bv = slot.body.linvel();
      row.vec = [p.x - (pose?.[0] ?? 0), p.z - (pose?.[1] ?? 0), bv.x, bv.z].map((n) => Math.round(n * 10) / 10);
      const mine = slot.body.collider(0);
      const touching = new Set<string>();
      world.contactPairsWith(mine, (other) => {
        let live = false;
        world.contactPair(mine, other, (m) => {
          if (m.numSolverContacts() > 0) live = true;
        });
        if (!live) return;
        const [parent, who] = [other.parent(), owner.get(other.handle)];
        touching.add(who !== undefined ? `traffic:${who}` : !parent ? 'lamp' : parent.handle === drive.handle ? 'car' : parent.isFixed() ? 'static' : 'other');
      });
      row.touching = [...touching].sort();
      for (const [id, pos] of poseOf) if (id !== bump.id && !KINDS.some((k) => pools[k].get(id)?.placed) && Math.hypot(pos[0] - p.x, pos[1] - p.z) < 6) row.bodiless.push(id);
    }
    bump.rows.push(row);
  });

  // Drawing: after the frame's physics, from the poses at the frame's time (a vehicle that has a body is drawn where it is, shoved or not).
  useFrame((frame, dt) => {
    const { client } = state.current;
    const reset = (): void => {
      for (const name of MODEL_NAMES) parts.models[name].count = 0;
      for (const name of MODEL_NAMES) parts.wheels[name].count = 0;
      for (const name of MODEL_NAMES) parts.far[name].count = 0;
      parts.heads.count = 0;
      parts.tails.count = 0;
      parts.ind.count = 0;
      parts.shadows.count = 0;
      state.current.count = 0;
    };
    if (!client || client.state === 'failed') {
      reset();
      // No traffic drawn, no ground rays cast: the counters are of the last drawn frame, and a trip with traffic off must
      // not go on reporting the trip before it (C1 fix 7).
      rays.cast = 0;
      rays.placed = 0;
      return;
    }
    spent.draw -= performance.now();
    // The sky the bodies reflect is the preset's own gradient, eased with `night` so a change of time of day turns the
    // glass and the paint over with everything else (trafficMaterial.ts).
    setTrafficSky(night.value, sun.set(poleSun.x, poleSun.y, poleSun.z));
    const { out, count } = client.blend(performance.now());
    const used = usedNear;
    const usedFar = countsFar;
    const usedWheels = countsWheel;
    for (const name of MODEL_NAMES) {
      used[name] = 0;
      usedFar[name] = 0;
      usedWheels[name] = 0;
    }
    // The frame's frustum: a vehicle outside it is not drawn at all (the simulation carries on, so nothing pops into
    // existence as the camera turns). This is what keeps 80 near cars' worth of detail off the GPU when they are behind.
    view.projections.multiplyMatrices(frame.camera.projectionMatrix, frame.camera.matrixWorldInverse);
    view.frustum.setFromProjectionMatrix(view.projections);
    let lights = 0;
    let glows = 0;
    let shadows = 0;
    let blinks = 0;
    let culled = 0;
    const dark = night.value;
    const head = 0.35 + 0.65 * dark;
    const tail = 0.3 + 0.4 * dark;
    // The indicators blink together (a 0.4 s on, 0.32 s off cycle), which is how a road full of cabs reads.
    const blink = performance.now() % 720 < 400;
    const [hm, tm] = [parts.heads.instanceMatrix.array as Float32Array, parts.tails.instanceMatrix.array as Float32Array];
    const [hc, tc] = [parts.heads.instanceColor!.array as Float32Array, parts.tails.instanceColor!.array as Float32Array];
    const im = parts.ind.instanceMatrix.array as Float32Array;
    const sm = parts.shadows.instanceMatrix.array as Float32Array;
    const sc = parts.shadows.instanceColor!.array as Float32Array;
    // One ray for the whole page, reused for every placed vehicle: the ground under it (the vehicles themselves are
    // dynamic, and passed). A vehicle with no body is on the ground already, so it costs no ray at all.
    rays.cast = 0;
    rays.placed = 0;
    for (let i = 0; i < count; i++) {
      const at = HEADER + i * STRIDE;
      const id = out[at + F.id]!;
      const kind = KINDS[out[at + F.kind]!]!;
      const { model, rgb } = lookOf(kind, out[at + F.variant]!, id);
      let x = out[at + F.x]!;
      let z = out[at + F.z]!;
      let yaw = out[at + F.yaw]!;
      let c = -Math.cos(yaw);
      let s = -Math.sin(yaw);
      let up = 0;
      const slot = pools[kind].get(id);
      const placed = slot?.placed === true;
      if (slot?.placed) {
        const p = slot.body.translation();
        const q = slot.body.rotation();
        // The body's yaw is the only rotation it has: its cos and sin straight from the quaternion, no atan2 round trip.
        x = p.x;
        z = p.z;
        c = q.w * q.w - q.y * q.y;
        s = 2 * q.w * q.y;
        up = p.y;
      }
      // Past FAR_ENTER m it is drawn with its far model: the same silhouette, a fifth of the triangles. It comes back to
      // the near model at FAR_LEAVE m (hysteresis), so a vehicle sitting on the line does not flicker between the two.
      const away = Math.hypot(x - player.x, z - player.z);
      if (slot) slot.far = isFar(slot.far, away);
      const far = slot ? slot.far : away > FAR_ENTER;
      // Off screen (behind the camera, past the edge, or beyond the far plane): no instance slot, no wheel, no lamp, no
      // shadow. Its body, if it has one, is still stepped and still collides.
      const size = MODEL_SIZE[model];
      view.sphere.center.set(x, size.height / 2 + up, z);
      view.sphere.radius = 0.5 * Math.hypot(size.length, size.height) + 0.3;
      if (!view.frustum.intersectsSphere(view.sphere)) {
        culled++;
        continue;
      }
      let basis: Mat3 = yawBasis(c, s);
      let bob = 0;
      if (!far) {
        const motion = motionOf(id, yaw, out[at + F.speed]!);
        stepMotion(motion, out[at + F.speed]!, yaw, dt, wheelR[model]);
        basis = bodyBasis(c, s, motion.pitch, motion.roll);
        bob = bobOf(motion);
        // The wheels: their mounts turned by the body's yaw only (they stay on the road while the body leans), the front
        // axle steered from the turn rate, every wheel spun by the distance it has covered.
        const info = wheelInfo[model];
        const steer = Math.max(-0.5, Math.min(0.5, (motion.yawRate * info.base) / Math.max(2, Math.abs(out[at + F.speed]!))));
        const wheelMesh = parts.wheels[model];
        const wm = wheelMesh.instanceMatrix.array as Float32Array;
        for (const mount of info.mounts) {
          const wb = wheelBasis(c, s, mount.steer ? steer : 0, motion.spin);
          const local = apply(yawBasis(c, s), [mount.x, mount.y, mount.z]);
          writeBasis(wm, usedWheels[model], [x + local[0], up + mount.y, z + local[2]], wb);
          (wheelMesh.instanceColor!.array as Float32Array).set(rgb, usedWheels[model] * 3);
          usedWheels[model]++;
        }
      }
      const mesh = far ? parts.far[model] : parts.models[model];
      const n = far ? usedFar[model]++ : used[model]++;
      writeBasis(mesh.instanceMatrix.array as Float32Array, n, [x, bob, z], basis);
      // Its contact shadow, from this same pose (a bumped body's included), on the ground under it; one instance always.
      // Only a vehicle with a body can be off the ground: the rest are drawn at y = 0, on it.
      let ground: GroundHit | null = null;
      if (placed) {
        rays.placed++;
        groundRay.origin.x = x;
        groundRay.origin.z = z;
        ground = world.castRayAndGetNormal(groundRay, 50, true, EXCLUDE_DYNAMIC);
        rays.cast++;
      }
      const groundY = ground ? 5 - ground.timeOfImpact : 0;
      const alpha = writeShadowPose(
        sm,
        shadows,
        x,
        up,
        z,
        s,
        c,
        MODEL_SIZE[model],
        groundY,
        ground ? ground.normal.x : 0,
        ground ? ground.normal.y : 1,
        ground ? ground.normal.z : 0,
      );
      sc[shadows * 3] = alpha;
      shadows++;
      (mesh.instanceColor!.array as Float32Array).set(rgb, n * 3);
      // The lamps and the bus's window glow ride the sprung body: their local offsets go through the body's own basis, so
      // a body that rolls in a turn takes its headlamps and its brake lamps with it (and so it does after a collision).
      const { head: h, tail: t, size: lamp } = LIGHTS[model];
      const braking = out[at + F.braking] === 1;
      // Lamps grow with distance, so a far car is a dot of light rather than nothing.
      const k = 1 + Math.min(away, 300) / 60;
      const [lx, ly, lz] = [basis[0]!, basis[1]!, basis[2]!];
      const [ux, uy, uz] = [basis[3]!, basis[4]!, basis[5]!];
      const [fx, fy, fz] = [basis[6]!, basis[7]!, basis[8]!];
      const origin = [x, bob, z];
      for (const side of SIDES) {
        const hp = apply(basis, [h[0] * side, h[1], h[2]]);
        writeQuad(hm, glows, [origin[0]! + hp[0], origin[1]! + hp[1], origin[2]! + hp[2]], [lx * lamp[0] * k, ly * lamp[0] * k, lz * lamp[0] * k], [ux * lamp[1] * k, uy * lamp[1] * k, uz * lamp[1] * k], [fx, fy, fz]);
        hc[glows * 3] = head;
        hc[glows * 3 + 1] = head * 0.94;
        hc[glows * 3 + 2] = head * 0.78;
        glows++;
        const tp = apply(basis, [t[0] * side, t[1], t[2]]);
        writeQuad(tm, lights, [origin[0]! + tp[0], origin[1]! + tp[1], origin[2]! + tp[2]], [-lx * lamp[0] * k, -ly * lamp[0] * k, -lz * lamp[0] * k], [ux * lamp[1] * k, uy * lamp[1] * k, uz * lamp[1] * k], [-fx, -fy, -fz]);
        tc[lights * 3] = braking ? 1 : tail;
        tc[lights * 3 + 1] = braking ? 0.07 : 0;
        tc[lights * 3 + 2] = braking ? 0.05 : 0;
        lights++;
        // The indicator on that side, if the route turns that way: at the tail's corner, and at the nose's, blinking.
        const indicator = out[at + F.indicator]!;
        const wanted = (side > 0 ? 1 : 2) === indicator;
        if (wanted && blink) {
          for (const [face, mount] of [
            ['tail', t],
            ['head', h],
          ] as const) {
            const ip = apply(basis, [mount[0] * side * 1.06, mount[1] + 0.03, mount[2] + (face === 'tail' ? -0.012 : 0.012)]);
            writeQuad(im, blinks, [origin[0]! + ip[0], origin[1]! + ip[1], origin[2]! + ip[2]], [lx * 0.16, ly * 0.16, lz * 0.16], [ux * 0.12, uy * 0.12, uz * 0.12], [fx, fy, fz]);
            im[blinks * 16 + 8] = fx * (face === 'tail' ? -1 : 1);
            im[blinks * 16 + 9] = fy * (face === 'tail' ? -1 : 1);
            im[blinks * 16 + 10] = fz * (face === 'tail' ? -1 : 1);
            blinks++;
          }
        }
      }
      const glow = GLOW[model];
      if (glow) glows = busGlow(hm, hc, glows, x, bob, z, basis, dark, glow);
    }
    for (const name of MODEL_NAMES) {
      for (const [set, counts] of [
        [parts.models, used],
        [parts.far, usedFar],
        [parts.wheels, usedWheels],
      ] as const) {
        const mesh = set[name];
        mesh.count = counts[name];
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor!.needsUpdate = true;
      }
    }
    parts.heads.count = glows;
    parts.tails.count = lights;
    parts.ind.count = blinks;
    parts.shadows.count = shadows;
    parts.shadows.instanceMatrix.needsUpdate = true;
    parts.shadows.instanceColor!.needsUpdate = true;
    for (const mesh of [parts.heads, parts.tails, parts.ind]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
    drawn.culled = culled;
    drawn.near = MODEL_NAMES.reduce((sum, name) => sum + used[name], 0);
    drawn.wheels = MODEL_NAMES.reduce((sum, name) => sum + usedWheels[name], 0);
    state.current.count = Math.min(count, CAPACITY);
    spent.draw += performance.now();
  }, -1);

  useEffect(() => {
    if (!QA) return;
    const nearest = (kind?: string, pick = 0) => {
      // A negative pick is the slowest of the six nearest (the one a car is sure to catch up with).
      const slowest = pick < 0;
      const client = state.current.client;
      const at = car.current?.body.translation();
      if (!client || !at || state.current.count === 0) return null;
      const { out, count } = client.blend(performance.now());
      const found: (NonNullable<ReturnType<GarageTrafficQa['nearest']>> & { speed: number })[] = [];
      for (let i = 0; i < count; i++) {
        const o = HEADER + i * STRIDE;
        if (kind && KINDS[out[o + F.kind]!] !== kind) continue;
        found.push({
          distance: Math.hypot(out[o + F.x]! - at.x, out[o + F.z]! - at.z),
          x: out[o + F.x]!,
          z: out[o + F.z]!,
          yaw: out[o + F.yaw]!,
          kind: KINDS[out[o + F.kind]!]!,
          id: out[o + F.id]!,
          model: lookOf(KINDS[out[o + F.kind]!]!, out[o + F.variant]!, out[o + F.id]!).model,
          speed: out[o + F.speed]!,
        });
      }
      found.sort((a, b) => a.distance - b.distance);
      if (pick >= 1000) return found.find((entry) => entry.id === pick - 1000) ?? null;
      return slowest ? found.slice(0, 6).sort((a, b) => a.speed - b.speed)[0] ?? null : found[pick] ?? null;
    };
    const hooks: GarageTrafficQa = {
      count: () => state.current.count,
      spent: () => ({ ...spent }),
      target: () => state.current.target,
      state: () => state.current.client?.state ?? 'off',
      workers: () => ({ ...workerStats }),
      nearest,
      ahead: (range = 200) => {
        const client = state.current.client;
        if (!client) return 0;
        const { out, count } = client.blend(performance.now());
        const [fx, fz] = [-Math.sin(player.heading), -Math.cos(player.heading)];
        let n = 0;
        for (let i = 0; i < count; i++) {
          const [dx, dz] = [out[HEADER + i * STRIDE + F.x]! - player.x, out[HEADER + i * STRIDE + F.z]! - player.z];
          const d = Math.hypot(dx, dz);
          if (d <= range && d > 1e-6 && (dx * fx + dz * fz) / d > Math.cos((70 * Math.PI) / 180)) n++;
        }
        return n;
      },
      distances: () => {
        const at = car.current?.body.translation();
        const client = state.current.client;
        if (!client || !at) return [];
        const { out, count } = client.blend(performance.now());
        return Array.from({ length: count }, (_, i) => Math.hypot(out[HEADER + i * STRIDE + F.x]! - at.x, out[HEADER + i * STRIDE + F.z]! - at.z));
      },
      ram: (kind, gap = 10, speed = 30, pick = 0, steps = 180) => {
        shove.max = 0;
        bump.resets = { all: 0, inView: 0 };
        bump.adopts = 0;
        const [near, body] = [nearest(kind, pick), car.current?.body];
        if (!near || !body) return false;
        Object.assign(bump, { id: near.id, kind: near.kind, left: steps, rows: [] });
        const [fx, fz] = [-Math.sin(near.yaw), -Math.cos(near.yaw)];
        const half = (near.yaw + Math.PI) / 2;
        body.setTranslation({ x: near.x - fx * gap, y: body.translation().y, z: near.z - fz * gap }, true);
        body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
        body.setLinvel({ x: fx * speed, y: 0, z: fz * speed }, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        return true;
      },
      carSpeed: () => {
        const v = car.current?.body.linvel();
        return v ? Math.hypot(v.x, v.z) : 0;
      },
      shoved: () => shove.max,
      displace: (metres) => {
        const at = car.current?.body.translation();
        if (!at) return -1;
        let best: { id: number; d: number; slot: Slot } | null = null;
        for (const k of KINDS)
          for (const [id, d] of poseOf) {
            const slot = pools[k].get(id);
            if (!slot?.placed) continue;
            const p = slot.body.translation();
            const away = Math.hypot(p.x - at.x, p.z - at.z);
            if (away >= 17 && (!best || away < best.d)) best = { id, d: away, slot };
          }
        if (!best) return -1;
        const p = best.slot.body.translation();
        best.slot.body.setTranslation({ x: p.x + metres, y: 0, z: p.z }, true);
        return best.id;
      },
      lag: () => performance.now() - state.current.time,
      recording: () => ({ id: bump.id, done: bump.left <= 0, rows: bump.rows }),
      resets: () => ({ ...bump.resets, adopts: bump.adopts }),
      pavement: (range = 150) => {
        const [client, at] = [state.current.client, car.current?.body.translation()];
        if (!client || !at) return { vehicles: 0, over: 0, at: [] };
        const { out, count } = client.blend(performance.now());
        const found: [number, string, number, number][] = [];
        let vehicles = 0;
        for (let i = 0; i < count; i++) {
          const o = HEADER + i * STRIDE;
          const [x, z, yaw, kind] = [out[o + F.x]!, out[o + F.z]!, out[o + F.yaw]!, KINDS[out[o + F.kind]!]!];
          if (Math.hypot(x - at.x, z - at.z) > range) continue;
          vehicles++;
          const { model } = lookOf(kind, out[o + F.variant]!, out[o + F.id]!);
          const { length, width } = MODEL_SIZE[model];
          const [fx, fz] = [-Math.sin(yaw), -Math.cos(yaw)];
          const over = [[1, 1], [1, -1], [-1, 1], [-1, -1]].some(([a, b]) => {
            const [cx, cz] = [x + fx * a * (length / 2) - fz * b * (width / 2), z + fz * a * (length / 2) + fx * b * (width / 2)];
            // Fixed colliders only (the dynamic bodies are the other vehicles).
            const hit = world.castRay(new rapier.Ray({ x: cx, y: 5, z: cz }, { x: 0, y: -1, z: 0 }), 10, true, rapier.QueryFilterFlags.EXCLUDE_DYNAMIC);
            return hit !== null && 5 - hit.timeOfImpact > 0.1;
          });
          if (over) found.push([out[o + F.id]!, kind, Math.round(x), Math.round(z)]);
        }
        return { vehicles, over: found.length, at: found };
      },
      shoves: () => [...shove.by].map(([id, v]) => [id, ...v.map((n) => Math.round(n * 10) / 10)]),
      rays: () => ({ ...rays }),
      drawn: () => ({ ...drawn }),
      motion: (id) => {
        const m = motion.get(id);
        return m ? { spin: m.spin, accel: m.accel, roll: m.roll, pitch: m.pitch, yawRate: m.yawRate, distance: m.distance } : null;
      },
      /** Whether the traffic gate's cap, not its first snapshot, was what let the world open. */
      timedOut: () => trafficGate.timedOut(),
      bodies: () => ({
        active: KINDS.reduce((n, k) => n + pools[k].active, 0),
        made: state.current.made,
        // Bodies no vehicle has that still sit above the ground somewhere: the car can run into them.
        strays: madeSlots.filter((slot) => !slot.placed && slot.body.translation().y > -50).length,
      }),
    };
    Object.assign(window, { garageTraffic: hooks });
    return () => {
      delete (window as { garageTraffic?: GarageTrafficQa }).garageTraffic;
    };
  }, [car, pools]);

  return (
    <>
      {MODEL_NAMES.map((name) => (
        <primitive key={name} object={parts.models[name]} />
      ))}
      {MODEL_NAMES.map((name) => (
        <primitive key={`wheel-${name}`} object={parts.wheels[name]} />
      ))}
      {MODEL_NAMES.map((name) => (
        <primitive key={`far-${name}`} object={parts.far[name]} />
      ))}
      <primitive object={parts.heads} />
      <primitive object={parts.tails} />
      <primitive object={parts.ind} />
      <primitive object={parts.shadows} />
    </>
  );
}
