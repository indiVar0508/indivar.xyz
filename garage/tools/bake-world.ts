// Bakes Marine Drive from the committed OSM snapshot into the drive world's files (spec 2026-11-28 §5.2):
// public/world/mumbai/area.json, and per 256 m tile a render GLB (tiles/<i>_<j>.glb) and its collision
// (tiles/<i>_<j>.col, see src/world/format.ts). The files are ODbL data, © OpenStreetMap contributors.
// Usage: npm run bake:world   (it then checks the files with tools/check-assets.ts)
//
// Heights (R17). Collision: the ground (the land) and the road surfaces at y = 0, pavements' tops at 0.15 m with
// their kerb faces, and walls: building walls, the sea wall (1 m) along the shore, walls where the map ends on land
// (1.2 m) and across tunnel portals (1.2 m, R18). Render: the ground at 0, roads at 0.02, markings at 0.03, so each
// draws over the one below; the sea is not baked (the world draws runek's Ocean). The sea wall is drawn as a slab
// out over the sea, the edge and portal walls as a 0.3 m `barrier` (R21): at the edge on the land's side, its
// collision face moved onto the slab's land face, and at a portal behind its collision face, on the tunnel's side.
//
// The classic sea face (M3 S1, tools/world/seaface.ts): along the stretch the land ends at the sitting wall, and the
// promenade, the wall and the revetment replace the old pavement, the flat ground and the 1 m sea wall. North and south
// of it the shoreline and its sea wall stay as they were, and a return wall stands on the seam each end closes on, from
// the old sea wall to the new one: no gap at either end, drawn or collided. The sea face's meshes and collision are cut at
// the tile edges before they are written (tiles.ts's clipByTile), so a streamed tile owns its whole share of the barrier.
// area.json carries the stretch's kerb, wall and revetment edge, and each tile the number of tetrapods on its share of the
// revetment (their own file, `<i>_<j>.tet`: src/world/tetrapod.ts). They are drawn as instanced meshes, one level of detail
// a distance, and are not in the GLB.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { AREA_VERSION, CREDIT, encodeCollision, forward, roadInfoOf, TILE, type Area } from '../src/world/format.ts'
import type { WorldMesh } from '../src/world/manifest.ts'
import { buildingWalls, extrudeBuildings, type Mesh } from './world/buildings.ts'
import { edgeWalls, landPolygon, seaWall } from './world/coast.ts'
import { closeRing, flat, level, merge, triangleList } from './world/mesh.ts'
import { readOsm } from './world/osm.ts'
import { streetLamps } from './world/lamps.ts'
import { pavements } from './world/pavements.ts'
import { REVETMENT_EDGE_Y, seaface, seaSideChain, tetrapodsByTile } from './world/seaface.ts'
import { contains, coverage, type Point, type Polygon, type Polyline } from './world/polygon.ts'
import { AREA, placeOf, projection } from './world/project.ts'
import { medianPieces, medians } from './world/median.ts'
import { people, peopleRows, promenadeOf, streetFurniture, streetRows } from './world/people.ts'
import { roadCoords } from './world/roadFrame.ts'
import { buildRoads } from './world/roads.ts'
import { DEFAULT_START, findSpawn } from './world/spawn.ts'
import { TETRAPOD_ARM } from '../src/world/tetrapod.ts'
import { areaJson } from './world/areaJson.ts'
import { measured } from './world/measure.ts'
import { buildShoreField, encodeShoreField, SHORE_FILE, type Point2 } from '../src/world/shoreField.ts'
import { clipByTile, clipToTiles, splitByTile, tileGlb } from './world/tiles.ts'
import { BARRIER_THICKNESS, faces, offset, portalWalls, SEA_WALL_THICKNESS, slab, WALL_HEIGHT } from './world/walls.ts'

const root = resolve(import.meta.dirname, '..')
const SNAPSHOT = join(root, 'world/mumbai/osm/marine-drive-2026-11-28.osm.gz')
const OUT = join(root, 'public/world/mumbai')
const ROAD_Y = 0.02
const MARKING_Y = 0.03
const UNDER_HQ = 431494611 // a service road beneath Western Railways' headquarters, which buildRoads must leave out (R15b)
const HALF_CAR = 2.25 // m: the spawn must have road this far ahead of it and behind it

const started = performance.now()
const osm = readOsm(gunzipSync(readFileSync(SNAPSHOT)).toString('utf8'))
const proj = projection(AREA)
const where = placeOf(proj)
const local = (id: number) => {
  const node = osm.nodes.get(id)
  if (!node) throw new Error(`node ${id} is not in the snapshot`)
  return proj.toLocal(node.lat, node.lon)
}

// The order matters (Task 5): roads need the footprints to leave out the ones beneath buildings, and buildings need
// the road graph to leave out the ones a road runs through.
const raw = buildingWalls(osm, proj, [])
const roads = buildRoads(osm, proj, AREA, raw)
if (inGraph(UNDER_HQ)) throw new Error(`way ${UNDER_HQ}, beneath Western Railways' headquarters, is in the road graph: were the footprints passed to buildRoads?`)
const centrelines = roads.graph.edges.map((edge) => edge.points)
// The footprints the car meets, the sea face and the start's road position all come before the buildings themselves: the
// sea-facing row's real trim (item 2) is placed on the walls within 300 m of the start, facing the water, and must not
// poke into a road or another building (see `blockedIn`).
const footprints = buildingWalls(osm, proj, centrelines)
const shore = seaWall(osm, proj)
const face = seaface(seaSideChain(osm, proj), roads.kerbs, shore)
// The start's road position, before its lane is known: the measured carriageway's half-width is only read back from the
// tiles below, and the traffic's lane layout needs it (spawn.ts). The final pose is resolved after `measured()`.
const center = findSpawn(osm, proj, { way: DEFAULT_START.way, at: DEFAULT_START.at })
const blocked = blockedIn([...roads.surfaces, ...footprints])
const buildings = extrudeBuildings(osm, proj, centrelines, AREA, {
  trim: { spawn: [center.position[0], center.position[2]], sea: face.lines.wall, blocked },
})
// The land is cut back to the sea face's wall along the stretch: one shoreline feeds the ground, the masks and collision.
const land = landPolygon(osm, proj, AREA, face.boundary)
const edges = edgeWalls(osm, proj)
const portals = portalWalls(osm, proj, roads)
const onRoad = coverage(roads.surfaces)
const lamps = streetLamps(osm, proj, roads, footprints, land)
// The planted median between the sea-side and land-side carriageways, found by walking landward from the sea-side line
// across each gap in the carriageway (median.ts).
const planted = medianPieces(medians(seaSideChain(osm, proj), onRoad), onRoad)
// The promenade's own people and furniture (people.ts), placed along the sea face's kerb line the meshes stand on: the car's
// start is where the crowd is thickest, and every one of them is on the promenade or seated on the wall, never on the road.
const promenade = promenadeOf(face.lines.kerb)
const crowd = people(promenade, [center.position[0], center.position[2]], promenade.length)

// Every ring is checked to be simple and to turn its way before it is triangulated: buildings.ts checks the
// buildings' outlines and courtyards as it makes them, and flat() the roads, markings and land.
const reversed = (line: Polyline) => [...line].reverse()
const inland = edges.map(reversed) // the edge walls keep the land on their left; these have it on their right
const behind = portals.map(reversed) // portal walls face the road on their right; these have the tunnel there
const edgeFaces = inland.map((line) => offset(line, BARRIER_THICKNESS)) // the edge barrier's land face
// The carriageway's own metres: s along the way, t across it, and half its width, baked into the geometry as `_ST`
// (roadFrame.ts) for the concrete shader (src/world/surfaceMaterial.ts): the shader computes the distance to the kerb
// per fragment as `half - abs(t)`. Each surface polygon gets its own way's frame, not the nearest way's per vertex.
const frame = roadCoords(osm, roads, local)
const stOf = (p: Point, ring?: Polygon): [number, number, number] => frame(p, ring)
const roadMesh = flat(roads.surfaces, ROAD_Y, 'a road surface', where, stOf)
// Pavements stop at the shore, at the barrier's land face, and at the area's edge (for a kerb that ends under the barrier).
// The promenade takes over the seaward kerb along the stretch, so no 3 m pavement is laid there.
const pavement = pavements(face.pavementKerbs, { roads: roads.surfaces, buildings: footprints, shore: [...face.boundary, ...edgeFaces, ...edges], aside: [face.promenadePlan] })
// The markings' third baked number is the metres inside the marking's own edge (its centreline and half-width from its
// own vertices), so the shader chips the paint's edge (surfaceMaterial.ts's MARKING_BODY) rather than fading it whole.
const markingMesh = merge(
  roads.markings.map(({ ring }) => {
    const places = ring.map((p) => frame(p, ring))
    const centre = places.reduce((sum, place) => sum + place[1], 0) / places.length
    const reach = places.reduce((widest, place) => Math.max(widest, Math.abs(place[1] - centre)), 0)
    return flat([ring], MARKING_Y, 'a lane marking', where, (p) => {
      const place = frame(p, ring)
      return [place[0], place[1], Math.max(0, reach - Math.abs(place[1] - centre))]
    })
  }),
)
const render: [WorldMesh, Mesh][] = [
  ['road', roadMesh],
  ['marking', markingMesh],
  ['pavement', pavement.render],
  ['building', buildings.walls],
  ['roof', buildings.roofs],
  ['seawall', slab(face.seawall, WALL_HEIGHT.sea, SEA_WALL_THICKNESS)],
  ['barrier', merge([slab(inland, WALL_HEIGHT.edge, BARRIER_THICKNESS), slab(behind, WALL_HEIGHT.portal, BARRIER_THICKNESS)])],
]
// The sea face's meshes are cut at the tile edges rather than split by triangle centre (tiles.ts), so a tile's own file
// has every metre of the barrier inside its square, the returns included: a streamed tile can't leave a gap at a seam.
const seafaces: [WorldMesh, Mesh][] = [
  ['promenade', face.promenade],
  ['wall', face.wall],
  ['revetment', face.revetment],
]
const walls = merge([
  faces(footprints.map(closeRing), WALL_HEIGHT.building),
  faces(face.seawall.map(reversed), WALL_HEIGHT.sea),
  faces(edgeFaces, WALL_HEIGHT.edge),
  faces(portals, WALL_HEIGHT.portal),
])

interface Tile {
  render: Partial<Record<WorldMesh, Mesh[]>>
  ground: Mesh[]
  kerbs: Mesh[]
  walls: Mesh[]
}
const tiles = new Map<string, Tile>()
const tile = (key: string) => {
  let t = tiles.get(key)
  if (!t) tiles.set(key, (t = { render: {}, ground: [], kerbs: [], walls: [] }))
  return t
}
for (const [name, mesh] of render) for (const [key, part] of splitByTile(mesh)) (tile(key).render[name] ??= []).push(part)
for (const [name, mesh] of seafaces) for (const [key, part] of clipByTile(mesh)) (tile(key).render[name] ??= []).push(part)
for (const [key, pieces] of clipToTiles(land)) {
  const ground = flat(pieces, 0, 'the land', where)
  tile(key).render.ground = [ground]
  tile(key).ground.push(ground)
}
for (const [key, part] of splitByTile(level(roadMesh, 0))) tile(key).ground.push(part)
for (const [key, part] of splitByTile(pavement.collision)) tile(key).kerbs.push(part)
for (const [key, part] of clipByTile(face.promenadeCollision)) tile(key).kerbs.push(part)
for (const [key, part] of splitByTile(walls)) tile(key).walls.push(part)
for (const [key, part] of clipByTile(face.wallCollision)) tile(key).walls.push(part)

rmSync(join(OUT, 'tiles'), { recursive: true, force: true })
mkdirSync(join(OUT, 'tiles'), { recursive: true })
// The tetrapods: one file a tile, the units whose centres are in it, and the count in area.json's tile entry.
// LD1fix: every world file is written PLAIN. GitHub Pages gzips every type it serves on the wire (model/gltf-binary, JSON,
// application/octet-stream, .col, .tet alike), so a file gzipped here would only add a page-side inflate (LD1's preview
// host left the GLB raw, which is why the bake compressed it then). The loader still sniffs gzip's magic, so an older
// checkout or a browser cache holding a packed file keeps working (src/world/packed.ts).
const tetrapods = tetrapodsByTile(face.tetrapods)
const tetrapodBytes = new Map(tetrapods.map(({ key, bytes }) => [key, bytes.byteLength]))
const tetrapodCounts = new Map(tetrapods.map(({ key, count }) => [key, count]))
for (const { key, bytes } of tetrapods) writeFileSync(join(OUT, 'tiles', `${key}.tet`), bytes)
const entries: Omit<Area['tiles'][number], 'land'>[] = []
let collisionTriangles = 0
const byMaterial: Partial<Record<WorldMesh, number>> = {}
const keys = [...tiles.keys()].map((key) => key.split('_').map(Number) as [number, number]).sort((a, b) => a[1] - b[1] || a[0] - b[0])
for (const [i, j] of keys) {
  const { render: meshes, ground, kerbs, walls: sides } = tiles.get(`${i}_${j}`)!
  const merged = Object.fromEntries(Object.entries(meshes).map(([name, parts]) => [name, merge(parts)])) as Partial<Record<WorldMesh, Mesh>>
  const glb = await tileGlb(merged)
  const collision = { ground: triangleList(merge(ground)), kerbs: triangleList(merge(kerbs)), walls: triangleList(merge(sides)) }
  const col = encodeCollision(collision)
  writeFileSync(join(OUT, 'tiles', `${i}_${j}.glb`), glb)
  writeFileSync(join(OUT, 'tiles', `${i}_${j}.col`), new Uint8Array(col))
  for (const [name, mesh] of Object.entries(merged) as [WorldMesh, Mesh][]) byMaterial[name] = (byMaterial[name] ?? 0) + mesh.indices.length / 3
  const triangles = Object.values(merged).reduce((sum, mesh) => sum + mesh.indices.length / 3, 0)
  const name = `${i}_${j}`
  entries.push({ i, j, triangles, bytes: glb.byteLength + col.byteLength + (tetrapodBytes.get(name) ?? 0), tetrapods: tetrapodCounts.get(name) ?? 0 })
  collisionTriangles += (collision.ground.length + collision.kerbs.length + collision.walls.length) / 9
}

const round = (v: number, digits = 2) => Number(v.toFixed(digits))
const edge = Array.from({ length: 101 }, (_, k) => k / 100).flatMap((t) => {
  const [lat, lon] = [AREA.south + (AREA.north - AREA.south) * t, AREA.west + (AREA.east - AREA.west) * t]
  return [proj.toLocal(AREA.south, lon), proj.toLocal(AREA.north, lon), proj.toLocal(lat, AREA.west), proj.toLocal(lat, AREA.east)]
})
const lines = (line: [number, number][]) => line.map(([x, z]): [number, number] => [round(x, 1), round(z, 1)])
const baked = {
  version: AREA_VERSION,
  tile: TILE,
  bounds: {
    minX: round(Math.min(...edge.map((p) => p[0]))),
    maxX: round(Math.max(...edge.map((p) => p[0]))),
    minZ: round(Math.min(...edge.map((p) => p[1]))),
    maxZ: round(Math.max(...edge.map((p) => p[1]))),
  },
  tiles: entries,
  spawn: { position: [round(center.position[0], 3), center.position[1], round(center.position[2], 3)] as [number, number, number], heading: round(center.heading, 4) },
  roads: centrelines.map((line) => line.map(([x, z]): [number, number] => [round(x), round(z)])),
  roadInfo: roads.graph.edges.flatMap((edge) => [edge.dir, edge.lanesForward, edge.lanesBackward, edge.cls]),
  lamps: lamps.flatMap((lamp) => [round(lamp.x, 1), round(lamp.z, 1), round(lamp.yaw), lamp.kind]),
  median: planted.flatMap((piece) => [round(piece.x, 1), round(piece.z, 1), round(piece.yaw, 3), piece.kind, round(piece.width, 2), round(piece.length, 2), round(piece.station, 1)]),
  people: peopleRows(crowd),
  street: streetRows(streetFurniture(promenade, promenade.length)),
  tanks: buildings.tanks.flatMap((tank) => {
    const [i, j] = tank.tile.split('_').map(Number)
    return [round(tank.x, 1), round(tank.z, 1), round(tank.y, 2), round(tank.tone, 2), i!, j!]
  }),
  seaface: { kerb: lines(face.lines.kerb), wall: lines(face.lines.wall), revetment: lines(face.lines.revetment) },
  credit: CREDIT as typeof CREDIT,
}
// The land masks and the roads' carriageway half-widths are read back from the tiles just written.
const areaFile = measured(baked, OUT, 4)
// The final start pose: the chosen lane's centre in the traffic's own layout on the MEASURED carriageway at the start's
// road position. Now the measurement is known, so the spawned car and the traffic drive the same lane.
const startRoad = nearestRoad(areaFile.roads, [center.position[0], center.position[2]])
const road = roadInfoOf(areaFile, startRoad)
const spawn = findSpawn(osm, proj, DEFAULT_START, { halfWidth: road.halfWidth / 10, oneWay: road.dir === 1, lanesForward: road.lanesForward, lanesBackward: road.lanesBackward })
const [sx, , sz] = spawn.position
const [fx, fz] = forward(spawn.heading)
for (const d of [-HALF_CAR, 0, HALF_CAR]) {
  if (!onRoad([sx + fx * d, sz + fz * d])) throw new Error(`the spawn on way ${spawn.way} is not on its road's surface ${d} m along it, at ${where([sx + fx * d, sz + fz * d])}`)
}
areaFile.spawn = { position: [round(sx, 3), spawn.position[1], round(sz, 3)], heading: round(spawn.heading, 4) }
const json = areaJson(areaFile)
writeFileSync(join(OUT, 'area.json'), json)
// The coast's distance field, baked once here instead of on the page (LD1, review item 1): the 1 066 x 169 texel scan
// was 1.5–2.2 s of the main thread on every trip. It travels next to area.json, plain like every world file now (the host
// gzips its type on the wire), and the page keeps its bytes across world openings. The lines are the ROUNDED ones
// area.json carries, so the field and the area it belongs to can never disagree by a rounding step.
const field = buildShoreField(areaFile.seaface.revetment as Point2[], areaFile.seaface.kerb as Point2[])
const fieldBytes = encodeShoreField(field)
writeFileSync(join(OUT, SHORE_FILE), fieldBytes)

const MB = 1024 * 1024
const total = entries.reduce((sum, t) => sum + t.bytes, 0) + Buffer.byteLength(json) + fieldBytes.byteLength
const triangles = entries.reduce((sum, t) => sum + t.triangles, 0)
const biggest = entries.reduce((a, b) => (b.bytes > a.bytes ? b : a))
const densest = entries.reduce((a, b) => (b.triangles > a.triangles ? b : a))
const [lat, lon] = proj.toLatLon(sx, sz)
console.log(`${entries.length} tiles, ${(total / MB).toFixed(2)} MB on disk (every file plain: the host gzips all of them; area.json ${(Buffer.byteLength(json) / 1024).toFixed(0)} KB, shore field ${field.frame.width}x${field.frame.height} ${(fieldBytes.byteLength / 1024).toFixed(0)} KB)`)
console.log(`${triangles} triangles drawn, ${collisionTriangles} for collision`)
console.log(`drawn by material: ${Object.entries(byMaterial).map(([name, n]) => `${name} ${n}`).join(', ')}`)
console.log(`largest tile ${biggest.i}_${biggest.j}: ${(biggest.bytes / MB).toFixed(2)} MB; most triangles ${densest.i}_${densest.j}: ${densest.triangles}`)
console.log(`sea face: ${face.length.toFixed(0)} m from Nariman Point (ways ${face.ways.join(', ')}), kerb ${face.lines.kerb.length} points`)
const onBed = face.tetrapods.filter((unit) => unit.y > REVETMENT_EDGE_Y - TETRAPOD_ARM)
console.log(`tetrapods: ${face.tetrapods.length} on the revetment (${(face.tetrapods.length / face.length).toFixed(1)} a metre of shoreline), ${onBed.length} whose centre is over the bed, in ${tetrapods.length} tiles, ${[...tetrapodBytes.values()].reduce((a, b) => a + b, 0) / 1024} KB`)
console.log(`${roads.graph.edges.length} roads, ${portals.length} tunnel portals walled off, ${planted.length} median pieces`)
console.log(`people: ${crowd.length} on the promenade (${crowd.filter((p) => p.pose === 0).length} seated on the wall, ${crowd.filter((p) => p.pose === 2).length} walking, ${crowd.filter((p) => p.pose === 3).length} jogging, ${crowd.filter((p) => p.pose === 1).length} standing), ${streetFurniture(promenade, promenade.length).length} pieces of furniture`)
console.log(`spawn: way ${spawn.way} (${spawn.length.toFixed(0)} m), at x ${sx.toFixed(2)}, z ${sz.toFixed(2)} (${lat.toFixed(6)}, ${lon.toFixed(6)}), heading ${((spawn.heading * 180) / Math.PI).toFixed(1)}° anticlockwise from north`)
const lampCounts = [0, 0, 0, 0]
for (const lamp of lamps) lampCounts[lamp.kind]++
console.log(`${lamps.length} lamps: ${lampCounts[0]} necklace, ${lampCounts[1]} median, ${lampCounts[2]} major, ${lampCounts[3]} minor; roads are laid out for driving on the ${roads.drivingSide.toLowerCase()}`)
console.log(`baked in ${((performance.now() - started) / 1000).toFixed(1)} s`)

execFileSync('node', [join(root, 'tools/check-assets.ts')], { stdio: 'inherit' })

/**
 * Anything a projection may not poke into (a road surface, another building's footprint): a grid of polygons, so a probe
 * only tests the few whose cells it is in. The trim's own building is not in the way — every probe is outside its walls.
 */
function blockedIn(rings: Polygon[], cell = 32): (p: Point) => boolean {
  const grid = new Map<string, Polygon[]>()
  for (const ring of rings) {
    const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])]
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
    for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) {
      for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
        const key = `${gx},${gz}`
        const list = grid.get(key)
        if (list) list.push(ring)
        else grid.set(key, [ring])
      }
    }
  }
  return (p) => {
    const near = grid.get(`${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`)
    return !!near && near.some((ring) => contains(ring, p))
  }
}

/** The road whose centreline is nearest a point. */
function nearestRoad(roads: [number, number][][], point: Point): number {
  let best = { road: 0, d: Infinity }
  roads.forEach((line, road) => {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]]
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length < 1e-9) continue
      const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * (b[0] - a[0]) + (point[1] - a[1]) * (b[1] - a[1])) / (length * length)))
      const d = Math.hypot(point[0] - (a[0] + (b[0] - a[0]) * t), point[1] - (a[1] + (b[1] - a[1]) * t))
      if (d < best.d) best = { road, d }
    }
  })
  return best.road
}

// Whether any segment of a way is in the road graph.
function inGraph(id: number): boolean {
  const way = osm.ways.find((w) => w.id === id)
  if (!way) throw new Error(`way ${id} is not in the snapshot`)
  const key = (a: Point, b: Point) => `${a[0]},${a[1]};${b[0]},${b[1]}`
  const built = new Set(roads.graph.edges.flatMap((e) => e.points.slice(1).flatMap((b, i) => [key(e.points[i], b), key(b, e.points[i])])))
  const line = way.nodes.map(local)
  return line.slice(1).some((b, i) => built.has(key(line[i], b)))
}
