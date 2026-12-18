// The contact shadows (M3 V1): one soft dark ellipse under every vehicle, drawn from the pose it is drawn at and the
// ground under it. The car gets one instanced mesh and the traffic another (two draw calls in all), and both read the
// same decal: a radial gradient made here in code, no asset. The fade as a body rises is the decal's alpha, per instance
// (instanceColor's red channel, patched into the fragment's alpha); the decal is drawn above the road with depthWrite off
// and a polygon offset, and after the streetlight pools (renderOrder 3), so it never fights the road it lies on.
import { CanvasTexture, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Texture } from 'three';

/** The decal's texture, and how many it is drawn at (a soft edge needs no more). */
const TEXTURE = 128;

/** The soft ellipse, painted once: white, with its alpha falling off from the centre to nothing at the rim. */
export function contactShadowTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE;
  canvas.height = TEXTURE;
  const context = canvas.getContext('2d')!;
  const middle = TEXTURE / 2;
  const paint = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
  paint.addColorStop(0, 'rgba(255,255,255,0.95)');
  paint.addColorStop(0.35, 'rgba(255,255,255,0.72)');
  paint.addColorStop(0.62, 'rgba(255,255,255,0.34)');
  paint.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = paint;
  context.fillRect(0, 0, TEXTURE, TEXTURE);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** The decal's material: black, transparent, no depth write, lifted off the road by a polygon offset. Its alpha is the
 *  texture's, times each instance's red channel (see `shadows`). */
export function contactShadowMaterial(): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    color: 0x000000,
    map: contactShadowTexture(),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  // The per-instance alpha, from the red channel of the instance colour (three multiplies vColor into the colour of a
  // vertex-coloured material; here it scales the alpha instead, so one instance can fade while another doesn't).
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.a *= vColor.r;');
  };
  return material;
}

/** The shadows drawn now, as the tests read them: the meshes there are, the ones with instances, their instances. */
export type ShadowStats = { meshes: number; calls: number; instances: number };

/** What the shadow meshes actually submitted at render: one onBeforeRender each, and the instances each draw held. */
export type ShadowSubmissions = { draws: number; instances: number };

const shadows = new Set<InstancedMesh>();
const submitted: ShadowSubmissions = { draws: 0, instances: 0 };
let lastFrame: ShadowSubmissions = { draws: 0, instances: 0 };

/** The shadow instances drawn by one mesh: `capacity` instances' room, none of them drawn until written. */
export function contactShadowMesh(capacity: number): InstancedMesh {
  const geometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mesh = new InstancedMesh(geometry, contactShadowMaterial(), capacity);
  mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
  mesh.instanceColor.setUsage(DynamicDrawUsage);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  // Under the vehicles, over the road and the streetlight pools (the pools are renderOrder 1, their glows 2).
  mesh.name = 'contact-shadow';
  mesh.renderOrder = 3;
  // Counted when the renderer really submits it: a hidden mesh passes a count of non-empty meshes, but not this.
  mesh.onBeforeRender = () => {
    // A mesh with no instances makes no draw call that matters (three still calls this for it).
    if (mesh.count < 1) return;
    submitted.draws++;
    submitted.instances += mesh.count;
  };
  return mesh;
}

/** Counts a shadow mesh once it is in the world: a render that Suspense throws away never reaches this, so it never
 *  counts a shadow nobody drew (`?qa` reads the count). */
export function trackShadow(mesh: InstancedMesh): void {
  shadows.add(mesh);
}

/** Takes a shadow mesh out of the world, and lets go of what the renderer made of it. */
export function releaseShadowMesh(mesh: InstancedMesh): void {
  shadows.delete(mesh);
  mesh.geometry.dispose();
  const material = mesh.material as MeshBasicMaterial;
  material.map?.dispose();
  material.dispose();
  mesh.dispose();
}

/** Closes a renderer frame: the submissions it made become the last frame's (the QA probe reads those). */
export function beginShadowFrame(): void {
  lastFrame = { draws: submitted.draws, instances: submitted.instances };
  submitted.draws = 0;
  submitted.instances = 0;
}

/** The last completed renderer frame's submissions: draw calls, and the instances those calls held. */
export function shadowSubmissions(): ShadowSubmissions {
  return lastFrame;
}

/** What the contact shadows cost and cover now (`?qa`): two meshes, and no more than two drawn. */
export function shadowStats(): ShadowStats {
  let calls = 0;
  let instances = 0;
  for (const mesh of shadows) {
    if (mesh.count < 1) continue;
    calls++;
    instances += mesh.count;
  }
  return { meshes: shadows.size, calls, instances };
}
