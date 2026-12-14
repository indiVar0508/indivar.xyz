// The traffic's models (M2 T2): low-poly vehicles built in code from boxes, rounded slabs and cylinders, merged into
// one geometry each (vertex colours for what is fixed, white where the instance's colour paints it). The models face +z
// (x is left, y up) with their wheels on y = 0, centred on the vehicle's centre. Nothing here is a downloaded or copied model.
import { BufferAttribute, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VehicleKind } from './sim';

export type ModelName = 'taxi' | 'bus' | 'hatchback' | 'sedan' | 'suv';

/** Triangles a model may have: a car 300, a bus 600. */
export const TRIANGLE_LIMIT: Record<ModelName, number> = {
  taxi: 300,
  hatchback: 300,
  sedan: 300,
  suv: 300,
  bus: 600,
};

/** The sim's own sizes (m), which the physics bodies use: the models are drawn to match them closely. */
export const SIZE: Record<VehicleKind, { length: number; width: number; height: number }> = {
  taxi: { length: 3.7, width: 1.6, height: 1.5 },
  bus: { length: 11.5, width: 2.5, height: 3.1 },
  car: { length: 4.2, width: 1.75, height: 1.55 },
};

/** Masses (kg) of the vehicles' physics bodies. */
export const MASS: Record<VehicleKind, number> = { taxi: 900, car: 1300, bus: 9000 };

/** The private cars' muted paint: white, silver, grey, black, maroon, dark blue. */
export const PALETTE = ['#e6e7e9', '#b4b8bf', '#6a6e76', '#16171a', '#6b1f2c', '#1c2b4d'] as const;

/** Which model a vehicle is drawn with, and (for a private car) its paint: the shape comes from its id and the paint from its variant, so any shape comes in any paint. */
export type Look = {
  model: ModelName;
  colour: string;
  /** The colour as the instance's linear r, g, b. */ rgb: readonly [number, number, number];
};
const looks = new Map<number, Look>();
export function lookOf(kind: VehicleKind, variant: number, id: number): Look {
  const shape = id % 3;
  const key = ((kind === 'taxi' ? 0 : kind === 'bus' ? 1 : 2) * 3 + shape) * 64 + variant;
  let look = looks.get(key);
  if (!look) {
    const colour = kind === 'car' ? PALETTE[variant % PALETTE.length]! : WHITE;
    const c = new Color(colour);
    look = {
      model: kind === 'car' ? (['hatchback', 'sedan', 'suv'] as const)[shape]! : kind,
      colour,
      rgb: [c.r, c.g, c.b],
    };
    looks.set(key, look);
  }
  return look;
}

type V3 = [number, number, number];

const WHITE = '#ffffff';
const GLASS = '#0b1117';
const RUBBER = '#0a0a0b';
const TRIM = '#2a2c30';

/** One convex solid from its triangles (flat-shaded, wound outwards), painted one colour. */
function solid(points: V3[], faces: number[][], colour: string): BufferGeometry {
  const centre = points.reduce((a, p) => [a[0] + p[0] / points.length, a[1] + p[1] / points.length, a[2] + p[2] / points.length] as V3, [0, 0, 0] as V3);
  const position: number[] = [];
  for (const face of faces) {
    for (let k = 1; k + 1 < face.length; k++) {
      let [a, b, c] = [points[face[0]!]!, points[face[k]!]!, points[face[k + 1]!]!];
      const n: V3 = [
        (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
        (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
      ];
      const mid: V3 = [(a[0] + b[0] + c[0]) / 3 - centre[0], (a[1] + b[1] + c[1]) / 3 - centre[1], (a[2] + b[2] + c[2]) / 3 - centre[2]];
      if (n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] < 0) [b, c] = [c, b];
      position.push(...a, ...b, ...c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.computeVertexNormals();
  const color = new Color(colour);
  const count = position.length / 3;
  g.setAttribute(
    'color',
    new BufferAttribute(
      Float32Array.from({ length: count * 3 }, (_, i) => [color.r, color.g, color.b][i % 3]!),
      3,
    ),
  );
  return g;
}

/** A box tapering from plan `w0` by `l0` (centred at z0) at `y0` to `w1` by `l1` (centred at z1) at `y1`, x centred on `x`. */
function frustum(y0: number, y1: number, w0: number, l0: number, w1: number, l1: number, z0: number, z1: number, colour: string, x = 0): BufferGeometry {
  const ring = (y: number, w: number, l: number, z: number): V3[] => [
    [x - w / 2, y, z - l / 2],
    [x + w / 2, y, z - l / 2],
    [x + w / 2, y, z + l / 2],
    [x - w / 2, y, z + l / 2],
  ];
  const points = [...ring(y0, w0, l0, z0), ...ring(y1, w1, l1, z1)];
  const faces = [
    [0, 1, 2, 3],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  return solid(points, faces, colour);
}

/** A plain box: width `w` (x), height from `y0` to `y1`, length `l` (z), centred at (x, z). */
const box = (w: number, y0: number, y1: number, l: number, colour: string, x = 0, z = 0): BufferGeometry => frustum(y0, y1, w, l, w, l, z, z, colour, x);

/** A slab with rounded plan corners (`segs` a corner), from `y0` to `y1`; the top's plan is scaled by `top` about its centre. */
function slab(y0: number, y1: number, hw: number, hl: number, r: number, segs: number, colour: string, z = 0, top = 1, topShiftZ = 0): BufferGeometry {
  const ring: [number, number][] = [];
  const corners: [number, number, number][] = [
    [hw - r, hl - r, 0],
    [-(hw - r), hl - r, 1],
    [-(hw - r), -(hl - r), 2],
    [hw - r, -(hl - r), 3],
  ];
  for (const [cx, cz, q] of corners) {
    for (let s = 0; s <= segs; s++) {
      const a = ((q + s / segs) * Math.PI) / 2;
      ring.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  const n = ring.length;
  const points: V3[] = [...ring.map(([px, pz]): V3 => [px, y0, pz + z]), ...ring.map(([px, pz]): V3 => [px * top, y1, pz * top + z + topShiftZ])];
  const faces: number[][] = [Array.from({ length: n }, (_, i) => i), Array.from({ length: n }, (_, i) => n + i)];
  for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, n + ((i + 1) % n), n + i]);
  return solid(points, faces, colour);
}

/** A wheel (8 sides, its axis along x) at (x, z). */
function wheel(x: number, z: number, radius: number, width: number, colour = RUBBER): BufferGeometry {
  const g = new CylinderGeometry(radius, radius, width, 8, 1)
    .rotateZ(Math.PI / 2)
    .translate(x, radius, z)
    .toNonIndexed();
  g.deleteAttribute('uv');
  const color = new Color(colour);
  const count = g.getAttribute('position').count;
  g.setAttribute(
    'color',
    new BufferAttribute(
      Float32Array.from({ length: count * 3 }, (_, i) => [color.r, color.g, color.b][i % 3]!),
      3,
    ),
  );
  return g;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
  merged.computeBoundingBox();
  for (const p of parts) p.dispose();
  return merged;
}

/** Four wheels at the corners of `track` x `wheelbase`. */
const wheels = (track: number, front: number, rear: number, radius: number, width: number): BufferGeometry[] =>
  [track, -track].flatMap((x) => [wheel(x, front, radius, width), wheel(x, rear, radius, width)]);

/** A kaali-peeli Premier Padmini: a rounded 1960s saloon, black with a yellow roof (3.7 m). */
function taxi(): BufferGeometry {
  const BLACK = '#101012';
  const YELLOW = '#f2b705';
  return merge([
    slab(0.24, 0.88, 0.78, 1.85, 0.42, 3, BLACK),
    slab(0.88, 1.32, 0.7, 0.93, 0.25, 2, GLASS, -0.08, 0.86),
    slab(1.32, 1.43, 0.6, 0.8, 0.2, 1, YELLOW, -0.08),
    box(1.5, 0.3, 0.44, 0.1, TRIM, 0, 1.84),
    box(1.5, 0.3, 0.44, 0.1, TRIM, 0, -1.84),
    ...wheels(0.7, 1.15, -1.15, 0.28, 0.17),
  ]);
}

/** A white-paint hatchback (3.9 m): short nose, a cabin that runs to a near-vertical tail. */
function hatchback(): BufferGeometry {
  return merge([
    slab(0.3, 0.88, 0.82, 1.95, 0.16, 1, WHITE),
    frustum(0.88, 1.42, 1.5, 2.0, 1.34, 1.5, -0.2, -0.4, GLASS),
    frustum(1.42, 1.5, 1.34, 1.5, 1.28, 1.4, -0.4, -0.4, WHITE),
    box(1.6, 0.34, 0.5, 0.12, TRIM, 0, 1.94),
    box(1.6, 0.34, 0.5, 0.12, TRIM, 0, -1.94),
    ...wheels(0.76, 1.2, -1.2, 0.3, 0.2),
  ]);
}

/** A saloon (4.3 m) with a separate boot. */
function sedan(): BufferGeometry {
  return merge([
    slab(0.3, 0.92, 0.85, 2.15, 0.16, 1, WHITE),
    frustum(0.92, 1.42, 1.6, 2.0, 1.36, 1.35, -0.1, -0.1, GLASS),
    frustum(1.42, 1.5, 1.36, 1.35, 1.3, 1.25, -0.1, -0.1, WHITE),
    box(1.7, 0.34, 0.5, 0.12, TRIM, 0, 2.14),
    box(1.7, 0.34, 0.5, 0.12, TRIM, 0, -2.14),
    ...wheels(0.78, 1.35, -1.3, 0.31, 0.21),
  ]);
}

/** An SUV (4.4 m): tall, boxy, a long roof. */
function suv(): BufferGeometry {
  return merge([
    slab(0.4, 1.05, 0.88, 2.2, 0.14, 1, WHITE),
    frustum(1.05, 1.68, 1.72, 3.2, 1.56, 2.8, -0.2, -0.3, GLASS),
    frustum(1.68, 1.78, 1.56, 2.8, 1.5, 2.7, -0.3, -0.3, WHITE),
    box(1.8, 0.42, 0.62, 0.14, TRIM, 0, 2.2),
    box(1.8, 0.42, 0.62, 0.14, TRIM, 0, -2.2),
    ...wheels(0.82, 1.4, -1.35, 0.37, 0.24),
  ]);
}

/** A red BEST double-axle bus (11.5 m): a cream stripe, a window band and a pale roof. */
function bus(): BufferGeometry {
  const RED = '#b3121c';
  const CREAM = '#efe3b8';
  return merge([
    slab(0.5, 3.0, 1.25, 5.75, 0.3, 1, RED),
    box(2.56, 0.9, 1.15, 11.2, CREAM, 0, 0),
    box(2.56, 1.15, 1.2, 11.5, CREAM, 0, 0),
    box(2.54, 1.55, 2.5, 10.2, GLASS, 0, -0.2),
    box(2.4, 1.62, 2.45, 0.1, GLASS, 0, 5.78),
    box(2.4, 1.62, 2.45, 0.1, GLASS, 0, -5.78),
    box(2.3, 3.0, 3.1, 11.0, '#cfd2d6', 0, 0),
    box(2.3, 0.28, 0.5, 0.2, TRIM, 0, 5.75),
    box(2.3, 0.28, 0.5, 0.2, TRIM, 0, -5.75),
    box(2.0, 0.3, 0.55, 10.5, TRIM, 0, 0),
    // Pillars between the windows, in the body's red (one box across, so each shows on both sides).
    ...[-4.5, -3, -1.5, 0, 1.5, 3, 4.5].map((z) => box(2.64, 1.55, 2.5, 0.16, RED, 0, z)),
    // Wheels that stand out of the body's flank.
    ...[1.24, -1.24].flatMap((x) => [wheel(x, 3.7, 0.52, 0.3), wheel(x, -3.2, 0.52, 0.3)]),
  ]);
}

/** The bus's glowing parts, drawn as quads (like the lights): a lit window strip on each side (at x = +-windowX, from z0 to z1 and y0 to y1) and an amber destination board (centre height y, width w, height h) at z = +-boardZ. */
export const BUS_GLOW = {
  windowX: 1.275,
  window: { z0: -5.2, z1: 4.8, y0: 1.58, y1: 2.47 },
  boardZ: 5.85,
  board: { y: 2.73, w: 1.5, h: 0.24 },
};

export const MODELS: Record<ModelName, () => BufferGeometry> = {
  taxi,
  bus,
  hatchback,
  sedan,
  suv,
};

/** Build a model's geometry (a new one each call). */
export const buildGeometry = (name: ModelName): BufferGeometry => MODELS[name]();

/** Where a model's lights are: `head` and `tail` are the right-hand light (x > 0); the left mirrors it. `size` is a light's width and height. */
export const LIGHTS: Record<ModelName, { head: V3; tail: V3; size: [number, number] }> = {
  taxi: {
    head: [0.5, 0.62, 1.86],
    tail: [0.5, 0.7, -1.86],
    size: [0.26, 0.15],
  },
  hatchback: {
    head: [0.58, 0.68, 1.96],
    tail: [0.58, 0.82, -1.96],
    size: [0.3, 0.14],
  },
  sedan: {
    head: [0.62, 0.7, 2.16],
    tail: [0.62, 0.8, -2.16],
    size: [0.3, 0.14],
  },
  suv: {
    head: [0.64, 0.82, 2.21],
    tail: [0.64, 0.95, -2.21],
    size: [0.32, 0.16],
  },
  bus: { head: [0.9, 0.62, 5.86], tail: [0.9, 0.8, -5.86], size: [0.36, 0.2] },
};
