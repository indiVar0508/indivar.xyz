// The traffic's sizes (M3 TR1): one table for the sim (which spaces vehicles by kind) and the page (which sizes each
// body's collider and contact shadow from the model it draws). Kept in a module of its own so the worker, which imports
// the sim, never pulls three's geometry code in with it.
import type { VehicleKind } from './sim';

/** The models the traffic is drawn with. */
export type ModelName = 'taxi' | 'bus' | 'decker' | 'hatchback' | 'sedan' | 'suv';

export type Size = { length: number; width: number; height: number };

/**
 * The sim's size of each kind (m): the body it gives a vehicle, and the spacing it keeps. A kind covers more than one
 * model (a taxi; a single-decker and a double-decker bus; three private cars), so this is the kind's envelope, and the
 * page sizes the actual collider from MODEL_SIZE, below. The lengths are the ones the sim has always spaced by: the
 * spacing, the junction reservations and the soak's invariants were measured with them, and the collider (not this
 * table) is what follows the models.
 */
export const SIZE: Record<VehicleKind, Size> = {
  taxi: { length: 3.7, width: 1.6, height: 1.6 },
  bus: { length: 11.5, width: 2.5, height: 3.15 },
  car: { length: 4.2, width: 1.75, height: 1.6 },
};

/**
 * Each model's own box (m), measured from its geometry: its collider and its contact shadow. The width is the body's
 * (bumpers included), not the wing mirrors' span.
 */
export const MODEL_SIZE: Record<ModelName, Size> = {
  taxi: { length: 3.73, width: 1.64, height: 1.61 },
  bus: { length: 12.05, width: 2.62, height: 3.14 },
  decker: { length: 10.05, width: 2.56, height: 4.8 },
  hatchback: { length: 4.04, width: 1.8, height: 1.44 },
  sedan: { length: 4.53, width: 1.84, height: 1.42 },
  suv: { length: 4.75, width: 1.92, height: 1.72 },
};

/** Masses (kg) of the vehicles' physics bodies. */
export const MASS: Record<VehicleKind, number> = { taxi: 900, car: 1300, bus: 9000 };
