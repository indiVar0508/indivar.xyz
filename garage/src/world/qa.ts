import { useRapier, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, type RefObject } from 'react';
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
  /** The car's speed over the ground (km/h), gear (−1 R, 0 N, 1–6) and revs, or null without the car's page engine. */
  carDrive: () => { kmh: number; gear: number; rpm: number } | null;
}

/** Exposes the physics world to tests while mounted inside the world's physics: `car` is a bare body or the Car's handle. */
export function useWorldQa(car: RefObject<RapierRigidBody | CarHandle | null>): void {
  const { world } = useRapier();
  useEffect(() => {
    if (!QA) return;
    const handle = () => (car.current && 'sim' in car.current ? car.current : null);
    const hooks: GarageWorldQa = {
      bodies: () => world.bodies.len(),
      carPosition: () => {
        const at = (handle()?.body ?? (car.current as RapierRigidBody | null))?.translation();
        return at ? [at.x, at.y, at.z] : null;
      },
      carDrive: () => {
        const sim = handle()?.sim;
        if (!sim) return null;
        const io = driveIo(sim);
        return { kmh: Math.abs(io[DRIVE_IO.speed]!) * 3.6, gear: io[DRIVE_IO.gear]!, rpm: io[DRIVE_IO.rpm]! };
      },
    };
    Object.assign(window, { garageWorld: hooks });
    return () => {
      delete (window as { garageWorld?: GarageWorldQa }).garageWorld;
    };
  }, [world, car]);
}
