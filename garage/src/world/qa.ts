import { useRapier } from '@react-three/rapier';
import { useWorld } from '@runek/core';
import { useEffect, useRef, type RefObject } from 'react';
import type { BufferGeometry, Material, Mesh, Object3D } from 'three';
import { DRIVE_IO } from '../engine/p60';
import { QA } from '../qa';
import type { CarHandle } from './Car';
import { driveIo } from './carPhysics';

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
}

/** Exposes the physics world and the car (its handle in `car`) to tests while mounted inside the world's physics. */
export function useWorldQa(car: RefObject<CarHandle | null>): void {
  const { world } = useRapier();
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
    };
    Object.assign(window, { garageWorld: hooks });
    return () => {
      delete (window as { garageWorld?: GarageWorldQa }).garageWorld;
    };
  }, [world, car]);
}

/**
 * What tests read of the area's cache, as `window.garageArea` (with `?qa`). The cache outlives the world, and so does
 * this, so a test can look at it after the world unmounts.
 */
export interface GarageAreaQa {
  /** The area's geometries and its (shared) materials. */
  parts: () => number;
  /** How many of them have been disposed: three's 'dispose' event has reached them. */
  disposed: () => number;
  /** How many are held by a renderer: three's renderer listens for 'dispose' on each part it uploads, until it comes. */
  held: () => number;
}

type Part = (BufferGeometry | Material) & { _listeners?: { dispose?: unknown[] } };

/** Watches the loaded area's scenes for tests (`window.garageArea`), with a 'dispose' listener of its own on each part. */
export function watchArea(scenes: Object3D[]): void {
  if (!QA) return;
  const parts = new Set<Part>();
  for (const scene of scenes) {
    scene.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      parts.add(mesh.geometry);
      parts.add(mesh.material as Material);
    });
  }
  const disposed = new Set<Part>();
  for (const part of parts) (part as BufferGeometry).addEventListener('dispose', () => disposed.add(part));
  const hooks: GarageAreaQa = {
    parts: () => parts.size,
    disposed: () => disposed.size,
    // Each part has this watcher's listener; any other is a renderer's.
    held: () => [...parts].filter((part) => (part._listeners?.dispose?.length ?? 0) > 1).length,
  };
  Object.assign(window, { garageArea: hooks });
}
