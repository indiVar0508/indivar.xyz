// Mumbai's traffic in the drive world (M2 T2): the worker's vehicles drawn as one InstancedMesh a model (and one for the
// headlights, one for the tail lights), and a kinematic Rapier body each, from a pool, that the car can bump.
import { useFrame } from '@react-three/fiber';
import { useAfterPhysicsStep, useBeforePhysicsStep, useRapier, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, ShaderChunk, type BufferGeometry } from 'three';
import { QA } from '../../qa';
import { useArea } from '../Area';
import type { CarHandle } from '../Car';
import { STEP } from '../carPhysics';
import { TRAFFIC_GROUPS } from '../groups';
import { night } from '../night';
import { askAdoption, adoptionIdle, resetAdoption, type Adoption } from './adoption';
import { createTrafficClient, workerStats, type WorkerLike } from './client';
import { trafficGate } from './gate';
import { colliderPlacement, fitCollider, LIFT } from './collider';
import { buildFarGeometry, buildGeometry, FAR_ENTER, GLOW, isFar, LIGHTS, lookOf, MASS, MODEL_OF_KIND, MODEL_SIZE, MODELS, type BusGlow, type ModelName } from './models';
import { createPool } from './pool';
import { packRoads } from './roads';
import { servoStep } from './servo';
import { F, HEADER, KINDS, STRIDE } from './snapshot';
import type { Player, VehicleKind } from './sim';
import { contactShadowMesh, releaseShadowMesh, trackShadow } from '../components/ContactShadows';
import { EXCLUDE_DYNAMIC, writeShadowPose } from '../components/contactShadow';

/** Vehicles the meshes have room for: above the largest target (80). */
const CAPACITY = 96;
const MODEL_NAMES = Object.keys(MODELS) as ModelName[];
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
  /** Distance (m) from the car to the nearest vehicle, and its pose, or null. */
  nearest: (kind?: string, pick?: number) => {
    distance: number;
    x: number;
    z: number;
    yaw: number;
    kind: string;
    id: number;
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
 * A bus's glowing parts as quads in the glow mesh, after the lamps: each window band's strips down the sides (warm at
 * night, dark by day) and an amber destination board front and rear. (x, z) is the bus's centre, (c, s) its turn as
 * `write` takes it. Local axes in the world: left (c, 0, -s), up, forward (s, 0, c). Every matrix is written straight
 * into the buffer: this runs for every bus every frame, so it allocates nothing. Returns the next free index.
 */
function busGlow(m: Float32Array, colours: Float32Array, i: number, x: number, z: number, c: number, s: number, dark: number, glow: BusGlow): number {
  const lit = [0.02 + 0.8 * dark, 0.03 + 0.6 * dark, 0.04 + 0.32 * dark];
  const amber = [0.35 + 0.65 * dark, (0.35 + 0.65 * dark) * 0.52, 0.03];
  const quad = (px: number, py: number, pz: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, nx: number, ny: number, nz: number): void => {
    const o = i * 16;
    m[o] = ax; m[o + 1] = ay; m[o + 2] = az; m[o + 3] = 0;
    m[o + 4] = bx; m[o + 5] = by; m[o + 6] = bz; m[o + 7] = 0;
    m[o + 8] = nx; m[o + 9] = ny; m[o + 10] = nz; m[o + 11] = 0;
    m[o + 12] = px; m[o + 13] = py; m[o + 14] = pz; m[o + 15] = 1;
    colours[i * 3] = lit[0]!;
    colours[i * 3 + 1] = lit[1]!;
    colours[i * 3 + 2] = lit[2]!;
    i++;
  };
  for (const w of glow.windows) {
    const length = w.z1 - w.z0;
    const height = w.y1 - w.y0;
    const mid = (w.z0 + w.z1) / 2;
    const y = (w.y0 + w.y1) / 2;
    // The left side (x > 0) faces left (normal = left) and its width runs backward; the right side mirrors both.
    const side = w.x > 0 ? 1 : -1;
    quad(x + c * w.x + s * mid, y, z - s * w.x + c * mid, -s * length * side, 0, -c * length * side, 0, height, 0, c * side, 0, -s * side);
  }
  const { board } = glow;
  // The destination board's face, front and rear, a little outboard of the body.
  const [bw, bh] = [board.w, board.h];
  quad(x + s * board.z, board.y, z + c * board.z, c * bw, 0, -s * bw, 0, bh, 0, s, 0, c);
  quad(x - s * board.z, board.y, z - c * board.z, -c * bw, 0, s * bw, 0, bh, 0, -s, 0, -c);
  colours[i * 3] = amber[0]!;
  colours[i * 3 + 1] = amber[1]!;
  colours[i * 3 + 2] = amber[2]!;
  colours[(i + 1) * 3] = amber[0]!;
  colours[(i + 1) * 3 + 1] = amber[1]!;
  colours[(i + 1) * 3 + 2] = amber[2]!;
  return i + 2;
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
    const body = new MeshLambertMaterial({
      vertexColors: true,
    });
    // The instance's paint is applied only where a vertex is paintable: glass, plates, lamps and bumpers are baked, so a
    // red car does not come with red glass. It is still the one shared Lambert program.
    // three's own colour chunk multiplies every vertex by the instance colour; this one multiplies only the paintable ones.
    // three's own colour chunk multiplies every vertex by the instance colour; this one only the paintable ones.
    const colourChunk = ShaderChunk.color_vertex.replace('vColor.rgb *= instanceColor.rgb;', 'vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, vPaint );');
    body.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float paint;\nvarying float vPaint;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint = paint;')
        .replace('#include <color_vertex>', colourChunk);
    };
    // Pulled toward the eye a little, so a lit strip over the bus's glass doesn't fight it.
    const glow = new MeshBasicMaterial({ fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const models = Object.fromEntries(MODEL_NAMES.map((name) => [name, instanced(buildGeometry(name), body)])) as Record<ModelName, InstancedMesh>;
    // Past FAR_LOD m a vehicle is drawn with its far model: the same silhouette, a fifth of the triangles, the same material.
    const far = Object.fromEntries(MODEL_NAMES.map((name) => [name, instanced(buildFarGeometry(name), body)])) as Record<ModelName, InstancedMesh>;
    const quad = new PlaneGeometry(1, 1);
    return {
      body,
      glow,
      models,
      far,
      heads: instanced(quad, glow, CAPACITY * 8),
      tails: instanced(quad, glow),
      // One instanced mesh's worth of contact shadows under the traffic, from the poses drawn each frame.
      shadows: contactShadowMesh(CAPACITY),
    };
  }, []);
  useEffect(() => {
    trackShadow(parts.shadows);
    return () => {
      for (const mesh of [...Object.values(parts.models), ...Object.values(parts.far), parts.heads, parts.tails]) mesh.dispose();
      for (const mesh of [...Object.values(parts.models), ...Object.values(parts.far)]) mesh.geometry.dispose();
      parts.heads.geometry.dispose();
      releaseShadowMesh(parts.shadows);
      parts.body.dispose();
      parts.glow.dispose();
    };
  }, [parts]);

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
      for (const name of MODEL_NAMES) parts.models[name].count = 0;
      for (const name of MODEL_NAMES) parts.far[name].count = 0;
      parts.heads.count = 0;
      parts.tails.count = 0;
      parts.shadows.count = 0;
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
          if (QA) bump.adopts++;
        }
        if (off > SNAP_OFF && apartCar >= ADOPT_NEAR) {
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
  useFrame(() => {
    const { client } = state.current;
    if (!client || client.state === 'failed') {
      for (const name of MODEL_NAMES) parts.models[name].count = 0;
      for (const name of MODEL_NAMES) parts.far[name].count = 0;
      parts.heads.count = 0;
      parts.tails.count = 0;
      parts.shadows.count = 0;
      state.current.count = 0;
      // No traffic drawn, no ground rays cast: the counters are of the last drawn frame, and a trip with traffic off must
      // not go on reporting the trip before it (C1 fix 7).
      rays.cast = 0;
      rays.placed = 0;
      return;
    }
    spent.draw -= performance.now();
    const { out, count } = client.blend(performance.now());
    const used = usedNear;
    const usedFar = countsFar;
    for (const name of MODEL_NAMES) {
      used[name] = 0;
      usedFar[name] = 0;
    }
    let lights = 0;
    let glows = 0;
    let shadows = 0;
    const dark = night.value;
    const head = 0.35 + 0.65 * dark;
    const tail = 0.3 + 0.4 * dark;
    const [hm, tm] = [parts.heads.instanceMatrix.array as Float32Array, parts.tails.instanceMatrix.array as Float32Array];
    const [hc, tc] = [parts.heads.instanceColor!.array as Float32Array, parts.tails.instanceColor!.array as Float32Array];
    const sm = parts.shadows.instanceMatrix.array as Float32Array;
    const sc = parts.shadows.instanceColor!.array as Float32Array;
    // One ray for the whole page, reused for every placed vehicle: the ground under it (the vehicles themselves are
    // dynamic, and passed). A vehicle with no body is on the ground already, so it costs no ray at all.
    rays.cast = 0;
    rays.placed = 0;
    for (let i = 0; i < Math.min(count, CAPACITY); i++) {
      const at = HEADER + i * STRIDE;
      const kind = KINDS[out[at + F.kind]!]!;
      const { model, rgb } = lookOf(kind, out[at + F.variant]!, out[at + F.id]!);
      let x = out[at + F.x]!;
      let z = out[at + F.z]!;
      let c = -Math.cos(out[at + F.yaw]!);
      let s = -Math.sin(out[at + F.yaw]!);
      let up = 0;
      const slot = pools[kind].get(out[at + F.id]!);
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
      const mesh = far ? parts.far[model] : parts.models[model];
      const n = far ? usedFar[model]++ : used[model]++;
      write(mesh.instanceMatrix.array as Float32Array, n, x, 0, z, c, s);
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
      const { head: h, tail: t, size } = LIGHTS[model];
      const braking = out[at + F.braking] === 1;
      // Lamps grow with distance, so a far car is a dot of light rather than nothing.
      const k = 1 + Math.min(away, 300) / 60;
      for (const side of SIDES) {
        write(hm, glows, x + c * h[0] * side + s * h[2], h[1], z - s * h[0] * side + c * h[2], c, s, size[0] * k, size[1] * k, 1);
        hc[glows * 3] = head;
        hc[glows * 3 + 1] = head * 0.94;
        hc[glows * 3 + 2] = head * 0.78;
        glows++;
        write(tm, lights, x + c * t[0] * side + s * t[2], t[1], z - s * t[0] * side + c * t[2], -c, -s, size[0] * k, size[1] * k, 1);
        tc[lights * 3] = braking ? 1 : tail;
        tc[lights * 3 + 1] = braking ? 0.07 : 0;
        tc[lights * 3 + 2] = braking ? 0.05 : 0;
        lights++;
      }
      const glow = GLOW[model];
      if (glow) glows = busGlow(hm, hc, glows, x, z, c, s, dark, glow);
    }
    for (const name of MODEL_NAMES) {
      for (const [set, counts] of [[parts.models, used], [parts.far, usedFar]] as const) {
        const mesh = set[name];
        mesh.count = counts[name];
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor!.needsUpdate = true;
      }
    }
    parts.heads.count = glows;
    parts.tails.count = lights;
    parts.shadows.count = shadows;
    parts.shadows.instanceMatrix.needsUpdate = true;
    parts.shadows.instanceColor!.needsUpdate = true;
    for (const mesh of [parts.heads, parts.tails]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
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
        <primitive key={`far-${name}`} object={parts.far[name]} />
      ))}
      <primitive object={parts.heads} />
      <primitive object={parts.tails} />
      <primitive object={parts.shadows} />
    </>
  );
}
