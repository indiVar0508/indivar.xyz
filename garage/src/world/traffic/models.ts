// The traffic's models (M2 T2; rebuilt in M3 TR1 and reshaped in TR1fix): low-poly Mumbai vehicles built in code from
// longitudinal stations — each a mirrored cross-section with an inset sill, a waisted flank, a chamfered shoulder and a roof
// narrower than the waist — merged into one geometry each. The models face +z (x is left, y up) with their wheels on
// y = 0, centred on the vehicle. Vertex colours are what is fixed: glass, lamps, tyres, trim, and the kaali-peeli's black
// and yellow. Pure white is where the instance's paint goes (the `paint` attribute merge() bakes says which vertices);
// glass, plates, lamps and bumpers are baked, so a red car does not come with red glass. Nothing here is a downloaded or
// copied model and no model copies a real make's badge, grille or exact shape.
import { Color, type BufferGeometry } from 'three';
import type { VehicleKind } from './sim.ts';
import { modelOf, type ModelName } from './sizes.ts';
import { bus, decker } from './models/buses.ts';
import { hatchback, sedan, suv } from './models/cars.ts';
import { farBusGeometry, farCarGeometry, farTaxiGeometry } from './models/far.ts';
import { taxi } from './models/taxi.ts';

export type { ModelName, Size } from './sizes.ts';
export { MASS, MODEL_NAMES, MODEL_OF_KIND, MODEL_SIZE, SIZE } from './sizes.ts';

/** Triangles a near model may have (the caps the models are held to; the budgets aim lower). */
export const TRIANGLE_LIMIT: Record<ModelName, number> = {
  taxi: 1500,
  hatchback: 1500,
  sedan: 1500,
  suv: 1500,
  bus: 2500,
  decker: 2500,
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

export const MODELS: Record<ModelName, () => BufferGeometry> = {
  taxi,
  bus,
  decker,
  hatchback,
  sedan,
  suv,
};

/** The far model of each: the same silhouette, drawn past FAR_ENTER metres. */
export const FAR_MODELS: Record<ModelName, () => BufferGeometry> = {
  taxi: farTaxiGeometry,
  bus: () => farBusGeometry(false),
  decker: () => farBusGeometry(true),
  hatchback: () => farCarGeometry(2.02, -2.02, 0.9, 1.44, 0.88, [1.28, -1.26], 0.31, false),
  sedan: () => farCarGeometry(2.26, -2.27, 0.9, 1.42, 0.9, [1.42, -1.38], 0.33, true),
  suv: () => farCarGeometry(2.37, -2.38, 1.08, 1.72, 0.95, [1.48, -1.44], 0.37, false),
};

/** Build a model's geometry (a new one each call). */
export const buildGeometry = (name: ModelName): BufferGeometry => MODELS[name]();

/** Build a model's far geometry (a new one each call). */
export const buildFarGeometry = (name: ModelName): BufferGeometry => FAR_MODELS[name]();

/** A bus's glowing parts, drawn as quads (as the lamps are): a lit window band down each side of the body, and the
 *  destination board's face at each end. */
export type BusGlow = {
  /** Each lit side window band: its x (the glass's outer face), the band's z0..z1 and y0..y1. */
  windows: { x: number; z0: number; z1: number; y0: number; y1: number }[];
  /** The destination board's face at z = +-z, its centre height, width and height. */
  board: { z: number; y: number; w: number; h: number };
};

export const GLOW: Partial<Record<ModelName, BusGlow>> = {
  bus: {
    windows: [
      { x: 1.306, z0: -5.05, z1: 4.85, y0: 1.6, y1: 2.5 },
      { x: -1.306, z0: -5.05, z1: 4.85, y0: 1.6, y1: 2.5 },
    ],
    board: { z: 6.03, y: 2.8, w: 1.7, h: 0.26 },
  },
  decker: {
    windows: [
      { x: 1.276, z0: -4.2, z1: 3.8, y0: 1.44, y1: 2.36 },
      { x: -1.276, z0: -4.2, z1: 3.8, y0: 1.44, y1: 2.36 },
      { x: 1.276, z0: -4.5, z1: 4.2, y0: 2.8, y1: 4.2 },
      { x: -1.276, z0: -4.5, z1: 4.2, y0: 2.8, y1: 4.2 },
    ],
    board: { z: 5.04, y: 4.45, w: 1.8, h: 0.26 },
  },
};

/** Where a model's lights are: `head` and `tail` are the right-hand light (x > 0); the left mirrors it. `size` is a light's width and height. Each model's own heights: a private car's glow lands on its own lamps, not on the SUV's. */
export const LIGHTS: Record<ModelName, { head: [number, number, number]; tail: [number, number, number]; size: [number, number] }> = {
  taxi: { head: [0.55, 0.73, 1.866], tail: [0.6, 0.8, -1.864], size: [0.26, 0.14] },
  hatchback: { head: [0.58, 0.69, 2.012], tail: [0.62, 0.78, -2.012], size: [0.33, 0.14] },
  sedan: { head: [0.59, 0.71, 2.252], tail: [0.63, 0.81, -2.252], size: [0.34, 0.14] },
  suv: { head: [0.63, 0.95, 2.362], tail: [0.66, 1.04, -2.362], size: [0.36, 0.18] },
  bus: { head: [0.86, 1.04, 6.012], tail: [0.88, 1.06, -6.026], size: [0.36, 0.18] },
  decker: { head: [0.84, 1.05, 5.012], tail: [0.86, 1.07, -5.026], size: [0.36, 0.18] },
};
