// Mumbai's traffic in the drive world (M2 T2): the worker's vehicles drawn as one InstancedMesh a model (and one for the
// headlights, one for the tail lights), and a kinematic Rapier body each, from a pool, that the car can bump.
import { useFrame } from '@react-three/fiber';
import { useBeforePhysicsStep, useRapier, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, type BufferGeometry } from 'three';
import { QA } from '../../qa';
import { useArea } from '../Area';
import type { CarHandle } from '../Car';
import { STEP } from '../carPhysics';
import { night } from '../night';
import { createTrafficClient, workerStats, type WorkerLike } from './client';
import { trafficGate } from './gate';
import { buildGeometry, BUS_GLOW, LIGHTS, lookOf, MASS, MODELS, SIZE, type ModelName } from './models';
import { createPool } from './pool';
import { packRoads } from './roads';
import { servoStep } from './servo';
import { F, HEADER, KINDS, STRIDE } from './snapshot';
import type { Player, VehicleKind } from './sim';

/** Vehicles the meshes have room for: above the largest target (80). */
const CAPACITY = 96;
const MODEL_NAMES = Object.keys(MODELS) as ModelName[];
/** One seed for every visit (QA may pick another with `?trafficSeed=`, to find a bus for a screenshot). */
const SEED = (QA && Number(new URLSearchParams(location.search).get('trafficSeed'))) || 20261214;
/** A physics body's collider sits this far above the ground so it never grazes the road or catches a 0.15 m kerb. */
const LIFT = 0.2;
const OLD_LIFT = 0.12;
/** Vehicles within this many metres of the car are dynamic bodies (until 10 m farther), so it can shove them; the rest have none awake. */
const PHYSICS_RANGE = 25;
const PHYSICS_LEAVE = 35;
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
  nearest: () => {
    distance: number;
    x: number;
    z: number;
    yaw: number;
    kind: string;
  } | null;
  /** Puts the car `gap` m (10) behind the nearest vehicle (of `kind`, if given), facing it, at `speed` m/s (30): a bump to test, or a close-up. Whether there was one. */
  ram: (kind?: string, gap?: number, speed?: number) => boolean;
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
  bodies: () => { active: number; made: number };
}

type Slot = { body: RapierRigidBody; placed: boolean };
/** The most any vehicle has been shoved off its sim pose since the last `ram` (m): QA reads it. */
const shove = { max: 0, by: new Map<number, number[]>() };

// The worker counts outlive the world, so a test can see its workers were ended with it.
if (QA) Object.assign(window, { garageTrafficWorkers: () => ({ ...workerStats }) });

/** A body no vehicle has: out of the simulation until it is next placed. */
const free = (slot: Slot): void => {
  slot.body.setEnabled(false);
  slot.placed = false;
};
const SIDES = [1, -1];
/** Milliseconds the traffic's own callbacks have taken on the page's thread (QA reads it). */
const spent = { frame: 0, step: 0, draw: 0 };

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

/** A column-major 4x4 from three axis columns (each already scaled) and a position. */
function frame(m: Float32Array, i: number, [tx, ty, tz]: number[], a: number[], b: number[], n: number[]): void {
  const o = i * 16;
  m.set([a[0]!, a[1]!, a[2]!, 0, b[0]!, b[1]!, b[2]!, 0, n[0]!, n[1]!, n[2]!, 0, tx!, ty!, tz!, 1], o);
}

/**
 * The bus's glowing parts as quads in the glow mesh, after the lamps: a lit window strip down each side (warm at night, dark by
 * day) and an amber destination board front and rear. (x, z) is the bus's centre, (c, s) its turn as `write` takes it.
 * Local axes in the world: left (c, 0, -s), up, forward (s, 0, c). Returns the next free index.
 */
function busGlow(m: Float32Array, colours: Float32Array, i: number, x: number, z: number, c: number, s: number, dark: number): number {
  const { windowX, window: w, boardZ, board } = BUS_GLOW;
  const [left, up, ahead] = [
    [c, 0, -s],
    [0, 1, 0],
    [s, 0, c],
  ];
  const at = (lx: number, ly: number, lz: number) => [x + c * lx + s * lz, ly, z - s * lx + c * lz];
  const scale = (v: number[], k: number) => v.map((e) => e * k);
  const [length, height, mid] = [w.z1 - w.z0, w.y1 - w.y0, (w.z0 + w.z1) / 2];
  // The left side faces left (normal = left): width runs backward; the right side faces right.
  frame(m, i, at(windowX, (w.y0 + w.y1) / 2, mid), scale(ahead, -length), scale(up, height), left);
  frame(m, i + 1, at(-windowX, (w.y0 + w.y1) / 2, mid), scale(ahead, length), scale(up, height), scale(left, -1));
  const lit = [0.02 + 0.8 * dark, 0.03 + 0.6 * dark, 0.04 + 0.32 * dark];
  colours.set(lit, i * 3);
  colours.set(lit, (i + 1) * 3);
  const amber = [0.35 + 0.65 * dark, (0.35 + 0.65 * dark) * 0.52, 0.03];
  frame(m, i + 2, at(0, board.y, boardZ), scale(left, board.w), scale(up, board.h), ahead);
  frame(m, i + 3, at(0, board.y, -boardZ), scale(left, -board.w), scale(up, board.h), scale(ahead, -1));
  colours.set(amber, (i + 2) * 3);
  colours.set(amber, (i + 3) * 3);
  return i + 4;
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
    // Pulled toward the eye a little, so a lit strip over the bus's glass doesn't fight it.
    const glow = new MeshBasicMaterial({ fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const models = Object.fromEntries(MODEL_NAMES.map((name) => [name, instanced(buildGeometry(name), body)])) as Record<ModelName, InstancedMesh>;
    const quad = new PlaneGeometry(1, 1);
    return {
      body,
      glow,
      models,
      heads: instanced(quad, glow, CAPACITY * 3),
      tails: instanced(quad, glow),
    };
  }, []);
  useEffect(
    () => () => {
      for (const mesh of [...Object.values(parts.models), parts.heads, parts.tails]) mesh.dispose();
      for (const mesh of Object.values(parts.models)) mesh.geometry.dispose();
      parts.heads.geometry.dispose();
      parts.body.dispose();
      parts.glow.dispose();
    },
    [parts],
  );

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
      const { length, width, height } = SIZE[kind];
      // Dynamic, so a hit shoves it (the servo brings it back); kept level and on the ground plane, so it can't be launched or tipped.
      const body = world.createRigidBody(
        rapier.RigidBodyDesc.dynamic()
          .setTranslation(0, -100, 0)
          .enabledTranslations(true, false, true)
          .enabledRotations(false, true, false)
          .setCanSleep(false)
          .setEnabled(false),
      );
      // Lifted from the ground by LIFT, but with its top where it was at the old 0.12 m lift: the car meets it as before.
      const tall = height - (LIFT - OLD_LIFT);
      world.createCollider(
        rapier.ColliderDesc.cuboid(width / 2, tall / 2, length / 2)
          .setTranslation(0, tall / 2 + LIFT, 0)
          .setMass(MASS[kind])
          .setRestitution(0.1)
          .setFriction(0.4),
        body,
      );
      state.current.made++;
      return { body, placed: false };
    };
    return Object.fromEntries(KINDS.map((kind) => [kind, createPool(() => make(kind))])) as Record<VehicleKind, ReturnType<typeof createPool<Slot>>>;
  }, [world, rapier]);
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
    client.start(state.current.target, packRoads(area.roads), area.roadInfo);
    client.setHold(!state.current.live);
    state.current.client = client;
    return () => {
      client.dispose();
      trafficGate.release();
      state.current.client = null;
      state.current.count = 0;
      for (const mesh of [...Object.values(parts.models), parts.heads, parts.tails]) mesh.count = 0;
    };
  }, [enabled, parts, area]);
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

  const player = useMemo<Player>(() => ({ x: 0, z: 0, heading: 0, speed: 0 }), []);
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
      const [x, z, yaw, speed] = [out[at + F.x]!, out[at + F.z]!, out[at + F.yaw]!, out[at + F.speed]!];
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
      } else {
        const [p, v, q, w] = [slot.body.translation(), slot.body.linvel(), slot.body.rotation(), slot.body.angvel()];
        const next = servoStep({ x: p.x, z: p.z, vx: v.x, vz: v.z, theta: 2 * Math.atan2(q.y, q.w), w: w.y }, { x, z, yaw, speed }, STEP);
        slot.body.setLinvel({ x: next.vx, y: 0, z: next.vz }, true);
        slot.body.setAngvel({ x: 0, y: next.w, z: 0 }, true);
        const off = Math.hypot(p.x - x, p.z - z);
        shove.max = Math.max(shove.max, off);
        if (QA) shove.by.set(out[at + F.id]!, [off, Math.hypot(v.x, v.z), speed, apart]);
        // Shoved far from its lane (the sim knows nothing of it): put it back on its pose, out of the way of whatever pushed it.
        if (off > RESET_OFF && apart > 15) free(slot);
      }
    }
    spent.step += performance.now();
  });

  // Drawing: after the frame's physics, from the poses at the frame's time (a vehicle that has a body is drawn where it is, shoved or not).
  useFrame(() => {
    const { client } = state.current;
    if (!client || client.state === 'failed') {
      for (const mesh of [...Object.values(parts.models), parts.heads, parts.tails]) mesh.count = 0;
      state.current.count = 0;
      return;
    }
    spent.draw -= performance.now();
    const { out, count } = client.blend(performance.now());
    const used = { taxi: 0, bus: 0, hatchback: 0, sedan: 0, suv: 0 } as Record<ModelName, number>;
    let lights = 0;
    let glows = 0;
    const dark = night.value;
    const head = 0.35 + 0.65 * dark;
    const tail = 0.3 + 0.4 * dark;
    const [hm, tm] = [parts.heads.instanceMatrix.array as Float32Array, parts.tails.instanceMatrix.array as Float32Array];
    const [hc, tc] = [parts.heads.instanceColor!.array as Float32Array, parts.tails.instanceColor!.array as Float32Array];
    for (let i = 0; i < Math.min(count, CAPACITY); i++) {
      const at = HEADER + i * STRIDE;
      const kind = KINDS[out[at + F.kind]!]!;
      const { model, rgb } = lookOf(kind, out[at + F.variant]!, out[at + F.id]!);
      const mesh = parts.models[model];
      const n = used[model]++;
      let [x, z, c, s] = [out[at + F.x]!, out[at + F.z]!, -Math.cos(out[at + F.yaw]!), -Math.sin(out[at + F.yaw]!)];
      const slot = pools[kind].get(out[at + F.id]!);
      if (slot?.placed) {
        const [p, q] = [slot.body.translation(), slot.body.rotation()];
        const theta = 2 * Math.atan2(q.y, q.w);
        [x, z, c, s] = [p.x, p.z, Math.cos(theta), Math.sin(theta)];
      }
      write(mesh.instanceMatrix.array as Float32Array, n, x, 0, z, c, s);
      (mesh.instanceColor!.array as Float32Array).set(rgb, n * 3);
      const { head: h, tail: t, size } = LIGHTS[model];
      const braking = out[at + F.braking] === 1;
      // Lamps grow with distance, so a far car is a dot of light rather than nothing.
      const k = 1 + Math.min(Math.hypot(x - player.x, z - player.z), 300) / 60;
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
      if (model === 'bus') glows = busGlow(hm, hc, glows, x, z, c, s, dark);
    }
    for (const name of MODEL_NAMES) {
      const mesh = parts.models[name];
      mesh.count = used[name];
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
    parts.heads.count = glows;
    parts.tails.count = lights;
    for (const mesh of [parts.heads, parts.tails]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
    state.current.count = Math.min(count, CAPACITY);
    spent.draw += performance.now();
  }, -1);

  useEffect(() => {
    if (!QA) return;
    const nearest = (kind?: string) => {
      const client = state.current.client;
      const at = car.current?.body.translation();
      if (!client || !at || state.current.count === 0) return null;
      const { out, count } = client.blend(performance.now());
      let best: {
        distance: number;
        x: number;
        z: number;
        yaw: number;
        kind: string;
      } | null = null;
      for (let i = 0; i < count; i++) {
        const o = HEADER + i * STRIDE;
        const distance = Math.hypot(out[o + F.x]! - at.x, out[o + F.z]! - at.z);
        if (kind && KINDS[out[o + F.kind]!] !== kind) continue;
        if (!best || distance < best.distance)
          best = {
            distance,
            x: out[o + F.x]!,
            z: out[o + F.z]!,
            yaw: out[o + F.yaw]!,
            kind: KINDS[out[o + F.kind]!]!,
          };
      }
      return best;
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
      ram: (kind, gap = 10, speed = 30) => {
        shove.max = 0;
        const [near, body] = [nearest(kind), car.current?.body];
        if (!near || !body) return false;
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
          const { length, width } = SIZE[kind];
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
      bodies: () => ({
        active: KINDS.reduce((n, k) => n + pools[k].active, 0),
        made: state.current.made,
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
      <primitive object={parts.heads} />
      <primitive object={parts.tails} />
    </>
  );
}
