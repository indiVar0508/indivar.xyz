// Reads the baked tiles' collision back for what area.json adds: each tile's land mask and each road's carriageway
// half-width. Its version is the area's own (v6 at M3 checkpoint 2: `_ST`'s third number is the carriageway's half-width
// (RD1 fix 1), the buildings' trim attributes and the tanks' tiles (FA1 fix), and each tile's tetrapods (SF1)).
import { join } from 'node:path'
import { decodeCollision, TILE, tileName, type Area } from '../../src/world/format.ts'
import { halfWidths, landMask, rasterise, surfaceOf, type Raster } from './surface.ts'
import { readPackedBuffer } from './packed.ts'

type Base = Omit<Area, 'tiles' | 'roadInfo' | 'version' | 'tile'> & { version: number; tile: number } & { tiles: Omit<Area['tiles'][number], 'land'>[]; roadInfo: number[] }

/** `area` with `land` on each tile and the half-width after each road's class, from the .col files in `dir`/tiles; `roadInfo` may have either stride. */
export function measured(area: Base, dir: string, stride: number): Area {
  const rasters = new Map<string, Raster>()
  const tiles = area.tiles.map((tile) => {
    const name = tileName(tile.i, tile.j)
    // The collision is written gzipped (tools/world/packed.ts): read back through the same rule the page uses.
    const raster = rasterise(tile.i, tile.j, decodeCollision(readPackedBuffer(join(dir, 'tiles', `${name}.col`)), name))
    rasters.set(name, raster)
    return { ...tile, land: landMask(raster) }
  })
  const widths = halfWidths(area.roads, surfaceOf(rasters))
  const roadInfo = widths.flatMap((w, road) => [...area.roadInfo.slice(road * stride, road * stride + 4), w])
  return { ...area, version: 7, tile: TILE, tiles, roadInfo }
}
