// The traffic's sizes (M3 TR1): one table for the sim (which spaces vehicles by kind) and the page (which sizes each
// body's collider and contact shadow from the model it draws). Kept in a module of its own so the worker, which imports
// the sim, never pulls three's geometry code in with it.
import type { VehicleKind } from './sim';

/** The models the traffic is drawn with. */
export type ModelName = 'taxi' | 'bus' | 'decker' | 'hatchback' | 'sedan' | 'suv';

export type Size = { length: number; width: number; height: number };

/**
 * The sim's size of each kind (m): the body it gives a vehicle, and the spacing it keeps. A kind covers more than one
 * model (a taxi; a single-decker and a double-decker bus; three private cars), so this is the kind's envelope: the page
 * sizes the actual collider from MODEL_SIZE, below.
 */
export const SIZE: Record<VehicleKind, Size> = {
  taxi: { length: 3.6, width: 1.6, height: 1.6 },
  bus: { length: 11.5, width: 2.6, height: 3.2 },
  car: { length: 4.4, width: 1.9, height: 1.7 },
};

/** Each model's own box (m): what its geometry is drawn to, its collider and its contact shadow. */
export const MODEL_SIZE: Record<ModelName, Size> = {
  taxi: { length: 3.7, width: 1.6, height: 1.62 },
  bus: { length: 12, width: 2.6, height: 3.2 },
  decker: { length: 10, width: 2.54, height: 4.8 },
  hatchback: { length: 4, width: 1.78, height: 1.5 },
  sedan: { length: 4.5, width: 1.82, height: 1.46 },
  suv: { length: 4.6, width: 1.9, height: 1.74 },
};

/** Masses (kg) of the vehicles' physics bodies. */
export const MASS: Record<VehicleKind, number> = { taxi: 900, car: 1300, bus: 9000 };
