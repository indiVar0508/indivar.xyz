// The planting's wind (M4 S4): ONE vertex-shader program for every plant the median draws, and one bounded clock uniform
// shared by all of them. The wave is a world-space noise field — a low, slow gust that travels across the bed plus a
// faster flutter on the leaves — weighted by a per-vertex `windFlex` (0 at a root, 1 at a frond tip) squared so trunks
// barely move and tips carry the motion.
//
// Two departures from runek's `Grass` patch, both on purpose:
//   * it displaces in WORLD space, anchored at the root. Grass adds its sway to `transformed`, the blade's own local x/z;
//     under a rotated, non-uniformly scaled instance (a 3.5 m palm with a yaw) that pushes the trunk along the instance's
//     own axis and stretches the sway with the instance's scale. Here the offset is added after `instanceMatrix` and
//     `modelMatrix`, so every plant feels the same sea breeze from the same direction.
//   * the gust is sampled at the plant's ROOT, not at each vertex: neighbouring plants move coherently, and leaves stay
//     attached to their branches instead of sliding off them. Only the small flutter is per-vertex.
//
// The clock is bounded: every frequency is an integer multiple of 2π/240 s, so wrapping the world clock at 240 s is
// seamless (no jump every few minutes) and a float uniform never loses its precision.
//
// There is no TSL twin: the drive runs WebGL only (common.md). Grass has one and this does not yet.
import { Vector2, type MeshLambertMaterial } from 'three'

/** The shared program's key: three links one program for every planting material, without touching the shared instanced
 *  Lambert program the traffic, stone, tanks and people draw with. */
export const FOLIAGE_WIND_KEY = 'medianFoliage/wind'

/** Seconds after which the world clock's wind phase repeats exactly (all four frequencies are integer multiples of 2π/240). */
export const WIND_PERIOD = 240
/** Radians a second at one "wobble" (2π/WIND_PERIOD), so the GLSL and the JS twin below cannot drift apart. */
export const WIND_RATE = (2 * Math.PI) / WIND_PERIOD
/** Wobbles per second: a slow travelling gust, a cross gust, and two faster leaf flutters. */
export const WIND_GUST = 21
export const WIND_CROSS = 12
export const WIND_FLUTTER = 100
export const WIND_FLUTTER_2 = 150
/** The gust's direction over the ground: onshore, along +x (towards the sea front) with a little along the road. */
export const WIND_DIRECTION: readonly [number, number] = [0.87, 0.5]
/** Metres a plant's tip moves at full gust, per metre of the instance's own height; a sea breeze, not a storm. */
export const WIND_REACH = 0.09
/** The flutter's own, much smaller reach (per metre of height). */
export const WIND_FLUTTER_REACH = 0.02
/** A plant's reach stops growing past this height (m): a 7 m palm is not five times as loose as a shrub, and its crown
 *  should ride the same breeze rather than whip. */
export const WIND_HEIGHT_CAP = 2.2

/** The one uniform record every planting material shares: written once a frame by the median from the world clock. */
export const foliageWind = {
  uWindTime: { value: 0 },
  uWindDir: { value: new Vector2(WIND_DIRECTION[0], WIND_DIRECTION[1]).normalize() },
}

/** The wind's phase, in seconds, from the world clock in epoch ms: bounded to one `WIND_PERIOD`. */
export const windTime = (now: number): number => ((now / 1000) % WIND_PERIOD + WIND_PERIOD) % WIND_PERIOD

/** The low, slow gust at (x, z) and time t, in -1..1. The GLSL below is this function. */
export function gustAt(x: number, z: number, t: number): number {
  const [dx, dz] = WIND_DIRECTION
  const along = x * dx + z * dz
  const across = -x * dz + z * dx
  return 0.55 * Math.sin(along * 0.21 - t * WIND_RATE * WIND_GUST) + 0.45 * Math.sin(across * 0.13 + t * WIND_RATE * WIND_CROSS)
}

/** The fast per-leaf flutter at (x, y, z) and time t, in -1..1. The GLSL below is this function. */
export function flutterAt(x: number, y: number, z: number, t: number): number {
  const f1 = Math.sin(t * WIND_RATE * WIND_FLUTTER + x * 1.7 + z * 1.1 + y * 1.3)
  const f2 = Math.sin(t * WIND_RATE * WIND_FLUTTER_2 - x * 0.9 - z * 2.3 - y * 0.8)
  return 0.6 * f1 + 0.4 * f2
}

/**
 * The displacement the shader applies at a vertex (x, y, z) of an instance rooted at (rx, rz), `height` metres tall, with
 * flexibility `flex`: `[dx, dy, dz]` in metres. The JS twin of `foliarSway`, so a test can hold the sway's size and its
 * coherence without a GPU.
 */
export function swayAt(x: number, y: number, z: number, rx: number, rz: number, height: number, flex: number, t: number): [number, number, number] {
  const gust = gustAt(rx, rz, t)
  const flutter = flutterAt(x, y, z, t)
  const [dx, dz] = WIND_DIRECTION
  const loose = flex * flex
  const reach = WIND_REACH * Math.min(height, WIND_HEIGHT_CAP)
  return [dx * gust * reach * loose, -0.25 * Math.abs(gust) * reach * loose * 0.2, dz * gust * reach * loose + flutter * WIND_FLUTTER_REACH * Math.min(height, WIND_HEIGHT_CAP) * loose]
}

/** The vertex shader's wind functions and uniforms, as GLSL: the same numbers as the JS above. */
export const FOLIAGE_WIND_GLSL = /* glsl */ `
uniform float uWindTime;
uniform vec2 uWindDir;
attribute float windFlex;

vec3 foliarSway(vec3 world, vec3 root, float height, float flex) {
  float t = uWindTime * ${WIND_RATE.toFixed(10)};
  float along = dot(root.xz, uWindDir);
  float across = dot(root.xz, vec2(-uWindDir.y, uWindDir.x));
  float gust = 0.55 * sin(along * 0.21 - t * ${WIND_GUST.toFixed(1)}) + 0.45 * sin(across * 0.13 + t * ${WIND_CROSS.toFixed(1)});
  float f1 = sin(t * ${WIND_FLUTTER.toFixed(1)} + world.x * 1.7 + world.z * 1.1 + world.y * 1.3);
  float f2 = sin(t * ${WIND_FLUTTER_2.toFixed(1)} - world.x * 0.9 - world.z * 2.3 - world.y * 0.8);
  float flutter = 0.6 * f1 + 0.4 * f2;
  float loose = flex * flex;
  float reach = ${WIND_REACH.toFixed(4)} * min(height, ${WIND_HEIGHT_CAP.toFixed(1)});
  return vec3(
    uWindDir.x * gust * reach,
    -0.25 * abs(gust) * reach * 0.2,
    uWindDir.y * gust * reach + flutter * ${WIND_FLUTTER_REACH.toFixed(4)} * min(height, ${WIND_HEIGHT_CAP.toFixed(1)})
  ) * loose;
}
`

/** three's `project_vertex`, with the world-space sway added at the end: the one place the vertex's world place is known. */
const PROJECT = /* glsl */ `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
vec4 windWorld = modelMatrix * mvPosition;
#ifdef USE_INSTANCING
  vec3 windRoot = ( modelMatrix * vec4( instanceMatrix[3].xyz, 1.0 ) ).xyz;
  float windHeight = length( instanceMatrix[1].xyz );
#else
  vec3 windRoot = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  float windHeight = 1.0;
#endif
windWorld.xyz += foliarSway( windWorld.xyz, windRoot, windHeight, windFlex );
mvPosition = viewMatrix * windWorld;
gl_Position = projectionMatrix * mvPosition;
`

/** The vertex shader the program is built from: the material's own, with the wind's declarations, uniforms and sway. */
export function foliageVertexShader(vertexShader: string): string {
  return vertexShader.replace('#include <common>', `#include <common>\n${FOLIAGE_WIND_GLSL}`).replace('#include <project_vertex>', PROJECT)
}

/** Gives `material` the planting wind program: its own fixed cache key, its own shared clock, nothing else changed. */
export function patchFoliageWind<T extends MeshLambertMaterial>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = foliageWind.uWindTime
    shader.uniforms.uWindDir = foliageWind.uWindDir
    shader.vertexShader = foliageVertexShader(shader.vertexShader)
  }
  material.customProgramCacheKey = () => FOLIAGE_WIND_KEY
  return material
}
