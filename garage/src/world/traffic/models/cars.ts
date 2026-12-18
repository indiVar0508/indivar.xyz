// The private cars (TR1fix): a hatchback, a saloon and an SUV, each a waist-height body lofted from longitudinal stations
// (inset sill, waisted flank, chamfered shoulder) under a glasshouse whose roof is 12% narrower than its waist, with the
// saloon's boot deck standing behind the cabin. Painted: the body and roof are pure white, so the instance's paint
// applies; glass, bumpers, lamps and plates are baked. Original shapes, no real make's badge or grille.
import type { BufferGeometry } from 'three';
import { box, GLASS, HEAD, liner, loft, merge, PLATE_W, TRIM, wheel, WHITE } from './shape.ts';

/** A pair of parts mirrored across the body: one at +x, one at -x. */
const both = (x: number, part: (x: number) => BufferGeometry): BufferGeometry[] => [part(x), part(-x)];

/** The pillars of a glasshouse, painted, just proud of the glass at each z. */
const pillars = (zs: number[], x: number, y0: number, y1: number, thick = 0.07): BufferGeometry[] =>
  both(x, (side) => zs.map((z) => box(0.08, y0, y1, thick, WHITE, side, z)).reduce<BufferGeometry | null>((a, b) => (a ? merge([a, b]) : b), null) ?? box(0.01, 0, 0.01, 0.01, WHITE));

/** A thin dark door seam and a handle behind it, down each flank. */
const doors = (zs: number[], x: number, y0: number, y1: number): BufferGeometry[] =>
  both(x, (side) => zs.map((z) => box(0.02, y0, y1, 0.03, TRIM, side, z)).reduce<BufferGeometry | null>((a, b) => (a ? merge([a, b]) : b), null) ?? box(0.01, 0, 0.01, 0.01, TRIM));

/** A pair of lamps on the face at z, either side of the centre. */
const lamps = (x: number, y0: number, y1: number, w: number, z: number, colour: string): BufferGeometry[] =>
  both(x, (side) => box(w, y0, y1, 0.04, colour, side, z));

type Spec = {
  /** Half the body's length: the front and rear bumper faces at +-back. */
  front: number;
  back: number;
  /** Half the body's width at the waist, and the sill's height. */
  half: number;
  sill: number;
  /** The waist (widest) height, and the top of the lower body over the flanks. */
  waist: number;
  /** The arches: wheel centres, radius and tyre width; the track. */
  axles: [number, number];
  radius: number;
  tyre: number;
  track: number;
  /** The glasshouse: screen foot, screen head, roof rear, tail foot and its top. */
  screen: [number, number];
  roofBack: number;
  tail: [number, number];
  glassHalf: number;
  /** The roof cap: its z extent and top height. */
  cap: [number, number];
  top: number;
  /** The lamps' heights, the lamps' z faces, the plate's height pair. */
  headY: [number, number];
  tailY: [number, number];
  plateY: [number, number];
  mirror: [number, number];
};

/** One private car from its spec: body, glasshouse, roof, pillars, bumpers, lamps, plates and four wheels. */
function privateCar(s: Spec): BufferGeometry {
  const { front, back, half, sill, waist } = s;
  const [frontAxle, rearAxle] = s.axles;
  const arch = [
    { z: frontAxle, r: s.radius, y0: sill },
    { z: rearAxle, r: s.radius, y0: sill },
  ];
  const nose = 0.28; // the bonnet's rise over the bumper
  const cap = 0.05; // how far the body's own face sits behind the bumper's
  return merge([
    loft(
      [
        { z: front - cap, y0: sill, yT: sill + nose, half: half - 0.04, yW: sill + nose * 0.5 },
        { z: front - 0.12, y0: sill, yT: waist - 0.10, half, yW: waist - 0.24 },
        { z: front - 0.22, y0: sill, yT: waist, half, yW: waist - 0.06 },
        { z: s.roofBack + 0.2, y0: sill, yT: waist + 0.02, half, yW: waist - 0.04 },
        { z: back + 0.12, y0: sill, yT: waist - 0.04, half, yW: waist - 0.08 },
        { z: back + cap, y0: sill + 0.02, yT: sill + nose * 1.1, half: half - 0.05, yW: sill + nose * 0.6 },
      ],
      WHITE,
    ),
    ...arch.flatMap(({ z, r }) => both(s.track, (x) => liner(x, z, r, s.tyre))),
    // The glasshouse, inset: a raked screen, the roof line, a rear screen down to the boot or the tailgate.
    loft(
      [
        { z: s.screen[0], y0: waist - 0.02, yT: waist + 0.03, half: half - 0.07, yW: waist + 0.01, roof: 0.88 },
        { z: s.screen[1], y0: waist - 0.02, yT: s.top - 0.08, half: s.glassHalf, yW: waist + 0.16, roof: 0.88 },
        { z: s.roofBack, y0: waist - 0.02, yT: s.top - 0.06, half: s.glassHalf, yW: waist + 0.16, roof: 0.88 },
        { z: s.tail[0], y0: waist - 0.02, yT: s.tail[1], half: s.glassHalf - 0.02, yW: s.tail[1] + 0.04, roof: 0.9 },
      ],
      GLASS,
    ),
    // The painted roof, 12% narrower than the waist, its front and rear edges painted too.
    loft(
      [
        { z: s.cap[0], y0: s.top - 0.10, yT: s.top, half: s.glassHalf - 0.03, yW: s.top - 0.05, roof: 0.93 },
        { z: s.cap[1], y0: s.top - 0.10, yT: s.top, half: s.glassHalf - 0.03, yW: s.top - 0.05, roof: 0.93 },
      ],
      WHITE,
    ),
    ...pillars([s.screen[1], (s.screen[1] + s.roofBack) / 2, s.roofBack], s.glassHalf + 0.005, waist, s.top - 0.07),
    ...both(half - 0.005, (x) => box(0.02, waist - 0.10, waist - 0.02, (front + back) * 0.42, WHITE, x, 0.1)),
    // Bumpers (the body's face sits 5 cm behind theirs), lamps proud of them, plates proud of those.
    box(half * 2 - 0.03, sill, sill + 0.24, 0.06, TRIM, 0, front - 0.05),
    box(half * 2 - 0.03, sill, sill + 0.26, 0.06, TRIM, 0, back + 0.05),
    ...doors([(s.screen[1] + s.roofBack) / 2 + 0.12, s.roofBack + 0.2], half + 0.005, waist - 0.44, waist - 0.04),
    ...both(half + 0.005, (x) => box(0.10, s.mirror[0], s.mirror[1], 0.13, TRIM, x, s.screen[0] - 0.3)),
    ...lamps(half * 0.66, s.headY[0], s.headY[1], half * 0.38, front - 0.03, HEAD),
    ...lamps(half * 0.7, s.tailY[0], s.tailY[1], half * 0.34, back + 0.03, '#ab1018'),
    box(0.36, s.plateY[0], s.plateY[1], 0.02, PLATE_W, 0, front - 0.01),
    box(0.36, s.plateY[0] + 0.04, s.plateY[1] + 0.04, 0.02, PLATE_W, 0, back + 0.01),
    ...[s.track, -s.track].flatMap((x) => [wheel(x, frontAxle, s.radius, s.tyre), wheel(x, rearAxle, s.radius, s.tyre)]),
  ]);
}

/** A private hatchback (4.04 m): short nose, a cabin that runs to a near-vertical tail, a small boot lip. */
export const hatchback = (): BufferGeometry =>
  privateCar({
    front: 2.02,
    back: -2.02,
    half: 0.88,
    sill: 0.30,
    waist: 0.90,
    axles: [1.28, -1.26],
    radius: 0.31,
    tyre: 0.20,
    track: 0.76,
    screen: [1.02, 0.46],
    roofBack: -1.28,
    tail: [-1.56, 0.94],
    glassHalf: 0.80,
    cap: [0.50, -1.30],
    top: 1.44,
    headY: [0.62, 0.76],
    tailY: [0.66, 0.90],
    plateY: [0.36, 0.48],
    mirror: [0.90, 1.0],
  });

/** A saloon (4.53 m): a longer bonnet, a raked screen, a cabin with a rear screen and a boot deck behind it. */
export const sedan = (): BufferGeometry =>
  privateCar({
    front: 2.26,
    back: -2.27,
    half: 0.90,
    sill: 0.32,
    waist: 0.90,
    axles: [1.42, -1.38],
    radius: 0.33,
    tyre: 0.22,
    track: 0.78,
    screen: [0.92, 0.26],
    roofBack: -0.94,
    tail: [-1.56, 0.94],
    glassHalf: 0.82,
    cap: [0.30, -0.96],
    top: 1.42,
    headY: [0.64, 0.78],
    tailY: [0.72, 0.90],
    plateY: [0.38, 0.50],
    mirror: [0.92, 1.02],
  });

/** An SUV (4.75 m): taller, boxier, a higher waist, a long roof and a near-vertical tailgate. */
export const suv = (): BufferGeometry =>
  privateCar({
    front: 2.37,
    back: -2.38,
    half: 0.95,
    sill: 0.42,
    waist: 1.08,
    axles: [1.48, -1.44],
    radius: 0.37,
    tyre: 0.26,
    track: 0.84,
    screen: [1.28, 0.66],
    roofBack: -1.88,
    tail: [-2.08, 1.12],
    glassHalf: 0.87,
    cap: [0.70, -1.90],
    top: 1.72,
    headY: [0.86, 1.04],
    tailY: [0.94, 1.14],
    plateY: [0.50, 0.62],
    mirror: [1.08, 1.20],
  });
