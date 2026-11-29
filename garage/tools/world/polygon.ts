// Polygon helpers for the world bake, in local metres: x east, z = -north (see project.ts).
//
// A Polygon is an outer ring without the closing point repeated. Rings are counter-clockwise seen from above
// (from +y, looking down): east, then north, then west, as on a map. With z = -north the usual shoelace sum over
// (x, z) is negative for such a ring, so area() flips it: counter-clockwise rings have a positive area, and their
// triangles, kept in ring order, face up (+y).

export type Point = [x: number, z: number]
export type Polygon = Point[]
export type Polyline = Point[]

const SAME = 1e-4 // metres: closer points are one point (osm2streets works to 0.1 mm)
const SLIVER = 0.01 // square metres: smaller loops are dropped

export function area(p: Polygon): number {
  let sum = 0
  for (let i = 0; i < p.length; i++) {
    const [a, b] = [p[i], p[(i + 1) % p.length]]
    sum += b[0] * a[1] - a[0] * b[1]
  }
  return sum / 2
}

export function contains(p: Polygon, [x, z]: Point): boolean {
  let inside = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [a, b] = [p[i], p[j]]
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
const same = (a: Point, b: Point) => Math.abs(a[0] - b[0]) <= SAME && Math.abs(a[1] - b[1]) <= SAME

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t))
}

function crossProperly(a: Point, b: Point, c: Point, d: Point): boolean {
  return cross(c, d, a) * cross(c, d, b) < 0 && cross(a, b, c) * cross(a, b, d) < 0
}

function onSegment(p: Point, a: Point, b: Point): boolean {
  return (
    cross(a, b, p) === 0 &&
    Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
  )
}

// Simple, exactly: no repeated vertex, no vertex on an edge it doesn't end, no two edges crossing.
export function isSimple(p: Polygon): boolean {
  const n = p.length
  if (n < 3) return false
  for (let k = 0; k < n; k++) {
    for (let e = 0; e < n; e++) {
      const [a, b] = [p[e], p[(e + 1) % n]]
      if (e === k || (e + 1) % n === k) continue
      if (onSegment(p[k], a, b)) return false
      if (e > k + 1 && !(k === 0 && e === n - 1) && crossProperly(p[k], p[(k + 1) % n], a, b)) return false
    }
  }
  return true
}

// A ring about to be triangulated must be simple and turn the expected way: anticlockwise seen from above for an
// outline, clockwise for a hole. Anything else stops the bake, saying what the ring is and where.
export function checkRing(ring: Polygon, what: string, where: (p: Point) => string, hole = false): void {
  const at = `${what} at ${where(ring[0] ?? [NaN, NaN])}`
  if (!isSimple(ring)) throw new Error(`${at} is not simple (${ring.length} points)`)
  if (!((hole ? -1 : 1) * area(ring) > 0)) throw new Error(`${at} runs ${hole ? 'anticlockwise' : 'clockwise'} or has no area (${area(ring)} m²)`)
}

// Drop repeated points and zero-width spikes (a vertex the ring turns straight back from).
function clean(ring: Polygon): Polygon {
  let r = ring
  for (let changed = true; changed && r.length >= 3; ) {
    changed = false
    const out: Polygon = []
    for (const p of r) if (!out.length || !same(out[out.length - 1], p)) out.push(p)
    while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop()
    for (let i = 0; i < out.length && out.length >= 3; i++) {
      const [u, v, w] = [out[(i + out.length - 1) % out.length], out[i], out[(i + 1) % out.length]]
      const [ax, az, bx, bz] = [v[0] - u[0], v[1] - u[1], w[0] - v[0], w[1] - v[1]]
      if (Math.abs(ax * bz - az * bx) <= SAME * Math.hypot(ax, az, bx, bz) && ax * bx + az * bz < 0) {
        out.splice(i, 1)
        changed = true
        break
      }
    }
    changed ||= out.length !== r.length
    r = out
  }
  return r
}

// Where the ring meets itself: split it into two rings there, or (where a vertex touches an edge) put that
// vertex into the edge so the next pass splits it. Null if the ring is simple.
function cut(r: Polygon): Polygon[] | null {
  const n = r.length
  for (let k = 0; k < n; k++) {
    for (let e = 0; e < n; e++) {
      if (e === k || (e + 1) % n === k) continue
      const [a, b] = [r[e], r[(e + 1) % n]]
      if (same(r[k], a)) {
        const [i, j] = [Math.min(k, e), Math.max(k, e)]
        return [r.slice(i, j), [...r.slice(j), ...r.slice(0, i)]]
      }
      if (!same(r[k], b) && distanceToSegment(r[k], a, b) <= SAME) return [[...r.slice(0, e + 1), r[k], ...r.slice(e + 1)]]
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const [a, b, c, d] = [r[i], r[i + 1], r[j], r[(j + 1) % n]]
      if (!crossProperly(a, b, c, d)) continue
      const t = cross(c, d, a) / (cross(c, d, a) - cross(c, d, b))
      const x: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
      return [[x, ...r.slice(i + 1, j + 1)], [...r.slice(0, i + 1), x, ...r.slice(j + 1)]]
    }
  }
  return null
}

// A ring as simple counter-clockwise polygons: split where it crosses or touches itself, every loop kept
// (turned counter-clockwise) so no surface is lost, slivers dropped.
export function untangle(ring: Polygon): Polygon[] {
  const loops: Polygon[] = []
  const todo = [ring]
  for (let budget = 4 * ring.length + 16; todo.length && budget > 0; budget--) {
    const r = clean(todo.pop()!)
    if (r.length < 3) continue
    const parts = cut(r)
    if (parts) {
      todo.push(...parts)
      continue
    }
    const a = area(r)
    if (Math.abs(a) >= SLIVER) loops.push(a > 0 ? r : r.reverse())
  }
  return loops
}

// Metres of segment a-b inside a ring: it is split where it crosses the ring's edges, and each piece is in or out by
// its midpoint.
export function lengthInside(ring: Polygon, a: Point, b: Point): number {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
  const cuts = [0, 1]
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]
    const [ex, ez, rx, rz] = [q[0] - p[0], q[1] - p[1], p[0] - a[0], p[1] - a[1]]
    const det = dx * ez - dz * ex
    if (det === 0) return
    const [t, u] = [(rx * ez - rz * ex) / det, (rx * dz - rz * dx) / det]
    if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t)
  })
  cuts.sort((x, y) => x - y)
  let inside = 0
  for (let k = 0; k + 1 < cuts.length; k++) {
    const t = (cuts[k] + cuts[k + 1]) / 2
    if (contains(ring, [a[0] + dx * t, a[1] + dz * t])) inside += cuts[k + 1] - cuts[k]
  }
  return inside * Math.hypot(dx, dz)
}

// Whether a point is on any of the polygons, through a grid of their bounding boxes.
export function coverage(polygons: Polygon[], cell = 32): (p: Point) => boolean {
  const grid = new Map<string, number[]>()
  const boxes = polygons.map((p) => {
    const xs = p.map((q) => q[0])
    const zs = p.map((q) => q[1])
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]
  })
  boxes.forEach(([x0, z0, x1, z1], i) => {
    for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) {
      for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
        const key = `${gx},${gz}`
        const list = grid.get(key)
        if (list) list.push(i)
        else grid.set(key, [i])
      }
    }
  })
  return (p) =>
    (grid.get(`${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`) ?? []).some((i) => {
      const [x0, z0, x1, z1] = boxes[i]
      return p[0] >= x0 && p[0] <= x1 && p[1] >= z0 && p[1] <= z1 && contains(polygons[i], p)
    })
}

// Join polylines where one ends where another starts (to the millimetre), keeping each one's direction. Each
// chain is grown forwards and backwards until nothing joins on, so no result ends where another starts (a
// cycle comes back to its own start).
export function joinPolylines(lines: Polyline[]): Polyline[] {
  const key = (p: Point) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`
  const starting = new Map<string, number[]>()
  const ending = new Map<string, number[]>()
  const file = (map: Map<string, number[]>, k: string, i: number) => {
    const list = map.get(k)
    if (list) list.push(i)
    else map.set(k, [i])
  }
  lines.forEach((l, i) => {
    file(starting, key(l[0]), i)
    file(ending, key(l[l.length - 1]), i)
  })
  const used = new Set<number>()
  const take = (candidates: number[] | undefined) => {
    const i = candidates?.find((j) => !used.has(j))
    if (i !== undefined) used.add(i)
    return i
  }
  const out: Polyline[] = []
  lines.forEach((line, i) => {
    if (used.has(i)) return
    used.add(i)
    const after = [line]
    for (let next; (next = take(starting.get(key(after[after.length - 1].at(-1)!)))) !== undefined; ) after.push(lines[next])
    const before: Polyline[] = []
    for (let prev; (prev = take(ending.get(key((before[before.length - 1] ?? line)[0])))) !== undefined; ) before.push(lines[prev])
    out.push([...before.reverse(), ...after].flatMap((l, k) => (k ? l.slice(1) : l)))
  })
  return out
}
