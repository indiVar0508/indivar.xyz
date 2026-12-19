// The traffic's models (M2 T2; rebuilt in M3 TR1, and rebuilt again in S3 on the runek vehicle kit): low-poly Mumbai
// vehicles whose designs live in src/world/runek/vehicles/ as pure, seeded geometry. Each model is a sprung body and ONE
// wheel geometry placed at the mounts its design declares — so the traffic can instance the bodies and instance the wheels
// separately, and turn each wheel by the distance the vehicle has travelled. The models face +z (x is left, y up) with
// their wheels on y = 0, centred on the vehicle. Vertex colours are what is fixed: glass, lamps, tyres, trim, and the
// kaali-peeli's black and yellow; pure white is where a private car's instance paint goes. Nothing here is a downloaded or
// copied model and no model copies a real make's badge, grille or exact shape.
import { Color, type BufferGeometry } from 'three';
import { carParts, hatchbackGeometry, sedanGeometry, suvGeometry } from './models/cars.ts';
import { busGeometry, busParts, deckerGeometry, deckerParts } from './models/buses.ts';
import { taxiParts } from './models/taxi.ts';
import type { VehicleParts, WheelMount } from '../runek/vehicles/parts.ts';
import type { VehicleKind } from './sim.ts';
import { modelOf, type ModelName } from './sizes.ts';
import { farBusGeometry, farCarGeometry, farTaxiGeometry } from './models/far.ts';
import { merge } from './models/shape.ts';

export type { ModelName, Size } from './sizes.ts';
export { MASS, MODEL_NAMES, MODEL_OF_KIND, MODEL_SIZE, SIZE } from './sizes.ts';

/** Triangles a near model may have (the caps the models are held to; the budgets aim lower). */
export const TRIANGLE_LIMIT: Record<ModelName, number> = {
  taxi: 12000,
  hatchback: 12000,
  sedan: 12000,
  suv: 12000,
  bus: 15000,
  decker: 15000,
};

/** Triangles a far model may have (drawn past the far line). */
export const FAR_TRIANGLE_LIMIT = 220;

/** The far line's middle: the near model is drawn to FAR_ENTER m and back from FAR_LEAVE m (Traffic.tsx's hysteresis). */
export const FAR_LOD = 80;
/** Near -> far at this distance (m), far -> near at FAR_LEAVE: a car sitting on one distance does not flicker. */
export const FAR_ENTER = 85;
export const FAR_LEAVE = 75;

/** Whether a vehicle `away` metres from the eye is drawn with its far model, given what it is drawn with now. The two
 *  distances differ so that one parking on the line does not flicker between the two models. */
export function isFar(current: boolean, away: number): boolean {
  return current ? away >= FAR_LEAVE : away > FAR_ENTER;
}

/** The private cars' paint in Mumbai's mix: whites about a third, silvers and greys another third, then black, deep
 *  red, dark blue and brown. A vehicle takes the entry its variant names. */
export const PALETTE = [
  '#eceef0',
  '#e2e4e7',
  '#f5f6f7',
  '#c2c6cc',
  '#9aa0a8',
  '#686e76',
  '#191a1d',
  '#6e1f2b',
  '#1e2d4f',
  '#4c3a2b',
] as const;

const WHITE = '#ffffff';

/** Which model a vehicle is drawn with, and (for a private car) its paint: the shape comes from its id and the paint from its variant, so any shape comes in any paint. */
export type Look = {
  model: ModelName;
  colour: string;
  /** The colour as the instance's linear r, g, b. */ rgb: readonly [number, number, number];
};
const looks = new Map<number, Look>();
export function lookOf(kind: VehicleKind, variant: number, id: number): Look {
  const shape = id % 3;
  const key = ((kind === 'taxi' ? 0 : kind === 'bus' ? 1 : 2) * 4 + shape) * 64 + variant;
  let look = looks.get(key);
  if (!look) {
    // The shape comes from the one table the sim sizes vehicles by (sizes.ts): drawing and spacing cannot disagree.
    const model: ModelName = modelOf(kind, variant, id);
    const colour = kind === 'car' ? PALETTE[variant % PALETTE.length]! : WHITE;
    const c = new Color(colour);
    look = { model, colour, rgb: [c.r, c.g, c.b] };
    looks.set(key, look);
  }
  return look;
}

/** A model's parts: the sprung body, the one wheel geometry, and the mounts that place it (geometry, drawing and the
 *  tests all read the same mounts). Built once per model: a design is pure, so its parts never change. */
const BUILD: Record<ModelName, () => VehicleParts> = {
  taxi: taxiParts,
  bus: busParts,
  decker: deckerParts,
  hatchback: () => carParts.hatchback,
  sedan: () => carParts.sedan,
  suv: () => carParts.suv,
};
const built = {} as Record<ModelName, VehicleParts>;
export const partsOf = (name: ModelName): VehicleParts => (built[name] ??= BUILD[name]());

/** Where each model's wheels are (m, the model's own frame): the wheelbase and track the traffic's wheel instances use
 *  and the tests check against the collider. */
export const wheelMounts = (name: ModelName): readonly WheelMount[] => partsOf(name).wheels;

/** Merge a model's body with its wheels placed at their mounts: one geometry for a single vehicle. */
export function whole(parts: VehicleParts): BufferGeometry {
  return merge([parts.body, ...parts.wheels.map((m) => parts.wheel.clone().translate(m.x, m.y, m.z))]);
}

/** The whole model (its body and its wheels at their mounts merged into one geometry): what the tests measure. */
export const MODELS: Record<ModelName, () => BufferGeometry> = {
  taxi: () => whole(partsOf('taxi')),
  bus: () => whole(partsOf('bus')),
  decker: () => whole(partsOf('decker')),
  hatchback: hatchbackGeometry,
  sedan: sedanGeometry,
  suv: suvGeometry,
};

/** The far model of each: the same silhouette, drawn past FAR_ENTER metres. */
export const FAR_MODELS: Record<ModelName, () => BufferGeometry> = {
  taxi: farTaxiGeometry,
  bus: () => farBusGeometry(false),
  decker: () => farBusGeometry(true),
  hatchback: () => farCarGeometry(2.02, -2.02, 0.9, 1.44, 0.88, [1.28, -1.26], 0.31, false, [1.02, 0.46, -1.28, -1.56]),
  sedan: () => farCarGeometry(2.26, -2.27, 0.9, 1.42, 0.9, [1.42, -1.38], 0.33, true, [0.92, 0.26, -0.94, -1.56]),
  suv: () => farCarGeometry(2.37, -2.38, 1.08, 1.72, 0.95, [1.48, -1.44], 0.37, false, [1.28, 0.66, -1.88, -2.08]),
};

/** Build a model's geometry (a new one each call). */
export const buildGeometry = (name: ModelName): BufferGeometry => MODELS[name]();

/** Build a model's far geometry (a new one each call). */
export const buildFarGeometry = (name: ModelName): BufferGeometry => FAR_MODELS[name]();

/** A bus's glowing parts: the lit window bands down each side (the far LOD's and the tests' shape), the destination
 *  board's face at each end, and — new in S3 — the real window bays each band is made of, so the interior glow near the
 *  camera lands in the openings and the mullions between them stay dark. */
export type BusGlow = {
  /** Each lit side window band: its x (outside the glass), the band's z0..z1 and y0..y1. */
  windows: { x: number; z0: number; z1: number; y0: number; y1: number }[];
  /** The board's face at z = +-z, its centre height, width and height. */
  board: { z: number; y: number; w: number; h: number };
  /** The bays a band is glazed in: a row a deck a side, each bay z0..z1 at the row's y range. */
  rows?: { x: number; y0: number; y1: number; bays: readonly (readonly [number, number])[] }[];
};

/** The bays the bus designs glaze (runek/vehicles/bus.ts): kept here because the glow draws into them. */
const BUS_BAYS = [
  [4.7, 3.8],
  [3.6, 2.7],
  [2.5, 1.6],
  [1.4, 0.5],
  [0.3, -0.6],
  [-0.8, -1.7],
  [-1.9, -2.8],
  [-3.0, -3.9],
  [-4.1, -4.8],
] as const;

export const GLOW: Partial<Record<ModelName, BusGlow>> = {
  bus: {
    windows: [
      { x: 1.35, z0: -4.85, z1: 4.75, y0: 1.6, y1: 2.5 },
      { x: -1.35, z0: -4.85, z1: 4.75, y0: 1.6, y1: 2.5 },
    ],
    board: { z: 6.06, y: 2.8, w: 1.7, h: 0.26 },
    rows: [
      { x: 1.324, y0: 1.62, y1: 2.48, bays: BUS_BAYS },
      { x: -1.324, y0: 1.62, y1: 2.48, bays: BUS_BAYS },
    ],
  },
  decker: {
    windows: [
      { x: 1.30, z0: -4.2, z1: 3.8, y0: 1.44, y1: 2.36 },
      { x: -1.30, z0: -4.2, z1: 3.8, y0: 1.44, y1: 2.36 },
      { x: 1.30, z0: -4.5, z1: 4.2, y0: 2.8, y1: 4.2 },
      { x: -1.30, z0: -4.5, z1: 4.2, y0: 2.8, y1: 4.2 },
    ],
    board: { z: 5.06, y: 4.45, w: 1.8, h: 0.26 },
    rows: [
      { x: 1.294, y0: 1.44, y1: 2.34, bays: BUS_BAYS.slice(0, 7) },
      { x: -1.294, y0: 1.44, y1: 2.34, bays: BUS_BAYS.slice(0, 7) },
      { x: 1.294, y0: 2.84, y1: 4.16, bays: BUS_BAYS },
      { x: -1.294, y0: 2.84, y1: 4.16, bays: BUS_BAYS },
    ],
  },
};

/**
 * Where a model's lights are: `head` and `tail` are the right-hand lamp's lens face centre (x > 0); the left mirrors it, and
 * `size` and `tailSize` are the lens's width and height. They are the designs' own lens openings (runek/vehicles/*.ts), so a
 * glow quad lands on its lens, inside the bezel, and a model with a tall tail cluster glows tall.
 */
export const LIGHTS: Record<ModelName, { head: [number, number, number]; tail: [number, number, number]; size: [number, number]; tailSize: [number, number] }> = {
  taxi: { head: [0.55, 0.73, 1.850], tail: [0.6, 0.75, -1.828], size: [0.28, 0.12], tailSize: [0.18, 0.30] },
  hatchback: { head: [0.581, 0.69, 1.988], tail: [0.581, 0.69, -1.988], size: [0.528, 0.14], tailSize: [0.528, 0.14] },
  sedan: { head: [0.594, 0.71, 2.228], tail: [0.594, 0.71, -2.238], size: [0.54, 0.14], tailSize: [0.54, 0.14] },
  suv: { head: [0.627, 0.95, 2.338], tail: [0.627, 0.95, -2.348], size: [0.57, 0.18], tailSize: [0.57, 0.18] },
  bus: { head: [0.9, 1.05, 6.024], tail: [0.86, 1.11, -6.024], size: [0.34, 0.18], tailSize: [0.3, 0.34] },
  decker: { head: [0.88, 1.06, 5.024], tail: [0.84, 1.12, -5.034], size: [0.34, 0.2], tailSize: [0.3, 0.36] },
};
