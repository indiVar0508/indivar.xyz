// The tetrapods, drawn: a tile's stone as instanced meshes, one per level of detail (src/world/tetrapod.ts) and one per
// 64 m cell of the tile, so a 256 m tile does not draw 256 m of the near model and a cell off the side of the screen is
// culled by its own bounds. The near model (112 triangles) is drawn within TETRAPOD_NEAR_LOD metres of the camera and the
// far one (28) beyond, thinner as it goes; both are hidden once the haze has swallowed the cell, so a tile at the end of
// the bay costs nothing.
//
// No collision: the sitting wall behind them is the barrier (tools/world/seaface.ts), as the spec has it.
//
// The material is a plain instanced MeshLambertMaterial with an instance colour and a white vertex colour: the same program
// as the traffic's own instanced Lambert body (src/world/traffic/Traffic.tsx), so the stone adds no shader program to the
// world. Its tints are the bake's (tetrapodTint), one per unit.
import { useEffect, useMemo } from 'react'
import { BufferGeometry, Color, Float32BufferAttribute, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, SRGBColorSpace, Uint32BufferAttribute, Vector3 } from 'three'
import { useCutoff } from './Cutoffs'
import { awayAt, boundsAt, boundsOf, frameView, haze, type Bounds } from './haze'
import { TETRAPOD_HALF_LOD, TETRAPOD_NEAR_LOD, TETRAPOD_THIN_LOD, tetrapodMesh, type Tetrapod } from './tetrapod'

/** The cell a tile's stone is chunked into (m): one instanced mesh a level of detail a cell, frustum-culled by its box. */
export const TETRAPOD_CELL = 64
/** The share of a cell's units the near level draws. The field overlaps more than three times over (9 units a metre of a
 *  12 m band, each 2 m across), so one unit in five is under other stone: four fifths of it reads as all of it, and the
 *  near level is the near field's whole triangle cost. */
export const TETRAPOD_NEAR_SHARE = 0.8

let geometries: { near: BufferGeometry; far: BufferGeometry } | null = null
let stone: MeshLambertMaterial | null = null

/** The two models, made once for the page: a unit's mesh never changes, only where it is drawn. */
function tetrapodGeometries(): { near: BufferGeometry; far: BufferGeometry } {
  if (!geometries) {
    const build = (lod: 'near' | 'far'): BufferGeometry => {
      const { positions, normals, indices } = tetrapodMesh(lod)
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
      geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
      // White, so the instance colour is the unit's tint: three needs a vertex colour for the program it shares with the
      // traffic (which sets vertexColors for its own bodies).
      geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array((positions.length / 3) * 3).fill(1), 3))
      geometry.setIndex(new Uint32BufferAttribute(indices, 1))
      return geometry
    }
    geometries = { near: build('near'), far: build('far') }
  }
  return geometries
}

/** The stone's one material: named for the composition pass (which counts its pixels), and the traffic's program. */
function tetrapodMaterial(): MeshLambertMaterial {
  stone ??= new MeshLambertMaterial({ name: 'tetrapod', vertexColors: true })
  return stone
}

/** A stable pseudo-random ordering key for a unit's index: the cell's draw order is its units sorted by this, and any
 *  prefix of that order is an even scatter of the cell. */
const shuffle = (index: number): number => Math.imul(index ^ 0x9e3779b9, 2654435761) >>> 0

type Piece = {
  /** How far the camera is from the cell's middle, for the model choice. */
  centre: Vector3
  /** The cell's own box, for the haze's cutoff (haze.ts) — the same rule a tile's road detail obeys. */
  bounds: Bounds
  near: InstancedMesh
  far: InstancedMesh
  /** The near level's count: four fifths of the cell's units (the buffer is shuffled once, so any prefix of it is an even
   *  scatter of the cell, and the field overlaps more than three times over — the fifth is under other stone). */
  nearCount: number
  /** How many units the far level draws at each distance band — all of them, half, or three in ten. */
  full: number
  half: number
  thin: number
  /** What the cutoff last decided: the haze's hysteresis needs it (a hidden cell shows at 80%, hides at 85%). */
  hidden: boolean
}

/** One tile's tetrapods: its cells as instanced pairs, switched by distance each frame. */
export function Tetrapods({ units, name }: { units: readonly Tetrapod[]; name: string }) {
  const built = useMemo(() => {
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
      // The cell's units in a fixed shuffled order: any prefix of it is an even scatter of the cell, so the far level can
      // draw half or three tenths of them (past TETRAPOD_HALF_LOD and TETRAPOD_THIN_LOD) with one `count`, no matrix moved.
      const order = [...at].sort((a, b) => shuffle(a) - shuffle(b))
      const meshes = (['near', 'far'] as const).map((lod) => {
        const mesh = new InstancedMesh(geometry[lod], material, at.length)
        mesh.name = `${name}-tetrapod-${lod}`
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
        // Its own bounds, so the renderer's frustum test culls the cell (InstancedMesh computes them from the instances),
        // and nothing drawn until the cutoff has placed it: no frame draws a cell's whole stone in the wrong place.
        mesh.computeBoundingSphere()
        mesh.visible = false
        mesh.count = 0
        group.add(mesh)
        return mesh
      })
      // The cell's box is the near mesh's own (haze.ts's boundsOf: every unit's padded box, in world space), the very box
      // the haze's recorder will read for it — so the cutoff and the check that guards it measure the same stone.
      const bounds = boundsOf(meshes[0]!)
      pieces.push({
        centre,
        bounds,
        near: meshes[0]!,
        far: meshes[1]!,
        nearCount: Math.ceil(at.length * TETRAPOD_NEAR_SHARE),
        full: at.length,
        half: Math.ceil(at.length / 2),
        thin: Math.ceil(at.length * 0.3),
        hidden: false,
      })
    }
    return { group, pieces }
  }, [units])

  // One model a distance: the near one within TETRAPOD_NEAR_LOD, the far one beyond, and nothing at all where the haze has
  // swallowed the cell — the same 80/85% cutoff a tile's road detail obeys (haze.ts), run in the frame's one cutoff pass so
  // the stone is hidden by the haze in the same frame as the road beside it.
  useCutoff((camera) => {
    const view = frameView(camera)
    for (const piece of built.pieces) {
      const away = awayAt(boundsAt(piece.bounds, haze, view), piece.hidden, haze)
      piece.hidden = away
      const distance = Math.hypot(piece.centre.x - view.at.x, piece.centre.z - view.at.z)
      const close = distance < TETRAPOD_NEAR_LOD
      // The haze is the only thing that shows or hides a cell's stone (its 80/85% cutoff, as a tile's road obeys it). Which
      // level of detail draws is a COUNT, not a visibility: a level with nothing to draw draws no instance at all, so the
      // swap between the two meshes never makes stone appear in clear air — the pop the haze's no-pop check forbids — and
      // the two representations are the same stone in the same place either way.
      piece.near.visible = !away
      piece.far.visible = !away
      piece.near.count = close ? piece.nearCount : 0
      piece.far.count = close ? 0 : distance < TETRAPOD_HALF_LOD ? piece.full : distance < TETRAPOD_THIN_LOD ? piece.half : piece.thin
    }
  })

  useEffect(() => {
    const { group } = built
    return () => {
      // The geometry and the material are the page's (they outlive a drive); a cell's instance buffers are its own.
      for (const child of group.children) {
        const mesh = child as InstancedMesh
        mesh.removeFromParent()
        mesh.dispose()
      }
    }
  }, [built])

  return <primitive object={built.group} />
}
