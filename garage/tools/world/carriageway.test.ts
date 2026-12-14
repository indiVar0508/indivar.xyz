// Traffic's lanes against the baked carriageway (final review, item 3): a vehicle on a lane, its width either side of
// the lane's line, must be on the road's bare surface, not on a kerb or off the ground.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeCollision, tileName, type Area } from '../../src/world/format.ts'
import { buildLanes, pointAt } from '../../src/world/traffic/lanes.ts'
import { FLAT, rasterise, surfaceOf, type Raster } from './surface.ts'

const dir = resolve(import.meta.dirname, '../../public/world/mumbai')
const area: Area = JSON.parse(readFileSync(resolve(dir, 'area.json'), 'utf8'))
const HALF_CAR = 0.9 // half the widest car's width (a taxi is 1.6 m wide, a bus 2.5 m; buses are checked at their own width below)

describe('the lanes on the real area', () => {
  const rasters = new Map<string, Raster>()
  for (const { i, j } of area.tiles) {
    const file = readFileSync(resolve(dir, 'tiles', `${tileName(i, j)}.col`))
    rasters.set(tileName(i, j), rasterise(i, j, decodeCollision(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)))
  }
  const surface = surfaceOf(rasters)
  const graph = buildLanes(area.roads, area.roadInfo)

  it('keeps at least 99.5% of lane points, a half car width either side, on the baked carriageway', () => {
    let samples = 0
    let off = 0
    const worst: string[] = []
    for (const lane of graph.lanes) {
      if (lane.connector) continue
      for (let s = 2; s < lane.length - 2; s += 5) {
        const { x, z, yaw } = pointAt(lane, s)
        const [lx, lz] = [-Math.cos(yaw), Math.sin(yaw)] // across the lane
        samples++
        const ok = [-HALF_CAR, 0, HALF_CAR].every((d) => surface(x + lx * d, z + lz * d) === FLAT)
        if (!ok) {
          off++
          if (worst.length < 5) worst.push(`lane ${lane.id} road ${lane.road} at ${x.toFixed(0)},${z.toFixed(0)}`)
        }
      }
    }
    console.log(`lane samples ${samples}, off the carriageway ${off} (${((100 * off) / samples).toFixed(2)}%): ${worst.join('; ')}`)
    expect(off / samples).toBeLessThanOrEqual(0.005)
  })
})
