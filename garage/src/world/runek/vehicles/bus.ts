// The BEST buses (S3, runek contribution): a red single-decker and a red-and-black electric double-decker. Both are our own
// designs — evocative of a Mumbai bus, with no real operator's badge, logo or exact livery — and both keep the M3 identity:
// the single-decker's six wheels and cream stripe, the double-decker's four wheels and two glazed decks.
//
// What S3 adds: a rounded shoulder on the shell (the red catches a highlight along the waist and the roof edge), real
// window bays — each bay its own pane in a dark frame, with a mullion between bays — instead of one glazing slab, a kerb-side
// door, an interior under the glazing (floor, seat rows, a driver's dash and wheel, and on the double-decker a stair), the
// destination box with abstract glyphs, and recessed lamp units.
import { rng, sub } from '@runek/core';
import type { BufferGeometry } from 'three';
import { archStations, bevelBox, box, loft, merge, slab, wheelWell, type Station } from './geom';
import { seat, steeringWheel, wheel, type VehicleParts, type WheelMount } from './parts';

const RED = '#b3121c';
const CREAM = '#eee4c0';
const BLACK = '#15171a';
const GLASS = '#1d2b38';
const GLASS_HI = '#6a869a';
const BOARD = '#f2c018';
const TRIM = '#23262a';
const RUBBER = '#0b0c0d';
const HEAD = '#f6f1d9';
const TAIL = '#ab1018';
const AMBER = '#e08a10';
const FLOOR = '#2a2622';

/** A bus's tyre: 1 m across, which is what a city bus runs on. The arches are cut a hand's breadth (7 cm) over it. */
const WHEEL = { radius: 0.50, single: 0.28, double: 0.26 };

/** Where a bus's bays are (z from the front): a mullion sits in each gap. */
const BAYS = [
  [4.70, 3.80],
  [3.60, 2.70],
  [2.50, 1.60],
  [1.40, 0.50],
  [0.30, -0.60],
  [-0.80, -1.70],
  [-1.90, -2.80],
  [-3.00, -3.90],
  [-4.10, -4.80],
] as const;

/**
 * A bus's lower shell: the skirt at 0.28 m, the flank, a rounded shoulder and a roof 7% narrower than the waist, with the
 * arches cut into the floor.
 */
function shell(length: number, height: number, half: number, axles: number[], yTop = height): BufferGeometry {
  const base: Station[] = [
    { z: length - 0.10, y0: 0.28, yT: yTop - 0.12, half: half - 0.03, yW: 1.6, roof: 0.93, shoulder: 3 },
    { z: length - 0.02, y0: 0.28, yT: yTop, half, yW: 1.6, roof: 0.93, shoulder: 3 },
    { z: -length + 0.02, y0: 0.28, yT: yTop, half, yW: 1.6, roof: 0.93, shoulder: 3 },
    { z: -length + 0.10, y0: 0.28, yT: yTop - 0.12, half: half - 0.03, yW: 1.6, roof: 0.93, shoulder: 3 },
  ];
  // The arches: a circle round each wheel's centre, a hand's breadth bigger than the tyre, stepped into the floor line.
  const stations = archStations(base, axles.map((z) => ({ z, cy: WHEEL.radius, r: WHEEL.radius + 0.07 })), 12);
  return loft(
    stations.filter((s, i) => i === 0 || Math.abs(s.z - stations[i - 1]!.z) > 1e-3),
    RED,
    'solid',
  );
}

/** The dark skirt along the foot of the body, in lengths between the arches (a box straight across them would bury the tyres). */
function skirt(half: number, y0: number, y1: number, end: number, axles: number[], colour: string): BufferGeometry[] {
  const gap = WHEEL.radius + 0.075;
  const cuts = [...axles].sort((a, b) => b - a).map((z) => [z + gap, z - gap] as const);
  const out: BufferGeometry[] = [];
  let from = end;
  for (const [hi, lo] of cuts) {
    if (from - hi > 0.05) out.push(box(half * 2 - 0.02, y0, y1, from - hi, colour, 0, (from + hi) / 2));
    from = lo;
  }
  if (from + end > 0.05) out.push(box(half * 2 - 0.02, y0, y1, from + end, colour, 0, (from - end) / 2));
  return out;
}

/** A band the whole way round the body at a height, whose end caps are the front and rear faces (a stripe that wraps). */
const band = (length: number, y0: number, y1: number, half: number, colour: string): BufferGeometry =>
  loft(
    [
      { z: length, y0, yT: y1, half, yW: (y0 + y1) / 2, shoulder: 2 },
      { z: -length, y0, yT: y1, half, yW: (y0 + y1) / 2, shoulder: 2 },
    ],
    colour,
    'solid',
  );

/** One row of window bays down a side: each bay its own pane, its dark frame proud of the body, a mullion in the gap. */
function bayRow(x: number, y0: number, y1: number, bays: readonly (readonly [number, number])[], frame: string): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  for (const [za, zb] of bays) {
    const [z0, z1] = [za, zb];
    out.push(slab(x, [[z1, y0], [z1, y1], [z0, y1], [z0, y0]], 0.02, { low: GLASS, high: GLASS_HI, from: y0, to: y1 }, 'glass'));
    // The frame: a dark surround just outside the pane, so the bay reads as an opening rather than a painted patch.
    out.push(box(0.016, y0 - 0.035, y0, z1 - z0 + 0.06, frame, x + Math.sign(x) * 0.008, (z0 + z1) / 2));
    out.push(box(0.016, y1, y1 + 0.035, z1 - z0 + 0.06, frame, x + Math.sign(x) * 0.008, (z0 + z1) / 2));
  }
  return out;
}

/** A destination panel: its dark surround proud of the body, the amber glass 5 mm outside that, with abstract glyph marks. */
function board(z: number, y: number, h: number, w: number, glyphs: number): BufferGeometry[] {
  const out = [box(w + 0.1, y - h / 2 - 0.03, y + h / 2 + 0.03, 0.03, TRIM, 0, z - Math.sign(z) * 0.015), box(w, y - h / 2, y + h / 2, 0.03, BOARD, 0, z)];
  // Abstract glyphs: short bars of a dark "route" type, no letters and no operator's mark.
  const step = (w - 0.2) / glyphs;
  for (let g = 1; g < glyphs; g++) out.push(box(0.05, y - h * 0.22, y + h * 0.22, 0.01, '#2a1c08', -(w - 0.12) / 2 + g * step, z + Math.sign(z) * 0.017));
  return out;
}

/** A pair of lamps in dark housings at `z`: the lens set back inside the housing. */
const lampPair = (x: number, y0: number, y1: number, w: number, z: number, colour: string): BufferGeometry[] =>
  [x, -x].flatMap((side) => [
    bevelBox(w + 0.05, y0 - 0.015, y1 + 0.015, 0.05, 0.02, TRIM, side, z),
    box(w, y0, y1, 0.02, colour, side, z + Math.sign(z) * 0.012),
  ]);

/** A red BEST single-decker (12 m): big windows over a cream stripe, bays and mullions, doors, an amber destination board,
 *  stacked rear lamps and a lower service panel. Six wheels: two front, four at the back. */
export function bus(seed = 11): VehicleParts {
  const random = rng(sub(seed, 3));
  const half = 1.31;
  const length = 5.98;
  const height = 3.14;
  const axles = [4.3, -3.6, -4.86];
  const mounts: WheelMount[] = [half - 0.16, -(half - 0.16)].flatMap((x) =>
    axles.map((z) => ({ x, y: WHEEL.radius, z, radius: WHEEL.radius, width: WHEEL.single, steer: z > 0 })),
  );
  const parts: BufferGeometry[] = [
    shell(length, height, half, axles),
    // The cream stripe under the windows, wrapping the rear and the nose.
    band(length + 0.005, 1.16, 1.56, half + 0.006, CREAM),
    // The bays: nine either side, each its own pane, with a red mullion in the gap and a dark frame round the pane.
    ...[half + 0.002, -(half + 0.002)].flatMap((x) => {
      const out = bayRow(x, 1.62, 2.48, BAYS, '#2b1216');
      // The mullions: a body-colour post in each gap, and the corner posts at the ends.
      const gaps = [4.92, ...BAYS.slice(0, -1).map(([, zb], i) => (zb + BAYS[i + 1]![0]) / 2), -4.95];
      for (const z of gaps) out.push(bevelBox(0.05, 1.56, 2.52, 0.16, 0.012, RED, x + Math.sign(x) * 0.012, z));
      out.push(box(0.05, 1.56, 2.52, 0.10, '#8d1420', x + Math.sign(x) * 0.012, 0));
      return out;
    }),
    // The driver's screen and the rear window, glazed, with their own frames.
    slab(0, [[length + 0.014, 1.60], [length + 0.010, 2.48], [length - 0.10, 2.48], [length - 0.08, 1.62]], 2.42, { low: GLASS, high: GLASS_HI, from: 1.6, to: 2.48 }, 'glass'),
    slab(0, [[-length - 0.014, 1.58], [-length - 0.010, 2.46], [-length + 0.10, 2.46], [-length + 0.08, 1.60]], 2.38, { low: GLASS, high: GLASS_HI, from: 1.58, to: 2.46 }, 'glass'),
    box(2.44, 1.56, 1.60, 0.10, '#8d1420', 0, length - 0.05),
    box(2.40, 1.56, 1.60, 0.10, '#8d1420', 0, -length + 0.05),
    // The destination panels at both ends, with abstract glyphs (no operator's mark and no words).
    ...board(length + 0.04, 2.80, 0.26, 1.7, 4),
    ...board(-length - 0.04, 2.80, 0.26, 1.7, 3),
    // A dark skirt over the arches, the lower service panel at the tail, and the kerb-side doors (an open front door with
    // its rubber edge, and the centre exit).
    ...skirt(half, 0.28, 0.56, 5.85, axles, BLACK),
    bevelBox(1.9, 0.34, 0.92, 0.06, 0.05, TRIM, 0, -length + 0.02),
    box(0.03, 0.58, 2.46, 0.92, TRIM, -(half + 0.012), 5.28),
    box(0.02, 0.60, 2.44, 0.10, RUBBER, -(half + 0.026), 4.82),
    box(0.02, 0.60, 2.44, 0.10, RUBBER, -(half + 0.026), 5.74),
    box(0.03, 0.58, 2.46, 1.30, TRIM, -(half + 0.012), -1.2),
    box(0.02, 0.60, 2.44, 0.10, RUBBER, -(half + 0.026), -0.6),
    box(0.02, 0.60, 2.44, 0.10, RUBBER, -(half + 0.026), -1.8),
    // Stacked rear lamps in a dark housing, and recessed head lamps at the nose.
    ...lampPair(0.86, 0.94, 1.28, 0.30, -length - 0.02, TAIL),
    ...lampPair(0.86, 1.15, 1.25, 0.24, -length - 0.02, AMBER),
    ...lampPair(0.90, 0.96, 1.14, 0.34, length + 0.02, HEAD),
    // The cabin behind the glass: floor, five rows of seats, the driver's area, and a lit ceiling panel for the interior
    // glow to sit on (the traffic draws it at night over the bays).
    box(half * 2 - 0.24, 0.56, 0.64, 10.2, FLOOR, 0, -0.2),
    ...[-3.9, -2.9, -1.9, -0.9, 0.1].flatMap((z) =>
      [-0.58, 0.58].map((x) => seat(x, z, 0.64, 0.52, '#3a3228')),
    ),
    box(1.9, 0.64, 1.20, 0.26, '#26262a', 0, 4.5),
    seat(-0.55, 4.0, 0.64, 0.5, '#2a2620'),
    steeringWheel(-0.55, 1.24, 4.24, 0.20, 0.55),
    // A little seeded variation in the interior's seats (a different cover on one row), so no two buses are identical.
    seat(0.58, -3.9, 0.64, 0.52, random() < 0.5 ? '#4a3a2a' : '#3a3228'),
    // The arch liners, so each wheel sits in a hole.
    ...[1, -1].flatMap((side) => axles.map((z) => wheelWell(side * (half - 0.50), side * (half - 0.17), z, WHEEL.radius, WHEEL.radius + 0.07, '#0b0c0e'))),
  ];
  return { body: merge(parts), wheel: wheel(WHEEL.radius, WHEEL.single), wheels: mounts, size: { length: 12.05, width: 2.62, height: 3.14 } };
}

/** A red-and-black electric double-decker (10 m, 4.8 m tall): two glazed decks in their own bays under a black upper
 *  surround, a black skirt, a stair window, a destination panel at the top of each end and stacked rear lamps. Four wheels. */
export function decker(seed = 13): VehicleParts {
  const random = rng(sub(seed, 5));
  const half = 1.28;
  const length = 4.99;
  const axles = [3.55, -3.2];
  const mounts: WheelMount[] = [half - 0.15, -(half - 0.15)].flatMap((x) =>
    axles.map((z) => ({ x, y: WHEEL.radius, z, radius: WHEEL.radius, width: WHEEL.double, steer: z > 0 })),
  );
  const lower = BAYS.slice(0, 7);
  const upper = BAYS.map(([a, b]) => [a - 0.05, b + 0.05] as const);
  const parts: BufferGeometry[] = [
    shell(length, 4.8, half, axles),
    // The black band between the decks and the black surround above the upper deck.
    band(length + 0.004, 2.36, 2.80, half + 0.004, BLACK),
    band(length + 0.004, 4.20, 4.62, half + 0.004, BLACK),
    ...bayRow(half + 0.002, 1.44, 2.34, lower, '#2b1216'),
    ...bayRow(-(half + 0.002), 1.44, 2.34, lower, '#2b1216'),
    ...bayRow(half + 0.002, 2.84, 4.16, upper, '#2b1216'),
    ...bayRow(-(half + 0.002), 2.84, 4.16, upper, '#2b1216'),
    // Mullions between the bays, in both decks, and the corner posts.
    ...[half + 0.002, -(half + 0.002)].flatMap((x) => {
      const out: BufferGeometry[] = [];
      for (let i = 0; i + 1 < lower.length; i++) {
        const z = (lower[i]![1] + lower[i + 1]![0]) / 2;
        out.push(bevelBox(0.05, 1.42, 2.36, 0.16, 0.012, '#8d1420', x + Math.sign(x) * 0.012, z));
        out.push(bevelBox(0.05, 2.82, 4.18, 0.16, 0.012, BLACK, x + Math.sign(x) * 0.012, z));
      }
      for (let i = 0; i + 1 < upper.length; i++) {
        const z = (upper[i]![1] + upper[i + 1]![0]) / 2;
        out.push(bevelBox(0.05, 2.82, 4.18, 0.16, 0.012, BLACK, x + Math.sign(x) * 0.012, z));
      }
      return out;
    }),
    // The stair window: a narrow bay at the rear of the kerb side, from the lower deck to the upper, with the stair behind it.
    slab(-(half + 0.004), [[-3.52, 1.30], [-3.52, 4.10], [-3.20, 4.10], [-3.20, 1.30]], 0.02, { low: GLASS, high: GLASS_HI, from: 1.3, to: 4.1 }, 'glass'),
    box(0.03, 1.26, 4.14, 0.40, TRIM, -(half + 0.016), -3.36),
    ...[-3.46, -3.30, -3.14].flatMap((z, i) => box(0.72, 1.10 + i * 0.22, 1.34 + i * 0.22, 0.16, '#3a3d42', -0.86, z)),
    // Screens front and rear on both decks.
    slab(0, [[length + 0.014, 1.46], [length + 0.010, 2.32], [length - 0.09, 2.32], [length - 0.08, 1.48]], 2.38, { low: GLASS, high: GLASS_HI, from: 1.46, to: 2.32 }, 'glass'),
    slab(0, [[length + 0.014, 2.88], [length + 0.010, 4.12], [length - 0.10, 4.12], [length - 0.08, 2.90]], 2.38, { low: GLASS, high: GLASS_HI, from: 2.88, to: 4.12 }, 'glass'),
    slab(0, [[-length - 0.014, 1.46], [-length - 0.010, 2.32], [-length + 0.09, 2.32], [-length + 0.08, 1.48]], 2.34, { low: GLASS, high: GLASS_HI, from: 1.46, to: 2.32 }, 'glass'),
    slab(0, [[-length - 0.014, 2.88], [-length - 0.010, 4.12], [-length + 0.10, 4.12], [-length + 0.08, 2.90]], 2.34, { low: GLASS, high: GLASS_HI, from: 2.88, to: 4.12 }, 'glass'),
    box(2.42, 1.42, 1.48, 0.10, '#8d1420', 0, length - 0.05),
    box(2.38, 1.42, 1.48, 0.10, '#8d1420', 0, -length + 0.05),
    // The destination panels at the top of each end.
    ...board(length + 0.04, 4.45, 0.26, 1.8, 4),
    ...board(-length - 0.04, 4.45, 0.26, 1.8, 3),
    ...skirt(half, 0.28, 0.95, 4.85, axles, BLACK),
    bevelBox(1.9, 0.34, 0.92, 0.06, 0.05, TRIM, 0, -length + 0.02),
    box(0.03, 0.58, 2.42, 0.86, TRIM, -(half + 0.012), 4.52),
    box(0.02, 0.60, 2.40, 0.10, RUBBER, -(half + 0.026), 4.10),
    box(0.02, 0.60, 2.40, 0.10, RUBBER, -(half + 0.026), 4.94),
    box(0.03, 0.58, 2.42, 1.30, TRIM, -(half + 0.012), -1.2),
    ...lampPair(0.84, 0.94, 1.30, 0.30, -length - 0.02, TAIL),
    ...lampPair(0.84, 1.17, 1.27, 0.24, -length - 0.02, AMBER),
    ...lampPair(0.88, 0.96, 1.16, 0.34, length + 0.02, HEAD),
    // Two cabins: the lower deck's floor and seats, the upper deck's floor and seats, the stairs and both dashes.
    box(half * 2 - 0.24, 0.56, 0.64, 9.4, FLOOR, 0, -0.2),
    ...[-3.6, -2.7, -1.8, -0.9, 0.0, 0.9].flatMap((z) => [-0.55, 0.55].map((x) => seat(x, z, 0.64, 0.5, '#3a3228'))),
    box(half * 2 - 0.28, 2.66, 2.74, 8.9, FLOOR, 0, -0.25),
    ...[-3.4, -2.5, -1.6, -0.7, 0.2].flatMap((z) => [-0.55, 0.55].map((x) => seat(x, z, 2.74, 0.5, random() < 0.5 ? '#43352a' : '#3a3228'))),
    box(1.9, 0.64, 1.20, 0.26, '#26262a', 0, 4.5),
    seat(-0.55, 4.0, 0.64, 0.5, '#2a2620'),
    steeringWheel(-0.55, 1.24, 4.24, 0.20, 0.55),
    ...[1, -1].flatMap((side) => axles.map((z) => wheelWell(side * (half - 0.50), side * (half - 0.17), z, WHEEL.radius, WHEEL.radius + 0.07, '#0b0c0e'))),
  ];
  return { body: merge(parts), wheel: wheel(WHEEL.radius, WHEEL.double), wheels: mounts, size: { length: 10.07, width: 2.56, height: 4.8 } };
}
