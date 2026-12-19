// The demo strip a StreetSurface draws when it stands alone: a flat carriageway of `lanes` lanes, `length` metres long, along
// +z from the origin, carrying the same `_st` attribute the bake writes for the drive's roads (tools/world/roadFrame.ts):
// s metres along, t metres across from the centreline (signed) and the strip's half-width. Pure numbers, no three: the
// same arguments give the same arrays on every machine.

export interface StripArrays {
  /** x across, y 0, z along: four vertices. */
  positions: Float32Array
  /** The bake's `_st`, three numbers a vertex. */
  st: Float32Array
  /** Two triangles. */
  index: Uint16Array
}

/** A carriageway strip of `lanes` lanes each `laneWidth` metres wide and `length` metres long. */
export function streetStrip(lanes: number, laneWidth: number, length: number): StripArrays {
  const half = (Math.max(1, Math.round(lanes)) * laneWidth) / 2
  const positions = new Float32Array([-half, 0, 0, half, 0, 0, -half, 0, length, half, 0, length])
  const st = new Float32Array([0, -half, half, 0, half, half, length, -half, half, length, half, half])
  const index = new Uint16Array([0, 2, 1, 1, 2, 3])
  return { positions, st, index }
}
