// Dev-only lab: the real boat builders and the real instanced-Lambert material in a plain three scene over a flat sea.
// URL params: lod=near|far, dist (m), yaw (rad round the boats), h (camera height m), look (target height), fov, w, h2,
// kind=koli|sail|all, variant=0..2, hull (hex index), ang (pitch rad), roll (rad), n (how many in a row, default 3)
import { AmbientLight, Color, DirectionalLight, Euler, InstancedMesh, Matrix4, Mesh, MeshLambertMaterial, PerspectiveCamera, PlaneGeometry, Quaternion, Scene, Vector3, WebGLRenderer, CanvasTexture } from 'three'
import { koliGeometry, KOLI_HULLS } from '../src/world/runek/boats/koli'
import { sailGeometry, SAIL_HULLS } from '../src/world/runek/boats/sailboat'
import { patchInstancedLambert } from '../src/world/instancedLambert'

const q = new URLSearchParams(location.search)
const W = Number(q.get('w') ?? 1000), H = Number(q.get('hh') ?? 640)
const renderer = new WebGLRenderer({ antialias: true })
renderer.setSize(W, H)
document.body.appendChild(renderer.domElement)
const scene = new Scene()
const c = document.createElement('canvas'); c.width = 4; c.height = 256
const g = c.getContext('2d')!; const grad = g.createLinearGradient(0, 0, 0, 256)
grad.addColorStop(0, '#6f9fd0'); grad.addColorStop(1, '#f0d9b0'); g.fillStyle = grad; g.fillRect(0, 0, 4, 256)
scene.background = new CanvasTexture(c)
scene.add(new AmbientLight(0xffffff, 0.8))
const sun = new DirectionalLight(0xffe2b0, 2.6); sun.position.set(-4, 3, 5); scene.add(sun)
const sea = new Mesh(new PlaneGeometry(600, 600), new MeshLambertMaterial({ color: 0x3f7f8a })); sea.rotation.x = -Math.PI / 2; scene.add(sea)
const lod = (q.get('lod') ?? 'near') as 'near' | 'far'
const kind = q.get('kind') ?? 'all'
const material = patchInstancedLambert(new MeshLambertMaterial({ vertexColors: true }))
const items: { geo: ReturnType<typeof koliGeometry>; hull: number; scale: number }[] = []
const n = Number(q.get('n') ?? 3)
if (kind !== 'sail') for (let v = 0; v < n; v++) items.push({ geo: koliGeometry(lod, Number(q.get('variant') ?? v), 1), hull: KOLI_HULLS[(Number(q.get('hull') ?? 0) + v) % KOLI_HULLS.length]!, scale: 1 })
if (kind !== 'koli') items.push({ geo: sailGeometry(lod), hull: SAIL_HULLS[Number(q.get('hull') ?? 0) % SAIL_HULLS.length]!, scale: 1.3 })
const spacing = Number(q.get('gap') ?? 11)
items.forEach((it, i) => {
  const mesh = new InstancedMesh(it.geo, material, 1)
  mesh.frustumCulled = false
  const e = new Euler(Number(q.get('ang') ?? 0), Number(q.get('turn') ?? 0), Number(q.get('roll') ?? 0), 'YXZ')
  mesh.setMatrixAt(0, new Matrix4().compose(new Vector3((i - (items.length - 1) / 2) * spacing, 0.0, 0), new Quaternion().setFromEuler(e), new Vector3(it.scale, it.scale, it.scale)))
  mesh.setColorAt(0, new Color().setHex(it.hull, 'srgb'))
  scene.add(mesh)
})
const cam = new PerspectiveCamera(Number(q.get('fov') ?? 40), W / H, 0.1, 2000)
const d = Number(q.get('dist') ?? 30), yaw = Number(q.get('yaw') ?? 0.6), h = Number(q.get('h') ?? 6)
cam.position.set(Math.sin(yaw) * d, h, Math.cos(yaw) * d)
cam.lookAt(0, Number(q.get('look') ?? 1), 0)
renderer.render(scene, cam)
;(window as unknown as { ready: boolean }).ready = true
