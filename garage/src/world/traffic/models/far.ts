// The far models (TR1fix): each kind's silhouette at a fraction of the triangles, for a vehicle past the far line. They
// keep the features that say what the vehicle is — the buses' front and rear glazing and destination boards, the taxi's
// yellow belt, roof and rear pillars, the saloon's boot deck — and each model's own lamp heights, so the glow quads land
// on its lamp faces rather than at a private car's average.
import type { BufferGeometry } from 'three';
import { box, farWheel, HEAD, merge, PLATE_W, profile, TAIL, TRIM } from './shape.ts';

const GLASS = '#1d2b38';
const RED = '#b3121c';
const CREAM = '#eee4c0';
const BLACK = '#15171a';
const BOARD = '#f2c018';
const TAXI_BLACK = '#0f1013';
const TAXI_YELLOW = '#e9b31a';

/** Far wheels: one dark cylinder each, three sides, at the tyre's radius. */
const wheels = (track: number, axles: number[], radius: number, width: number): BufferGeometry[] =>
  [track, -track].flatMap((x) => axles.map((z) => farWheel(x, z, radius, width, 3)));

/** A pair of far lamps on a face at z. */
const lamps = (x: number, y0: number, y1: number, w: number, z: number, colour: string): BufferGeometry[] =>
  [x, -x].map((side) => box(w, y0, y1, 0.04, colour, side, z));

function farCar(front: number, back: number, waist: number, roof: number, half: number, axles: [number, number], radius: number, boot: boolean, cabin: [number, number, number, number] = [front * 0.46, front * 0.14, back + (boot ? 0.42 : 0.2), back + (boot ? 0.6 : 0.42)]): BufferGeometry {
  const [screen, roofRear, tailFoot] = [[cabin[0], cabin[1]], cabin[2], cabin[3]];
  const parts = [
    profile([[front, 0.32], [front, waist], [back, waist], [back, 0.32]], half, '#ffffff'),
    // The cabin: a windscreen, a roof and a rear screen. The saloon's roof stops short of its boot deck.
    profile([[screen[0], waist], [screen[1], roof], [roofRear, roof], [tailFoot, waist]], half * 0.9, GLASS),
    ...lamps(half * 0.66, 0.62, 0.78, half * 0.34, front + 0.01, HEAD),
    ...lamps(half * 0.7, 0.72, 0.9, half * 0.3, back - 0.01, TAIL),
    box(0.34, 0.36, 0.48, 0.02, PLATE_W, 0, front + 0.03),
    box(0.34, 0.4, 0.52, 0.02, PLATE_W, 0, back - 0.03),
    ...wheels(half * 0.85, axles, radius, 0.2),
  ];
  if (boot) parts.push(profile([[back + 0.6, waist], [back + 0.6, waist + 0.02], [back, waist + 0.04], [back, waist]], half, '#ffffff'));
  return merge(parts);
}

function farTaxi(): BufferGeometry {
  return merge([
    profile([[1.86, 0.3], [1.86, 0.94], [-1.84, 0.94], [-1.84, 0.3]], 0.8, TAXI_BLACK),
    // The yellow belt, the roof, the pillars at the screen's foot and at the tail: the kaali-peeli's own marks.
    profile([[1.82, 0.94], [1.82, 1.04], [-1.8, 1.04], [-1.8, 0.94]], 0.795, TAXI_YELLOW),
    profile([[1.06, 1.02], [0.44, 1.42], [-1.36, 1.42], [-1.58, 1.02]], 0.78, GLASS),
    profile([[0.5, 1.42], [-1.34, 1.42], [-1.32, 1.52], [0.48, 1.52]], 0.7, TAXI_YELLOW),
    box(0.42, 1.52, 1.61, 0.28, '#f4efe2', 0, -0.1),
    ...[0.76, -0.76].map((x) => box(0.1, 1.02, 1.44, 0.1, TAXI_YELLOW, x, -1.5)),
    ...lamps(0.55, 0.66, 0.8, 0.3, 1.87, HEAD),
    ...lamps(0.6, 0.62, 1.02, 0.17, -1.85, TAIL),
    ...wheels(0.7, [1.02, -1.08], 0.3, 0.18),
  ]);
}

function farBus(tall: boolean): BufferGeometry {
  const length = tall ? 10.06 : 12.04;
  const height = tall ? 4.8 : 3.14;
  const half = tall ? 1.28 : 1.31;
  const body = [
    [length / 2, 0.28],
    [length / 2, height],
    [-length / 2, height],
    [-length / 2, 0.28],
  ] as [number, number][];
  const axles = tall ? [3.55, -3.2] : [4.3, -3.6, -4.86];
  const bands = tall
    ? [
        box(half * 2 - 0.02, 1.44, 2.36, 8.0, GLASS, 0, 0),
        box(half * 2 - 0.02, 2.36, 2.8, 9.7, BLACK, 0, 0),
        box(half * 2 - 0.02, 2.8, 4.2, 8.7, GLASS, 0, 0),
        box(half * 2 - 0.02, 4.2, 4.62, 9.7, BLACK, 0, 0),
        box(2.4, 1.46, 2.34, 0.06, GLASS, 0, -length / 2 + 0.01),
        box(2.4, 2.86, 4.14, 0.06, GLASS, 0, -length / 2 + 0.01),
      ]
    : [
        box(half * 2 - 0.02, 1.16, 1.56, length * 0.95, CREAM, 0, 0),
        box(half * 2 - 0.02, 1.6, 2.5, 9.9, GLASS, 0, 0),
        box(2.52, 1.62, 2.48, 0.06, GLASS, 0, length / 2 - 0.01),
        box(2.48, 1.58, 2.48, 0.06, GLASS, 0, -length / 2 + 0.01),
      ];
  const boardY = tall ? 4.45 : 2.8;
  return merge([
    profile(body, half, RED),
    ...bands,
    // The destination panels at both ends, and the stacked rear lamps in their dark housing.
    box(1.7, boardY - 0.13, boardY + 0.13, 0.03, BOARD, 0, length / 2 + 0.005),
    box(1.7, boardY - 0.13, boardY + 0.13, 0.03, BOARD, 0, -length / 2 - 0.005),
    box(1.9, boardY - 0.2, boardY + 0.2, 0.02, TRIM, 0, -length / 2 - 0.02),
    ...lamps(half * 0.7, 0.96, 1.14, 0.34, length / 2 - 0.02, HEAD),
    ...lamps(half * 0.72, 0.98, 1.16, 0.3, -length / 2 + 0.02, TAIL),
    ...wheels(half - 0.16, axles, 0.52, 0.28),
  ]);
}

export const farTaxiGeometry = farTaxi;
export const farBusGeometry = farBus;
export const farCarGeometry = farCar;
