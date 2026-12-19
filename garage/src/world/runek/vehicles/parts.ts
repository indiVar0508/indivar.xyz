// What a vehicle design hands back (S3): the body with its glass, cabin and trim as one geometry, and the wheels as ONE
// geometry plus the mounts to place it at — so the traffic can instance every wheel and turn it by the distance the
// vehicle has travelled. The mounts are the single source of truth for the axle positions, the track and the tyre sizes:
// the traffic's geometry, its wheel instances and its tests all read them.
import type { BufferGeometry } from 'three';
import { bevelBox, box, latheX, merge, ribbon, type P2, type V3 } from './geom';

/** One wheel mount in the model's own frame: x left, y up, z forward, the model's origin on the road. */
export type WheelMount = {
  /** Across the model: +x is the model's left. */
  x: number;
  /** The axle's height, which is the tyre's radius: the tyre's lowest vertex is on y = 0. */
  y: number;
  /** Along the model: +z is forward. */
  z: number;
  radius: number;
  width: number;
  /** The front axle steers. */
  steer: boolean;
};

/** A model's parts: the sprung body (paint, glass, cabin, trim, lamps) and the one wheel geometry its mounts place. */
export type VehicleParts = {
  body: BufferGeometry;
  wheel: BufferGeometry;
  wheels: WheelMount[];
  /** The body's box (m): what the collider and the contact shadow are sized by. */
  size: { length: number; width: number; height: number };
};

// Rubber is a dark grey, not black: a black tyre against a black taxi has no shape at all, and under a night sky a pure
// black draws as a hole. The rim is bright metal (the one place the light should catch on a wheel), its well and the brake
// disc darker, and the hub cap a pale dome.
export const RUBBER = '#26282c';
const SIDEWALL = '#303236';
const RIM_LIP = '#c4c8cf';
const RIM_WELL = '#494c53';
const SPOKE = '#b3b7bf';
const DISC = '#74767c';
const CALIPER = '#8f2b24';

/** The tyre's sides round the circumference: 20 reads round at 4 m, and the far LOD draws a three-sided wheel anyway. */
const TYRE_SEGS = 20;

/**
 * One wheel, centred at the origin with its axle along x and its outside face toward +x, at the mount's radius and width: a
 * lathed tyre with a sidewall bulge, a rounded shoulder, a rim with a bright lip over a dark well, five
 * tapered spokes, a pale hub cap, and behind the spokes a brake disc and caliper. The tyre's lowest vertex is at
 * y = -radius, so a mount at y = radius puts it on the road. The traffic mirrors it for the far side (a half turn about y),
 * so every wheel shows its face outward.
 */
export function wheel(radius: number, width: number): BufferGeometry {
  const [R, W] = [radius, width];
  const tyre: P2[] = [
    [-W / 2, R * 0.60],
    [-W / 2, R * 0.78],
    [-W * 0.46, R * 0.92],
    [-W * 0.34, R * 0.99],
    [-W * 0.30, R],
    [W * 0.30, R],
    [W * 0.34, R * 0.99],
    [W * 0.46, R * 0.92],
    [W / 2, R * 0.78],
    [W / 2, R * 0.60],
  ];
  // The outer sidewall's face, a shade lighter, and the rim's lip and well.
  const wall: P2[] = [
    [W / 2 + 0.002, R * 0.78],
    [W / 2 + 0.002, R * 0.64],
  ];
  const lip: P2[] = [
    [W * 0.49, R * 0.64],
    [W * 0.52, R * 0.60],
    [W * 0.52, R * 0.56],
    [W * 0.44, R * 0.52],
  ];
  const well: P2[] = [
    [W * 0.44, R * 0.52],
    [W * 0.34, R * 0.50],
    [W * 0.34, R * 0.22],
  ];
  const hub: P2[] = [
    [W * 0.34, R * 0.22],
    [W * 0.46, R * 0.19],
    [W * 0.52, R * 0.12],
    [W * 0.54, 0],
  ];
  const disc: P2[] = [
    [W * 0.10, R * 0.52],
    [W * 0.10, R * 0.20],
  ];
  const spokes = Array.from({ length: 5 }, (_, k) => {
    const a = (k / 5) * Math.PI * 2 + Math.PI / 10;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    // A spoke from the hub to the rim's lip: a thin bevel box whose length axis (z) is turned onto the radius.
    return bevelBox(0.045 * (W / 0.2), -R * 0.05, R * 0.05, R * 0.40, 0.008, SPOKE, 0, 0)
      .rotateX(-a)
      .translate(W * 0.43, s * R * 0.38, c * R * 0.38);
  });
  return merge([
    latheX(tyre, TYRE_SEGS, RUBBER, 'solid'),
    latheX(wall, TYRE_SEGS, SIDEWALL, 'solid'),
    latheX(lip, 16, RIM_LIP, 'solid'),
    latheX(well, 16, RIM_WELL, 'solid'),
    latheX(hub, 12, RIM_LIP, 'solid'),
    latheX(disc, 16, DISC, 'solid'),
    ...spokes,
    bevelBox(0.05, R * 0.28, R * 0.50, R * 0.30, 0.01, CALIPER, W * 0.06, -R * 0.06, 'solid'),
  ]);
}

/**
 * A lamp's bezel: four thin boxes round an opening `w` wide from `y0` to `y1`, proud of the lens face at `zFace` by 4 cm
 * (`dir` is +1 on a nose, -1 on a tail). The lens sits behind it, so the lamp is a recessed unit, and the traffic's glow quad
 * lands on the lens face, inside the bezel, rather than hiding in a solid housing.
 */
export const lampFrame = (x: number, y0: number, y1: number, w: number, zFace: number, dir: number, colour: string): BufferGeometry[] => {
  const [t, depth] = [0.03, 0.05];
  const zc = zFace + dir * 0.02;
  return [
    box(w + 2 * t, y0 - t, y0, depth, colour, x, zc),
    box(w + 2 * t, y1, y1 + t, depth, colour, x, zc),
    box(t, y0, y1, depth, colour, x - w / 2 - t / 2, zc),
    box(t, y0, y1, depth, colour, x + w / 2 + t / 2, zc),
  ];
};

/** A pair of parts mirrored across the body: one at +x, one at -x. */
export const both = (x: number, part: (x: number) => BufferGeometry): BufferGeometry[] => [part(x), part(-x)];

/** A seat: a cushion, a back and a headrest, in the cabin's colour. `y` is the floor of the cushion. */
export const seat = (x: number, z: number, y: number, width = 0.46, colour = '#241f1a'): BufferGeometry =>
  merge([box(width, y, y + 0.14, 0.44, colour, x, z), box(width, y + 0.12, y + 0.60, 0.12, colour, x, z - 0.20), box(width * 0.6, y + 0.58, y + 0.80, 0.10, colour, x, z - 0.21)]);

/** A steering wheel: a lathed ring round the x axis, its plane across the car, at (x, y, z) turned `rake` back. */
export const steeringWheel = (x: number, y: number, z: number, radius = 0.17, rake = 0.35): BufferGeometry => {
  const tube = 0.022;
  const ring: P2[] = Array.from({ length: 9 }, (_, k) => {
    const a = (k / 8) * Math.PI * 2;
    return [Math.cos(a) * tube, radius + Math.sin(a) * tube] as P2;
  });
  // The lathe's axis is x; the wheel's is z (it faces the driver), so the ring is turned a quarter about y first.
  return merge([latheX(ring, 12, '#1b1b1e', 'solid'), box(0.05, -0.02, 0.02, 0.30, '#1b1b1e')])
    .rotateY(Math.PI / 2)
    .rotateX(-rake)
    .translate(x, y, z);
};

/** The lip round a wheel arch: a proud rib of the flank that follows the arch's own curve, so the arch reads as a flare
 *  with a shadow under it rather than a hole cut in a flat side. */
export const archLip = (x: number, z: number, radius: number, colour: string, width = 0.05): BufferGeometry => {
  const points = Array.from({ length: 7 }, (_, k): V3 => {
    const a = (Math.PI * k) / 6;
    return [x, Math.sin(a) * radius, z + Math.cos(a) * radius];
  });
  return ribbon(points, width, [Math.sign(x), 0, 0], colour);
};
