// Dev-only lab: the real figure, clip and material code in a plain three scene (neutral light, ground, fixed camera).
// URL params: variant=man|sari|salwar|jogger|child|elder|all, clip=<name>|all, frame=<n>, lod=near|far, view=front|side|back|three|top,
// w,h = canvas size, zoom = distance scale, rest=1 (draw the rest pose: clip idx -1 not available, uses frame 0 of 'idle').
import { AmbientLight, Color, DirectionalLight, DynamicDrawUsage, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, PerspectiveCamera, PlaneGeometry, Quaternion, Scene, Vector3, WebGLRenderer } from 'three'
import { InstancedBufferAttribute, BufferGeometry } from 'three'
import { readClips } from '../src/world/runek/people/clips'
import { buildFigure, VARIANTS, type Lod, type Variant } from '../src/world/runek/people/figure'
import { crowdMaterial } from '../src/world/runek/people/crowd'

const q = new URLSearchParams(location.search)
const W = Number(q.get('w') ?? 1200), H = Number(q.get('h') ?? 800)
const buffer = await (await fetch('/world/people-clips.bin')).arrayBuffer()
const set = readClips(buffer)
const variants: Variant[] = q.get('variant') && q.get('variant') !== 'all' ? [q.get('variant') as Variant] : [...VARIANTS]
const clips = q.get('clip') && q.get('clip') !== 'all' ? [q.get('clip')!] : set.clips.map((c) => c.name)
const frame = Number(q.get('frame') ?? 0)
const lod = (q.get('lod') ?? 'near') as Lod
const view = q.get('view') ?? 'front'

const renderer = new WebGLRenderer({ antialias: true })
renderer.setSize(W, H)
document.body.appendChild(renderer.domElement)
const scene = new Scene()
scene.background = new Color(0xb9c4cc)
scene.add(new AmbientLight(0xffffff, 1.1))
const sun = new DirectionalLight(0xfff0d8, 2.2)
sun.position.set(3, 6, 4)
scene.add(sun)
const ground = new Mesh(new PlaneGeometry(60, 60), new MeshLambertMaterial({ color: 0x9a8f84 }))
ground.rotation.x = -Math.PI / 2
scene.add(ground)

const { material, uniforms } = crowdMaterial(set)
// A fixed clip frame: time = frame / 30 with rate 1 and phase 0.
uniforms.uClock.value = frame / 30
const cols = Math.min(clips.length, Number(q.get('cols') ?? 12)), rows = variants.length * Math.ceil(clips.length / cols), perVariant = Math.ceil(clips.length / cols)
const spacing = 1.5
const cell = (v: number, c: number) => new Vector3(((c % cols) - (cols - 1) / 2) * spacing, (rows - 1 - (v * perVariant + Math.floor(c / cols))) * 2.05, 0)
variants.forEach((variant, vi) => {
  const base = buildFigure(set, variant, lod, 17).geometry
  const geometry = new BufferGeometry()
  for (const n of ['position', 'normal', 'aSkinIndex', 'aSkinWeight', 'aRegion']) geometry.setAttribute(n, base.getAttribute(n))
  geometry.setIndex(base.getIndex())
  const palette: [string, number, number[]][] = [['aSkin', 3, [0.62, 0.42, 0.3]], ['aTop', 3, [0.8, 0.3, 0.25]], ['aBottom', 3, [0.2, 0.25, 0.4]], ['aDrape', 3, [0.8, 0.6, 0.2]]]
  for (const [name, size, rgb] of palette) {
    const a = new InstancedBufferAttribute(new Float32Array(clips.length * size), size)
    for (let i = 0; i < clips.length; i++) a.setXYZ(i, rgb[0]!, rgb[1]!, rgb[2]!)
    geometry.setAttribute(name, a)
  }
  const clipAttr = new InstancedBufferAttribute(new Float32Array(clips.length * 4), 4)
  const mesh = new InstancedMesh(geometry, material, clips.length)
  mesh.frustumCulled = false
  const m = new Matrix4()
  const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Number(q.get('yaw') ?? 0) + (view === 'back' ? Math.PI : 0) + (view === 'side' ? Math.PI / 2 : 0))
  clips.forEach((name, ci) => {
    const idx = set.clips.findIndex((c) => c.name === name)
    clipAttr.setXYZW(ci, idx, 0, 1, variant === 'elder' ? 0.27 : 0)
    m.compose(cell(vi, ci), yaw, new Vector3(1, 1, 1))
    mesh.setMatrixAt(ci, m)
  })
  geometry.setAttribute('aClip', clipAttr)
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  scene.add(mesh)
})

const camera = new PerspectiveCamera(30, W / H, 0.1, 200)
const zoom = Number(q.get('zoom') ?? 1)
const span = Math.max(cols * spacing, rows * 2.05 * W / H)
const dist = (span / 2 / Math.tan((camera.fov * Math.PI) / 360) / (W / H > 1 ? W / H : 1) * 1.1 + 2) * zoom
const target = new Vector3(0, rows === 1 ? 0.9 : ((rows - 1) * 2.05) / 2 + 0.9, 0)
const dir: Record<string, [number, number, number]> = { front: [0, 0.15, 1], back: [0, 0.15, 1], side: [0, 0.15, 1], three: [0.7, 0.3, 0.7], top: [0, 1, 0.2] }
const d = dir[view] ?? dir.front!
camera.position.copy(target).addScaledVector(new Vector3(...d).normalize(), dist)
camera.lookAt(target)
renderer.render(scene, camera)
;(window as unknown as { labReady: boolean }).labReady = true
