// The kaali-peeli (TR1fix): a tall, boxy modern hatchback — black below the waist, yellow above — built from longitudinal
// stations so that it has a shape across its width (an inset sill, a waisted flank, a chamfered shoulder and a roof 12%
// narrower than the waist). Yellow rear pillars and a yellow hatch surround make it read from behind, an upper-door belt
// wraps both sides, the glass is narrower than the body and inset and graded from a dark floor to the sky at its top, and
// a charcoal shoulder line, vertical red/amber rear clusters and a recessed yellow plate finish it. Original design: no
// Padmini's boot, no real make's badge or grille.
import type { BufferGeometry } from 'three';
import { AMBER, box, GLASS_HI, GLASS_LO, HEAD, liner, loft, merge, PLATE_W, PLATE_Y, TAIL, TRIM, wheel } from './shape.ts';

const BLACK = '#0f1013';
const YELLOW = '#e9b31a';
const CHARCOAL = '#2b2e33';
const SIGN = '#f4efe2';

export function taxi(): BufferGeometry {
  const arch = [
    { z: 1.02, r: 0.40, y0: 0.34 },
    { z: -1.08, r: 0.40, y0: 0.34 },
  ];
  return merge([
    // The body: black below the waist. The floor is cut over the two arches, and the sill is inset 38%.
    loft(
      [
        { z: 1.80, y0: 0.34, yT: 0.62, half: 0.79, yW: 0.52 },
        { z: 1.76, y0: 0.34, yT: 0.90, half: 0.80, yW: 0.70 },
        { z: 1.66, y0: 0.34, yT: 0.96, half: 0.80, yW: 0.84 },
        { z: -1.50, y0: 0.34, yT: 0.98, half: 0.80, yW: 0.86 },
        { z: -1.68, y0: 0.36, yT: 0.94, half: 0.80, yW: 0.82 },
        { z: -1.80, y0: 0.36, yT: 0.62, half: 0.78, yW: 0.55 },
      ],
      BLACK,
    ),
    // The arches' dark liners, behind the wheels.
    ...arch.map(({ z, r }) => liner(0.70, z, r, 0.34)),
    ...arch.map(({ z, r }) => liner(-0.70, z, r, 0.34)),
    // The yellow belt: a band that wraps the car (its caps are the front and rear faces), under the glass.
    loft(
      [
        { z: 1.10, y0: 0.94, yT: 1.02, half: 0.795, yW: 0.98 },
        { z: -1.62, y0: 0.94, yT: 1.02, half: 0.795, yW: 0.98 },
      ],
      YELLOW,
    ),
    // The glasshouse: a raked screen, a roof line, a near-vertical tailgate; narrower than the body (0.76 on 0.80) and
    // inset, graded from a dark floor to the sky at its top edge.
    loft(
      [
        { z: 1.06, y0: 1.0, yT: 1.04, half: 0.77, yW: 1.02, roof: 0.88 },
        { z: 0.44, y0: 1.0, yT: 1.42, half: 0.76, yW: 1.18, roof: 0.88 },
        { z: -1.36, y0: 1.0, yT: 1.42, half: 0.76, yW: 1.18, roof: 0.88 },
        { z: -1.58, y0: 1.0, yT: 1.06, half: 0.74, yW: 1.03, roof: 0.9 },
      ],
      { low: GLASS_LO, high: GLASS_HI, from: 1.0, to: 1.42 },
    ),
    // The yellow roof, 12% narrower than the waist, with its front and rear edges.
    loft(
      [
        { z: 0.50, y0: 1.38, yT: 1.52, half: 0.70, yW: 1.44, roof: 0.94 },
        { z: -1.32, y0: 1.38, yT: 1.52, half: 0.70, yW: 1.44, roof: 0.94 },
      ],
      YELLOW,
    ),
    // The pillars: a yellow A at the screen's foot, a B at the door join, and the C pillars that make the rear read as a
    // kaali-peeli. A yellow hatch surround frames the rear window.
    ...[0.75, -0.75].flatMap((x) => [
      box(0.10, 1.0, 1.42, 0.09, YELLOW, x, 0.42),
      box(0.10, 1.0, 1.42, 0.09, YELLOW, x, -0.34),
      box(0.12, 1.0, 1.44, 0.12, YELLOW, x, -1.53),
    ]),
    box(1.50, 1.38, 1.44, 0.06, YELLOW, 0, -1.60),
    // The charcoal shoulder line along the waist, wrapping both flanks.
    ...[0.805, -0.805].map((x) => box(0.02, 0.90, 0.97, 2.86, CHARCOAL, x, 0.05)),
    // Bumpers, proud of the body, and the pale roof sign with a dark band on each face.
    box(1.60, 0.34, 0.60, 0.10, TRIM, 0, 1.80),
    box(1.60, 0.34, 0.62, 0.10, TRIM, 0, -1.81),
    box(0.46, 1.52, 1.61, 0.28, SIGN, 0, -0.10),
    box(0.34, 1.552, 1.588, 0.012, '#1a1b1e', 0, 0.046),
    box(0.34, 1.552, 1.588, 0.012, '#1a1b1e', 0, -0.246),
    // Vertical rear clusters in dark housings: amber over red, at the tailgate's corners.
    ...[0.60, -0.60].flatMap((x) => [
      box(0.22, 0.58, 1.04, 0.06, TRIM, x, -1.79),
      box(0.17, 0.60, 0.90, 0.03, TAIL, x, -1.813),
      box(0.17, 0.93, 1.01, 0.03, AMBER, x, -1.813),
    ]),
    // A recessed yellow plate at the tail (its dark marks proud of it) and a white one at the nose.
    box(0.46, 0.40, 0.64, 0.05, TRIM, 0, -1.83),
    box(0.36, 0.44, 0.60, 0.02, PLATE_Y, 0, -1.838),
    ...[0, 0.09, -0.09].map((x) => box(0.045, 0.47, 0.57, 0.006, '#1a1b1e', x, -1.849)),
    box(0.46, 0.38, 0.62, 0.05, TRIM, 0, 1.83),
    box(0.36, 0.42, 0.58, 0.02, PLATE_W, 0, 1.838),
    // Head lamps, tucked into the nose either side of the plate.
    ...[0.55, -0.55].map((x) => box(0.30, 0.66, 0.80, 0.04, HEAD, x, 1.845)),
    // Door seams and handles, and the wing mirrors the width allows (the body's 1.64 m is what the collider uses).
    ...[0.34, -0.36].flatMap((z) => [0.805, -0.805].flatMap((x) => [box(0.02, 0.46, 0.90, 0.03, CHARCOAL, x, z), box(0.03, 0.74, 0.78, 0.16, CHARCOAL, x, z - 0.14)])),
    ...[0.83, -0.83].map((x) => box(0.10, 1.0, 1.10, 0.13, CHARCOAL, x, 0.84)),
    // Four wheels, hubs centred on the tyre's radius.
    ...[0.70, -0.70].flatMap((x) => [wheel(x, 1.02, 0.30, 0.18), wheel(x, -1.08, 0.30, 0.18)]),
  ]);
}
