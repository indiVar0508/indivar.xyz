import { useRapier } from '@react-three/rapier';
import { useWorld } from '@runek/core';
import { useEffect, useRef, type RefObject } from 'react';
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
