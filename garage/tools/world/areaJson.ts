// area.json's text: one tile and one road per line, so a re-bake diffs readably; the flat arrays wrap at a readable width too.
import type { Area } from '../../src/world/format.ts'

const lines = (list: unknown[]) => `[\n${list.map((item) => `    ${JSON.stringify(item)}`).join(',\n')}\n  ]`
const numbers = (list: number[], perLine: number) => {
  const rows: string[] = []
  for (let i = 0; i < list.length; i += perLine) rows.push(`    ${list.slice(i, i + perLine).join(', ')}`)
  return `[\n${rows.join(',\n')}\n  ]`
}

export function areaJson(area: Area): string {
  const { tiles, roads, roadInfo, lamps, ...rest } = area
  return `{\n${Object.entries(rest).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}\n  "roadInfo": ${numbers(roadInfo, 15)},\n  "lamps": ${numbers(lamps, 8)},\n  "tiles": ${lines(tiles)},\n  "roads": ${lines(roads)}\n}\n`
}
