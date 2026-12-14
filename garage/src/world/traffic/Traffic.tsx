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
import { buildGeometry, LIGHTS, lookOf, MODELS, SIZE, type ModelName } from './models';
import { createPool } from './pool';
import { packRoads } from './roads';
import { F, HEADER, KINDS, STRIDE } from './snapshot';
import type { Player, VehicleKind } from './sim';

/** Vehicles the meshes have room for: above the largest target (80). */
const CAPACITY = 96;
const MODEL_NAMES = Object.keys(MODELS) as ModelName[];
const SEED = 20261214;
/** A physics body's collider sits this far above the ground so it never grazes the road. */
const LIFT = 0.12;
/** Vehicles farther than this (m) from the car have no body awake. */
const PHYSICS_RANGE = 50;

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
  /** Physics bodies in use now, and made over the page's life. */
  bodies: () => { active: number; made: number };
}

type Slot = { body: RapierRigidBody; placed: boolean };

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

function instanced(geometry: BufferGeometry, material: MeshBasicMaterial | MeshLambertMaterial): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, CAPACITY * 2);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(CAPACITY * 2 * 3).fill(1), 3);
  mesh.instanceColor.setUsage(DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Traffic at `target` vehicles (0 is off: no worker, nothing drawn, no bodies awake), around the car. It must sit inside
 * <DrivePhysics>. `car` gives the player's pose to the worker and is what the vehicles are bumped by.
 */
export function Traffic({ car, target }: { car: RefObject<CarHandle | null>; target: number }) {
  const { world, rapier } = useRapier();
  const { area } = useArea();
  const parts = useMemo(() => {
    const body = new MeshLambertMaterial({
      vertexColors: true,
    });
    const glow = new MeshBasicMaterial({ fog: false, toneMapped: false });
    const models = Object.fromEntries(MODEL_NAMES.map((name) => [name, instanced(buildGeometry(name), body)])) as Record<ModelName, InstancedMesh>;
    const quad = new PlaneGeometry(1, 1);
    return {
      body,
      glow,
      models,
      heads: instanced(quad, glow),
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
    made: 0,
    time: performance.now(),
  });
  state.current.target = target;
  // One pool of bodies a kind, each made once and disabled while no vehicle has it.
  const pools = useMemo(() => {
    const make = (kind: VehicleKind): Slot => {
      const { length, width, height } = SIZE[kind];
      const body = world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -100, 0).setEnabled(false));
      world.createCollider(rapier.ColliderDesc.cuboid(width / 2, height / 2, length / 2).setTranslation(0, height / 2 + LIFT, 0), body);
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
      spawn: () =>
        new Worker(new URL('./worker.ts', import.meta.url), {
          type: 'module',
        }) as unknown as WorkerLike,
      seed: SEED,
    });
    client.start(state.current.target, packRoads(area.roads), area.roadInfo);
    state.current.client = client;
    return () => {
      client.dispose();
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

  const player = useMemo<Player>(() => ({ x: 0, z: 0, heading: 0, speed: 0 }), []);
  const ids = useMemo(() => ({ taxi: [] as number[], bus: [] as number[], car: [] as number[] }), []);
  // The physics clock follows the display's, advancing a step's worth each step, so a body's velocity is a step's own.
  useFrame(() => {
    const { client } = state.current;
    if (!client) return;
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
    if (!client) return;
    spent.step -= performance.now();
    state.current.time += STEP * 1000;
    const { out, count } = client.blend(state.current.time);
    for (let i = 0; i < count; i++) {
      const at = HEADER + i * STRIDE;
      const slot = pools[KINDS[out[at + F.kind]!]!].acquire(out[at + F.id]!);
      // Only vehicles near the car are in the physics world: a moving body costs the broad phase, and nothing far can be bumped.
      const apart = Math.hypot(out[at + F.x]! - player.x, out[at + F.z]! - player.z);
      if (apart > (slot.placed ? PHYSICS_RANGE + 20 : PHYSICS_RANGE)) {
        if (slot.placed) free(slot);
        continue;
      }
      const half = (out[at + F.yaw]! + Math.PI) / 2;
      const [x, z, qy, qw] = [out[at + F.x]!, out[at + F.z]!, Math.sin(half), Math.cos(half)];
      if (!slot.placed) {
        slot.body.setEnabled(true);
        slot.body.setTranslation({ x, y: 0, z }, true);
        slot.body.setRotation({ x: 0, y: qy, z: 0, w: qw }, true);
        slot.placed = true;
      } else {
        slot.body.setNextKinematicTranslation({ x, y: 0, z });
        slot.body.setNextKinematicRotation({ x: 0, y: qy, z: 0, w: qw });
      }
    }
    spent.step += performance.now();
  });

  // Drawing: after the frame's physics, from the poses at the frame's time.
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
    const dark = night.value;
    const head = 0.35 + 0.65 * dark;
    const tail = 0.3 + 0.4 * dark;
    const [hm, tm] = [parts.heads.instanceMatrix.array as Float32Array, parts.tails.instanceMatrix.array as Float32Array];
    const [hc, tc] = [parts.heads.instanceColor!.array as Float32Array, parts.tails.instanceColor!.array as Float32Array];
    for (let i = 0; i < Math.min(count, CAPACITY); i++) {
      const at = HEADER + i * STRIDE;
      const { model, rgb } = lookOf(KINDS[out[at + F.kind]!]!, out[at + F.variant]!);
      const mesh = parts.models[model];
      const n = used[model]++;
      const [x, z, yaw] = [out[at + F.x]!, out[at + F.z]!, out[at + F.yaw]!];
      const [c, s] = [-Math.cos(yaw), -Math.sin(yaw)];
      write(mesh.instanceMatrix.array as Float32Array, n, x, 0, z, c, s);
      (mesh.instanceColor!.array as Float32Array).set(rgb, n * 3);
      const { head: h, tail: t, size } = LIGHTS[model];
      const braking = out[at + F.braking] === 1;
      for (const side of SIDES) {
        write(hm, lights, x + c * h[0] * side + s * h[2], h[1], z - s * h[0] * side + c * h[2], c, s, size[0], size[1], 1);
        hc[lights * 3] = head;
        hc[lights * 3 + 1] = head * 0.94;
        hc[lights * 3 + 2] = head * 0.78;
        write(tm, lights, x + c * t[0] * side + s * t[2], t[1], z - s * t[0] * side + c * t[2], -c, -s, size[0], size[1], 1);
        tc[lights * 3] = braking ? 1 : tail;
        tc[lights * 3 + 1] = braking ? 0.07 : 0;
        tc[lights * 3 + 2] = braking ? 0.05 : 0;
        lights++;
      }
    }
    for (const name of MODEL_NAMES) {
      const mesh = parts.models[name];
      mesh.count = used[name];
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
    parts.heads.count = parts.tails.count = lights;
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
      distances: () => {
        const at = car.current?.body.translation();
        const client = state.current.client;
        if (!client || !at) return [];
        const { out, count } = client.blend(performance.now());
        return Array.from({ length: count }, (_, i) => Math.hypot(out[HEADER + i * STRIDE + F.x]! - at.x, out[HEADER + i * STRIDE + F.z]! - at.z));
      },
      ram: (kind, gap = 10, speed = 30) => {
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
