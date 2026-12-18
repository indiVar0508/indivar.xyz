// The composition pass (M3 S2): with `?qa&classes` the drive draws its opening view in flat, opaque colours, one per class
// of thing that can cover the frame — the water, the white water on it, the revetment, the tetrapods, the promenade and its
// sitting wall, the sky, and everything else — so what the opening view is made of can be counted rather than argued
// about. Then `window.garageClasses.measure()` reads the frame back and reports each class's share of it.
//
// What the pass keeps and what it drops:
// - Every mesh stays, so everything hides what it hides: these are the real occluders in the real places.
// - No fog, no tone mapping and no lighting, so a class is one exact colour wherever it is drawn (the world's fog is
//   unset each frame, and every material is swapped for an unlit one).
// - The water is not swapped but switched into its own class mode (src/world/runek/foam.ts): the sea's shader draws water
//   and foam in the palette's two exact colours from the same field the shipped frame shows, so the foam is measured, not
//   guessed at. The waves are frozen by that mode: the class is a class, wherever the swell is.
// - Points and lines (the night's stars) are not meshes and cannot be an occluder, so they are hidden.
//
// The measurement draws the scene into its own NON-MULTISAMPLED render target before it reads the pixels back. The
// screen's canvas is antialiased, and a pixel on the edge of two classes is a blend of their colours — a 50/50 promenade
// red and revetment green pixel is (128, 128, 0), which is exactly foam yellow. A blended edge is not evidence of foam,
// so only pixels whose colour is exactly a class's are counted; everything else is reported as `unclassified`.
//
// The pass restores what it changed when it unmounts: every mesh's material and visibility, the scene's background and
// fog, the renderer's tone mapping, and it disposes its own flat materials.

import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  Color,
  MeshBasicMaterial,
  NoToneMapping,
  ShaderMaterial,
  WebGLRenderTarget,
  type InstancedBufferAttribute,
  type InstancedMesh,
  type Material,
  type Mesh,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three'
import { QA } from '../qa'
import { FOAM_CLASS_MODE } from './runek/foam'

/** The classes of the opening view: what can cover a pixel of it. */
export type FrameClass = 'water' | 'foam' | 'revetment' | 'tetrapod' | 'promenade' | 'sky' | 'other'
export const FRAME_CLASSES: readonly FrameClass[] = ['water', 'foam', 'revetment', 'tetrapod', 'promenade', 'sky', 'other']

/** A pixel that is not exactly one class's colour: an antialiased edge, or something the palette does not name. */
export type CompositionClass = FrameClass | 'unclassified'
export const COMPOSITION_CLASSES: readonly CompositionClass[] = [...FRAME_CLASSES, 'unclassified']
export const UNCLASSIFIED = 'unclassified' as const

/** Each class's flat colour, as sRGB bytes. Every channel is 0 or 255, so the colour survives any colour-space round
 *  trip exactly and a pixel can be matched to its class without a threshold. */
export const CLASS_COLOURS: Record<FrameClass, [number, number, number]> = {
  water: [0, 0, 255],
  foam: [255, 255, 0],
  revetment: [0, 255, 0],
  tetrapod: [255, 0, 255],
  promenade: [255, 0, 0],
  sky: [0, 255, 255],
  other: [0, 0, 0],
}

/** The class a material is drawn as: the sea's own shaders, the sky's, and the baked tiles' material names. */
export function classOf(material: Material): FrameClass {
  const uniforms = (material as ShaderMaterial).uniforms as Record<string, unknown> | undefined
  // The Ocean's patch and its far plane: one shader, its own uniforms (src/world/runek/Ocean.tsx).
  if (uniforms && 'uColorDeep' in uniforms) return 'water'
  // three's Sky (src/world/runek/Sky.tsx): the dome behind everything.
  if (uniforms && 'sunPosition' in uniforms) return 'sky'
  // The sea face's own meshes (tools/world/seaface.ts, names from src/world/manifest.ts), and its tetrapods
  // (src/world/Tetrapods.tsx).
  if (material.name === 'revetment') return 'revetment'
  if (material.name === 'tetrapod') return 'tetrapod'
  if (material.name === 'promenade' || material.name === 'wall') return 'promenade'
  return 'other'
}

/** Whether the page asked for the composition pass (`?qa&classes`). */
export function classesAsked(): boolean {
  return QA && typeof location !== 'undefined' && new URLSearchParams(location.search).has('classes')
}

/** The flat materials the pass draws with: one a class, each in that class's exact colour. The water and its foam are the
 *  one exception: the sea's own shader draws them, in its class mode (src/world/runek/foam.ts). */
export type Flat = { materials: Record<FrameClass, MeshBasicMaterial>; background: Color }

export function flatMaterials(): Flat {
  const of = (colour: [number, number, number]) => new MeshBasicMaterial({ color: new Color().setRGB(colour[0] / 255, colour[1] / 255, colour[2] / 255), fog: false, toneMapped: false })
  const materials = Object.fromEntries(FRAME_CLASSES.map((name) => [name, of(CLASS_COLOURS[name])])) as unknown as Record<FrameClass, MeshBasicMaterial>
  return { materials, background: new Color().setRGB(...(CLASS_COLOURS.sky.map((v) => v / 255) as [number, number, number])) }
}

/** The class a pixel's colour is, exactly: a blend of two class colours is not either of them and comes back null. */
export function exactClass(r: number, g: number, b: number): FrameClass | null {
  for (const name of FRAME_CLASSES) {
    const [cr, cg, cb] = CLASS_COLOURS[name]
    if (r === cr && g === cg && b === cb) return name
  }
  return null
}

/** The classes of a drawn frame's pixels (RGBA bytes), counted exactly; anything else is `unclassified`. */
export function countClasses(pixels: Uint8Array): Record<CompositionClass, number> {
  const counts = Object.fromEntries(COMPOSITION_CLASSES.map((name) => [name, 0])) as Record<CompositionClass, number>
  for (let i = 0; i < pixels.length; i += 4) counts[exactClass(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) ?? UNCLASSIFIED]++
  return counts
}

/** The same counts, cell by cell of a rows × cols grid, rows from the top of the picture down (the pixels come bottom up).
 *  Each cell's shares are of that cell's OWN pixel count, so cells of unequal size (a portrait's rows) are comparable. */
function cellsOf(pixels: Uint8Array, width: number, height: number, { rows, cols }: { rows: number; cols: number }): { rows: number; cols: number; shares: Record<CompositionClass, number>[] } {
  const counts = COMPOSITION_CLASSES.map(() => new Float64Array(rows * cols))
  const totals = new Float64Array(rows * cols)
  for (let y = 0; y < height; y++) {
    const row = rows - 1 - Math.min(rows - 1, Math.floor((y * rows) / height))
    for (let x = 0; x < width; x++) {
      const column = Math.min(cols - 1, Math.floor((x * cols) / width))
      const i = (y * width + x) * 4
      const cell = row * cols + column
      const clazz = exactClass(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) ?? UNCLASSIFIED
      counts[COMPOSITION_CLASSES.indexOf(clazz)]![cell]!++
      totals[cell]!++
    }
  }
  return {
    rows,
    cols,
    shares: Array.from({ length: rows * cols }, (_, k) =>
      Object.fromEntries(COMPOSITION_CLASSES.map((name, c) => [name, totals[k] ? (counts[c]![k] ?? 0) / totals[k]! : 0])) as Record<CompositionClass, number>,
    ),
  }
}

/** What the pass reports of the frame it drew. */
export type FrameComposition = {
  /** The drawing buffer the shares were counted on (pixels, and the device pixel ratio they were drawn at). */
  width: number
  height: number
  dpr: number
  /** Every pixel counted. */
  pixels: number
  /** Each class's share of the frame, 0 to 1, and its pixels. */
  shares: Record<CompositionClass, number>
  counts: Record<CompositionClass, number>
  /** Meshes the pass drew flat. */
  meshes: number
  /** Each class's share of each cell of a rows × cols grid over the frame, row by row from the top: where in the frame
   *  a class is, not only how much of it there is. */
  cells: { rows: number; cols: number; shares: Record<CompositionClass, number>[] }
}

/** What the pass changed in the scene, so it can put it back. */
export type SceneSave = {
  background: Scene['background']
  fog: Scene['fog']
  toneMapping: WebGLRenderer['toneMapping']
  /** The class mode of every water shader the pass switched on, by the uniform record it lives in: the patch and the far
   *  plane are two meshes over ONE record (runek/Ocean.tsx), so it is saved once and put back once, not twice — a second
   *  save would read the 1 the first write put there and restore the sea to class mode for good. */
  classModes: Map<Record<string, { value: number }>, number>
}
/** An object's own material and visibility, saved when the pass swapped it; and, for the two the pass only nudges, what it
 *  nudged: the water's class-mode uniform, and an instanced mesh's own colours (which would tint a class's exact colour). */
export type Swap = { material: Material | null; visible: boolean; instanceColor?: InstancedBufferAttribute }

/**
 * Swaps every mesh's material for its class's flat one, before each frame draws, and leaves the world's fog off and tone
 * mapping unset. New meshes (a tile that streams in) are swapped as they arrive.
 */
export function applyFlat(scene: Scene, gl: Pick<WebGLRenderer, 'toneMapping'>, flat: Flat, swaps: Map<Object3D, Swap>, save: { current: SceneSave | null }): void {
  if (!save.current) save.current = { background: scene.background, fog: scene.fog, toneMapping: gl.toneMapping, classModes: new Map() }
  const saved = save.current
  scene.fog = null
  gl.toneMapping = NoToneMapping
  if (scene.background !== flat.background) scene.background = flat.background
  scene.traverse((object) => {
    if (swaps.has(object)) return
    const mesh = object as Mesh
    // Anything that isn't drawn as a mesh — the night's stars are Points — is no occluder and would only add noise.
    if (!mesh.isMesh) {
      if ((object as unknown as { isPoints?: boolean }).isPoints || (object as unknown as { isLine?: boolean }).isLine) {
        swaps.set(object, { material: null, visible: object.visible })
        object.visible = false
      }
      return
    }
    const material = mesh.material as Material
    const clazz = classOf(material)
    const swap: Swap = { material, visible: object.visible }
    swaps.set(object, swap)
    // The sky's dome is left alone and hidden: its component writes the preset into the mesh's own material every time the
    // sun moves (runek/skyMesh.ts), which a flat material would not survive. Behind everything else, the frame's
    // background draws the same class of sky in the same place.
    if (clazz === 'sky') {
      object.visible = false
      return
    }
    // The water is the sea's own shader in its class mode: water and foam from the same field the shipped frame draws.
    if (clazz === 'water') {
      const uniforms = (material as ShaderMaterial).uniforms as Record<string, { value: number }> | undefined
      const mode = uniforms?.[FOAM_CLASS_MODE]
      if (mode && uniforms) {
        // One save per uniform record, not per mesh: the patch and the far plane share it.
        if (!saved.classModes.has(uniforms)) saved.classModes.set(uniforms, mode.value)
        mode.value = 1
      }
      return
    }
    // A stone's own tint would multiply its class's exact colour: it is put aside for the measure. Only the tetrapods
    // need it (their class is not black); an `other`-classed instance mesh keeps its colours, which a black material
    // multiplies to black anyway — and the traffic, which writes its instance colours every frame, never sees them gone.
    const instanced = object as InstancedMesh
    if (clazz === 'tetrapod' && instanced.isInstancedMesh && instanced.instanceColor) {
      swap.instanceColor = instanced.instanceColor
      instanced.instanceColor = null
    }
    mesh.material = flat.materials[clazz]
  })
}

/** Puts back every material, visibility, the background, the fog and the tone mapping, and disposes the flat materials. */
export function restoreFlat(scene: Scene, gl: Pick<WebGLRenderer, 'toneMapping'>, flat: Flat, swaps: Map<Object3D, Swap>, save: { current: SceneSave | null }): void {
  for (const [object, swap] of swaps) {
    if (swap.material) (object as Mesh).material = swap.material
    if (swap.instanceColor) (object as InstancedMesh).instanceColor = swap.instanceColor
    object.visible = swap.visible
  }
  swaps.clear()
  if (save.current) {
    scene.background = save.current.background
    scene.fog = save.current.fog
    gl.toneMapping = save.current.toneMapping
    // Once per uniform record, however many water meshes read it.
    for (const [uniforms, mode] of save.current.classModes) uniforms[FOAM_CLASS_MODE]!.value = mode
    save.current = null
  }
  for (const material of Object.values(flat.materials)) material.dispose()
}

/** The composition pass: swaps the scene flat each frame, and measures it from its own non-antialiased target. */
export function Classes() {
  const gl = useThree((state) => state.gl)
  const scene = useThree((state) => state.scene)
  const camera = useThree((state) => state.camera)
  const flat = useMemo(flatMaterials, [])
  const swapped = useRef(new Map<Object3D, Swap>())
  const saved = useRef<SceneSave | null>(null)

  useFrame(() => applyFlat(scene, gl, flat, swapped.current, saved))

  useEffect(() => {
    if (!QA) return
    const measure = (grid = { rows: 3, cols: 3 }): FrameComposition => {
      applyFlat(scene, gl, flat, swapped.current, saved)
      const width = gl.domElement.width
      const height = gl.domElement.height
      const pixels = new Uint8Array(width * height * 4)
      // A render target of its own, with no multisampling: an antialiased edge would blend two classes' colours into a
      // third class's exact colour (red + green = the foam's yellow), so the count is of exact pixels in a frame that has
      // no antialiased edges at all.
      const target = new WebGLRenderTarget(width, height, { depthBuffer: true, stencilBuffer: false, samples: 0 })
      const previous = gl.getRenderTarget()
      gl.setRenderTarget(target)
      gl.render(scene, camera)
      gl.readRenderTargetPixels(target, 0, 0, width, height, pixels)
      gl.setRenderTarget(previous)
      target.dispose()
      const counts = countClasses(pixels)
      const total = width * height
      const shares = Object.fromEntries(COMPOSITION_CLASSES.map((name) => [name, total ? counts[name] / total : 0])) as Record<CompositionClass, number>
      return { width, height, dpr: gl.getPixelRatio(), pixels: total, shares, counts, meshes: swapped.current.size, cells: cellsOf(pixels, width, height, grid) }
    }
    Object.assign(window, { garageClasses: { measure, classes: COMPOSITION_CLASSES, colours: CLASS_COLOURS } })
    return () => {
      delete (window as { garageClasses?: unknown }).garageClasses
      restoreFlat(scene, gl, flat, swapped.current, saved)
    }
  }, [gl, scene, camera, flat])

  return null
}
