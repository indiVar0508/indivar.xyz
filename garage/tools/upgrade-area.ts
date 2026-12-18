// Brings public/world/mumbai/area.json to version 3 from the tiles already baked (they are not touched): each tile's
// land mask and each road's carriageway half-width, read back from the tiles' collision (tools/world/surface.ts).
//   node tools/upgrade-area.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { areaJson } from './world/areaJson.ts'
import type { Area } from '../src/world/format.ts'
import { measured } from './world/measure.ts'
import { packed, readPackedJson } from './world/packed.ts'

const dir = join(import.meta.dirname, '..', 'public', 'world', 'mumbai')
const old = readPackedJson<Area>(join(dir, 'area.json'))
if ((old.version as number) !== 2) throw new Error(`area.json is version ${String(old.version)}, not 2`)
const area = measured(old, dir, 4, 3)
writeFileSync(join(dir, 'area.json'), packed(areaJson(area)))
const ws = area.roadInfo.filter((_, k) => k % 5 === 4)
console.log(`${area.tiles.length} tiles with a land mask, ${ws.length} roads, half-widths ${Math.min(...ws)} to ${Math.max(...ws)} dm, ${ws.filter((w) => !w).length} unknown`)
