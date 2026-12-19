// The kaali-peeli taxi (S3, runek contribution): a tall, boxy modern hatchback — black below the waist, yellow above. The
// owner's own car is a hatchback, never a Padmini: the roof runs back over the tail and there is no boot deck, and the
// body is our own loft, not a copy of any make's body, grille or badge.
//
// What S3 adds over the M3 body: a rounded shoulder on every station (so the light runs along the waist and the roof edge),
// the glass as its own panes with a rubber seal and a B-pillar (the driver's window wound half down, so the cabin behind it
// shows), a cabin (floor, dash, two seats and a steering wheel), a creased lower door line, recessed lamp units, a grille
// behind closed slats, wing mirrors, and a roof carrier on some cabs, drawn from the seed.
import { rng, sub } from '@runek/core';
import type { BufferGeometry } from 'three';
import { archStations, bevelBox, box, loft, merge, ribbon, slab, wheelWell, type Station } from './geom';
import { lampFrame, seat, steeringWheel, wheel, type VehicleParts } from './parts';

// A black that is not a hole: under the night's moon a pure black loses every edge, so the lower body is a very dark blue-grey.
const BLACK = '#181a1f';
const YELLOW = '#e9b31a';
const CHARCOAL = '#2b2e33';
const SIGN = '#f4efe2';
const GLASS_LO = '#243441';
const GLASS_HI = '#8099aa';
const HEAD = '#f6f1d9';
const TAIL = '#ab1018';
const AMBER = '#e08a10';
const TRIM = '#23262a';
const PLATE_W = '#efeee8';
const PLATE_Y = '#e6bd1b';
const LEATHER = '#2a231c';

/** The taxi's axles, track and tyres: the one place they are written, read by the geometry and the traffic's wheels. */
const AXLES = { front: 1.02, rear: -1.08, track: 0.70, radius: 0.30, width: 0.18 };

const ARCHES = [AXLES.front, AXLES.rear].map((z) => ({ z, cy: AXLES.radius, r: AXLES.radius + 0.06 }));

export function taxi(seed = 7): VehicleParts {
  const random = rng(sub(seed, 41));
  // One cab in two carries a roof carrier: the rails sit inside the roof's width, so the sign and the roof stay clear.
  const carrier = random() < 0.5;
  const lower: Station[] = [
    { z: 1.80, y0: 0.34, yT: 0.60, half: 0.79, yW: 0.50, shoulder: 2 },
    { z: 1.77, y0: 0.34, yT: 0.86, half: 0.80, yW: 0.68, shoulder: 2 },
    { z: 1.70, y0: 0.34, yT: 0.94, half: 0.80, yW: 0.82, shoulder: 3 },
    { z: 1.56, y0: 0.34, yT: 0.96, half: 0.80, yW: 0.86, shoulder: 3 },
    { z: 0.60, y0: 0.34, yT: 0.98, half: 0.80, yW: 0.88, shoulder: 3 },
    { z: -1.30, y0: 0.34, yT: 0.98, half: 0.80, yW: 0.88, shoulder: 3 },
    { z: -1.62, y0: 0.36, yT: 0.96, half: 0.80, yW: 0.86, shoulder: 3 },
    { z: -1.74, y0: 0.36, yT: 0.86, half: 0.79, yW: 0.74, shoulder: 2 },
    { z: -1.80, y0: 0.36, yT: 0.60, half: 0.78, yW: 0.52, shoulder: 2 },
  ];
  const parts: BufferGeometry[] = [
    // The body: black below the waist, its floor stepped up over both arches (a clearance of 6 cm round each tyre).
    loft(archStations(lower, ARCHES), BLACK, 'solid'),
    // The wheel wells: a dark pocket behind each tyre, inside the body.
    ...[1, -1].flatMap((side) => [AXLES.front, AXLES.rear].map((z) => wheelWell(side * 0.46, side * (AXLES.track + AXLES.width / 2 - 0.01), z, AXLES.radius, AXLES.radius + 0.06, '#0b0c0e'))),
    // The yellow belt that wraps the car under the glass, and the yellow roof.
    loft(
      [
        { z: 1.10, y0: 0.94, yT: 1.02, half: 0.795, yW: 0.98, shoulder: 2 },
        { z: -1.62, y0: 0.94, yT: 1.02, half: 0.795, yW: 0.98, shoulder: 2 },
      ],
      YELLOW,
      'solid',
    ),
    loft(
      [
        { z: 0.50, y0: 1.36, yT: 1.52, half: 0.70, yW: 1.44, roof: 0.94, shoulder: 3 },
        { z: -1.32, y0: 1.36, yT: 1.52, half: 0.70, yW: 1.44, roof: 0.94, shoulder: 3 },
      ],
      YELLOW,
      'solid',
    ),
    // The screen, the side panes and the hatch glass: their own regions, inset on the body, graded dark at the floor to
    // the sky at their head, with a rubber seal round the side band.
    slab(0, [[1.06, 1.02], [0.44, 1.40], [0.40, 1.40], [1.02, 1.02]], 1.48, { low: GLASS_LO, high: GLASS_HI, from: 1.0, to: 1.42 }, 'glass'),
    slab(0, [[-1.36, 1.40], [-1.58, 1.06], [-1.54, 1.02], [-1.32, 1.40]], 1.44, { low: GLASS_LO, high: GLASS_HI, from: 1.0, to: 1.42 }, 'glass'),
    // Side panes: a front door pane and a rear pane either side. The driver's (right, -x) front pane stops at 1.18 m:
    // the window is wound down, which is how the cabin shows through.
    ...[1, -1].flatMap((side) => [
      slab(side * 0.755, [[0.40, 1.04], [0.36, side > 0 ? 1.40 : 1.18], [-0.30, side > 0 ? 1.40 : 1.18], [-0.32, 1.04]], 0.02, { low: GLASS_LO, high: GLASS_HI, from: 1.0, to: 1.42 }, 'glass'),
      slab(side * 0.755, [[-0.40, 1.04], [-0.42, 1.38], [-1.32, 1.38], [-1.34, 1.04]], 0.02, { low: GLASS_LO, high: GLASS_HI, from: 1.0, to: 1.42 }, 'glass'),
      // The seal under the panes and up the B-pillar, in rubber.
      box(0.03, 1.00, 1.045, 1.78, '#15171a', side * 0.762, -0.47),
      box(0.03, 1.02, side > 0 ? 1.40 : 1.20, 0.055, '#15171a', side * 0.762, -0.35),
    ]),
    // The pillars: a yellow A at the screen's foot, a B at the door join, and the C pillars that make the rear read as a
    // kaali-peeli; a yellow hatch surround frames the rear window.
    ...[0.75, -0.75].flatMap((x) => [
      box(0.10, 1.0, 1.42, 0.09, YELLOW, x, 0.42),
      box(0.10, 1.0, 1.42, 0.09, YELLOW, x, -0.34),
      box(0.12, 1.0, 1.44, 0.12, YELLOW, x, -1.53),
    ]),
    box(1.50, 1.36, 1.44, 0.06, YELLOW, 0, -1.60),
    // The charcoal shoulder line along the waist and the crease along the lower doors: both surface-laid on the flank.
    ...[0.805, -0.805].map((x) => box(0.02, 0.90, 0.97, 2.86, CHARCOAL, x, 0.05)),
    // (the crease runs between the arches only: across them it would draw a rod over each tyre)
    ...[0.802, -0.802].map((x) => box(0.014, 0.50, 0.53, 1.30, '#1b1d21', x, -0.03)),
    // Bumpers, proud of the body and chamfered at their corners, and the pale roof sign with a dark band on each face.
    bevelBox(1.62, 0.34, 0.62, 0.12, 0.09, TRIM, 0, 1.80),
    bevelBox(1.62, 0.34, 0.64, 0.12, 0.09, TRIM, 0, -1.81),
    bevelBox(0.46, 1.52, 1.61, 0.28, 0.05, SIGN, 0, -0.10),
    box(0.34, 1.552, 1.588, 0.012, '#1a1b1e', 0, 0.046),
    box(0.34, 1.552, 1.588, 0.012, '#1a1b1e', 0, -0.246),
    // A grille behind closed slats (no badge), under the nose between the lamps.
    box(0.52, 0.56, 0.80, 0.03, '#15161a', 0, 1.845),
    ...[0.61, 0.67, 0.73].map((y) => box(0.48, y, y + 0.018, 0.012, '#3a3d42', 0, 1.862)),
    // Recessed lamp units: a dark bezel proud of the nose, the lens set back inside it (the glow quad lands on the lens).
    ...[0.55, -0.55].flatMap((x) => [
      ...lampFrame(x, 0.67, 0.79, 0.28, 1.846, 1, TRIM),
      box(0.28, 0.67, 0.79, 0.02, HEAD, x, 1.836),
      box(0.07, 0.686, 0.774, 0.02, '#e8dcae', x - 0.09, 1.838),
    ]),
    // Vertical rear clusters in dark housings: amber over red, at the tailgate's corners.
    ...[0.60, -0.60].flatMap((x) => [
      bevelBox(0.24, 0.56, 1.06, 0.06, 0.03, TRIM, x, -1.79),
      box(0.18, 0.60, 0.90, 0.02, TAIL, x, -1.814),
      box(0.18, 0.94, 1.02, 0.02, AMBER, x, -1.814),
    ]),
    // A recessed yellow plate at the tail (its dark marks proud of it) and a white one at the nose.
    box(0.46, 0.40, 0.64, 0.05, TRIM, 0, -1.83),
    box(0.36, 0.44, 0.60, 0.02, PLATE_Y, 0, -1.838),
    ...[0, 0.09, -0.09].map((x) => box(0.045, 0.47, 0.57, 0.006, '#1a1b1e', x, -1.849)),
    box(0.46, 0.38, 0.62, 0.05, TRIM, 0, 1.83),
    box(0.36, 0.42, 0.58, 0.02, PLATE_W, 0, 1.838),
    // Door shut lines (a ribbon down each flank), handles and the wing mirrors.
    ...[0.34, -0.36].flatMap((z) =>
      [0.808, -0.808].flatMap((x) => [
        ribbon(
          [
            [x, 0.46, z + 0.16],
            [x, 0.92, z + 0.14],
          ],
          0.012,
          [Math.sign(x), 0, 0],
          '#1b1d21',
        ),
        box(0.03, 0.74, 0.78, 0.16, CHARCOAL, x, z - 0.14),
      ]),
    ),
    ...[0.82, -0.82].flatMap((x) => [box(0.10, 1.0, 1.10, 0.13, CHARCOAL, x, 0.86), box(0.12, 1.04, 1.08, 0.16, '#0f1013', x * 0.98, 0.80)]),
    // The cabin, under the glass: a floor, a dash with its shelf, two seats and the steering wheel on the driver's side.
    box(1.34, 0.50, 0.56, 2.30, '#191713', 0, -0.24),
    box(1.32, 0.56, 0.96, 0.30, '#20201e', 0, 0.86),
    box(1.26, 0.90, 0.94, 0.22, '#26262a', 0, 0.72),
    seat(-0.40, 0.20, 0.56),
    seat(0.40, 0.20, 0.56),
    seat(-0.40, -0.72, 0.56, 0.44, LEATHER),
    seat(0.40, -0.72, 0.56, 0.44, LEATHER),
    seat(0, -1.16, 0.54, 1.20, '#221d18'),
    steeringWheel(-0.40, 0.98, 0.62, 0.17, 0.4),
    // The roof carrier, on some cabs: two rails inside the roof's width and three cross bars.
    ...(carrier
      ? [
          ...[0.28, -0.28].map((x) => bevelBox(0.05, 1.52, 1.56, 1.55, 0.02, '#3a3d42', x, -0.42)),
          ...[0.16, -0.42, -0.99].map((z) => bevelBox(0.58, 1.545, 1.565, 0.05, 0.02, '#3a3d42', 0, z)),
        ]
      : []),
  ];
  return {
    body: merge(parts),
    wheel: wheel(AXLES.radius, AXLES.width),
    wheels: [
      { x: AXLES.track, y: AXLES.radius, z: AXLES.front, radius: AXLES.radius, width: AXLES.width, steer: true },
      { x: -AXLES.track, y: AXLES.radius, z: AXLES.front, radius: AXLES.radius, width: AXLES.width, steer: true },
      { x: AXLES.track, y: AXLES.radius, z: AXLES.rear, radius: AXLES.radius, width: AXLES.width, steer: false },
      { x: -AXLES.track, y: AXLES.radius, z: AXLES.rear, radius: AXLES.radius, width: AXLES.width, steer: false },
    ],
    size: { length: 3.73, width: 1.64, height: 1.61 },
  };
}
