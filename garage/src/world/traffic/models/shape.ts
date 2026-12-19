// The traffic's palette and its cheap far shapes (M3 TR1; the kit itself moved to runek/vehicles/geom.ts in S3). The
// geometry primitives are the runek vehicle kit's, re-exported here so the far models and the tests keep one import. A far
// model is a few hundred triangles: a profile, a handful of boxes, three-sided wheels.
import { cylinder, merge, type P2, type V3 } from '../../runek/vehicles/geom';

export { asGlass, box, bevelBox, cylinder, earClip, latheX, loft, merge, profile, ribbon, slab, solid, tri, withArches } from '../../runek/vehicles/geom';
export type { P2, Paint, Role, Station, V3 } from '../../runek/vehicles/geom';

export const WHITE = '#ffffff';
/** Dark glass with the sky's tint in it, and the sky's lighter grey for the top of a windscreen. */
export const GLASS = '#1d2b38';
export const GLASS_HI = '#7893a4';
export const GLASS_LO = '#243441';
export const RUBBER = '#0b0c0d';
export const HUB = '#a3a9b0';
export const TRIM = '#23262a';
export const HEAD = '#f6f1d9';
export const TAIL = '#ab1018';
export const AMBER = '#e08a10';
export const PLATE_W = '#efeee8';
export const PLATE_Y = '#e6bd1b';

/** The centre height at which a `segs`-sided cylinder's lowest vertex is on the ground: a wheel sits *on* the road. */
const grounded = (radius: number, segs: number): number => {
  const step = (2 * Math.PI) / segs;
  let low = 0;
  for (let i = 0; i < segs; i++) low = Math.min(low, Math.sin(i * step));
  return -radius * low;
};

/**
 * A wheel at (x, z): a dark tyre with a lighter hub in its faces. It is the cheap shape the unit tests and the far models
 * use — the near models' wheels are the runek kit's lathed tyre, rim, spokes, disc and caliper (vehicles/parts.ts).
 */
export function wheel(x: number, z: number, radius: number, width: number, segs = 10) {
  const centreY = grounded(radius, segs);
  return merge([cylinder(x, z, radius, width, segs, RUBBER, centreY), cylinder(x, z, radius * 0.52, width * 1.04, segs, HUB, centreY)]);
}

/** A far wheel: one dark cylinder, no hub (it is a few pixels wide past the far line). */
export function farWheel(x: number, z: number, radius: number, width: number, segs = 4) {
  return cylinder(x, z, radius, width, segs, RUBBER, grounded(radius, segs));
}
