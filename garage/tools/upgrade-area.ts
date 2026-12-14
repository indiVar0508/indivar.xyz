// Brings public/world/mumbai/area.json to version 3 from the tiles already baked (they are not touched): each tile's
// land mask and each road's carriageway half-width, read back from the tiles' collision (tools/world/surface.ts).
//   node tools/upgrade-area.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { areaJson } from './world/areaJson.ts'
import { measured } from './world/measure.ts'

const dir = join(import.meta.dirname, '..', 'public', 'world', 'mumbai')
const old = JSON.parse(readFileSync(join(dir, 'area.json'), 'utf8'))
if (old.version !== 2) throw new Error(`area.json is version ${old.version}, not 2`)
const area = measured(old, dir, 4)
writeFileSync(join(dir, 'area.json'), areaJson(area))
const ws = area.roadInfo.filter((_, k) => k % 5 === 4)
console.log(`${area.tiles.length} tiles with a land mask, ${ws.length} roads, half-widths ${Math.min(...ws)} to ${Math.max(...ws)} dm, ${ws.filter((w) => !w).length} unknown`)
