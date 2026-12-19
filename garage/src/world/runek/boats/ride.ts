// How a boat rides the swell (M4 S7). The boat is seated on the SAME sum of Gerstner waves the ocean's shader displaces its
// vertices with (swell.ts `displacedAt`), at the ocean's own time (seaClock.ts), with each wave faded by the distance from
// the camera exactly as the near mesh's vertices fade it (swell.ts `lodWeight`): where the drawn water is flat, the boat
// is level on it, and where it is carrying a 35 m swell, the boat rises and falls with it.
//
// The surface is sampled at four points of the hull — bow, stern and the two sides — and the boat takes their mean height
// for its heave, the bow-to-stern slope for its pitch and the side-to-side slope for its roll, so a 9 m hull on a 5 m chop
// averages the chop and follows the swell, as a real boat's does.
import { displacedAt } from '../swell'

export type Ride = {
  /** Height of the boat's waterline plane above the mean water (m), at the hull's centre. */
  heave: number
  /** Rotation about the boat's x axis (rad): negative lifts the bow. */
  pitch: number
  /** Rotation about its z axis (rad): positive lifts the +x (starboard) side. */
  roll: number
  /** The water's height at each sample, [bow, stern, +x side, -x side], for the tests. */
  samples: [number, number, number, number]
}

/**
 * The height (m above the mean water) of the drawn surface over world point (x, z) at swell time `t`. The shader's vertex
 * at parameter q sits at q + shift(q), so the height over a world point is found by pulling the point back through the
 * shift twice (the shift is a few centimetres: two passes are exact to a millimetre).
 */
export function surfaceHeight(x: number, z: number, t: number, lod: number): number {
  let q: [number, number] = [x, z]
  for (let pass = 0; pass < 2; pass++) {
    const d = displacedAt(q, t, lod)
    q = [x - (d[0] - q[0]), z - (d[2] - q[1])]
  }
  return displacedAt(q, t, lod)[1]
}

/**
 * The boat's heave, pitch and roll for a hull at world (x, z) heading `yaw` (local +z at world (sin yaw, cos yaw)), `span`
 * metres bow to stern between the two end samples and `beam` metres across between the sides, at swell time `t`. `lod` is
 * the boat's distance from the camera in the xz plane, which fades the swell as the water's vertices do; `height` is the
 * ocean's scale for the swell's metres (seaClock.height).
 */
export function ride(x: number, z: number, yaw: number, span: number, beam: number, t: number, lod: number, height = 1): Ride {
  const [fx, fz] = [Math.sin(yaw), Math.cos(yaw)]
  // Local +x, the starboard side: world (cos yaw, -sin yaw).
  const [sx, sz] = [Math.cos(yaw), -Math.sin(yaw)]
  const bow = surfaceHeight(x + fx * span * 0.5, z + fz * span * 0.5, t, lod) * height
  const stern = surfaceHeight(x - fx * span * 0.5, z - fz * span * 0.5, t, lod) * height
  const plus = surfaceHeight(x + sx * beam * 0.5, z + sz * beam * 0.5, t, lod) * height
  const minus = surfaceHeight(x - sx * beam * 0.5, z - sz * beam * 0.5, t, lod) * height
  return {
    heave: (bow + stern + plus + minus) / 4,
    pitch: -Math.atan2(bow - stern, span),
    roll: Math.atan2(plus - minus, beam),
    samples: [bow, stern, plus, minus],
  }
}

/**
 * A slow swing on the mooring, in radians off the boat's own heading: it lies to its anchor, so it yaws a few degrees with
 * the wind and the tide, never in step with the next boat. `seconds` is the world clock; `phase` and `period` come from the
 * boat's seed.
 */
export function swing(seconds: number, phase: number, period: number, amplitude = 0.16): number {
  const w = (Math.PI * 2) / period
  return amplitude * (Math.sin(seconds * w + phase) * 0.8 + Math.sin(seconds * w * 0.37 + phase * 1.7) * 0.2)
}
