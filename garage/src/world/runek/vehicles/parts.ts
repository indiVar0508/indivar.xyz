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

export const RUBBER = '#0b0c0d';
// The rim and its spokes are a dark gunmetal: the taxi's flank has to stay black between the arches, and a bright wheel
// face crossing that band would break the black-below-the-waist read at 10 m. The hub cap is the one bright note.
const RIM = '#3e3e42';
const RIM_DARK = '#2c2c30';
const DISC = '#414145';
const CALIPER = '#8f2b24';

/**
 * One wheel, centred at the origin with its axle along x, at the mount's radius and width: a lathed tyre with a sidewall
 * bulge and a rounded shoulder, a lathed rim dish, five tapered spokes, a domed hub cap, a brake disc and its caliper.
 * The tyre's lowest vertex is at y = -radius, so a mount at y = radius puts it on the road.
 */
export function wheel(radius: number, width: number): BufferGeometry {
  const [R, W] = [radius, width];
  const tyre: P2[] = [
    [-W / 2, R * 0.56],
    [-W / 2, R * 0.80],
    [-W * 0.42, R * 0.95],
    [-W * 0.28, R],
    [W * 0.28, R],
    [W * 0.42, R * 0.95],
    [W / 2, R * 0.80],
    [W / 2, R * 0.56],
  ];
  // The rim dish, outboard of the tyre's centre: the wheel's face, its well and the hub cap's dome.
  const rim: P2[] = [
    [W * 0.24, R * 0.62],
    [W * 0.38, R * 0.58],
    [W * 0.44, R * 0.34],
    [W * 0.46, R * 0.16],
  ];
  const cap: P2[] = [
    [W * 0.46, R * 0.16],
    [W * 0.52, R * 0.11],
    [W * 0.54, 0],
  ];
  const disc: P2[] = [
    [W * 0.12, R * 0.60],
    [W * 0.12, R * 0.12],
  ];
  const spokes = Array.from({ length: 6 }, (_, k) => {
    const a = (k / 6) * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    // A spoke from the hub's rim to the wheel's rim: a thin bevel box whose length axis (z) is turned onto the radius.
    const out = bevelBox(0.05, -R * 0.045, R * 0.045, R * 0.42, 0.01, RIM, 0, 0);
    // rotateX(-a) takes the box's +z onto (y, z) = (sin a, cos a); the centre then sits at 0.36 R along the same ray.
    return out
      .rotateX(-a)
      .translate(W * 0.40, s * R * 0.36, c * R * 0.36);
  });
  // Tread blocks round the tyre and the hub's bolts: the detail that shows on a wheel turning at 20 m, not just the
  // silhouette. Both are placed on the lathe's own radius so they sit on the tyre's surface.
  const tread = Array.from({ length: 16 }, (_, k) => {
    const a = (k / 16) * Math.PI * 2;
    // Across the tyre (x), a little proud of its radius (y) and one block long round the circumference (z).
    const block = bevelBox(W * 0.92, R * 0.955, R, R * 0.20, 0.004, '#17181a', 0, 0);
    return block.rotateX(-a);
  });
  const bolts = Array.from({ length: 5 }, (_, k) => {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    return bevelBox(R * 0.05, -R * 0.05, R * 0.05, R * 0.05, 0.01, RIM_DARK, W * 0.44, 0).translate(0, Math.sin(a) * R * 0.26, Math.cos(a) * R * 0.26);
  });
  return merge([
    latheX(tyre, 20, RUBBER, 'solid'),
    latheX(rim, 16, RIM, 'solid'),
    latheX(cap, 16, '#c6cad0', 'solid'),
    latheX(disc, 16, DISC, 'solid'),
    ...spokes,
    ...tread,
    ...bolts,
    bevelBox(0.06, R * 0.20, R * 0.42, 0.13, 0.02, CALIPER, -W * 0.02, R * 0.24, 'solid'),
  ]);
}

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
