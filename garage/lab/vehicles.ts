// The vehicle lab (S3b, dev only: served by `npx vite --port 4362 --strictPort`, never part of the production build — the
// build's one entry is index.html). It draws the traffic's real models with the traffic's real material and the world's own
// time-of-day presets (sky/presets.ts), so a change to a design, the glass or the paint can be looked at turning on a
// turntable at near and far LOD, by day, at golden hour and at night, before it is looked at in the drive.
//
//   /lab/vehicles.html?models=taxi,bus&time=golden&lod=near&az=35&el=12&dist=5&at=0.8
// and from a script: `window.lab.show({ ... })` then a screenshot.
import {
  ACESFilmicToneMapping,
  AmbientLight,
  Color,
  DirectionalLight,
  DynamicDrawUsage,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
} from 'three';
import { presetFor } from '../src/world/sky/presets';
import { buildFarGeometry, LIGHTS, MODEL_NAMES, PALETTE, partsOf, GLOW, type ModelName } from '../src/world/traffic/models';
import { busGlow } from '../src/world/traffic/glow';
import { writeWheel } from '../src/world/traffic/motion';
import { patchTrafficBody, setTrafficSky } from '../src/world/traffic/trafficMaterial';
import type { TimeOfDay } from '../src/world/ui/Settings';

export type Show = {
  models: ModelName[];
  time: TimeOfDay;
  lod: 'near' | 'far';
  /** Camera azimuth round the model (degrees from the nose), elevation above the horizon, distance (m) and look-at height. */
  az: number;
  el: number;
  dist: number;
  at: number;
  /** Which private-car paint (PALETTE index) and the spin of the wheels (rad), and a steer angle on the front axle. */
  paint: number;
  spin: number;
  steer: number;
  /** Spacing between models when several are shown (m). */
  gap: number;
  fov: number;
  /** Where the key light comes from, in degrees round from the camera's side (the preset's own height and tint are kept). */
  sun: number;
  /** Lamps and glow (the traffic's own glow quads) drawn, and the lit street lamp near the model at night. */
  lamps: boolean;
};

const q = new URLSearchParams(location.search);
const DEFAULTS: Show = { models: ['taxi'], time: 'golden', lod: 'near', az: 35, el: 10, dist: 6, at: 0.8, paint: 0, spin: 0.4, steer: 0, gap: 7, fov: 38, sun: -50, lamps: true };
const fromQuery = (): Partial<Show> => {
  const out: Partial<Show> = {};
  if (q.get('models')) out.models = q.get('models')!.split(',') as ModelName[];
  if (q.get('time')) out.time = q.get('time') as TimeOfDay;
  if (q.get('lod')) out.lod = q.get('lod') as 'near' | 'far';
  for (const k of ['az', 'el', 'dist', 'at', 'paint', 'spin', 'steer', 'gap', 'fov', 'sun'] as const) if (q.get(k)) out[k] = Number(q.get(k));
  if (q.get('lamps')) out.lamps = q.get('lamps') !== '0';
  return out;
};

const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = ACESFilmicToneMapping;
document.body.append(renderer.domElement);
const camera = new PerspectiveCamera(38, innerWidth / innerHeight, 0.1, 400);
const scene = new Scene();
const hemi = new HemisphereLight();
const ambient = new AmbientLight();
const sun = new DirectionalLight();
const lamp = new PointLight('#ffd9a0', 0, 14, 1.6);
scene.add(hemi, ambient, sun, sun.target, lamp);
// The road: a wide dark slab, with a kerb stripe, so a model reads against the ground it is drawn over in the drive.
// Its emissive stands in for the sky light the real road takes from its environment map.
const road = new Mesh(new PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: '#3c3b3d', emissive: '#1d1b1a' }));
scene.add(road);

const body = patchTrafficBody(new MeshLambertMaterial({ vertexColors: true }));
const glow = new MeshBasicMaterial({ fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
const quad = new PlaneGeometry(1, 1);
let group: Mesh[] = [];

function instance(geometry: BufferGeometry, material: MeshLambertMaterial | MeshBasicMaterial, matrices: Matrix4[], colour: Color): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, matrices.length);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(matrices.length * 3), 3);
  matrices.forEach((m, i) => {
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, colour);
  });
  mesh.frustumCulled = false;
  return mesh;
}

function show(options: Partial<Show> = {}): Show {
  const s: Show = { ...DEFAULTS, ...fromQuery(), ...options };
  for (const mesh of group) {
    scene.remove(mesh);
    mesh.dispose?.();
  }
  group = [];
  const preset = presetFor(s.time, new Date('2026-12-19T12:00:00Z'), 'desktop');
  renderer.toneMappingExposure = preset.exposure;
  scene.background = new Color(preset.fog.color);
  (road.material as MeshLambertMaterial).emissive.set(s.time === 'night' ? '#05060a' : s.time === 'golden' ? '#1d1a17' : '#2a2928');
  // The preset's key keeps its height, but turns to come from `sun` degrees off the camera: the drive's camera usually sits
  // with the light behind it, and a fixed azimuth would leave half the turntable in shadow.
  const [, ky] = preset.key.direction;
  const horizontal = Math.sqrt(Math.max(0, 1 - ky * ky));
  const phi = (s.az * Math.PI) / 180 + (s.sun * Math.PI) / 180;
  const [kx, kz] = [Math.sin(phi) * horizontal, Math.cos(phi) * horizontal];
  sun.color.set(preset.key.color);
  sun.intensity = preset.key.intensity;
  sun.position.set(kx * 100, ky * 100, kz * 100);
  ambient.color.set(preset.ambient.color);
  ambient.intensity = preset.ambient.intensity;
  hemi.color.set(preset.hemisphere.sky);
  hemi.groundColor.set(preset.hemisphere.ground);
  hemi.intensity = preset.hemisphere.intensity;
  setTrafficSky(preset.dark, new Vector3(kx, ky, kz));
  // A lamp-post's worth of light by the models at night and golden hour, as the world's pooled lamp lights give.
  lamp.intensity = preset.dark > 0.2 ? 9 * preset.lamps : 0;
  lamp.position.set(-4, 5.2, 2);

  const n = s.models.length;
  s.models.forEach((name, k) => {
    const x = (k - (n - 1) / 2) * s.gap;
    const parts = partsOf(name);
    const private_ = name === 'hatchback' || name === 'sedan' || name === 'suv';
    const colour = private_ ? new Color(PALETTE[s.paint % PALETTE.length]!) : new Color('#ffffff');
    const place = new Matrix4().makeTranslation(x, 0, 0);
    const bodyMesh = instance(s.lod === 'far' ? buildFarGeometry(name) : parts.body, body, [place], colour);
    group.push(bodyMesh);
    if (s.lod === 'near') {
      // Placed by the traffic's own wheel writer, mirrored for the far side as it does.
      const buffer = new Float32Array(parts.wheels.length * 16);
      parts.wheels.forEach((m, w) => writeWheel(buffer, w, x + m.x, m.y, m.z, 1, 0, m.steer ? s.steer : 0, s.spin, m.x < 0));
      const wheels = parts.wheels.map((_, w) => new Matrix4().fromArray(buffer, w * 16));
      group.push(instance(parts.wheel, body, wheels, colour));
    }
    if (s.lamps) {
      const { head, tail, size, tailSize } = LIGHTS[name];
      const dark = preset.dark;
      const headMatrices: Matrix4[] = [];
      const tailMatrices: Matrix4[] = [];
      for (const side of [1, -1]) {
        headMatrices.push(new Matrix4().compose(new Vector3(x + head[0] * side, head[1], head[2]), new Mesh().quaternion, new Vector3(size[0], size[1], 1)));
        tailMatrices.push(new Matrix4().compose(new Vector3(x + tail[0] * side, tail[1], tail[2]), new Mesh().quaternion.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI), new Vector3(tailSize[0], tailSize[1], 1)));
      }
      const head_ = instance(quad, glow, headMatrices, new Color().setRGB(0.35 + 0.65 * dark, (0.35 + 0.65 * dark) * 0.94, (0.35 + 0.65 * dark) * 0.78));
      const tail_ = instance(quad, glow, tailMatrices, new Color().setRGB(0.3 + 0.4 * dark, 0, 0));
      group.push(head_, tail_);
      // A bus's interior light and destination boards, drawn by the traffic's own function.
      const g = GLOW[name];
      if (g) {
        const m = new Float32Array(64 * 16);
        const colours = new Float32Array(64 * 3);
        const count = busGlow(m, colours, 0, x, 0, 0, [1, 0, 0, 0, 1, 0, 0, 0, 1], dark, g, s.lod === 'near');
        const mesh = new InstancedMesh(quad, glow, count);
        mesh.instanceColor = new InstancedBufferAttribute(colours.slice(0, count * 3), 3);
        (mesh.instanceMatrix.array as Float32Array).set(m.subarray(0, count * 16));
        mesh.frustumCulled = false;
        group.push(mesh);
      }
    }
  });
  for (const mesh of group) scene.add(mesh);

  const az = (s.az * Math.PI) / 180;
  const el = (s.el * Math.PI) / 180;
  camera.fov = s.fov;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  camera.position.set(Math.sin(az) * Math.cos(el) * s.dist, s.at + Math.sin(el) * s.dist, Math.cos(az) * Math.cos(el) * s.dist);
  camera.lookAt(0, s.at, 0);
  renderer.render(scene, camera);
  return s;
}

Object.assign(window, { lab: { show, models: MODEL_NAMES, info: () => renderer.info.render, ready: true } });
show();
