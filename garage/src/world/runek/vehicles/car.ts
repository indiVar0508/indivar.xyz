// The private cars (S3, runek contribution): a hatchback, a saloon and an SUV, each a body lofted from longitudinal stations
// (inset sill, waisted flank, rounded shoulder) under a glasshouse of its own panes with a roof 12% narrower than its waist;
// the saloon's boot deck stands behind the cabin. Painted: the body and roof take the instance's colour, glass, bumpers,
// lamps and plates are baked. Our own shapes: no real make's badge, grille or body.
import { rng, sub } from '@runek/core';
import type { BufferGeometry } from 'three';
import { archStations, bevelBox, box, loft, merge, ribbon, slab, wheelWell, type Station } from './geom';
import { lampFrame, seat, steeringWheel, wheel, type VehicleParts, type WheelMount } from './parts';

const GLASS = '#1d2b38';
const GLASS_HI = '#2b3d4c';
const TRIM = '#23262a';
const HEAD = '#f6f1d9';
const TAIL = '#ab1018';
const PLATE_W = '#efeee8';
const CABIN = '#1c1a17';

type Spec = {
  /** Half the body's length: the front and rear bumper faces at +-front/back. */
  front: number;
  back: number;
  /** Half the body's width at the waist, and the sill's height. */
  half: number;
  sill: number;
  /** The waist (widest) height, and the top of the lower body over the flanks. */
  waist: number;
  /** The axles: wheel centres, radius, tyre width and the track. */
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
  /** The lamps' heights, the plate's height pair. */
  headY: [number, number];
  tailY: [number, number];
  plateY: [number, number];
  mirror: [number, number];
  /** Where the rear screen ends (a saloon's boot deck starts there), and whether the tail is a hatch (upright). */
  boot: boolean;
};

/** One private car from its spec: body, its panes and roof, pillars, bumpers, lamps, plates, cabin and wheels. */
function privateCar(s: Spec, seed: number): VehicleParts {
  const random = rng(sub(seed, 23));
  const { front, back, half, sill, waist } = s;
  const [frontAxle, rearAxle] = s.axles;
  const nose = 0.28; // the bonnet's rise over the bumper
  const cap = 0.05; // how far the body's own face sits behind the bumper's
  const shell: Station[] = [
    { z: front - cap, y0: sill, yT: sill + nose, half: half - 0.04, yW: sill + nose * 0.5, shoulder: 2 },
    { z: front - 0.12, y0: sill, yT: waist - 0.10, half, yW: waist - 0.24, shoulder: 3 },
    { z: front - 0.22, y0: sill, yT: waist, half, yW: waist - 0.06, shoulder: 3 },
    { z: s.roofBack + 0.2, y0: sill, yT: waist + 0.02, half, yW: waist - 0.04, shoulder: 3 },
    { z: back + 0.12, y0: sill, yT: waist - 0.04, half, yW: waist - 0.08, shoulder: 3 },
    { z: back + cap, y0: sill + 0.02, yT: sill + nose * 1.1, half: half - 0.05, yW: sill + nose * 0.6, shoulder: 2 },
  ];
  const parts: BufferGeometry[] = [
    loft(archStations(shell, [{ z: frontAxle, cy: s.radius, r: s.radius + 0.05 }, { z: rearAxle, cy: s.radius, r: s.radius + 0.05 }]), '#ffffff', 'paint'),
    // The wheel wells: a dark pocket behind each tyre, inside the body, so the wheels sit in holes rather than in front of a slab.
    ...[1, -1].flatMap((side) => [frontAxle, rearAxle].map((z) => wheelWell(side * (s.track - 0.26), side * (s.track + s.tyre / 2 - 0.01), z, s.radius, s.radius + 0.05, '#0b0c0e'))),
    // The screen, its side panes, the rear screen and the hatch/boot glass: each its own region, inset on the body.
    slab(0, [[s.screen[0], waist - 0.02], [s.screen[1], s.top - 0.06], [s.screen[1], s.top - 0.10], [s.screen[0] - 0.03, waist - 0.06]], s.glassHalf * 2, GLASS, 'glass'),
    ...[1, -1].flatMap((side) => [
      slab(side * (s.glassHalf - 0.01), [[s.screen[1] - 0.04, waist - 0.01], [s.screen[1] - 0.01, s.top - 0.08], [s.roofBack, s.top - 0.08], [s.roofBack + 0.02, waist - 0.01]], 0.02, GLASS, 'glass'),
      // A rubber seal under the panes.
      box(0.026, waist - 0.03, waist + 0.015, Math.abs(s.screen[1] - s.roofBack) + 0.06, '#15171a', side * (s.glassHalf + 0.002), (s.screen[1] + s.roofBack) / 2),
    ]),
    slab(0, [[s.roofBack - 0.02, s.top - 0.08], [s.tail[0], s.tail[1]], [s.tail[0], s.tail[1] - 0.05], [s.roofBack + 0.02, s.top - 0.12]], (s.glassHalf - 0.02) * 2, GLASS, 'glass'),
    // The painted roof, 12% narrower than the waist, its front and rear edges painted too, on a rounded shoulder.
    loft(
      [
        { z: s.cap[0], y0: s.top - 0.10, yT: s.top, half: s.glassHalf - 0.03, yW: s.top - 0.05, roof: 0.93, shoulder: 3 },
        { z: s.cap[1], y0: s.top - 0.10, yT: s.top, half: s.glassHalf - 0.03, yW: s.top - 0.05, roof: 0.93, shoulder: 3 },
      ],
      '#ffffff',
      'paint',
    ),
    // The pillars, just proud of the panes, and the painted sill band.
    ...[s.screen[1], (s.screen[1] + s.roofBack) / 2, s.roofBack].flatMap((z) => [0.0, Math.PI].map((turn) => box(0.08, waist - 0.01, s.top - 0.07, 0.07, '#ffffff', Math.cos(turn) * (s.glassHalf + 0.005), z))),
    ...[half - 0.004, -(half - 0.004)].map((x) => box(0.02, waist - 0.10, waist - 0.02, (front + back) * 0.42, '#ffffff', x, 0.1)),
    // Bumpers (the body's face sits 5 cm behind theirs), chamfered, with a painted rub strip.
    bevelBox(half * 2 - 0.03, sill, sill + 0.24, 0.10, 0.07, TRIM, 0, front - 0.05),
    bevelBox(half * 2 - 0.03, sill, sill + 0.26, 0.10, 0.07, TRIM, 0, back + 0.05),
    box(half * 2 - 0.16, sill + 0.09, sill + 0.13, 0.02, '#3c4045', 0, front - 0.0),
    // Door shut lines and handles, and the wing mirrors.
    ...[-0.3, 0.4].flatMap((z) => [half + 0.006, -(half + 0.006)].map((x) => ribbon([[x, waist - 0.42, z + 0.1], [x, waist - 0.03, z + 0.08]], 0.012, [Math.sign(x), 0, 0], '#1b1d21'))),
    ...[-0.24, 0.46].flatMap((z) => [half + 0.006, -(half + 0.006)].map((x) => box(0.03, waist - 0.16, waist - 0.12, 0.14, '#23262a', x, z))),
    ...[half + 0.005, -(half + 0.005)].flatMap((x) => [box(0.10, s.mirror[0], s.mirror[1], 0.13, TRIM, x, s.screen[0] - 0.3)]),
    // Recessed lamps at both ends: a dark bezel proud of the bumper line, the lens set back inside it. The tail lamps use the
    // same openings as the head lamps (the glow quads in models.ts are placed on these lens faces).
    ...[0.66, -0.66].flatMap((side) =>
      [1, -1].flatMap((end) => [
        ...lampFrame(side * half * 0.66, s.headY[0], s.headY[1], half * 2 * 0.30, end > 0 ? front - 0.035 : back + 0.035, end, TRIM),
        box(half * 2 * 0.30, s.headY[0], s.headY[1], 0.02, end > 0 ? HEAD : TAIL, side * half * 0.66, end > 0 ? front - 0.045 : back + 0.045),
      ]),
    ),
    box(0.36, s.plateY[0], s.plateY[1], 0.02, PLATE_W, 0, front - 0.01),
    box(0.36, s.plateY[0] + 0.04, s.plateY[1] + 0.04, 0.02, PLATE_W, 0, back + 0.01),
    // The cabin, under the glass: a floor, a dash and the front seats, with the steering wheel on the right.
    box(half * 1.6, sill + 0.16, sill + 0.22, Math.abs(s.screen[1] - s.tail[0]), CABIN, 0, (s.screen[1] + s.tail[0]) / 2),
    box(half * 1.58, sill + 0.22, waist - 0.06, 0.28, '#232323', 0, s.screen[1] - 0.16),
    seat(-0.38, s.screen[1] - 0.62, waist - 0.30, 0.42, CABIN),
    seat(0.38, s.screen[1] - 0.62, waist - 0.30, 0.42, CABIN),
    seat(0, s.tail[0] + 0.36, waist - 0.32, 1.14, CABIN),
    steeringWheel(-0.38, waist - 0.10, s.screen[1] - 0.36, 0.16, 0.4),
    // A boot lid's shut line on the saloon, and (on some cars) a whip aerial laid along the roof's edge, inside its top.
    ...(s.boot ? [ribbon([[half, waist, back + 0.06], [-half, waist, back + 0.06]], 0.014, [0, 1, 0], '#1b1d21')] : []),
    ...(random() < 0.5 ? [box(0.014, s.top - 0.04, s.top, 0.02, '#15171a', 0.28, s.cap[1] + 0.2)] : []),
  ];
  const mounts: WheelMount[] = [s.track, -s.track].flatMap((x) => [
    { x, y: s.radius, z: frontAxle, radius: s.radius, width: s.tyre, steer: true },
    { x, y: s.radius, z: rearAxle, radius: s.radius, width: s.tyre, steer: false },
  ]);
  return {
    body: merge(parts),
    wheel: wheel(s.radius, s.tyre),
    wheels: mounts,
    size: { length: front - back, width: half * 2, height: s.top },
  };
}

/** A private hatchback (4.04 m): short nose, a cabin that runs to a near-vertical tail, a small boot lip. */
export const hatchback = (seed = 3): VehicleParts =>
  privateCar(
    {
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
      boot: false,
    },
    seed,
  );

/** A saloon (4.53 m): a longer bonnet, a raked screen, a cabin with a rear screen and a boot deck behind it. */
export const sedan = (seed = 5): VehicleParts =>
  privateCar(
    {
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
      boot: true,
    },
    seed,
  );

/** An SUV (4.75 m): taller, boxier, a higher waist, a long roof and a near-vertical tailgate. */
export const suv = (seed = 9): VehicleParts =>
  privateCar(
    {
      front: 2.37,
      back: -2.38,
      half: 0.95,
      sill: 0.42,
      waist: 1.08,
      axles: [1.48, -1.44],
      radius: 0.37,
      tyre: 0.26,
      track: 0.82,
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
      boot: false,
    },
    seed,
  );
