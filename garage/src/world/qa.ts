import { useThree } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import { useWorld } from '@runek/core';
import { useEffect, useRef, type RefObject } from 'react';
import type { BufferGeometry, Material, Mesh, Object3D } from 'three';
import { DRIVE_IO } from '../engine/p60';
import { QA } from '../qa';
import type { CarHandle } from './Car';
import { driveIo, place } from './carPhysics';

/** What tests read from the drive world, as `window.garageWorld` (with `?qa`). */
export interface GarageWorldQa {
  /** Rigid bodies in the physics world. */
  bodies: () => number;
  /** Where the car's body is, in metres, or null before it exists. */
  carPosition: () => [number, number, number] | null;
  /** The car's speed over the ground (km/h), gear (−1 R, 0 N, 1–6) and revs, or null before the car exists. */
  carDrive: () => { kmh: number; gear: number; rpm: number } | null;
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
  /** Stands the car at (x, z), turned `yaw` about +y (0 faces +z), at rest. */
  placeCar: (x: number, z: number, yaw: number) => void;
}

/** Exposes the physics world and the car (its handle in `car`) to tests while mounted inside the world's physics. */
export function useWorldQa(car: RefObject<CarHandle | null>): void {
  const { world, rapier } = useRapier();
  const gl = useThree((state) => state.gl);
  const hours = useWorld().time.hours;
  const time = useRef(hours);
  useEffect(() => {
    time.current = hours;
  }, [hours]);
  useEffect(() => {
    if (!QA) return;
    const hooks: GarageWorldQa = {
      bodies: () => world.bodies.len(),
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
      worldTime: () => time.current,
      groundAt: (x, z) => {
        const hit = world.castRay(new rapier.Ray({ x, y: 5, z }, { x: 0, y: -1, z: 0 }), 50, true, undefined, undefined, undefined, car.current?.body);
        return hit ? 5 - hit.timeOfImpact : null;
      },
      programs: () => gl.info.programs?.length ?? 0,
      ray: (o, d, max) => world.castRay(new rapier.Ray({ x: o[0], y: o[1], z: o[2] }, { x: d[0], y: d[1], z: d[2] }), max, true, undefined, undefined, undefined, car.current?.body)?.timeOfImpact ?? null,
      render: () => ({ calls: gl.info.render.calls, triangles: gl.info.render.triangles }),
      placeCar: (x, z, yaw) => car.current?.body && place(car.current.body, x, z, yaw),
    };
    Object.assign(window, { garageWorld: hooks });
    return () => {
      delete (window as { garageWorld?: GarageWorldQa }).garageWorld;
    };
  }, [world, rapier, car, gl]);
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
  /** Tiles fetched and decoded (kept for the next drive), of `totalTiles`. */
  loadedTiles: () => number;
  /** Tiles in the scene with their colliders, in the world that is open, or the last that was. */
  attachedTiles: () => number;
  totalTiles: () => number;
  /** Streamed tiles that failed for good. */
  failedTiles: () => string[];
  /** The streaming queue: tiles waiting for a fetch slot, in flight, and decoded but not yet attached. */
  queue: () => { queued: number; inFlight: number; ready: number };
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
    loadedTiles: () => areaQa.loaded(),
    attachedTiles: () => areaQa.attached,
    totalTiles: () => areaQa.total,
    failedTiles: () => areaQa.failed(),
    queue: () => areaQa.queue(),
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
