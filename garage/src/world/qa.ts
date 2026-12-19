import { useFrame, useThree } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import { useWorld } from '@runek/core';
import { useEffect, useRef, type RefObject } from 'react';
import { Box3, Vector3, type BufferGeometry, type Camera, type Material, type Mesh, type Object3D } from 'three';
import { DRIVE_IO } from '../engine/p60';
import { QA } from '../qa';
import type { CarHandle } from './Car';
import { beginShadowFrame, shadowStats, shadowSubmissions, type ShadowStats } from './components/ContactShadows';
import { driveIo, place, scripted } from './carPhysics';
import { shoreUniforms } from './shoreTexture';

/** Shift pulses the car has been given (QA): a pad bumper pressed behind the curtain must not be one of them. */
export const shiftPulses = { count: 0 };

/** What tests read from the drive world, as `window.garageWorld` (with `?qa`). */
export interface GarageWorldQa {
  /** Rigid bodies in the physics world. */
  bodies: () => number;
  /** Colliders in the physics world (lamps are colliders without a body): a viewport change must not add any. */
  colliders: () => number;
  /** Where the car's body is, in metres, or null before it exists. */
  carPosition: () => [number, number, number] | null;
  /** The car's speed over the ground (km/h), gear (−1 R, 0 N, 1–6) and revs, or null before the car exists. */
  carDrive: () => { kmh: number; gear: number; rpm: number } | null;
  /** The car's rigid body as the handling probe reads it: where and how it lies, how fast it moves and turns, and each
   *  wheel's slip ratio (FL FR RL RR), or null before the car exists. */
  carState: () => {
    at: [number, number, number];
    turn: [number, number, number, number];
    velocity: [number, number, number];
    angular: [number, number, number];
    slip: number[];
    compression: number[];
    steer: number;
  } | null;
  /** Runek's world time (hours, 0-24), as its day and night components read it. */
  worldTime: () => number;
  /** The height of the collision ground at (x, z), found by a ray down from 5 m (the car's body ignored), or null where there is none. */
  groundAt: (x: number, z: number) => number | null;
  /** How many shader programs the renderer holds: it must not grow once the world is ready (nothing recompiles as the car drives). */
  programs: () => number;
  /** The distance along a ray from (ox, oy, oz) toward (dx, dy, dz) (unit) to the first collider, within `max` m, the car's body ignored; null for none. */
  ray: (o: [number, number, number], d: [number, number, number], max: number) => number | null;
  /** What the renderer drew last frame: draw calls and triangles. */
  render: () => { calls: number; triangles: number };
  /** The vehicles' contact shadows (M3 V1): meshes, live instances, and what the last rendered frame actually submitted. */
  shadows: () => ShadowStats & { draws: number; drawn: number };
  /** The player's car's shadow instance (x, y, z, alpha), or null before it is written. */
  carShadow: () => { x: number; y: number; z: number; alpha: number } | null;
  /** The tail lamps' and the road behind the car's screen positions (drawing-buffer pixels), for the pixel probe: the road
   *  point is `behind` m behind the car's centre (2.5 by default, which is just past the rear bumper at 2.2 m). */
  lampScreens: (behind?: number) => { tail: [number, number]; tailBox: [number, number, number, number]; road: [number, number] } | null;
  /** The drawn scene and its camera, for a test that measures what the fog hides (the no-pop check, G2). */
  scene: () => Object3D;
  camera: () => Camera;
  /** The world takes input and sound only once the curtain has lifted (not merely when it paints under it). */
  live: () => boolean;
  /** The driving keys are listening: only while `live`, and never while the garage's HUD is still mounted. */
  keys: () => boolean;
  /**
   * Gear-shift pulses the car has been given since the world mounted: nothing the pad queued behind the curtain may be
   * one of them (C1 fix 5, round 2).
   */
  shifts: () => number;
  /** Drives the car from a script instead of the driver (the handling probe), or gives it back to the driver with null. */
  driveTest: (inputs: { throttle: number; brake: number; steer: number; handbrake: number } | null) => void;
  /** Stands the car at (x, z), turned `yaw` about +y (0 faces +z), at rest. */
  placeCar: (x: number, z: number, yaw: number) => void;
}

/** Exposes the physics world and the car (its handle in `car`) to tests while mounted inside the world's physics. */
export function useWorldQa(car: RefObject<CarHandle | null>, live = false, keys?: RefObject<unknown | null>): void {
  const { world, rapier } = useRapier();
  const liveNow = useRef(live);
  liveNow.current = live;
  const keyHandler = useRef(keys);
  keyHandler.current = keys;
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const hours = useWorld().time.hours;
  const time = useRef(hours);
  const drawnShadows = useRef({ draws: 0, instances: 0 });
  useEffect(() => {
    time.current = hours;
  }, [hours]);
  // Close the shadow meshes' renderer frame after the car and traffic have written their instances, before the draw.
  useFrame(() => {
    beginShadowFrame();
    drawnShadows.current = shadowSubmissions();
  });
  useEffect(() => {
    if (!QA) return;
    const hooks: GarageWorldQa = {
      bodies: () => world.bodies.len(),
      colliders: () => world.colliders.len(),
      carPosition: () => {
        const at = car.current?.body?.translation();
        return at ? [at.x, at.y, at.z] : null;
      },
      carDrive: () => {
        const sim = car.current?.sim;
        if (!sim) return null;
        const io = driveIo(sim);
        return { kmh: Math.abs(io[DRIVE_IO.speed]!) * 3.6, gear: io[DRIVE_IO.gear]!, rpm: io[DRIVE_IO.rpm]! };
      },
      carState: () => {
        const handle = car.current;
        const at = handle?.body?.translation();
        if (!handle || !at) return null;
        const q = handle.body.rotation();
        const v = handle.body.linvel();
        const w = handle.body.angvel();
        return {
          at: [at.x, at.y, at.z],
          turn: [q.x, q.y, q.z, q.w],
          velocity: [v.x, v.y, v.z],
          angular: [w.x, w.y, w.z],
          slip: [0, 1, 2, 3].map((i) => driveIo(handle.sim)[DRIVE_IO.slip(i)]!),
          // The suspension's compression (m) per wheel: at the crate's TRAVEL it is on the bump stop, which is a kerb or
          // a wall rather than a manoeuvre.
          compression: [0, 1, 2, 3].map((i) => driveIo(handle.sim)[DRIVE_IO.compression(i)]!),
          steer: driveIo(handle.sim)[DRIVE_IO.steerAngle]!,
        };
      },
      worldTime: () => time.current,
      groundAt: (x, z) => {
        const hit = world.castRay(new rapier.Ray({ x, y: 5, z }, { x: 0, y: -1, z: 0 }), 50, true, undefined, undefined, undefined, car.current?.body);
        return hit ? 5 - hit.timeOfImpact : null;
      },
      programs: () => gl.info.programs?.length ?? 0,
      ray: (o, d, max) => world.castRay(new rapier.Ray({ x: o[0], y: o[1], z: o[2] }, { x: d[0], y: d[1], z: d[2] }), max, true, undefined, undefined, undefined, car.current?.body)?.timeOfImpact ?? null,
      render: () => ({ calls: gl.info.render.calls, triangles: gl.info.render.triangles }),
      shadows: () => ({ ...shadowStats(), draws: drawnShadows.current.draws, drawn: drawnShadows.current.instances }),
      carShadow: () => {
        const mesh = car.current?.shadow;
        if (!mesh || mesh.count < 1) return null;
        const m = mesh.instanceMatrix.array as Float32Array;
        return { x: m[12]!, y: m[13]!, z: m[14]!, alpha: mesh.instanceColor ? (mesh.instanceColor.array as Float32Array)[0]! : 1 };
      },
      lampScreens: (behind = 2.5) => {
        const root = car.current?.object;
        const at = car.current?.body?.translation();
        if (!root || !at) return null;
        const project = (x: number, y: number, z: number): [number, number] => {
          const point = new Vector3(x, y, z).project(camera);
          return [(point.x * 0.5 + 0.5) * gl.domElement.width, (0.5 - point.y * 0.5) * gl.domElement.height];
        };
        // The tail-lamp assembly's own box (the meshes tagged by carLamps.ts), projected at its centre.
        const box = new Box3();
        let found = false;
        root.traverse((object) => {
          const mesh = object as Mesh;
          if (!mesh.isMesh || mesh.userData.lamp !== 'tail') return;
          box.expandByObject(mesh);
          found = true;
        });
        if (!found) return null;
        const centre = box.getCenter(new Vector3());
        const q = car.current!.body.rotation();
        // The whole box on screen, so the probe can read the lamps themselves rather than the gap between them.
        let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const x of [box.min.x, box.max.x])
          for (const y of [box.min.y, box.max.y])
            for (const z of [box.min.z, box.max.z]) {
              const [sx, sy] = project(x, y, z);
              minX = Math.min(minX, sx);
              minY = Math.min(minY, sy);
              maxX = Math.max(maxX, sx);
              maxY = Math.max(maxY, sy);
            }
        const forwardX = 2 * (q.x * q.z + q.w * q.y);
        const forwardZ = 1 - 2 * (q.x * q.x + q.y * q.y);
        const roadAt = (d: number): [number, number] => {
          // Just behind the rear bumper (the bumper is about 2.2 m back), on the ground the shadow query finds.
          const [x, z] = [at.x - forwardX * d, at.z - forwardZ * d];
          const hit = world.castRay(new rapier.Ray({ x, y: 5, z }, { x: 0, y: -1, z: 0 }), 50, true, rapier.QueryFilterFlags.EXCLUDE_DYNAMIC);
          return project(x, (hit ? 5 - hit.timeOfImpact : 0) + 0.02, z);
        };
        return { tail: project(centre.x, centre.y, centre.z), tailBox: [minX, minY, maxX, maxY] as [number, number, number, number], road: roadAt(behind) };
      },
      scene: () => scene,
      camera: () => camera,
      live: () => liveNow.current,
      keys: () => keyHandler.current?.current != null,
      shifts: () => shiftPulses.count,
      driveTest: (inputs) => {
        scripted.inputs = inputs;
      },
      placeCar: (x, z, yaw) => car.current?.body && place(car.current.body, x, z, yaw),
    };
    Object.assign(window, { garageWorld: hooks });
    return () => {
      delete (window as { garageWorld?: GarageWorldQa }).garageWorld;
    };
  }, [world, rapier, car, gl, scene, camera]);
}

/**
 * What tests read of the area's cache and its streaming, as `window.garageArea` (with `?qa`). The cache outlives the
 * world, and so does this, so a test can look at it after the world unmounts.
 */
export interface GarageAreaQa {
  /** The area's geometries and its (shared) materials, of the tiles loaded so far. */
  parts: () => number;
  /** How many of them have been disposed: three's 'dispose' event has reached them. */
  disposed: () => number;
  /** How many are held by a renderer: three's renderer listens for 'dispose' on each part it uploads, until it comes. */
  held: () => number;
  /** The tiles that make the world ready (names). */
  nearTiles: () => string[];
  /** How the ready set was worked out (G2 fix 2): the start camera's aspect, and the fog depth it looked out to. */
  readyView: () => { aspect: number; reach: number } | null;
  /** Tiles fetched and decoded (kept for the next drive), of `totalTiles`. */
  loadedTiles: () => number;
  /** Tiles in the scene with their colliders, in the world that is open, or the last that was. */
  attachedTiles: () => number;
  totalTiles: () => number;
  /** Streamed tiles that failed for good. */
  failedTiles: () => string[];
  /** The streaming queue: tiles waiting for a fetch slot, in flight, and decoded but not yet attached. */
  queue: () => { queued: number; inFlight: number; ready: number };
  /** 1 once the coast's field is in the shaders (0: open water): LD1fix awaits it before the reveal. */
  shoreFieldReady: () => number;
}

type Part = (BufferGeometry | Material) & { _listeners?: { dispose?: unknown[] } };

/** What the hooks report once the area is gone. Made here, not where the area closes: a closure there keeps the area's renderer. */
export const noFailed = (): string[] => [];
export const noQueue = () => ({ queued: 0, inFlight: 0, ready: 0 });

/** What the area's loading and streaming report for the hooks above. */
export const areaQa = {
  parts: new Set<Part>(),
  disposed: new Set<Part>(),
  near: [] as string[],
  readyView: null as { aspect: number; reach: number } | null,
  total: 0,
  loaded: () => 0,
  attached: 0,
  failed: noFailed,
  queue: noQueue,
};

/** Watches a loaded tile's scene for tests (`window.garageArea`), with a 'dispose' listener of its own on each part. */
export function watchTile(scene: Object3D): void {
  if (!QA) return;
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    for (const part of [mesh.geometry, mesh.material as Material] as Part[]) {
      if (areaQa.parts.has(part)) continue;
      areaQa.parts.add(part);
      (part as BufferGeometry).addEventListener('dispose', () => areaQa.disposed.add(part));
    }
  });
  const hooks: GarageAreaQa = {
    parts: () => areaQa.parts.size,
    disposed: () => areaQa.disposed.size,
    // Each part has this watcher's listener; any other is a renderer's.
    held: () => [...areaQa.parts].filter((part) => (part._listeners?.dispose?.length ?? 0) > 1).length,
    nearTiles: () => areaQa.near,
    readyView: () => areaQa.readyView,
    loadedTiles: () => areaQa.loaded(),
    attachedTiles: () => areaQa.attached,
    totalTiles: () => areaQa.total,
    failedTiles: () => areaQa.failed(),
    queue: () => areaQa.queue(),
    shoreFieldReady: () => shoreUniforms.uFieldReady.value,
  };
  Object.assign(window, { garageArea: hooks });
}

/** What the night's lamps report for the hooks below. */
export const nightQa = {
  /** Lamp posts in the scene, over the tiles that are attached. */
  instances: 0,
  lights: () => ({ count: 0, assigned: 0, at: [] as [number, number][] }),
};

/** What tests read of the night, as `window.garageNight` (with `?qa`). */
export interface GarageNightQa {
  /** Lamp posts attached (they come with their tiles). */
  lampInstances: () => number;
  /** The real lights through runek's pool: how many there are, how many are held on a lamp, and where (x, z). */
  lights: () => { count: number; assigned: number; at: [number, number][] };
}

if (QA) {
  const hooks: GarageNightQa = { lampInstances: () => nightQa.instances, lights: () => nightQa.lights() };
  Object.assign(window, { garageNight: hooks });
}
