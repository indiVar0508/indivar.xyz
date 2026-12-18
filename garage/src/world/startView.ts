// The opening view (M3 G2 fix 2): which tiles must be in the scene before the world is ready. The near set (300 m round
// the spawn) was sized for the fog the drive had before G2; the haze now shows the city to the fog's 80% — nearly 500 m on
// a desktop — so the buildings and the road of the tiles between the two distances were still streaming in when the world
// was revealed, and they appeared inside visibly thin fog. What the ready set holds is now the start camera's own view:
// the chase camera behind the spawn, facing the spawn's heading, out to the distance the haze hides at.
//
// It is a general rule, not a hand-picked list: S2 moves the start, and the ready set follows the spawn (and its heading)
// from area.json. The area's tiles come from the bake (tools/world/tiles.ts), which cuts a tile's shapes at its square,
// but a mesh triangle whose centre is in a tile can still reach a little past it, so each tile's box is grown by
// `TILE_SPILL` before the frustum looks at it: the reveal must not miss a tile whose geometry pokes into the view.

import { Box3, Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { CHASE_FOV, placedFor, SEA, seaEnvelope, seaTurn } from './chaseRig';
import { TILE } from './format';

/** The world camera's near plane (m): runek's camera, set by the world before anything is compiled (DriveWorld). */
export const CAMERA_NEAR = 0.25;

/** How far (m) a tile's baked geometry can reach past its own square, so its box is grown by this when the camera looks.
 *  Triangles go to the tile their centre is in (tools/world/tiles.ts), unsplit, so a road or a wall can reach most of a
 *  hundred metres into its neighbour (the widest measured in the bake is 92 m of pavement, 118 m of sea wall); the one
 *  tile the review named, 0_2, misses the 300 m near set by 0.56 m, so a margin of this size is what keeps the rule whole. */
export const TILE_SPILL = 120;

/** How tall (m) a tile's box is taken to be, so a building in the view counts even when its ground is hidden by the bonnet. */
export const TILE_TOP = 120;

/**
 * The height (m) the car's body rests at, which is `carPhysics.ts`'s `REST_HEIGHT`: the opening camera has to stand where
 * the car the world reveals actually stands, and that is this, not the bake's guess at a rest height in `area.json`
 * (SF2fix). It is repeated here rather than imported so that this module's graph stays the one the ready set and the
 * Playwright specs read — `carPhysics.ts` pulls the engine's wasm loader in behind it, which the specs' own transform
 * cannot evaluate — and `startView.test.ts` imports both and fails if the two numbers ever differ.
 */
export const CAR_REST_HEIGHT = 0;

/** The start camera, as the frustum needs it: the chase camera's pose, runek's 60° lens, and the canvas's aspect. */
export type StartCamera = { position: [number, number, number]; lookAt: [number, number, number]; fov: number; aspect: number; near: number };

/**
 * The chase camera at the spawn, at rest: `back` behind the car and `up` above it, looking `ahead` in front of it
 * (chaseRig's `chase` for a standing car: its yaw is the heading, with no travel to blend toward). The placement is the
 * screen's own (`placedFor`): a portrait screen's camera is further back and higher, so the ready set is measured from
 * the camera that will draw it (C1 fix 10).
 *
 * At rest the sea bias is full (SF2), so the opening camera sits `SEA.up` higher, looks `SEA.yaw` toward the sea and drops
 * its look target `SEA.drop`, exactly as chaseRig's `chase` puts it on the first frame: the ready set is measured from the
 * camera that draws the opening view, and `startView.test.ts` holds the two to the same pose.
 *
 * The height is the car's own (SF2fix): the baked spawn's y is the bake's guess at a rest height, and the car never goes
 * there — `spawnCar` puts the body at `REST_HEIGHT` and that is where it stands when the world is revealed. The opening
 * camera has to be the camera the driver actually gets, so it takes `REST_HEIGHT`, not the guessed y.
 */
export function startCamera(spawn: { position: [number, number, number]; heading: number }, aspect: number, near: number, coarse = false): StartCamera {
  const [x, , z] = spawn.position;
  // The chase rig's own yaw for a car at the spawn, at rest: the area's headings are round from -z and the rig's are round
  // from +z. At rest the sea bias is full, so the camera sits `SEA.up` higher and looks `seaTurn` further seaward, which is
  // exactly what `chase` does on the first frame.
  const rigYaw = spawn.heading + Math.PI;
  const bias = seaEnvelope(0);
  const look = rigYaw + seaTurn(rigYaw, bias);
  const [fx, fz] = [Math.sin(look), Math.cos(look)];
  const place = placedFor(aspect, coarse);
  return {
    position: [x - place.back * fx, CAR_REST_HEIGHT + place.up + SEA.up * bias, z - place.back * fz],
    lookAt: [x + place.ahead * fx, CAR_REST_HEIGHT + place.lift - SEA.drop * bias, z + place.ahead * fz],
    fov: CHASE_FOV.base,
    aspect,
    near,
  };
}

/**
 * The tiles the start camera sees, out to `reach` metres of fog depth: the frustum's far plane is that depth, so a tile at
 * the edge of the screen is judged by the haze there (three measures fog's depth along the camera's axis), and nothing
 * behind or beside the opening view is waited for.
 */
export function openingTiles<T extends { i: number; j: number }>(tiles: T[], camera: StartCamera, reach: number, size = TILE): T[] {
  const view = new PerspectiveCamera(camera.fov, camera.aspect, camera.near, reach);
  view.position.set(...camera.position);
  view.lookAt(new Vector3(...camera.lookAt));
  view.updateProjectionMatrix();
  view.updateMatrixWorld();
  const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse));
  const box = new Box3();
  return tiles.filter(({ i, j }) => {
    box.min.set(i * size - TILE_SPILL, -1, j * size - TILE_SPILL);
    box.max.set((i + 1) * size + TILE_SPILL, TILE_TOP, (j + 1) * size + TILE_SPILL);
    return frustum.intersectsBox(box);
  });
}
