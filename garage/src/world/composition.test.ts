// S2's composition pass (src/world/composition.tsx): a class per exact pixel, a blend of two classes is not a third, and
// what the pass changes in the scene is put back when it unmounts.
import { describe, expect, it, vi } from 'vitest'
import { ACESFilmicToneMapping, BufferGeometry, Color, Fog, InstancedBufferAttribute, InstancedMesh, Mesh, MeshBasicMaterial, NoToneMapping, Points, PointsMaterial, Scene, ShaderMaterial } from 'three'
import { applyFlat, CLASS_COLOURS, classOf, COMPOSITION_CLASSES, countClasses, exactClass, flatMaterials, FRAME_CLASSES, restoreFlat, type SceneSave } from './composition'
import { FOAM_CLASS_MODE, FOAM_GLSL } from './runek/foam'

describe('the composition pass', () => {
  it('has a flat colour a class, every channel fully on or off', () => {
    for (const name of FRAME_CLASSES) {
      const colour = CLASS_COLOURS[name]
      expect(colour, name).toHaveLength(3)
      for (const channel of colour) expect([0, 255]).toContain(channel)
    }
    // No two classes share a colour, so a pixel names one class.
    expect(new Set(FRAME_CLASSES.map((name) => CLASS_COLOURS[name].join(','))).size).toBe(FRAME_CLASSES.length)
  })

  it('reads an exact pixel as its own class, and a blended edge as unclassified', () => {
    FRAME_CLASSES.forEach((name) => {
      const [r, g, b] = CLASS_COLOURS[name]
      expect(exactClass(r, g, b)).toBe(name)
    })
    // The counterexample that made this exact: 50% promenade red and 50% revetment green is (128, 128, 0), which is
    // exactly the foam's yellow. An antialiased edge must not be counted as foam.
    const [pr, pg, pb] = CLASS_COLOURS.promenade
    const [rr, rg, rb] = CLASS_COLOURS.revetment
    expect(exactClass(0.5 * pr + 0.5 * rr, 0.5 * pg + 0.5 * rg, 0.5 * pb + 0.5 * rb)).toBeNull()
    // A 90/10 blend of water and sky is still not exactly either class.
    const [wr, wg, wb] = CLASS_COLOURS.water
    const [sr, sg, sb] = CLASS_COLOURS.sky
    expect(exactClass(0.9 * wr + 0.1 * sr, 0.9 * wg + 0.1 * sg, 0.9 * wb + 0.1 * sb)).toBeNull()
  })

  it('counts a frame class by class and everything else as unclassified', () => {
    // Two exact water pixels, one exact promenade, and the ambiguous red/green edge.
    const pixels = new Uint8Array([0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 255, 128, 128, 0, 255])
    const counts = countClasses(pixels)
    expect(counts.water).toBe(2)
    expect(counts.promenade).toBe(1)
    expect(counts.foam).toBe(0)
    expect(counts.unclassified).toBe(1)
    expect(Object.values(counts).reduce((sum, n) => sum + n, 0)).toBe(4)
    expect(COMPOSITION_CLASSES).toContain('unclassified')
  })

  it('knows the sea, the sky and the sea face by what draws them', () => {
    const material = (name: string) => new MeshBasicMaterial({ name })
    expect(classOf(material('promenade'))).toBe('promenade')
    // The sitting wall is drawn with the promenade: they are one class of the composition.
    expect(classOf(material('wall'))).toBe('promenade')
    expect(classOf(material('revetment'))).toBe('revetment')
    // The tetrapods are their own class: they cover the revetment and the water from the car (src/world/Tetrapods.tsx).
    expect(classOf(material('tetrapod'))).toBe('tetrapod')
    for (const other of ['road', 'marking', 'pavement', 'building', 'roof', 'seawall', 'barrier', '']) expect(classOf(material(other))).toBe('other')
    // The Ocean's shader (its own uniforms) is the water, three's Sky the sky.
    expect(classOf(new ShaderMaterial({ uniforms: { uColorDeep: { value: 0 } } }))).toBe('water')
    expect(classOf(new ShaderMaterial({ uniforms: { sunPosition: { value: 0 } } }))).toBe('sky')
    expect(classOf(new ShaderMaterial({ uniforms: {} }))).toBe('other')
  })

  it('counts the water and its foam from the sea shader itself, never from a stand-in', () => {
    // The water keeps its own material and is switched into the class mode the foam is drawn from (runek/foam.ts), so the
    // foam's pixels are the shipped frame's own foam. The shore the foam breaks on is a polyline of the area's bake.
    expect(FOAM_GLSL).toContain('foamAt')
    // The coast's distance is a baked field's one fetch now, not a per-fragment walk of the line (shoreField.ts).
    expect(FOAM_GLSL).toContain('shoreDistance')
    expect(FOAM_GLSL).not.toContain('uShore[')
    const water = new ShaderMaterial({ uniforms: { uColorDeep: { value: 0 }, [FOAM_CLASS_MODE]: { value: 0 } } })
    const scene = new Scene()
    const mesh = new Mesh(new BufferGeometry(), water)
    scene.add(mesh)
    const gl = { toneMapping: ACESFilmicToneMapping }
    const flat = flatMaterials()
    const swaps = new Map()
    const saved: { current: SceneSave | null } = { current: null }
    applyFlat(scene, gl, flat, swaps, saved)
    expect(mesh.material).toBe(water)
    expect((water.uniforms as Record<string, { value: number }>)[FOAM_CLASS_MODE]!.value).toBe(1)
    restoreFlat(scene, gl, flat, swaps, saved)
    expect((water.uniforms as Record<string, { value: number }>)[FOAM_CLASS_MODE]!.value).toBe(0)
  })

  it('saves the water’s class mode once per uniform record, not once per mesh over it', () => {
    // The sea's patch and its far plane are two meshes over ONE uniforms record (runek/Ocean.tsx): saving the mode per
    // mesh read the 1 the first write had just put there, and restore put the sea back in class mode for good.
    const uniforms: Record<string, { value: number }> = { uColorDeep: { value: 0 }, [FOAM_CLASS_MODE]: { value: 0 } }
    const scene = new Scene()
    const materials = [new ShaderMaterial({ uniforms }), new ShaderMaterial({ uniforms })]
    for (const material of materials) scene.add(new Mesh(new BufferGeometry(), material))
    const gl = { toneMapping: ACESFilmicToneMapping }
    const flat = flatMaterials()
    const swaps = new Map()
    const saved: { current: SceneSave | null } = { current: null }
    applyFlat(scene, gl, flat, swaps, saved)
    expect(uniforms[FOAM_CLASS_MODE]!.value).toBe(1)
    restoreFlat(scene, gl, flat, swaps, saved)
    expect(uniforms[FOAM_CLASS_MODE]!.value).toBe(0)
  })

  it('puts aside a stone’s own tint, so its class is one exact colour', () => {
    const scene = new Scene()
    const material = new MeshBasicMaterial({ name: 'tetrapod' })
    const mesh = new InstancedMesh(new BufferGeometry(), material, 2)
    const colour = new InstancedBufferAttribute(new Float32Array(6).fill(0.5), 3)
    mesh.instanceColor = colour
    scene.add(mesh)
    const gl = { toneMapping: ACESFilmicToneMapping }
    const flat = flatMaterials()
    const swaps = new Map()
    const saved: { current: SceneSave | null } = { current: null }
    applyFlat(scene, gl, flat, swaps, saved)
    expect(mesh.instanceColor).toBeNull()
    expect(mesh.material).toBe(flat.materials.tetrapod)
    restoreFlat(scene, gl, flat, swaps, saved)
    expect(mesh.instanceColor).toBe(colour)
    expect(mesh.material).toBe(material)
  })

  it('puts the scene back as it found it, and disposes its own materials', () => {
    const scene = new Scene()
    const background = new Color('#123456')
    const fog = new Fog('#654321', 10, 20)
    scene.background = background
    scene.fog = fog
    const material = new MeshBasicMaterial({ name: 'promenade' })
    const mesh = new Mesh(new BufferGeometry(), material)
    scene.add(mesh)
    const stars = new Points(new BufferGeometry(), new PointsMaterial())
    scene.add(stars)
    const gl = { toneMapping: ACESFilmicToneMapping }
    const flat = flatMaterials()
    const spies = Object.values(flat.materials).map((material) => vi.spyOn(material, 'dispose'))
    const swaps = new Map()
    const saved: { current: SceneSave | null } = { current: null }

    applyFlat(scene, gl, flat, swaps, saved)
    expect(scene.fog).toBeNull()
    expect(scene.background).toBe(flat.background)
    expect(gl.toneMapping).toBe(NoToneMapping)
    expect(mesh.material).toBe(flat.materials.promenade)
    expect(stars.visible).toBe(false)

    restoreFlat(scene, gl, flat, swaps, saved)
    expect(scene.fog).toBe(fog)
    expect(scene.background).toBe(background)
    expect(gl.toneMapping).toBe(ACESFilmicToneMapping)
    expect(mesh.material).toBe(material)
    expect(stars.visible).toBe(true)
    expect(swaps.size).toBe(0)
    expect(saved.current).toBeNull()
    for (const spy of spies) expect(spy).toHaveBeenCalledOnce()
  })
})
