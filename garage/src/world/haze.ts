// What the haze hides, and where the world may stop drawing (M3 G2). The fog is the preset's (sky/presets.ts); every
// cutoff is derived from it here, in the fog's own terms, so a distance can never drift from the haze it is hiding in:
//   - the distance at which the fog is 80% opaque is where geometry may go (a tile's detail, a block of lamp posts),
//     and 85% is where something already drawn may go (hysteresis, so a mesh at the threshold doesn't chatter);
//   - the depth those cutoffs are measured in is the one three's fog uses: the view-space depth along the camera's axis
//     (`vFogDepth`, which `fog_fragment` mixes with), not the distance to the camera. A thing at the edge of the screen is
//     much nearer in depth than it is far away, and the haze there is thinner.
// At night there is no haze to hide anything at 450 m (2% opaque), and the world stops drawing that far for depth
// precision; the measure there stays the distance to the mesh, as it was, so the city at the screen's edge costs no more
// than it did before G2.
// The ocean's patch is sized from the same distances (OCEAN_SIZE), past the fog's end so its edge is never seen.
import { Box3, Matrix4, Vector3, type Camera, type InstancedMesh, type Mesh } from 'three';
import { DAY_FOG, fogLimit, type FogRange, type FogTier } from './sky/presets';
import type { Quality } from '../state/quality';

/** How much of the fog is enough to hide a thing that stops being drawn: 80% (the plan's bar for a pop). */
export const HIDDEN_SHARE = 0.8;
/** How much of the fog is enough to hide a thing that is already drawn: 85%, the other end of the hysteresis band. */
export const HIDE_SHARE = 0.85;

/** The night's own detail distance (m): the hard limit at the dark end, for depth precision (the camera's near is 0.25
 *  and its far 5000, so the depth steps are 0.05 m at 450 m and 0.19 m at 900 m, and the road, its markings and the
 *  pavement are almost coplanar). The pop at this range in the night's thin fog is a dither fade in the tile materials:
 *  deferred until L2 has restructured them (G2 review, ruling). */
export const NIGHT_DETAIL_RANGE = 450;

/** A distance the world stops drawing detail at, and where a mesh shows: `show` at 80%, `hide` at 85%. */
export type DetailPolicy = {
  /** The measure the distances are in: three's fog depth by day, the plain distance to the mesh at night. */
  measure: 'depth' | 'distance';
  /** The distance (m) at which a mesh that is hidden may be drawn again. */
  show: number;
  /** The distance (m) past which a drawn mesh is hidden again: never nearer than `show`. */
  hide: number;
};

/** The day's policy from the fog it hides in: show at the fog's 80% distance, hide at its 85%. */
export const fogDetail = (fog: FogRange): DetailPolicy => ({ measure: 'depth', show: fogLimit(fog, HIDDEN_SHARE), hide: fogLimit(fog, HIDE_SHARE) });

/** The day's band (80% → 85% of its fog) as a share of the reach: 492 m → 516 m on the desktop's fog, about 4.8%. */
const BAND_SHARE = fogLimit({ near: 100, far: 650 }, HIDE_SHARE) / fogLimit({ near: 100, far: 650 }, HIDDEN_SHARE) - 1;

/** The night's: the plain 450 m, with a band as wide as the day's own 80% → 85% one (a share of the reach). */
export const nightDetail = (): DetailPolicy => ({ measure: 'distance', show: NIGHT_DETAIL_RANGE, hide: NIGHT_DETAIL_RANGE * (1 + BAND_SHARE) });

/**
 * The policy a preset asks for, from the preset's OWN darkness and fog — never from the eased `night.value` (G2 fix 1).
 * The fog changes the instant a preset does, so a day rule running with the night's fog (80% at 2,539 m) would draw the
 * whole city for the half second the night takes to ease in; and Live at dusk reaches 1,515 m before snapping to 450.
 *   - dark > 0.5 (Night, Live after dusk): the night's own 450 m;
 *   - otherwise the fog's 80/85%, but never past `max(day reach, 450 m)`: Live's fog travels to the night's 3.5 km as the
 *     sun sets, and its detail may not travel with it. Live crosses into the night rule at exactly the reach the cap
 *     allows, so the change between the two policies is at most the day's own 42 m band (and nothing at all on a phone).
 */
export function detailPolicy(dark: number, fog: FogRange, dayFog: FogRange): DetailPolicy {
  if (dark > 0.5) return nightDetail();
  const day = fogDetail(dayFog);
  const night = nightDetail();
  const policy = fogDetail(fog);
  return {
    measure: 'depth',
    show: Math.min(policy.show, Math.max(day.show, night.show)),
    hide: Math.min(policy.hide, Math.max(day.hide, night.hide)),
  };
}

/**
 * The distance (m) the ready set reaches on a tier: as far as any preset's detail reach can go at the start (G2 fix 2) —
 * the day's own 80% on a desktop (492 m), but never less than the night's 450 m (a phone's day fog hides at 307 m, and its
 * night starts at 450). A start at any preset is then covered, and a streamed tile is always outside this reach.
 */
export const readyReach = (tier: FogTier): number => Math.max(fogDetail(DAY_FOG[tier]).show, NIGHT_DETAIL_RANGE);

/** What the world is hiding and drawing at now: the target preset's policy (setHaze), read by the cutoffs each frame. */
export const haze: DetailPolicy = { measure: 'depth', show: fogLimit({ near: 100, far: 650 }, HIDDEN_SHARE), hide: fogLimit({ near: 100, far: 650 }, HIDE_SHARE) };

/** Sets the cutoffs from a preset's policy: the day's detail and the lamp posts' blocks stop where the haze does. */
export function setHaze(policy: DetailPolicy): void {
  haze.measure = policy.measure;
  haze.show = policy.show;
  haze.hide = policy.hide;
}

/** Whether something at `d` in the policy's measure is out of the world, given whether it was hidden: hysteresis, so a
 *  mesh at the threshold shows at the 80% distance and hides again only at 85%. */
export const awayAt = (d: number, hidden: boolean, policy: DetailPolicy = haze): boolean => d > (hidden ? policy.show : policy.hide);

/**
 * The ocean's near patch's side (m), per tier: past the day's fog's end, so the patch's edge is never inside the haze,
 * and no larger, so its swells keep their detail. Night reuses it: there the far plane carries the water to the horizon
 * in the same colours and the same waves, half a metre under the patch's troughs, so the two meet without a step.
 */
export const OCEAN_SIZE: Record<FogTier, number> = { desktop: 1500, phone: 1000 };

/** Which tier's distances this device gets: a phone's (low quality, or a coarse pointer) fog is shorter than a desktop's. */
export const fogTierFor = (quality: Quality, coarse: boolean): FogTier => (quality === 'low' || coarse ? 'phone' : 'desktop');

/** The frame's camera, read once: where it is and the unit axes three's fog measures depth along and around. */
export type View = { at: Vector3; forward: Vector3; abs: Vector3 };

const view: View = { at: new Vector3(), forward: new Vector3(), abs: new Vector3() };
const pose = { camera: null as Camera | null, at: [NaN, NaN, NaN], turn: [NaN, NaN, NaN, NaN] };

/**
 * This frame's view, read once however many cutoffs ask for it (G2 fix 6): the camera's position, the direction it looks
 * (its world matrix's third column, negated — a camera looks down its own -z) and that direction's absolute values, which
 * the boxes' half-extents are projected onto. The camera's pose is the key, not the caller's order: a component's layout
 * effects run children-first, so a tile's per-frame work can subscribe before its parent's, and a shared view refreshed by
 * whoever ran first would leave half the cutoffs a frame behind — a frame in which a whipped-round camera reveals geometry
 * the haze has not hidden yet. One matrix update a frame, when the camera moved; no matrix work per mesh.
 */
export function frameView(camera: Camera): View {
  const { position: p, quaternion: q } = camera;
  const [a, b, c] = pose.at;
  const [t0, t1, t2, t3] = pose.turn;
  if (camera !== pose.camera || p.x !== a || p.y !== b || p.z !== c || q.x !== t0 || q.y !== t1 || q.z !== t2 || q.w !== t3) {
    pose.camera = camera;
    pose.at = [p.x, p.y, p.z];
    pose.turn = [q.x, q.y, q.z, q.w];
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    view.at.set(e[12]!, e[13]!, e[14]!);
    view.forward.set(-e[8]!, -e[9]!, -e[10]!);
    view.abs.set(Math.abs(e[8]!), Math.abs(e[9]!), Math.abs(e[10]!));
  }
  return view;
}

/** The depth (m) three's fog measures for a point: how far it is along the camera's own view axis. */
export const depthAt = (point: Vector3, from: View = view): number =>
  (point.x - from.at.x) * from.forward.x + (point.y - from.at.y) * from.forward.y + (point.z - from.at.z) * from.forward.z;

/** The depth of a sphere's nearest point (a block of lamp posts, whose bounding sphere holds them all). */
export const sphereDepth = (centre: Vector3, radius: number, from: View = view): number => depthAt(centre, from) - radius;

/** A static mesh's own box in world space, taken once: a tile never moves, so its cutoffs are arithmetic from here on. */
export type Bounds = {
  /** The box in world space, for the distance measure (`Box3.distanceToPoint`, which sees face interiors). */
  box: Box3;
  /** The box's centre. */
  centre: Vector3;
  /** The box's half-extents, along the world's axes. */
  half: Vector3;
};

const centre = new Vector3();
const size = new Vector3();
const instanceMatrix = new Matrix4();

/**
 * A mesh's box, in world space, once (G2 fix 6): its geometry's box through its world matrix, and its centre and
 * half-extents. The world's meshes are static, so this is taken at attach and never again; a box that is axis-aligned in
 * world space is all the day's depth needs (the support function below is exact for one). An InstancedMesh is measured by
 * its instances' own box, not by the one geometry it repeats: a tile's rooftop tanks are where they stand, not where their
 * cylinder is.
 */
export function boundsOf(mesh: Mesh): Bounds {
  let local: Box3;
  if ((mesh as InstancedMesh).isInstancedMesh) {
    const instanced = mesh as InstancedMesh;
    instanced.computeBoundingBox();
    local = instanced.boundingBox ?? new Box3();
  } else {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    local = geometry.boundingBox ?? new Box3();
  }
  mesh.updateWorldMatrix(true, false);
  const instanced = mesh as InstancedMesh;
  let box: Box3;
  if (instanced.isInstancedMesh && instanced.instanceMatrix.count > 0) {
    // An instanced mesh's geometry is one unit's, drawn at each instance's own place: the box is every instance's, not
    // the one at the object's origin (a tile's rooftop tanks, the tetrapods). The whole instance buffer, not the drawn
    // `count`: a level of detail that draws fewer instances is still the same stone in the same place.
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    box = new Box3();
    const unit = new Box3();
    for (let i = 0; i < instanced.instanceMatrix.count; i++) {
      instanced.getMatrixAt(i, instanceMatrix);
      unit.copy(geometry.boundingBox ?? new Box3()).applyMatrix4(instanceMatrix).applyMatrix4(mesh.matrixWorld);
      box.union(unit);
    }
  } else {
    box = local.clone().applyMatrix4(mesh.matrixWorld);
  }
  return { box, centre: box.getCenter(centre).clone(), half: box.getSize(size).clone().multiplyScalar(0.5) };
}

/**
 * The depth (m) of a box's nearest point in the frame's view — the support function of an axis-aligned box along the view
 * axis, so the nearest point can be in the middle of a face (G2 fix 4) and it costs one dot product, not eight corner
 * transforms (G2 fix 6).
 */
export function boundsDepth(bounds: Bounds, from: View = view): number {
  const { centre: c, half: h } = bounds;
  return (
    (c.x - from.at.x) * from.forward.x +
    (c.y - from.at.y) * from.forward.y +
    (c.z - from.at.z) * from.forward.z -
    (from.abs.x * h.x + from.abs.y * h.y + from.abs.z * h.z)
  );
}

/** The distance (m) from the camera to a box's nearest point, its face interiors included: `Box3.distanceToPoint`. */
export const boundsDistance = (bounds: Bounds, from: View = view): number => bounds.box.distanceToPoint(from.at);

/** The measure the policy asks for, in one call: the depth by day, the distance at night. */
export const boundsAt = (bounds: Bounds, policy: DetailPolicy = haze, from: View = view): number =>
  policy.measure === 'distance' ? boundsDistance(bounds, from) : boundsDepth(bounds, from);

/** A per-frame cutoff: what a tile's detail, a block of lamps, a glow's fade does once the frame's camera is final. */
export type Cutoff = (camera: Camera, dt: number) => void;

const cutoffs = new Set<Cutoff>();

/** Adds a cutoff to the frame's one pass; returns what removes it. */
export function registerCutoff(cutoff: Cutoff): () => void {
  cutoffs.add(cutoff);
  return () => void cutoffs.delete(cutoff);
}

/**
 * Runs every registered cutoff against `camera`, which must already have its pose for the frame about to be drawn. The
 * cutoffs are not `useFrame`s of their own because a `useFrame`'s place in a frame is its mount order, and tiles mount
 * as they stream in, long after the camera and the QA recorder: the late ones then ran after the recorder (which saw
 * their changes a frame late, measured from the next camera), and nothing but the mount order promised they ran after
 * the camera. One pass, run by `CutoffPass` after the chase camera has moved, makes the order a fact.
 */
export function runCutoffs(camera: Camera, dt: number): void {
  for (const cutoff of cutoffs) cutoff(camera, dt);
}
