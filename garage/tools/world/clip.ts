// Cutting OSM geometry to the bake area, in degrees, where the area's edges are straight: rings as [lon, lat]
// (Sutherland-Hodgman) and polylines as vertices (Liang-Barsky). The snapshot holds nodes far outside the area
// (out to lat 19.3), so everything is cut before it is projected.

import type { Area } from './project.ts'

// A [lon, lat] ring cut to the area (Sutherland-Hodgman). Where it leaves and comes back, the result runs along
// the area's edge and back; untangle() then splits it there and drops the zero-width parts.
export function clipRing(ring: number[][], area: Area): number[][] {
  const sides: [axis: 0 | 1, bound: number, keep: 1 | -1][] = [[0, area.west, 1], [0, area.east, -1], [1, area.south, 1], [1, area.north, -1]]
  let out = ring
  for (const [axis, bound, keep] of sides) {
    const before = out
    const isIn = (p: number[]) => (p[axis] - bound) * keep >= 0
    out = []
    before.forEach((p, i) => {
      const q = before[(i + 1) % before.length]
      if (isIn(p)) out.push(p)
      if (isIn(p) === isIn(q)) return
      const t = (bound - p[axis]) / (q[axis] - p[axis])
      const cut = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
      cut[axis] = bound
      out.push(cut)
    })
  }
  return out
}

export interface Vertex {
  lat: number
  lon: number
  id?: number // the OSM node, unless the area's edge cut the line here
}

// The part of segment p-q inside the area, as fractions along it (Liang-Barsky), or null.
function inside(p: Vertex, q: Vertex, area: Area): [number, number] | null {
  let [t0, t1] = [0, 1]
  for (const [from, delta, lo, hi] of [[p.lon, q.lon - p.lon, area.west, area.east], [p.lat, q.lat - p.lat, area.south, area.north]]) {
    if (delta === 0) {
      if (from < lo || from > hi) return null
      continue
    }
    const [ta, tb] = [(lo - from) / delta, (hi - from) / delta]
    t0 = Math.max(t0, Math.min(ta, tb))
    t1 = Math.min(t1, Math.max(ta, tb))
    if (t0 >= t1) return null
  }
  return [t0, t1]
}

// A polyline cut to the area: the runs of it inside, each ending at a vertex or at the area's edge.
export function clipLine(line: Vertex[], area: Area): Vertex[][] {
  const runs: Vertex[][] = []
  let run: Vertex[] = []
  for (let i = 0; i + 1 < line.length; i++) {
    const [p, q] = [line[i], line[i + 1]]
    const span = inside(p, q, area)
    const at = (t: number): Vertex => ({ lat: p.lat + (q.lat - p.lat) * t, lon: p.lon + (q.lon - p.lon) * t })
    if (!span) {
      if (run.length) runs.push(run)
      run = []
      continue
    }
    if (!run.length) run.push(span[0] > 0 ? at(span[0]) : p)
    run.push(span[1] < 1 ? at(span[1]) : q)
    if (span[1] < 1) {
      runs.push(run)
      run = []
    }
  }
  if (run.length) runs.push(run)
  return runs
}
