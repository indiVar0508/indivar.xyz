// The contact shadows' geometry (M3 V1): where the soft ellipse under a vehicle goes, how big it is, and how dark, from
// the pose the vehicle is drawn at and the ground under it. Pure, so the fade, the footprint and the slope can be
// tested without a renderer; the hot path (`writeShadowPose`) fills a pooled matrix from scalars, with no temporary
// object, array or atan2 per vehicle.
import type { Box3 } from 'three';

/** A vehicle's footprint (m), as the shadow is drawn from it. */
export type ShadowSize = { length: number; width: number };

/** A drawn pose: the vehicle's centre, and which way it faces (a unit vector on the ground, x and z). */
export type ShadowPose = { x: number; y: number; z: number; forward: [number, number] };

/** The ground under a vehicle: its height, and the normal of the surface the query found (if it gives one). */
export type ShadowGround = { y: number; normal?: [number, number, number] };

/** One instance of the shadow decal. */
export type Shadow = { x: number; y: number; z: number; yaw: number; up: [number, number, number]; sx: number; sz: number; alpha: number };

/** The decal's footprint around the vehicle's own, how far up it has faded away, and how dark it is. */
export const CONTACT_SHADOW = {
  /** The ellipse is this much bigger than the vehicle's footprint. */
  spread: 1.22,
  /** A vehicle whose body is this many metres above the ground under it (m) has no shadow left. */
  fade: 1.2,
  /** The alpha at the ellipse's centre, on the ground. */
  alpha: 0.62,
  /** How far above the ground the decal is drawn (m), against z-fighting. */
  lift: 0.02,
  /** Below this alpha the shadow isn't drawn at all (its instance is still submitted, with alpha 0). */
  least: 0.01,
} as const;

/**
 * How much darker a vehicle's contact shadow is than its own, 1 by default (C1 fix 4): a low sun leaves a long shadow
 * across the ground, so a car at golden hour sits harder on the road. The world writes it from the preset's darkness;
 * it is the decal's alpha, so nothing recompiles.
 */
export const contactDarkness = { value: 1 };

/** The grounding a preset of darkness `dark` asks for: strongest at golden hour (0.42), unchanged by day and at night. */
export const groundingAt = (dark: number): number => 1 + 0.22 * Math.max(0, 1 - Math.abs(dark - 0.42) / 0.32);

/** Rapier's QueryFilterFlags.EXCLUDE_DYNAMIC: a ground query that passes the vehicles themselves. */
export const EXCLUDE_DYNAMIC = 4;

const UP: [number, number, number] = [0, 1, 0];

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/** A vehicle's footprint from the box its model fills. */
export function sizeOf(bounds: Box3): ShadowSize {
  return { length: Math.max(bounds.max.z - bounds.min.z, 0.5), width: Math.max(bounds.max.x - bounds.min.x, 0.5) };
}

/** The scratch an instance is written from: fields only, so writing a vehicle's shadow allocates nothing. */
type Scratch = {
  x: number; y: number; z: number;
  sx: number; sz: number; alpha: number;
  ux: number; uy: number; uz: number;
  rx: number; ry: number; rz: number;
  fx: number; fy: number; fz: number;
};
const scratch: Scratch = { x: 0, y: 0, z: 0, sx: 1, sz: 1, alpha: 0, ux: 0, uy: 1, uz: 0, rx: 1, ry: 0, rz: 0, fx: 0, fy: 0, fz: 1 };

/** The decal's ground basis (`r` across, `f` forward) from its ground normal and forward direction, into `out`. */
function basis(out: Scratch, forwardX: number, forwardZ: number, nx: number, ny: number, nz: number): void {
  let length = Math.hypot(nx, ny, nz) || 1;
  const unx = nx / length;
  const uny = ny / length;
  const unz = nz / length;
  length = Math.hypot(forwardX, forwardZ) || 1;
  const fx = forwardX / length;
  const fz = forwardZ / length;
  // The vehicle's forward, laid on the ground: its horizontal part less the part along the normal.
  const dot = fx * unx + fz * unz;
  let px = fx - unx * dot;
  let py = -uny * dot;
  let pz = fz - unz * dot;
  length = Math.hypot(px, py, pz);
  if (length < 1e-6) {
    px = 1;
    py = 0;
    pz = 0;
  } else {
    px /= length;
    py /= length;
    pz /= length;
  }
  // Across it: the ground's normal crossed with the forward.
  let rx = uny * pz - unz * py;
  let ry = unz * px - unx * pz;
  let rz = unx * py - uny * px;
  length = Math.hypot(rx, ry, rz) || 1;
  rx /= length;
  ry /= length;
  rz /= length;
  out.ux = unx;
  out.uy = uny;
  out.uz = unz;
  out.rx = rx;
  out.ry = ry;
  out.rz = rz;
  out.fx = px;
  out.fy = py;
  out.fz = pz;
}

/** Fills `out` from a pose and the ground under it: where the decal sits, its basis, its size and its fade. */
function fill(out: Scratch, x: number, y: number, z: number, forwardX: number, forwardZ: number, size: ShadowSize, groundY: number, nx: number, ny: number, nz: number): void {
  basis(out, forwardX, forwardZ, nx, ny, nz);
  // The body's clearance over the ground it stands on, not its absolute height: a raised promenade keeps its shadow.
  const clearance = Math.max(0, y - groundY);
  const drop = clamp01(1 - clearance / CONTACT_SHADOW.fade);
  let alpha = CONTACT_SHADOW.alpha * drop * contactDarkness.value;
  if (alpha < CONTACT_SHADOW.least) alpha = 0;
  const shrink = 0.7 + 0.3 * drop;
  out.x = x + out.ux * CONTACT_SHADOW.lift;
  out.y = groundY + out.uy * CONTACT_SHADOW.lift;
  out.z = z + out.uz * CONTACT_SHADOW.lift;
  out.sx = size.width * CONTACT_SHADOW.spread * shrink;
  out.sz = size.length * CONTACT_SHADOW.spread * shrink;
  out.alpha = alpha;
}

/** The instance matrix of the scratch shadow, column-major, as an InstancedMesh holds it. */
function writeScratch(m: Float32Array, i: number): void {
  const o = i * 16;
  m[o] = scratch.rx * scratch.sx;
  m[o + 1] = scratch.ry * scratch.sx;
  m[o + 2] = scratch.rz * scratch.sx;
  m[o + 3] = 0;
  m[o + 4] = scratch.ux;
  m[o + 5] = scratch.uy;
  m[o + 6] = scratch.uz;
  m[o + 7] = 0;
  m[o + 8] = scratch.fx * scratch.sz;
  m[o + 9] = scratch.fy * scratch.sz;
  m[o + 10] = scratch.fz * scratch.sz;
  m[o + 11] = 0;
  m[o + 12] = scratch.x;
  m[o + 13] = scratch.y;
  m[o + 14] = scratch.z;
  m[o + 15] = 1;
}

/**
 * The shadow under a vehicle drawn at `pose`: a soft ellipse at the vehicle's own footprint, turned with it, on the
 * ground under it (`lift` above it, tilted to the ground's normal). It fades with the body's clearance over that ground,
 * shrinking as it goes; at or above `fade` its instance is kept with alpha 0 (never dropped, so the per-vehicle counts
 * stay exact).
 */
export function contactShadow(pose: ShadowPose, size: ShadowSize, ground: ShadowGround = { y: 0 }): Shadow {
  const [nx, ny, nz] = ground.normal ?? UP;
  fill(scratch, pose.x, pose.y, pose.z, pose.forward[0], pose.forward[1], size, ground.y, nx, ny, nz);
  return { x: scratch.x, y: scratch.y, z: scratch.z, yaw: Math.atan2(pose.forward[0], pose.forward[1]), up: [scratch.ux, scratch.uy, scratch.uz], sx: scratch.sx, sz: scratch.sz, alpha: scratch.alpha };
}

/**
 * Writes a vehicle's shadow straight into its pooled instance matrix from the pose it is drawn at, with no temporary
 * object, array or atan2: the traffic loop already has its forward as `forwardX, forwardZ` (its own cos and sin).
 * Returns the instance's alpha (0 when the vehicle has left the ground), for the instance colour buffer.
 */
export function writeShadowPose(m: Float32Array, i: number, x: number, y: number, z: number, forwardX: number, forwardZ: number, size: ShadowSize, groundY: number, nx = 0, ny = 1, nz = 0): number {
  fill(scratch, x, y, z, forwardX, forwardZ, size, groundY, nx, ny, nz);
  writeScratch(m, i);
  return scratch.alpha;
}

/** The shadow's instance matrix from a `Shadow` (tests, and any caller that already has one). */
export function writeShadow(m: Float32Array, i: number, shadow: Shadow): void {
  basis(scratch, Math.sin(shadow.yaw), Math.cos(shadow.yaw), ...shadow.up);
  scratch.x = shadow.x;
  scratch.y = shadow.y;
  scratch.z = shadow.z;
  scratch.sx = shadow.sx;
  scratch.sz = shadow.sz;
  scratch.alpha = shadow.alpha;
  writeScratch(m, i);
}
