// The tetrapods, drawn: a tile's stone as one instanced mesh per 64 m cell of the tile, so a 256 m tile does not draw
// 256 m of the near model and a cell off the side of the screen is culled by its own bounds. The near model (112
// triangles) is drawn within TETRAPOD_NEAR_LOD metres of the camera, the cheap middle one (40) within TETRAPOD_MID_LOD
// and the far one (28) beyond; every level is thinned by stoneShare, a share of the cell's units that slides with the
// distance, so the density never steps. Which units are drawn is the proudest first (the bake's `exposure`), so the stone
// that costs the near level's triangles is the stone that shows over the wall.
//
// ONE mesh a cell (C2fix item 3): its instance buffer holds the cell's units once and the cutoff switches its geometry to
// the level's model. Before, all three levels were separate meshes, all visible together, two with count 0 — and three
// 0.186 still uploaded their instance buffers and queued them before rejecting the zero-instance draw.
//
// All of it is hidden once the haze has swallowed the cell, so a tile at the end of the bay costs nothing — and a hidden
// cell computes nothing but its box test: no distance, no level, no share (C2fix item 3).
//
// No collision: the sitting wall behind them is the barrier (tools/world/seaface.ts), as the spec has it.
//
// The material is a plain instanced MeshLambertMaterial with an instance colour and a white vertex colour: the same program
// as the traffic's own instanced Lambert body (src/world/traffic/Traffic.tsx), so the stone adds no shader program to the
// world. Its tints are the bake's (tetrapodTint), one per unit.
import { useEffect, useMemo } from 'react'
import { BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, SRGBColorSpace, Uint32BufferAttribute, Vector3 } from 'three'
import { useCutoff } from './Cutoffs'
import { awayAt, boundsAt, boundsOf, frameView, haze, type Bounds, type Cutoff } from './haze'
import { patchInstancedLambert } from './instancedLambert'
import { TETRAPOD_CELL, TETRAPOD_MID_LOD, TETRAPOD_NEAR_LOD, stoneShare, tetrapodMesh, type Tetrapod, type TetrapodLod } from './tetrapod'

/** The cell a tile's stone is chunked into (m): one instanced mesh a level of detail a cell, frustum-culled by its box.
 *  It is the `.tet` file's own cell too (src/world/tetrapod.ts): a unit's 16-bit x and z are within one. */
export { TETRAPOD_CELL } from './tetrapod'
/** The levels, near to far: one instanced mesh each per cell. */
export const TETRAPOD_LODS: readonly TetrapodLod[] = ['near', 'mid', 'far']

let geometries: Record<TetrapodLod, BufferGeometry> | null = null
let stone: MeshLambertMaterial | null = null

/** The three models, made once for the page: a unit's mesh never changes, only where it is drawn. */
export function tetrapodGeometries(): Record<TetrapodLod, BufferGeometry> {
  if (!geometries) {
    const build = (lod: TetrapodLod): BufferGeometry => {
      const { positions, normals, indices } = tetrapodMesh(lod)
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
      geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
      // White, so the instance colour is the unit's tint: three needs a vertex colour for the program it shares with the
      // traffic (which sets vertexColors for its own bodies).
      geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array((positions.length / 3) * 3).fill(1), 3))
      geometry.setIndex(new Uint32BufferAttribute(indices, 1))
      // Its own sphere now, once: a cell's conservative bounds take the widest of the three models', so a cell that
      // switches geometry never clips a stone the near model showed.
      geometry.computeBoundingSphere()
      return geometry
    }
    geometries = { near: build('near'), mid: build('mid'), far: build('far') }
  }
  return geometries
}

/** The stone's one material: named for the composition pass (which counts its pixels), and the traffic's program. */
export function tetrapodMaterial(): MeshLambertMaterial {
  // The world's one instanced-Lambert program (instancedLambert.ts): the stone has no `unpaint` attribute, so its white
  // vertex colour takes the instance colour whole.
  stone ??= patchInstancedLambert(new MeshLambertMaterial({ name: 'tetrapod', vertexColors: true }));
  return stone;
}

/** A stable pseudo-random key for a unit's index: it breaks ties between two units of the same exposure. */
const shuffle = (index: number): number => Math.imul(index ^ 0x9e3779b9, 2654435761) >>> 0

type Piece = {
  /** How far the camera is from the cell's middle, for the model choice. */
  centre: Vector3
  /** The cell's own box, for the haze's cutoff (haze.ts) — the same rule a tile's road detail obeys. */
  bounds: Bounds
  /** The cell's ONE instanced mesh (C2fix item 3): its instance buffer holds the cell's units once, and only its geometry
   *  changes with the level of detail. Three meshes a cell were all visible together, two with count 0, and three 0.186
   *  still updated their buffers and queued them before rejecting the zero-instance draw. */
  mesh: InstancedMesh
  /** The cell's units, for the share stoneShare gives at the cell's distance. */
  total: number
  /** What the cutoff last decided: the haze's hysteresis needs it (a hidden cell shows at 80%, hides at 85%). */
  hidden: boolean
  /** The model currently on `mesh.geometry` (null before the cutoff has placed the cell). */
  level: TetrapodLod | null
}

/** The cells a tile's stone is chunked into, one instanced mesh each, with the cell's units in the same order. Exported so
 *  a test can build a tile's cells without a renderer (C2fix item 3). */
export function buildStoneCells(units: readonly Tetrapod[], name: string): { group: Group; pieces: Piece[] } {
  const cells = new Map<string, number[]>()
  units.forEach((unit, at) => {
    const key = `${Math.floor(unit.x / TETRAPOD_CELL)}_${Math.floor(unit.z / TETRAPOD_CELL)}`
    const list = cells.get(key)
    if (list) list.push(at)
    else cells.set(key, [at])
  })
  const group = new Group()
  group.name = 'tetrapods'
  const geometry = tetrapodGeometries()
  const material = tetrapodMaterial()
  const matrix = new Matrix4()
  const rotation = new Quaternion()
  const position = new Vector3()
  const scale = new Vector3()
  const tint = new Color()
  const pieces: Piece[] = []
  for (const at of cells.values()) {
    // The cell's middle, once: the distance the level of detail is chosen by.
    const centre = new Vector3()
    for (const index of at) centre.add(position.set(units[index]!.x, units[index]!.y, units[index]!.z))
    centre.divideScalar(at.length || 1)
    // The cell's units in a fixed order, the proudest first (the bake's `proud`: how far a unit's crest stands above the
    // local crest line, i.e. how far its arms are lifted clear of the units beside it), ties broken by the hash. Any
    // prefix of it is therefore the field's most projecting stone: the level's share (stoneShare) draws the tips that
    // read from the car, and a thinning drops the units flush with the rubble first, in every row, not at random.
    const order = [...at].sort((a, b) => units[b]!.proud - units[a]!.proud || shuffle(a) - shuffle(b))
    const mesh = new InstancedMesh(geometry.near, material, at.length)
    mesh.name = `${name}-tetrapod`
    order.forEach((index, k) => {
      const unit = units[index]!
      position.set(unit.x, unit.y, unit.z)
      rotation.set(unit.qx, unit.qy, unit.qz, unit.qw)
      scale.setScalar(unit.scale)
      mesh.setMatrixAt(k, matrix.compose(position, rotation, scale))
      // The bake's tint is sRGB (as its hexes are read); the instance colour is the renderer's working (linear) space.
      mesh.setColorAt(k, tint.setRGB(unit.r, unit.g, unit.b, SRGBColorSpace))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    // Its own bounds, so the renderer's frustum test culls the cell, and nothing drawn until the cutoff has placed it: no
    // frame draws a cell's whole stone in the wrong place. The sphere is the WIDEST model's, over the instances' own
    // scales: the geometry on the mesh switches with the distance, and a tighter sphere than the model it is drawing would
    // clip a cell the near model did not (the three models are the same stone at the same radius, so this is one scale).
    mesh.computeBoundingSphere()
    const widest = Math.max(...TETRAPOD_LODS.map((lod) => geometry[lod].boundingSphere?.radius ?? 0))
    if (mesh.boundingSphere) mesh.boundingSphere.radius *= widest / Math.max(1e-6, geometry.near.boundingSphere?.radius ?? 1)
    mesh.visible = false
    mesh.count = 0
    group.add(mesh)
    // The cell's box is its own (haze.ts's boundsOf: every unit's box, in world space), the very box the haze's recorder
    // will read for it — so the cutoff and the check that guards it measure the same stone. It is the near model's box,
    // which holds the other two: the middle and far models are the same frusta with fewer sides, inside it.
    const bounds = boundsOf(mesh)
    pieces.push({ centre, bounds, mesh, total: at.length, hidden: false, level: null })
  }
  return { group, pieces }
}

/** One frame's placement of a tile's cells: the haze's cutoff (which alone shows or hides a cell), then — for a cell that
 *  is still in the air — its distance, its level of detail and its share. A hidden cell does none of that (C2fix item 3):
 *  it costs one box test, and the frame it comes back does one placement. Returns how many cells were placed, for the
 *  tests. */
export function placeStoneCells(pieces: readonly Piece[], camera: Parameters<Cutoff>[0]): { placed: number; hidden: number } {
  const view = frameView(camera)
  const geometry = tetrapodGeometries()
  let placed = 0
  let hidden = 0
  for (const piece of pieces) {
    const away = awayAt(boundsAt(piece.bounds, haze, view), piece.hidden, haze)
    piece.hidden = away
    if (away) {
      // Nothing to compute: the haze has swallowed the cell, and it draws nothing at all until it is back (the show
      // threshold is 5% nearer than the hide one, so a cell on the line cannot flicker).
      const mesh = piece.mesh
      if (mesh.visible) mesh.visible = false
      if (mesh.count !== 0) mesh.count = 0
      hidden++
      continue
    }
    const distance = Math.hypot(piece.centre.x - view.at.x, piece.centre.z - view.at.z)
    const level = stoneLevel(distance)
    // The haze is the only thing that shows or hides a cell's stone (its 80/85% cutoff, as a tile's road obeys it). Which
    // level of detail draws is a COUNT (and the model on the mesh), not a visibility: a level with nothing to draw draws
    // no instance at all, so the swap between the models never makes stone appear in clear air — the pop the haze's
    // no-pop check forbids — and the models are the same stone in the same place either way. The share slides with the
    // distance (a 40 m band, not a 64 m cell's step), and because every level draws the same instance buffer in the same
    // order, a unit joins or leaves the draw at the same place whichever level is drawing it.
    const mesh = piece.mesh
    if (piece.level !== level) {
      mesh.geometry = geometry[level]
      piece.level = level
    }
    mesh.visible = true
    mesh.count = Math.round(piece.total * stoneShare(distance))
    placed++
  }
  return { placed, hidden }
}

/** Which level of detail draws a cell `distance` metres away: the near one inside its band, then the middle, then the far. */
export function stoneLevel(distance: number): TetrapodLod {
  return distance < TETRAPOD_NEAR_LOD ? 'near' : distance < TETRAPOD_MID_LOD ? 'mid' : 'far'
}

/** One cell's instanced meshes' own buffers, freed: the geometry and the material are the page's (they outlive a drive),
 *  a cell's instance matrices and colours are its own. The children are NOT detached while the list is walked: removing
 *  from `group.children` as it is iterated skips every second mesh, so half the buffers leak — and, because the near level
 *  of detail is the first child, a React effect replay (StrictMode) finds the group already missing it and the near stone
 *  never draws again. `InstancedMesh.dispose` needs no unparenting: it frees the buffers the renderer uploaded. */
export function disposeStones(group: Group): void {
  for (const child of group.children) (child as InstancedMesh).dispose()
}

/** Frees what a renderer made of the shared models and the stone's material when a world closes (Area.tsx): three hangs a
 *  'dispose' listener on each part it uploads, so parts that live for the page would keep every closed world's renderer,
 *  and its WebGL context, alive (leak.spec). The arrays stay: the next world's renderer uploads them again. */
export function releaseStoneModels(): void {
  if (geometries) for (const geometry of Object.values(geometries)) geometry.dispose()
  stone?.dispose()
}

/** One tile's tetrapods: its cells as instanced pairs, switched by distance each frame. */
export function Tetrapods({ units, name }: { units: readonly Tetrapod[]; name: string }) {
  const built = useMemo(() => buildStoneCells(units, name), [units, name])

  // One model a distance — the near one within TETRAPOD_NEAR_LOD, the middle within TETRAPOD_MID_LOD, the far one beyond,
  // each thinned by stoneShare — and nothing at all where the haze has swallowed the cell, the same 80/85% cutoff a tile's
  // road detail obeys (haze.ts), run in the frame's one cutoff pass so the stone is hidden by the haze in the same frame as
  // the road beside it.
  useCutoff((camera) => {
    placeStoneCells(built.pieces, camera)
  })

  useEffect(() => {
    const { group } = built
    return () => disposeStones(group)
  }, [built])

  return <primitive object={built.group} />
}
