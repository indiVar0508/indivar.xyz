// Dev-only lab: the real palm builders and the real wind material, in a plain three scene against a sky gradient.
// URL params: lod=near|far, dist (m), yaw (rad, camera around the tree), pitch (camera height m), seed, scale (tree size, default 1.6),
// w,h, t (wind time s), two=1 (draw seeds 1 and 2 side by side).
import { AmbientLight, Color, DirectionalLight, InstancedMesh, Matrix4, PerspectiveCamera, Scene, WebGLRenderer, Mesh, MeshLambertMaterial, PlaneGeometry, CanvasTexture } from 'three'
import { finish } from '../src/world/runek/plants/geom'
import { palmGeometry } from '../src/world/runek/plants/palm'
import { patchFoliageWind, foliageWind } from '../src/world/runek/plants/wind'

const q = new URLSearchParams(location.search)
const W = Number(q.get('w') ?? 900), H = Number(q.get('h') ?? 700)
const renderer = new WebGLRenderer({ antialias: true })
renderer.setSize(W, H)
document.body.appendChild(renderer.domElement)
const scene = new Scene()
const c = document.createElement('canvas'); c.width = 4; c.height = 256
const g = c.getContext('2d')!; const grad = g.createLinearGradient(0, 0, 0, 256)
grad.addColorStop(0, '#6f9fd0'); grad.addColorStop(1, '#f0d9b0'); g.fillStyle = grad; g.fillRect(0, 0, 4, 256)
scene.background = new CanvasTexture(c)
scene.add(new AmbientLight(0xffffff, 0.9))
const sun = new DirectionalLight(0xffe2b0, 2.4); sun.position.set(-4, 3, 5); scene.add(sun)
const ground = new Mesh(new PlaneGeometry(80, 80), new MeshLambertMaterial({ color: 0x8f8472 })); ground.rotation.x = -Math.PI / 2; scene.add(ground)
const lod = (q.get('lod') ?? 'near') as 'near' | 'far'
const size = Number(q.get('scale') ?? 1.6)
foliageWind.uWindTime.value = Number(q.get('t') ?? 0)
const seeds = q.get('two') ? [1, 2] : [Number(q.get('seed') ?? 1)]
seeds.forEach((s, i) => {
  const mesh = new InstancedMesh(finish(palmGeometry(lod, s)), patchFoliageWind(new MeshLambertMaterial({ vertexColors: true })), 1)
  mesh.frustumCulled = false
  mesh.setMatrixAt(0, new Matrix4().makeScale(size, size, size).setPosition((i - (seeds.length - 1) / 2) * 7, 0, 0))
  mesh.setColorAt(0, new Color(1, 1, 1))
  scene.add(mesh)
})
const cam = new PerspectiveCamera(Number(q.get('fov') ?? 45), W / H, 0.1, 200)
const d = Number(q.get('dist') ?? 14), yaw = Number(q.get('yaw') ?? 0.6), h = Number(q.get('pitch') ?? 1.5)
cam.position.set(Math.sin(yaw) * d, h, Math.cos(yaw) * d)
cam.lookAt(0, Number(q.get('look') ?? 4.5), 0)
renderer.render(scene, cam)
;(window as unknown as { ready: boolean }).ready = true
