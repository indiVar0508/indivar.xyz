// The traffic's sizes (M3 TR1; one table since TR1fix): every dimension here is measured from the geometry in
// models.ts, and the sim, the colliders and the models all read this one file. It is kept free of three (a type import
// only) so the worker, which imports the sim, never pulls the geometry code in with it.
import type { VehicleKind } from './sim';

/** The models the traffic is drawn with. */
export type ModelName = 'taxi' | 'bus' | 'decker' | 'hatchback' | 'sedan' | 'suv';

export type Size = { length: number; width: number; height: number };

/** Every model, in a fixed order (the meshes are made one a model). */
export const MODEL_NAMES: readonly ModelName[] = ['taxi', 'bus', 'decker', 'hatchback', 'sedan', 'suv'];

/**
 * Each model's own box (m), measured from its geometry: the collider, the contact shadow and the sim's spacing all use
 * it. The width is the body's (bumpers included), not the wing mirrors' span; the length is bumper to bumper.
 */
export const MODEL_SIZE: Record<ModelName, Size> = {
  taxi: { length: 3.73, width: 1.64, height: 1.61 },
  bus: { length: 12.05, width: 2.62, height: 3.14 },
  decker: { length: 10.07, width: 2.56, height: 4.8 },
  hatchback: { length: 4.04, width: 1.8, height: 1.44 },
  sedan: { length: 4.53, width: 1.84, height: 1.42 },
  suv: { length: 4.75, width: 1.92, height: 1.72 },
};

/**
 * Each model's exhaust mouth in the model's own frame (S6): x left, y up, z forward, the model's origin on the road.
 * The smoke is puffed from here when the vehicle pulls away. They are where the bodywork's tailpipe sits — low and to
 * one side of the rear bumper — not on the centre line, so a bus's puff leaves from under its skirt as a bus's does.
 */
export const EXHAUST_MOUNT: Record<ModelName, { x: number; y: number; z: number }> = {
  taxi: { x: 0.52, y: 0.3, z: -1.78 },
  bus: { x: 1.0, y: 0.36, z: -5.94 },
  decker: { x: 1.0, y: 0.36, z: -4.98 },
  hatchback: { x: 0.46, y: 0.26, z: -1.94 },
  sedan: { x: 0.52, y: 0.28, z: -2.18 },
  suv: { x: 0.56, y: 0.3, z: -2.3 },
};

/** The kinds (the sim's own) and the models each is drawn with. */
export const MODEL_OF_KIND: Record<VehicleKind, readonly ModelName[]> = {
  taxi: ['taxi'],
  bus: ['bus', 'decker'],
  car: ['hatchback', 'sedan', 'suv'],
};

/** The kind's envelope (m): the widest, longest and tallest of the models it is drawn with. A collider is sized from
 *  MODEL_SIZE (the model the vehicle actually is); this is what a kind has to fit through without knowing which. */
export const SIZE: Record<VehicleKind, Size> = Object.fromEntries(
  (Object.keys(MODEL_OF_KIND) as VehicleKind[]).map((kind) => {
    const models = MODEL_OF_KIND[kind].map((name) => MODEL_SIZE[name]);
    return [
      kind,
      {
        length: Math.max(...models.map((s) => s.length)),
        width: Math.max(...models.map((s) => s.width)),
        height: Math.max(...models.map((s) => s.height)),
      },
    ];
  }),
) as Record<VehicleKind, Size>;

/** Half the widest bus (m): a lane keeps this much clear of the kerb before its own margin (lanes.ts). */
export const HALF_BUS = SIZE.bus.width / 2;

/**
 * Which model a vehicle is drawn with: the shape comes from its id (three private cars, one taxi, the double-decker on
 * one bus variant in four). The sim sizes the vehicle from this same answer, so the spacing it keeps and the body the
 * page collides are the model's own, not its kind's envelope.
 */
export function modelOf(kind: VehicleKind, variant: number, id: number): ModelName {
  if (kind === 'taxi') return 'taxi';
  if (kind === 'bus') return variant % 4 === 3 ? 'decker' : 'bus';
  return (['hatchback', 'sedan', 'suv'] as const)[id % 3]!;
}

/** Masses (kg) of the vehicles' physics bodies. */
export const MASS: Record<VehicleKind, number> = { taxi: 900, car: 1300, bus: 9000 };
