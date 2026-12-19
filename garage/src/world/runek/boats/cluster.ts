// The boats' description and a seeded mooring scatter (M4 S7): a plain list of numbers (JSON-serializable, so it can be a
// prop), and the function that lays a cluster of boats on open water around a point.
import { rng } from '@runek/core'
import { KOLI_HULLS, KOLI_RADIUS } from './koli'
import { SAIL_HULLS, SAIL_RADIUS } from './sailboat'

/** One boat: what kind, where on the water (world xz), which way its bow points, how big, its hull's colour and its seed. */
export interface BoatSpec {
  /** 'koli' (a wooden fishing boat) or 'sail' (a small sailboat). */
  kind: 'koli' | 'sail'
  /** World x and z of its mooring, in world units. */
  x: number
  z: number
  /** The bow's heading in radians: local +z at world (sin yaw, cos yaw). */
  yaw: number
  /** The model's scale: 1 is nine metres for a Koli boat and five and a half for a sailboat (the bay's are 1.1-1.5 and 1.4-2). */
  scale: number
  /** The planking's colour, 0xRRGGBB. */
  hull: number
  /** Seeds the boat's swing, its baked variant and its cargo. */
  seed: number
}

/** A boat's footprint radius (m) at scale 1. */
export const boatRadius = (kind: BoatSpec['kind']): number => (kind === 'koli' ? KOLI_RADIUS : SAIL_RADIUS)

export interface MooringOptions {
  /** How many boats. */
  count: number
  /** Radius of the cluster, metres. */
  spread: number
  /** The bow's mean heading; moored boats lie head to the swell or the wind, so they share it within `scatter`. */
  heading: number
  /** How far each boat's heading may stray from the mean, radians. */
  scatter?: number
  /** Share of the boats that are sailboats (0..1). */
  sail?: number
  /** Clear water kept between two hulls, metres. */
  gap?: number
}

/**
 * A cluster of `count` boats scattered within `spread` metres of (x, z): a seeded rejection scatter that keeps `gap`
 * metres of clear water between any two hulls, so no two boats overlap. The same arguments give the same boats.
 */
export function mooring(x: number, z: number, seed: number, options: MooringOptions): BoatSpec[] {
  const next = rng(seed)
  const { count, spread, heading, scatter = 0.6, sail = 0, gap = 5 } = options
  const boats: BoatSpec[] = []
  for (let tries = 0; boats.length < count && tries < count * 60; tries++) {
    const kind: BoatSpec['kind'] = next() < sail ? 'sail' : 'koli'
    const scale = kind === 'koli' ? 1.1 + next() * 0.4 : 1.4 + next() * 0.6
    const r = spread * Math.sqrt(next())
    const a = next() * Math.PI * 2
    const [bx, bz] = [x + Math.cos(a) * r, z + Math.sin(a) * r]
    const need = boatRadius(kind) * scale
    const clear = boats.every((o) => Math.hypot(o.x - bx, o.z - bz) >= need + boatRadius(o.kind) * o.scale + gap)
    if (!clear) continue
    const hulls = kind === 'koli' ? KOLI_HULLS : SAIL_HULLS
    boats.push({
      kind,
      x: bx,
      z: bz,
      yaw: heading + (next() * 2 - 1) * scatter,
      scale,
      hull: hulls[Math.floor(next() * hulls.length)]!,
      seed: Math.floor(next() * 1e6),
    })
  }
  return boats
}
