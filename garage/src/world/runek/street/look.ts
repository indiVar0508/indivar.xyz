// The street surface's look, as plain numbers (runek-style: pure, deterministic, no three, no app state). A StreetSurface
// takes a handful of props; this module turns them into the finished numbers the shader is written from, clamped, with
// every default in one place. The same props and seed always give the same look (and the same shader source), on every
// machine: the seed goes through @runek/core's rng, never Math.random.
import { rng } from '@runek/core'

/** The props a street surface takes. Every one is JSON-serializable and has a default. */
export type StreetSurfaceProps = {
  /** Where the surface's strip is placed (the demo strip; the drive's roads come from the bake), default the origin. */
  position?: [number, number, number]
  /** Its rotation, default none. */
  rotation?: [number, number, number]
  /** The seed every hash and noise lattice of the surface is offset by, default 1. */
  seed?: number
  /** A lane's width in metres: lane lines and tyre-polished wheel paths follow it, default 3.2. */
  laneWidth?: number
  /** Lanes across the demo strip (the drive's carriageways bring their own width), default 2. */
  lanes?: number
  /** The demo strip's length in metres, default 60. */
  length?: number
  /** The pour's length in metres between transverse joints, default 4.5. */
  panelLength?: number
  /** How worn the carriageway is, 0 (new) to 1 (neglected): grain, wheel-path polish, repairs, default 0.5. */
  wear?: number
  /** How much oil, rubber and damp staining the lanes carry, 0 to 1, default 0.5. */
  staining?: number
  /** How chipped the lane paint is, 0 to 1, default 0.5 (about a tenth of its length at the middle). */
  markingWear?: number
  /** A kerb block's length in metres, painted in alternating yellow and black, default 1. */
  kerbBlock?: number
  /** How scuffed and chipped the kerb paint is, 0 to 1, default 0.5. */
  kerbScuff?: number
  /** How strongly the surface's relief tilts the light, 0 (flat) to 2, default 1. */
  relief?: number
}

/** The finished numbers the shader is written from. */
export interface StreetLook {
  seed: [number, number]
  lane: number
  panel: number
  /** Multipliers around 1 (the default look): the shader's own constants are scaled by these. */
  wear: number
  staining: number
  markingChip: number
  kerbBlock: number
  kerbScuff: number
  relief: number
}

export const STREET_DEFAULTS = {
  seed: 1,
  laneWidth: 3.2,
  lanes: 2,
  length: 60,
  panelLength: 4.5,
  wear: 0.5,
  staining: 0.5,
  markingWear: 0.5,
  kerbBlock: 1,
  kerbScuff: 0.5,
  relief: 1,
} as const

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, Number.isFinite(value) ? value : low))

/** Fills in the defaults and clamps: a look for any props, never an invalid one. */
export function resolveStreetLook(props: StreetSurfaceProps = {}): StreetLook {
  const d = STREET_DEFAULTS
  // The default seed (1) keeps the offsets at zero so the drive's baked look is the look it has always had.
  const seed = props.seed ?? d.seed
  const draw = rng(Math.floor(seed))
  const offset = (): number => Math.round(draw() * 4096) + 0.5
  return {
    seed: seed === d.seed ? [0, 0] : [offset(), offset()],
    lane: clamp(props.laneWidth ?? d.laneWidth, 2.4, 4.5),
    panel: clamp(props.panelLength ?? d.panelLength, 2, 9),
    wear: clamp(props.wear ?? d.wear, 0, 1) * 2,
    staining: clamp(props.staining ?? d.staining, 0, 1) * 2,
    markingChip: clamp(props.markingWear ?? d.markingWear, 0, 1) * 2,
    kerbBlock: clamp(props.kerbBlock ?? d.kerbBlock, 0.5, 2.5),
    kerbScuff: clamp(props.kerbScuff ?? d.kerbScuff, 0, 1) * 2,
    relief: clamp(props.relief ?? d.relief, 0, 2),
  }
}

/** A short string that is the same for the same look and different for different ones: the program's cache key suffix.
 *  The default look is the empty string, so the drive's own program key is the one it had before. */
export function streetLookKey(look: StreetLook): string {
  const base = resolveStreetLook()
  const parts: string[] = []
  for (const key of Object.keys(base) as (keyof StreetLook)[]) {
    if (JSON.stringify(look[key]) !== JSON.stringify(base[key])) parts.push(`${key}=${JSON.stringify(look[key])}`)
  }
  return parts.join(',')
}
