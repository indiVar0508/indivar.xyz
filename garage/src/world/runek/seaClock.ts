// The sea's own clock (M4 S6 and S7): what the Ocean's shader is running on right now, written by the Ocean each frame
// (after the frame's advance, and reset to zero by a new ocean) and read by anything that has to be in the same instant as
// the water: the boats riding the swell, and the spray breaking with the foam. It stops with the composition pass's frozen
// clock, exactly as the uniform does. The swell the eye follows is `waveH(q, uTime * uWaveSpeed)`, so a
// boat that wants to rise with a crest must be given exactly that time and exactly that height scale — not the world's wall
// clock, which differs from it whenever the composition pass freezes the water, and not a guess at the amplitude.
export const seaClock = {
  /** The swell's time (s): the ocean's uTime times its wave speed. */
  time: 0,
  /** The metres a metre of the swell's height is drawn at (waveHeight × unit; 1 by default). */
  height: 1,
}
