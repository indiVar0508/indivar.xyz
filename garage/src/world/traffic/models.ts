// The traffic's models (M2 T2; rebuilt in M3 TR1): low-poly Mumbai vehicles built in code from the extrusion of their side
// profile, boxes and cylinders, merged into one geometry each. The models face +z (x is left, y up) with their wheels on
// y = 0, centred on the vehicle. Vertex colours are what is fixed: glass, lamps, tyres, trim, and the kaali-peeli's black
// and yellow. White is where the instance's paint goes. Nothing here is a downloaded or copied model and no model copies
// a real make's badge, grille or exact shape: a kaali-peeli is a tall boxy hatchback black below the waist and yellow
// above, a BEST single-decker is red with a cream band under its windows, the electric double-decker is red under a black
// upper glazing band, and the private cars are a hatchback, a saloon and an SUV with a bonnet, a raked windscreen, a
// cabin and (for the two with one) a boot, wheel arches and dark wheels with a lighter hub.
import { BufferAttribute, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VehicleKind } from './sim';
import { modelOf, type ModelName } from './sizes';

export type { ModelName, Size } from './sizes';
export { MASS, MODEL_NAMES, MODEL_SIZE, SIZE } from './sizes';

/** Triangles a near model may have: the spec's 1,200–1,800 for a taxi and 2,500–3,500 for a bus, held to a car's 1,500. */
export const TRIANGLE_LIMIT: Record<ModelName, number> = {
  taxi: 1500,
  hatchback: 1500,
  sedan: 1500,
  suv: 1500,
  bus: 2500,
  decker: 2500,
};

/** Triangles a far model may have (drawn past FAR_LOD m). */
export const FAR_TRIANGLE_LIMIT = 200;

/** Beyond this (m) a vehicle is drawn with its far model: the same silhouette at a fraction of the triangles. */
export const FAR_LOD = 80;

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

type V3 = [number, number, number];
/** A side-profile point: (z, y), z forward. */
type P2 = [number, number];

const WHITE = '#ffffff';
/** Dark glass with the sky's tint in it: darker than any paint the cars come in, and bluer than the black body. */
const GLASS = '#1d2b38';
const RUBBER = '#0b0c0d';
const HUB = '#a3a9b0';
const TRIM = '#23262a';
const HEAD = '#f6f1d9';
const TAIL = '#ab1018';
const AMBER = '#e08a10';
const PLATE_W = '#efeee8';
const PLATE_Y = '#e6bd1b';

/** Append a triangle, wound so its own normal agrees with `outward`. */
function tri(out: number[], a: V3, b: V3, c: V3, outward: V3): void {
  const n: V3 = [
    (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
    (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
  ];
  if (n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0) out.push(...a, ...c, ...b);
  else out.push(...a, ...b, ...c);
}

/** Ear clipping: the triangle indices of a simple 2D polygon, in the order given, either winding. */
function earClip(poly: P2[]): number[] {
  const n = poly.length;
  const out: number[] = [];
  if (n < 3) return out;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area >= 0;
  const left = Array.from({ length: n }, (_, i) => i);
  const cross = (a: number, b: number, c: number): number => {
    const [ax, ay] = poly[a]!;
    const [bx, by] = poly[b]!;
    const [cx, cy] = poly[c]!;
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  };
  const inside = (a: number, b: number, c: number, p: number): boolean => {
    const [ax, ay] = poly[a]!;
    const [bx, by] = poly[b]!;
    const [cx, cy] = poly[c]!;
    const [px, py] = poly[p]!;
    const d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const d2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
    const d3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  for (let guard = 0; guard < n * n && left.length > 3; guard++) {
    let clipped = false;
    for (let k = 0; k < left.length; k++) {
      const [a, b, c] = [left[(k + left.length - 1) % left.length]!, left[k]!, left[(k + 1) % left.length]!];
      if (cross(a, b, c) === 0) {
        left.splice(k, 1);
        clipped = true;
        break;
      }
      if ((cross(a, b, c) > 0) !== ccw) continue;
      let ear = true;
      for (const p of left) if (p !== a && p !== b && p !== c && inside(a, b, c, p)) ear = false;
      if (!ear) continue;
      out.push(a, b, c);
      left.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (left.length === 3) out.push(left[0]!, left[1]!, left[2]!);
  return out;
}

/** A solid from a side profile (z, y) extruded across x, each point `half` m from the centre (a number, or one a point). */
function profile(points: P2[], half: number | number[], colour: string): BufferGeometry {
  const n = points.length;
  const width = (i: number): number => (Array.isArray(half) ? half[i]! : half);
  const left = points.map(([z, y], i): V3 => [-width(i), y, z]);
  const right = points.map(([z, y], i): V3 => [width(i), y, z]);
  // The outward side of an edge: the profile's winding decides which way its normal turns.
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area >= 0;
  const position: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [az, ay] = points[i]!;
    const [bz, by] = points[j]!;
    // The edge's outward normal in the (z, y) plane, from the winding.
    const outward: V3 = ccw ? [0, -(bz - az), by - ay] : [0, bz - az, -(by - ay)];
    tri(position, left[i]!, left[j]!, right[j]!, outward);
    tri(position, left[i]!, right[j]!, right[i]!, outward);
  }
  // The two caps, outwards along their own x.
  const tris = earClip(points);
  for (let k = 0; k < tris.length; k += 3) {
    tri(position, left[tris[k]!]!, left[tris[k + 1]!]!, left[tris[k + 2]!]!, [-1, 0, 0]);
    tri(position, right[tris[k]!]!, right[tris[k + 1]!]!, right[tris[k + 2]!]!, [1, 0, 0]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.computeVertexNormals();
  const color = new Color(colour);
  const count = position.length / 3;
  g.setAttribute('color', new BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => [color.r, color.g, color.b][i % 3]!), 3));
  return g;
}

/** One convex solid from its triangles (flat-shaded, wound outwards), painted one colour. */
function solid(points: V3[], faces: number[][], colour: string): BufferGeometry {
  const centre = points.reduce((a, p) => [a[0] + p[0] / points.length, a[1] + p[1] / points.length, a[2] + p[2] / points.length] as V3, [0, 0, 0] as V3);
  const position: number[] = [];
  for (const face of faces) {
    for (let k = 1; k + 1 < face.length; k++) {
      const [a, b, c] = [points[face[0]!]!, points[face[k]!]!, points[face[k + 1]!]!];
      const mid: V3 = [(a[0] + b[0] + c[0]) / 3 - centre[0], (a[1] + b[1] + c[1]) / 3 - centre[1], (a[2] + b[2] + c[2]) / 3 - centre[2]];
      tri(position, a, b, c, mid);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.computeVertexNormals();
  const color = new Color(colour);
  const count = position.length / 3;
  g.setAttribute('color', new BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => [color.r, color.g, color.b][i % 3]!), 3));
  return g;
}

const box = (w: number, y0: number, y1: number, l: number, colour: string, x = 0, z = 0): BufferGeometry =>
  solid(
    [
      [x - w / 2, y0, z - l / 2],
      [x + w / 2, y0, z - l / 2],
      [x + w / 2, y0, z + l / 2],
      [x - w / 2, y0, z + l / 2],
      [x - w / 2, y1, z - l / 2],
      [x + w / 2, y1, z - l / 2],
      [x + w / 2, y1, z + l / 2],
      [x - w / 2, y1, z + l / 2],
    ],
    [
      [0, 1, 2, 3],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
    ],
    colour,
  );

/** The bottom edge of a body from `zBack` to `zFront` at height `y`, lifted over a wheel arch of radius `r` at each centre. */
function bottomEdge(zBack: number, zFront: number, y: number, arches: { z: number; r: number }[], segs = 3): P2[] {
  const out: P2[] = [[zBack, y]];
  for (const { z, r } of arches) {
    out.push([z - r, y]);
    for (let s = 1; s < segs; s++) {
      const a = Math.PI - (Math.PI * s) / segs;
      out.push([z + Math.cos(a) * r, y + Math.sin(a) * r]);
    }
    out.push([z + r, y]);
  }
  out.push([zFront, y]);
  return out;
}

/** A cylinder across x (a wheel-shaped solid) at (x, z), painted one colour. */
function cylinder(x: number, z: number, radius: number, width: number, segs: number, colour: string, centreY = radius): BufferGeometry {
  const g = new CylinderGeometry(radius, radius, width, segs, 1).rotateZ(Math.PI / 2).translate(x, centreY, z).toNonIndexed();
  g.deleteAttribute('uv');
  const color = new Color(colour);
  const count = g.getAttribute('position').count;
  g.setAttribute('color', new BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => [color.r, color.g, color.b][i % 3]!), 3));
  return g;
}

/** A wheel (a dark tyre with a lighter hub showing in its faces) at (x, z); `segs` its sides. */
function wheel(x: number, z: number, radius: number, width: number, segs = 10): BufferGeometry {
  return merge([cylinder(x, z, radius, width, segs, RUBBER), cylinder(x, z, radius * 0.5, width * 1.06, segs, HUB)]);
}

/** A far wheel: one dark cylinder, no hub (it is a few pixels wide past FAR_LOD m). */
function farWheel(x: number, z: number, radius: number, width: number, segs = 4): BufferGeometry {
  return cylinder(x, z, radius, width, segs, RUBBER);
}

/** Four wheels at the corners of `track` x `wheelbase`. */
function wheels(track: number, front: number, rear: number, radius: number, width: number, segs = 10): BufferGeometry[] {
  return [track, -track].flatMap((x) => [wheel(x, front, radius, width, segs), wheel(x, rear, radius, width, segs)]);
}

/** The pillars on both sides of a glasshouse: a thin post at each z, just proud of the glass, its `colour`. */
function pillars(zs: number[], x: number, y0: number, y1: number, thickness: number, colour: string, width = 0.07): BufferGeometry[] {
  return [x, -x].flatMap((side) => zs.map((z) => box(width, y0, y1, thickness, colour, side, z)));
}

/** A pair of lamps: on the body's face at `z`, either side of its centre. */
function lamps(x: number, y0: number, y1: number, w: number, z: number, colour: string, depth = 0.05): BufferGeometry[] {
  return [x, -x].map((side) => box(w, y0, y1, depth, colour, side, z));
}

/** Door seams and handles down one flank: a thin dark line at each z, and a handle behind it. */
function doors(zs: number[], x: number, y0: number, y1: number, colour: string): BufferGeometry[] {
  return [x, -x].flatMap((side) =>
    zs.flatMap((z) => [
      box(0.02, y0, y1, 0.03, colour, side, z),
      box(0.03, y1 - 0.16, y1 - 0.12, 0.16, colour, side, z - 0.14),
    ]),
  );
}

/** A wing mirror on each side at (y, z). */
function mirrors(x: number, y0: number, y1: number, z: number, colour: string): BufferGeometry[] {
  return [x, -x].map((side) => box(0.11, y0, y1, 0.13, colour, side, z));
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
  merged.computeBoundingBox();
  for (const p of parts) p.dispose();
  return merged;
}

/**
 * A kaali-peeli: a tall, boxy modern hatchback, black below the waist and yellow above (roof, pillars and the tops of the
 * doors), a short bonnet, a steeply raked windscreen and a near-vertical tailgate that leaves no boot deck behind it (a
 * hatchback's, not the Padmini saloon's). 3.70 m long, 1.62 m wide, 1.62 m tall with its roof sign.
 */
function taxi(): BufferGeometry {
  const BLACK = '#0f1013';
  const YELLOW = '#e9b31a';
  const arch = [{ z: -1.08, r: 0.40 }, { z: 1.02, r: 0.40 }];
  return merge([
    // Black below the waist: the nose, the flanks over the arches and a near-vertical tail under a hatchback's tailgate.
    profile(
      [
        [1.78, 0.34],
        [1.80, 0.58],
        [1.76, 0.86],
        [1.72, 0.94],
        [-1.62, 0.94],
        [-1.74, 0.90],
        [-1.74, 0.34],
        ...bottomEdge(-1.74, 1.78, 0.34, arch).slice(1, -1),
      ],
      0.8,
      BLACK,
    ),
    // Yellow above the waist: the belt line, the glasshouse's surround, and the roof.
    profile([[1.72, 0.94], [1.68, 1.00], [-1.60, 1.00], [-1.62, 0.94]], 0.795, YELLOW),
    // The glasshouse: a short bonnet ending at z = 1.10, the screen raked back to z = 0.42, the roof, and a tailgate that
    // falls 0.13 m over its last 0.46 m of height.
    profile([[1.10, 1.00], [0.42, 1.44], [-1.40, 1.46], [-1.55, 1.00]], 0.78, GLASS),
    profile([[0.46, 1.42], [-1.42, 1.42], [-1.40, 1.52], [0.44, 1.52]], 0.75, YELLOW),
    ...pillars([0.42, -0.36, -1.36], 0.79, 1.00, 1.44, 0.08, YELLOW),
    // Black bumpers, proud of the body, and the roof sign (a pale box with a dark plate in its front face).
    box(1.62, 0.34, 0.60, 0.08, TRIM, 0, 1.83),
    box(1.62, 0.34, 0.62, 0.08, TRIM, 0, -1.79),
    box(0.42, 1.52, 1.61, 0.30, '#f4efe2', 0, -0.12),
    box(0.34, 1.545, 1.585, 0.02, '#1a1b1e', 0, 0.041),
    ...doors([0.36, -0.38], 0.795, 0.46, 0.90, BLACK),
    ...mirrors(0.81, 1.00, 1.10, 0.84, BLACK),
    ...lamps(0.52, 0.64, 0.78, 0.30, 1.795, HEAD, 0.04),
    ...lamps(0.56, 0.66, 0.90, 0.26, -1.735, TAIL, 0.04),
    box(0.34, 0.38, 0.50, 0.02, PLATE_W, 0, 1.875),
    box(0.34, 0.40, 0.52, 0.02, PLATE_Y, 0, -1.835),
    ...wheels(0.70, 1.02, -1.08, 0.30, 0.18),
  ]);
}

/** The lower body of a private car: one paint-coloured extrusion over the arches (the shape above the waist differs). */
function carLower(front: number, back: number, y: number, waist: number, arch: { z: number; r: number }[], half: number): BufferGeometry {
  return profile(
    [
      [front - 0.06, y],
      [front, y + 0.22],
      [front - 0.08, waist - 0.04],
      [back + 0.12, waist],
      [back, waist - 0.14],
      [back, y],
      ...bottomEdge(back, front - 0.06, y, arch).slice(1, -1),
    ],
    half,
    WHITE,
  );
}

/** A private hatchback (4.0 m): short nose, a cabin that runs to a near-vertical tail, a small boot lip. */
function hatchback(): BufferGeometry {
  return merge([
    carLower(2.0, -1.96, 0.30, 0.90, [{ z: -1.26, r: 0.40 }, { z: 1.28, r: 0.40 }], 0.88),
    profile([[1.02, 0.88], [0.46, 1.36], [-1.28, 1.40], [-1.56, 0.90]], [0.78, 0.70, 0.70, 0.80], GLASS),
    profile([[0.50, 1.34], [-1.30, 1.38], [-1.28, 1.44], [0.48, 1.40]], [0.72, 0.72, 0.74, 0.74], WHITE),
    ...pillars([0.46, -0.18, -1.22], 0.73, 0.88, 1.40, 0.07, WHITE),
    box(1.80, 0.30, 0.54, 0.14, TRIM, 0, 1.95),
    box(1.80, 0.30, 0.56, 0.14, TRIM, 0, -1.92),
    ...doors([0.42, -0.36], 0.875, 0.42, 0.88, TRIM),
    ...mirrors(0.86, 0.90, 1.00, 0.72, TRIM),
    ...lamps(0.58, 0.62, 0.76, 0.34, 1.96, HEAD, 0.04),
    ...lamps(0.62, 0.66, 0.90, 0.30, -1.95, TAIL, 0.04),
    box(0.36, 0.36, 0.48, 0.02, PLATE_W, 0, 2.025),
    box(0.36, 0.40, 0.52, 0.02, PLATE_W, 0, -1.995),
    ...wheels(0.76, 1.28, -1.26, 0.31, 0.20),
  ]);
}

/** A saloon (4.5 m): a longer bonnet, a raked screen, a cabin with a rear screen and a proper boot. */
function sedan(): BufferGeometry {
  return merge([
    carLower(2.24, -2.20, 0.32, 0.90, [{ z: -1.38, r: 0.42 }, { z: 1.42, r: 0.42 }], 0.9),
    profile([[0.92, 0.88], [0.26, 1.36], [-0.94, 1.38], [-1.56, 0.92]], [0.80, 0.72, 0.72, 0.82], GLASS),
    profile([[0.30, 1.34], [-0.96, 1.36], [-0.94, 1.42], [0.28, 1.40]], [0.74, 0.74, 0.76, 0.76], WHITE),
    ...pillars([0.26, -0.36, -0.92], 0.75, 0.90, 1.38, 0.07, WHITE),
    box(1.84, 0.32, 0.56, 0.14, TRIM, 0, 2.19),
    box(1.84, 0.32, 0.58, 0.14, TRIM, 0, -2.17),
    ...doors([0.28, -0.44], 0.895, 0.44, 0.88, TRIM),
    ...mirrors(0.88, 0.92, 1.02, 0.64, TRIM),
    ...lamps(0.60, 0.64, 0.78, 0.36, 2.24, HEAD, 0.04),
    ...lamps(0.64, 0.72, 0.90, 0.32, -2.225, TAIL, 0.04),
    box(0.36, 0.38, 0.50, 0.02, PLATE_W, 0, 2.265),
    box(0.36, 0.44, 0.56, 0.02, PLATE_W, 0, -2.245),
    ...wheels(0.78, 1.42, -1.38, 0.33, 0.22),
  ]);
}

/** An SUV (4.7 m): taller, boxier, a higher waist, a long roof and a near-vertical tailgate. */
function suv(): BufferGeometry {
  return merge([
    carLower(2.34, -2.32, 0.42, 1.08, [{ z: -1.44, r: 0.46 }, { z: 1.48, r: 0.46 }], 0.95),
    profile([[1.28, 1.06], [0.66, 1.62], [-1.86, 1.66], [-2.06, 1.08]], [0.89, 0.82, 0.82, 0.90], GLASS),
    profile([[0.70, 1.60], [-1.88, 1.64], [-1.86, 1.72], [0.68, 1.68]], [0.85, 0.85, 0.87, 0.87], WHITE),
    ...pillars([0.66, -0.24, -1.70], 0.86, 1.06, 1.66, 0.08, WHITE),
    box(1.92, 0.42, 0.68, 0.16, TRIM, 0, 2.30),
    box(1.92, 0.42, 0.70, 0.16, TRIM, 0, -2.26),
    ...doors([0.60, -0.52], 0.945, 0.60, 1.06, TRIM),
    ...mirrors(0.93, 1.08, 1.20, 0.86, TRIM),
    ...lamps(0.62, 0.86, 1.04, 0.38, 2.35, HEAD, 0.04),
    ...lamps(0.66, 0.94, 1.14, 0.32, -2.335, TAIL, 0.04),
    box(0.36, 0.50, 0.62, 0.02, PLATE_W, 0, 2.385),
    box(0.36, 0.58, 0.70, 0.02, PLATE_W, 0, -2.345),
    ...wheels(0.84, 1.48, -1.44, 0.37, 0.26),
  ]);
}

/** A red BEST single-decker (12 m): a band of big windows over a cream stripe, pillars between the windows, a
 *  destination board at both ends and six wheels. */
function bus(): BufferGeometry {
  const RED = '#b3121c';
  const CREAM = '#eee4c0';
  const half = 1.3;
  return merge([
    profile(
      [
        [5.80, 0.55],
        [6.00, 0.85],
        [5.98, 3.00],
        [5.88, 3.12],
        [-5.88, 3.12],
        [-5.98, 3.00],
        [-6.00, 0.85],
        [-5.80, 0.55],
        ...bottomEdge(-5.80, 5.80, 0.55, [{ z: -3.6, r: 0.62 }, { z: 4.3, r: 0.62 }]).slice(1, -1),
      ],
      half,
      RED,
    ),
    // The cream stripe under the windows, the window band, and the roof's red cap.
    box(2.62, 1.16, 1.56, 11.4, CREAM, 0, 0),
    box(2.61, 1.56, 2.50, 9.9, GLASS, 0, -0.1),
    box(2.56, 2.92, 3.14, 11.6, RED, 0, 0),
    // The driver's screen and door, the rear window, and the pillars between the side windows.
    // Proud of the raked front face by a centimetre, or the body's own face wins the depth test and the screen vanishes.
    box(2.52, 1.60, 2.50, 0.08, GLASS, 0, 5.965),
    box(2.48, 1.56, 2.50, 0.08, GLASS, 0, -5.965),
    ...[-5.1, -3.0, -1.5, 0.0, 1.5, 3.0, 4.6].map((z) => box(2.63, 1.56, 2.50, 0.16, RED, 0, z)),
    // Destination boards, front and rear, and the doors' outlines (the kerb side).
    box(1.7, 2.66, 2.94, 0.06, '#141518', 0, 5.99),
    box(1.7, 2.66, 2.94, 0.06, '#141518', 0, -5.99),
    box(0.02, 0.58, 2.46, 1.05, TRIM, -1.305, 4.35),
    box(0.02, 0.58, 2.46, 1.30, TRIM, -1.305, -1.2),
    box(2.56, 0.55, 0.88, 0.16, TRIM, 0, 5.9),
    box(2.56, 0.55, 0.88, 0.16, TRIM, 0, -5.9),
    ...lamps(0.86, 0.96, 1.12, 0.36, 6.005, HEAD, 0.04),
    ...lamps(0.88, 0.98, 1.14, 0.34, -6.005, TAIL, 0.04),
    ...[1.16, -1.16].flatMap((x) => [wheel(x, 4.3, 0.52, 0.28, 12), wheel(x, -3.6, 0.52, 0.28, 12), wheel(x, -4.86, 0.52, 0.28, 12)]),
  ]);
}

/** A red-and-black BEST electric double-decker (10 m, 4.8 m tall): two bands of windows, the upper one in a black
 *  upper glazing band, a black skirt and a destination board at the top of each end. */
function decker(): BufferGeometry {
  const RED = '#b3121c';
  const BLACK = '#15171a';
  const half = 1.25;
  return merge([
    profile(
      [
        [4.80, 0.55],
        [5.00, 0.85],
        [4.98, 4.66],
        [4.88, 4.80],
        [-4.88, 4.80],
        [-4.98, 4.66],
        [-5.00, 0.85],
        [-4.80, 0.55],
        ...bottomEdge(-4.80, 4.80, 0.55, [{ z: -3.2, r: 0.60 }, { z: 3.55, r: 0.60 }]).slice(1, -1),
      ],
      half,
      RED,
    ),
    // The black skirt, the lower deck's windows, the black band between the decks, and the upper deck's glazing band.
    box(2.54, 0.55, 0.95, 9.7, BLACK, 0, 0),
    box(2.53, 1.44, 2.36, 8.0, GLASS, 0, -0.2),
    box(2.54, 2.36, 2.80, 9.7, BLACK, 0, 0),
    box(2.53, 2.80, 4.20, 8.7, GLASS, 0, -0.15),
    box(2.54, 4.20, 4.62, 9.7, BLACK, 0, 0),
    ...[-3.4, -2.1, -0.8, 0.5, 1.8, 3.1].map((z) => box(2.56, 2.80, 4.20, 0.16, BLACK, 0, z)),
    ...[-4.4, -2.9, -1.4, 0.1, 1.6, 3.2].map((z) => box(2.56, 1.44, 2.36, 0.16, RED, 0, z)),
    box(2.42, 1.46, 2.34, 0.10, GLASS, 0, 4.985),
    box(2.42, 2.86, 4.14, 0.10, GLASS, 0, 4.985),
    box(2.42, 1.46, 2.34, 0.10, GLASS, 0, -4.985),
    box(2.42, 2.86, 4.14, 0.10, GLASS, 0, -4.985),
    box(1.8, 4.32, 4.58, 0.06, BLACK, 0, 4.99),
    box(1.8, 4.32, 4.58, 0.06, BLACK, 0, -4.99),
    box(2.52, 0.55, 0.90, 0.16, TRIM, 0, 4.92),
    box(2.52, 0.55, 0.90, 0.16, TRIM, 0, -4.91),
    box(0.02, 0.58, 2.42, 1.05, TRIM, -1.255, 3.55),
    box(0.02, 0.58, 2.42, 1.30, TRIM, -1.255, -1.2),
    ...lamps(0.84, 0.96, 1.14, 0.36, 5.005, HEAD, 0.04),
    ...lamps(0.86, 0.98, 1.16, 0.32, -5.005, TAIL, 0.04),
    ...[1.12, -1.12].flatMap((x) => [wheel(x, 3.55, 0.52, 0.26, 12), wheel(x, -3.2, 0.52, 0.26, 12)]),
  ]);
}

/** The far models: the same silhouette at a fraction of the triangles, for a vehicle past FAR_LOD metres. */
function farCar(front: number, back: number, waist: number, roof: number, half: number, frontAxle: number, rearAxle: number, radius: number): BufferGeometry {
  return merge([
    profile([[front, 0.32], [front, waist], [back, waist], [back, 0.32]], half, WHITE),
    profile([[front * 0.55, waist], [front * 0.2, roof], [back * 0.72, roof], [back * 0.82, waist]], half * 0.82, GLASS),
    ...lamps(half * 0.7, 0.6, 0.8, 0.3, front + 0.01, HEAD),
    ...lamps(half * 0.7, 0.7, 0.92, 0.28, back - 0.01, TAIL),
    ...[half * 0.84, -half * 0.84].flatMap((x) => [farWheel(x, frontAxle, radius, 0.22), farWheel(x, rearAxle, radius, 0.22)]),
  ]);
}

function farTaxi(): BufferGeometry {
  const BLACK = '#0f1013';
  const YELLOW = '#e9b31a';
  return merge([
    profile([[1.82, 0.3], [1.82, 0.94], [-1.76, 0.94], [-1.76, 0.3]], 0.8, BLACK),
    profile([[1.10, 0.94], [0.42, 1.44], [-1.40, 1.46], [-1.55, 0.94]], 0.78, GLASS),
    profile([[0.46, 1.42], [-1.42, 1.42], [-1.40, 1.52], [0.44, 1.52]], 0.75, YELLOW),
    box(0.42, 1.52, 1.61, 0.3, '#f4efe2', 0, -0.12),
    ...lamps(0.52, 0.64, 0.78, 0.3, 1.83, HEAD),
    ...lamps(0.56, 0.66, 0.9, 0.26, -1.77, TAIL),
    ...[0.72, -0.72].flatMap((x) => [farWheel(x, 1.02, 0.3, 0.18), farWheel(x, -1.08, 0.3, 0.18)]),
  ]);
}

function farBus(tall: boolean): BufferGeometry {
  const length = tall ? 10 : 12;
  const height = tall ? 4.8 : 3.12;
  const half = tall ? 1.25 : 1.3;
  const RED = '#b3121c';
  const body: P2[] = [[length / 2, 0.55], [length / 2, height], [-length / 2, height], [-length / 2, 0.55]];
  const axles = tall ? [3.55, -3.2] : [4.3, -3.6, -4.86];
  return merge([
    profile(body, half, RED),
    box(half * 2 + 0.01, 1.56, tall ? 2.36 : 2.5, length * 0.8, GLASS, 0, 0),
    // The double-decker's black upper band over its second row of windows; the single-decker's cream stripe.
    ...(tall
      ? [box(half * 2 + 0.01, 2.36, 2.8, length * 0.8, '#15171a', 0, 0), box(half * 2 + 0.01, 2.8, 4.2, length * 0.86, GLASS, 0, 0), box(half * 2 + 0.01, 4.2, 4.62, length * 0.8, '#15171a', 0, 0)]
      : [box(half * 2 + 0.01, 1.16, 1.56, length * 0.95, '#eee4c0', 0, 0)]),
    ...lamps(half * 0.68, 0.96, 1.12, 0.34, length / 2 + 0.01, HEAD),
    ...lamps(half * 0.7, 0.98, 1.14, 0.32, -length / 2 - 0.01, TAIL),
    ...[half * 0.9, -half * 0.9].flatMap((x) => axles.map((z) => farWheel(x, z, 0.52, 0.28))),
  ]);
}

export const MODELS: Record<ModelName, () => BufferGeometry> = {
  taxi,
  bus,
  decker,
  hatchback,
  sedan,
  suv,
};

/** The far model of each: the same silhouette, drawn past FAR_LOD metres. */
export const FAR_MODELS: Record<ModelName, () => BufferGeometry> = {
  taxi: farTaxi,
  bus: () => farBus(false),
  decker: () => farBus(true),
  hatchback: () => farCar(2.0, -1.96, 0.9, 1.44, 0.88, 1.28, -1.26, 0.31),
  sedan: () => farCar(2.24, -2.2, 0.9, 1.42, 0.9, 1.42, -1.38, 0.33),
  suv: () => farCar(2.34, -2.32, 1.08, 1.72, 0.95, 1.48, -1.44, 0.37),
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
      { x: 1.306, z0: -5.05, z1: 4.85, y0: 1.58, y1: 2.48 },
      { x: -1.306, z0: -5.05, z1: 4.85, y0: 1.58, y1: 2.48 },
    ],
    board: { z: 6.005, y: 2.80, w: 1.5, h: 0.24 },
  },
  decker: {
    windows: [
      { x: 1.266, z0: -4.2, z1: 3.8, y0: 1.46, y1: 2.34 },
      { x: -1.266, z0: -4.2, z1: 3.8, y0: 1.46, y1: 2.34 },
      { x: 1.266, z0: -4.5, z1: 4.15, y0: 2.82, y1: 4.18 },
      { x: -1.266, z0: -4.5, z1: 4.15, y0: 2.82, y1: 4.18 },
    ],
    board: { z: 5.005, y: 4.45, w: 1.6, h: 0.24 },
  },
};

/** Where a model's lights are: `head` and `tail` are the right-hand light (x > 0); the left mirrors it. `size` is a light's width and height. */
export const LIGHTS: Record<ModelName, { head: V3; tail: V3; size: [number, number] }> = {
  taxi: { head: [0.52, 0.71, 1.86], tail: [0.56, 0.78, -1.80], size: [0.30, 0.16] },
  hatchback: { head: [0.58, 0.69, 2.07], tail: [0.62, 0.78, -2.07], size: [0.34, 0.16] },
  sedan: { head: [0.60, 0.71, 2.31], tail: [0.64, 0.81, -2.30], size: [0.36, 0.16] },
  suv: { head: [0.62, 0.95, 2.42], tail: [0.66, 1.04, -2.41], size: [0.38, 0.18] },
  bus: { head: [0.86, 1.04, 6.05], tail: [0.88, 1.06, -6.05], size: [0.36, 0.18] },
  decker: { head: [0.84, 1.05, 5.05], tail: [0.86, 1.07, -5.05], size: [0.36, 0.18] },
};
