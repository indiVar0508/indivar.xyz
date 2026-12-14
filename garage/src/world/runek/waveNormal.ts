// The sea's surface normal, shared by runek's Ocean shader and its test. The water is a height field y = h(x, z), so its
// upward normal is proportional to (-∂h/∂x, 1, -∂h/∂z): it tilts away from the side the wave is rising on. Getting the
// z term's sign wrong tilts it the other way, and the whole sea lights as if the waves ran backwards.
//
// The patch's own shader works in the plane's frame, where the local y axis is the world's -z (the plane is turned
// -90° about x), so its local normal is (-∂h/∂x, +∂h/∂z, 1); the far plane works in the world's frame and takes this
// module's slopes directly. tests next door check the direction.

/** The upward normal for a height field with the slopes ∂h/∂x and ∂h/∂z, unit length. */
export function normalFromSlopes(slopeX: number, slopeZ: number): [number, number, number] {
  const length = Math.hypot(slopeX, 1, slopeZ)
  return [-slopeX / length, 1 / length, -slopeZ / length]
}

/** The same normal as GLSL, from expressions for the two slopes (in the world's frame). */
export const normalGlsl = (slopeX: string, slopeZ: string): string => `normalize(vec3(-(${slopeX}), 1.0, -(${slopeZ})))`

/**
 * The patch's normal as GLSL, from its slopes taken in the mesh's own frame: the plane is turned -90° about x, so its
 * local y runs along the world's -z and the z slope keeps its sign there. The shader uses this exact string, and
 * waveNormal.test.ts reads it back out of Ocean.tsx, so neither sign can be reverted without a test failing.
 */
export const patchNormalGlsl = (slopeX: string, slopeZ: string): string => `normalize(vec3(-(${slopeX}), (${slopeZ}), 1.0))`
