// area.json's text: one tile and one road per line, so a re-bake diffs readably; the flat arrays wrap at a readable width too
// (six tank numbers — x, z, roof, tone, i, j — to a row),
// and so do the sea face's three polylines.
import type { Area } from '../../src/world/format.ts'

const lines = (list: unknown[]) => `[\n${list.map((item) => `    ${JSON.stringify(item)}`).join(',\n')}\n  ]`
const polyline = (line: [number, number][]) => `[\n${line.map((point) => `      ${JSON.stringify(point)}`).join(',\n')}\n    ]`
const numbers = (list: number[], perLine: number) => {
  const rows: string[] = []
  for (let i = 0; i < list.length; i += perLine) rows.push(`    ${list.slice(i, i + perLine).join(', ')}`)
  return `[\n${rows.join(',\n')}\n  ]`
}

export function areaJson(area: Area): string {
  const { tiles, roads, roadInfo, lamps, median, tanks, seaface, people, street, ...rest } = area
  const face = Object.entries(seaface)
    .map(([name, line]) => `    ${JSON.stringify(name)}: ${polyline(line as [number, number][])}`)
    .join(',\n')
  return `{\n${Object.entries(rest).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}\n  "seaface": {\n${face}\n  },\n  "roadInfo": ${numbers(roadInfo, 15)},\n  "lamps": ${numbers(lamps, 8)},
  "median": ${numbers(median, 7)},\n  "people": ${numbers(people, 13)},\n  "street": ${numbers(street, 5)},\n  "tanks": ${numbers(tanks, 6)},\n  "tiles": ${lines(tiles)},\n  "roads": ${lines(roads)}\n}\n`
}
