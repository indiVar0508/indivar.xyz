import { useRapier, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, type RefObject } from 'react';
import { QA } from '../qa';

/** What tests read from the drive world, as `window.garageWorld` (with `?qa`). */
export interface GarageWorldQa {
  /** Rigid bodies in the physics world. */
  bodies: () => number;
  /** Where the car's body is, in metres, or null before it exists. */
  carPosition: () => [number, number, number] | null;
}

/** Exposes the physics world to tests while mounted inside the world's physics. */
export function useWorldQa(car: RefObject<RapierRigidBody | null>): void {
  const { world } = useRapier();
  useEffect(() => {
    if (!QA) return;
    const hooks: GarageWorldQa = {
      bodies: () => world.bodies.len(),
      carPosition: () => {
        const at = car.current?.translation();
        return at ? [at.x, at.y, at.z] : null;
      },
    };
    Object.assign(window, { garageWorld: hooks });
    return () => {
      delete (window as { garageWorld?: GarageWorldQa }).garageWorld;
    };
  }, [world, car]);
}
