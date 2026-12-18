// The BEST buses (TR1fix): a red single-decker and a red-and-black electric double-decker, each a body lofted from
// longitudinal stations that sit on the road (a skirt at 0.28 m cut by six-segment arches), with the cream stripe carried
// round the rear on the single-decker and two framed window rows under a black upper surround on the double-decker.
// Destination boards are proud of the body's faces and stack lamps in dark housings. Original BEST-style designs: no real
// operator's badge or exact livery.
import type { BufferGeometry } from 'three';
import { AMBER, box, GLASS, HEAD, liner, loft, merge, TAIL, TRIM, wheel } from './shape.ts';

const RED = '#b3121c';
const CREAM = '#eee4c0';
const BLACK = '#15171a';
const BOARD = '#f2c018';

/** A bus's lower body: the skirt at 0.28 m, the flank, a chamfered shoulder and a roof 7% narrower than the waist. */
function shell(length: number, height: number, half: number, axles: number[]): BufferGeometry {
  const ends = [
    { z: length - 0.06, y0: 0.28, yT: height - 0.02, half: half - 0.02, yW: 1.6, roof: 0.93 },
    { z: length - 0.02, y0: 0.28, yT: height, half, yW: 1.6, roof: 0.93 },
    { z: -length + 0.02, y0: 0.28, yT: height, half, yW: 1.6, roof: 0.93 },
    { z: -length + 0.06, y0: 0.28, yT: height - 0.02, half: half - 0.02, yW: 1.6, roof: 0.93 },
  ];
  const stations = ends.map((e) => ({ ...e }));
  // The arches: three on the single-decker, two on the double-decker.
  for (const z of axles)
    for (let s = 0; s <= 6; s++) {
      const a = (Math.PI * s) / 6;
      const az = z + Math.cos(a) * 0.62;
      stations.push({ z: az, y0: 0.28 + Math.sin(a) * 0.62, yT: height, half, yW: 1.6, roof: 0.93 });
    }
  stations.sort((a, b) => b.z - a.z);
  // Two samples at one z would make zero-area quads: keep one.
  const unique = stations.filter((s, i) => i === 0 || Math.abs(s.z - stations[i - 1]!.z) > 1e-3);
  return loft(unique, RED);
}

/** A band the whole way round the body at a height, whose end caps are the front and rear faces (a stripe that wraps). */
function band(length: number, y0: number, y1: number, half: number, colour: string): BufferGeometry {
  return loft(
    [
      { z: length, y0, yT: y1, half, yW: (y0 + y1) / 2 },
      { z: -length, y0, yT: y1, half, yW: (y0 + y1) / 2 },
    ],
    colour,
  );
}

/** A dark arch liner either side, so the cut arch reads as a hole with the wheel in it. */
const liners = (axles: number[], half: number, tyre: number): BufferGeometry[] =>
  [half - 0.1, -(half - 0.1)].flatMap((x) => axles.map((z) => liner(x, z, 0.62, tyre)));

/** Six wheels on the single-decker (two at the front, four at the back) or four on the double-decker. */
const wheels = (axles: number[], half: number, tyre: number): BufferGeometry[] =>
  [half - 0.14, -(half - 0.14)].flatMap((x) => axles.map((z) => wheel(x, z, 0.52, tyre, 12)));

/** A destination panel: its dark surround proud of the body, the amber glass 5 mm outside that. */
const board = (z: number, y: number, h: number, w: number): BufferGeometry[] => [
  box(w + 0.1, y - h / 2 - 0.03, y + h / 2 + 0.03, 0.03, TRIM, 0, z - Math.sign(z) * 0.015),
  box(w, y - h / 2, y + h / 2, 0.03, BOARD, 0, z),
];

/** A red BEST single-decker (12 m): big windows over a cream stripe, pillars, the stripe carried round the rear, an amber
 *  board at both ends, stacked rear lamps in dark housings and a lower service panel. */
export function bus(): BufferGeometry {
  const half = 1.31;
  const axles = [4.3, -3.6, -4.86];
  const length = 5.98;
  return merge([
    shell(length, 3.14, half, axles),
    // The cream stripe under the windows, wrapping the rear: item 10's rear band.
    band(length + 0.005, 1.16, 1.56, half + 0.006, CREAM),
    // The window band: both flanks, the driver's screen and the rear window, inset under the roof.
    box(half * 2 - 0.02, 1.60, 2.50, 9.9, GLASS, 0, -0.1),
    box(2.52, 1.62, 2.48, 0.06, GLASS, 0, length - 0.015),
    box(2.48, 1.58, 2.48, 0.06, GLASS, 0, -length + 0.015),
    // Contrasting pillars between the side windows.
    ...[-5.1, -3.0, -1.5, 0.0, 1.5, 3.0, 4.6].map((z) => box(half * 2 + 0.012, 1.56, 2.50, 0.16, '#8d1420', 0, z)),
    // The destination panels, front and rear (bright amber in a dark surround).
    ...board(length + 0.04, 2.80, 0.26, 1.7),
    ...board(-length - 0.04, 2.80, 0.26, 1.7),
    // A dark skirt over the arches, a lower service panel at the rear, and the doors' kerb-side outlines.
    box(half * 2 - 0.02, 0.28, 0.55, 11.7, BLACK, 0, 0.0),
    box(1.9, 0.34, 0.92, 0.05, TRIM, 0, -length + 0.01),
    box(0.02, 0.58, 2.46, 1.05, TRIM, -(half + 0.006), 4.35),
    box(0.02, 0.58, 2.46, 1.30, TRIM, -(half + 0.006), -1.2),
    // Stacked rear lamps: a dark housing with red and amber faces, and the head lamps at the nose.
    ...[0.86, -0.86].flatMap((x) => [box(0.30, 0.94, 1.28, 0.05, TRIM, x, -length - 0.02), box(0.24, 0.98, 1.12, 0.03, TAIL, x, -length - 0.045), box(0.24, 1.15, 1.25, 0.03, AMBER, x, -length - 0.045)]),
    ...[0.86, -0.86].map((x) => box(0.36, 0.96, 1.12, 0.04, HEAD, x, length + 0.01)),
    ...liners(axles, half, 0.28),
    ...wheels(axles, half, 0.28),
  ]);
}

/** A red-and-black BEST electric double-decker (10 m, 4.8 m tall): two individually framed window rows under a black
 *  upper surround, a black skirt, a destination panel at the top of each end and stacked rear lamps. */
export function decker(): BufferGeometry {
  const half = 1.28;
  const axles = [3.55, -3.2];
  const length = 4.99;
  return merge([
    shell(length, 4.8, half, axles),
    // The lower deck's windows, the black band between the decks, and the upper deck's glazing band in its black surround.
    box(half * 2 - 0.02, 1.44, 2.36, 8.0, GLASS, 0, -0.2),
    box(half * 2 - 0.02, 2.36, 2.80, 9.7, BLACK, 0, 0),
    box(half * 2 - 0.02, 2.80, 4.20, 8.7, GLASS, 0, -0.15),
    box(half * 2 - 0.02, 4.20, 4.62, 9.7, BLACK, 0, 0),
    box(2.42, 1.46, 2.34, 0.08, GLASS, 0, length - 0.02),
    box(2.42, 2.86, 4.14, 0.08, GLASS, 0, length - 0.02),
    box(2.42, 1.46, 2.34, 0.08, GLASS, 0, -length + 0.02),
    box(2.42, 2.86, 4.14, 0.08, GLASS, 0, -length + 0.02),
    // The frames: black pillars in the upper band, red ones below, so each row reads as its own row of windows.
    ...[-3.4, -2.1, -0.8, 0.5, 1.8, 3.1].map((z) => box(half * 2 + 0.012, 2.80, 4.20, 0.16, BLACK, 0, z)),
    ...[-4.4, -2.9, -1.4, 0.1, 1.6, 3.2].map((z) => box(half * 2 + 0.012, 1.44, 2.36, 0.16, '#8d1420', 0, z)),
    // The destination panels at the top of each end, and the black skirt over the arches.
    ...board(length + 0.04, 4.45, 0.26, 1.8),
    ...board(-length - 0.04, 4.45, 0.26, 1.8),
    box(half * 2 - 0.02, 0.28, 0.95, 9.7, BLACK, 0, 0),
    box(1.9, 0.34, 0.92, 0.05, TRIM, 0, -length + 0.01),
    box(0.02, 0.58, 2.42, 1.05, TRIM, -(half + 0.006), 3.55),
    box(0.02, 0.58, 2.42, 1.30, TRIM, -(half + 0.006), -1.2),
    ...[0.84, -0.84].flatMap((x) => [box(0.30, 0.94, 1.30, 0.05, TRIM, x, -length - 0.02), box(0.24, 0.98, 1.14, 0.03, TAIL, x, -length - 0.045), box(0.24, 1.17, 1.27, 0.03, AMBER, x, -length - 0.045)]),
    ...[0.84, -0.84].map((x) => box(0.36, 0.96, 1.14, 0.04, HEAD, x, length + 0.01)),
    ...liners(axles, half, 0.26),
    ...wheels(axles, half, 0.26),
  ]);
}
