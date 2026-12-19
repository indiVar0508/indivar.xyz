// Dev-only lab: sitters on a model of the sea wall (0.6 m cap, 0.6 m above the promenade, promenade at y=0.15), placed the way
// crowd.ts places them: the bake's seat (sitterLateral) and sitterOrigin. URL: variant, clip=sit|sit_talking, facing=sea|land,
// height, view=side|three|front, w, h. Seaward is +Z here; the kerb is z=0.
import { AmbientLight, BoxGeometry, Color, DirectionalLight, DynamicDrawUsage, InstancedBufferAttribute, BufferGeometry, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, PerspectiveCamera, PlaneGeometry, Quaternion, Scene, Vector3, WebGLRenderer } from 'three'
import { readClips } from '../src/world/runek/people/clips'
import { buildFigure, VARIANTS, type Variant } from '../src/world/runek/people/figure'
import { crowdMaterial, seatPelvis, sitterOrigin } from '../src/world/runek/people/crowd'
import { FIGURE_HEIGHT, SIT_REACH } from '../src/world/figureSize'
// The bake's wall (tools/world/seaface.ts, people.ts), repeated here because those modules read files in Node.
const PROMENADE_HEIGHT = 0.15, WALL_TOP = 0.75, CAP_LAND = 8 + 0.08, CAP_SEA = 8 + 0.6
const sitterLateral = (facing: 'sea' | 'land', height: number): number => {
  const reach = SIT_REACH * (height / FIGURE_HEIGHT)
  return facing === 'sea' ? CAP_SEA - reach : CAP_LAND + reach
}

const q = new URLSearchParams(location.search)
const W = Number(q.get('w') ?? 1200), H = Number(q.get('h') ?? 800)
const set = readClips(await (await fetch('/world/people-clips.bin')).arrayBuffer())
const renderer = new WebGLRenderer({ antialias: true })
renderer.setSize(W, H)
document.body.appendChild(renderer.domElement)
const scene = new Scene()
scene.background = new Color(0xb9c4cc)
scene.add(new AmbientLight(0xffffff, 1.1))
const sun = new DirectionalLight(0xfff0d8, 2.2)
sun.position.set(-4, 6, 3)
scene.add(sun)
const ground = new Mesh(new PlaneGeometry(40, 40), new MeshLambertMaterial({ color: 0x9a8f84 }))
ground.rotation.x = -Math.PI / 2
ground.position.set(0, PROMENADE_HEIGHT, 4)
scene.add(ground)
const wall = new Mesh(new BoxGeometry(40, WALL_TOP - PROMENADE_HEIGHT, CAP_SEA - CAP_LAND + 0.08), new MeshLambertMaterial({ color: 0xb09a86 }))
wall.position.set(0, (WALL_TOP + PROMENADE_HEIGHT) / 2, (CAP_SEA + CAP_LAND - 0.08) / 2 + 0.04)
scene.add(wall)
const rocks = new Mesh(new BoxGeometry(40, 0.7, 4), new MeshLambertMaterial({ color: 0x6d655e }))
rocks.position.set(0, 0.0, CAP_SEA + 2)
scene.add(rocks)

const { material, uniforms } = crowdMaterial(set)
uniforms.uClock.value = Number(q.get('t') ?? 0)
const seat = seatPelvis(set)
const specs: { variant: Variant; clip: string; facing: 'sea' | 'land'; height: number; x: number }[] = []
const clipName = q.get('clip') ?? 'sit'
const only = q.get('variant')
const variants = only ? [only as Variant] : VARIANTS
variants.forEach((variant, i) => {
  specs.push({ variant, clip: i % 2 ? 'sit_talking' : clipName, facing: (q.get('facing') as 'sea' | 'land') ?? (i % 2 ? 'land' : 'sea'), height: Number(q.get('height') ?? 1.7), x: (i - (variants.length - 1) / 2) * 1.5 })
})
for (const spec of specs) {
  const base = buildFigure(set, spec.variant, (q.get('lod') ?? 'near') as 'near' | 'far', 17).geometry
  const geometry = new BufferGeometry()
  for (const n of ['position', 'normal', 'aSkinIndex', 'aSkinWeight', 'aRegion']) geometry.setAttribute(n, base.getAttribute(n))
  geometry.setIndex(base.getIndex())
  for (const [name, rgb] of [['aSkin', [0.62, 0.42, 0.3]], ['aTop', [0.8, 0.3, 0.25]], ['aBottom', [0.2, 0.25, 0.4]], ['aDrape', [0.8, 0.6, 0.2]]] as const) {
    const a = new InstancedBufferAttribute(new Float32Array(3), 3)
    a.setXYZ(0, rgb[0], rgb[1], rgb[2])
    geometry.setAttribute(name, a)
  }
  const clip = set.clips.findIndex((c) => c.name === spec.clip)
  const clipAttr = new InstancedBufferAttribute(new Float32Array(4), 4)
  clipAttr.setXYZW(0, clip, 0, 1, spec.variant === 'elder' ? 0.27 : 0)
  geometry.setAttribute('aClip', clipAttr)
  const mesh = new InstancedMesh(geometry, material, 1)
  mesh.frustumCulled = false
  mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  // The bake's numbers: lateral from the kerb, yaw so a -Z-facing model looks at the edge it faces; seaward is +Z.
  const lateral = sitterLateral(spec.facing, spec.height)
  const yaw = spec.facing === 'sea' ? Math.PI : 0
  const length = spec.height / 1.7
  const o = sitterOrigin(seat.get(spec.clip), spec.x, WALL_TOP, lateral, yaw, length, 1)
  const m = new Matrix4().compose(new Vector3(o[0], o[1], o[2]), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw + Math.PI), new Vector3(length, length, length))
  mesh.setMatrixAt(0, m)
  scene.add(mesh)
}
const camera = new PerspectiveCamera(30, W / H, 0.1, 200)
const view = q.get('view') ?? 'side'
const span = specs.length * 1.5
const target = new Vector3(0, 1, (CAP_SEA + CAP_LAND) / 2)
const dist = Number(q.get('dist') ?? (view === 'side' ? 4 + span * 0.6 : 5 + span * 0.5))
const dir = view === 'side' ? new Vector3(1, 0.1, 0) : view === 'front' ? new Vector3(0, 0.2, -1) : new Vector3(0.8, 0.3, -0.8)
camera.position.copy(target).addScaledVector(dir.normalize(), dist)
camera.lookAt(target)
renderer.render(scene, camera)
;(window as unknown as { labReady: boolean }).labReady = true
void CAP_LAND
