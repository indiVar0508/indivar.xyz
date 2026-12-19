// Marine Drive's streetlights (M2 N2): the 4,573 lamps baked into area.json, drawn with their tile.
//   - Posts: low-poly, instanced in blocks of 2 x 2 tiles (culled by block), each lamp joining with its tile. Warm yellow
//     LED heads (about 2700 K), not sodium orange: the necklace today.
//   - Glows: additive camera-facing quads at the heads, never fogged, with a minimum size on the screen, so the Queen's
//     Necklace reads as a string of lights across the bay from 3 km.
//   - Pools: additive decals of light on the road under the lamps near the camera.
//   - Real lights: a fixed few through runek's light pool, moved every 0.25 s to the nearest lamps in front of the camera
//     (`LampLights`). Their number never changes, so no shader recompiles as the car drives.
// The quality tier (night.ts) sets the lights, the pools' reach and which lamps glow.
import { useFrame, useThree } from '@react-three/fiber';
import { useLight, type LightEmitter } from '@runek/core';
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Camera,
  type Object3D,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Sphere,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAMPS, TILE, tileName } from '../format';
import { useCutoff } from '../Cutoffs';
import { awayAt, frameView, haze, sphereDepth, type DetailPolicy } from '../haze';
import { createGlowFades } from '../glowFade';
import { createLampGrid, headOf, LAMP, nearestLamps, scaleOf, type LampGrid } from '../lampGrid';
import { lampLevel, night, type NightTier } from '../night';
import { POLE_SHADOW, poleAimAt, poleShadowGeometry, poleShadowMaterial, poleSun, type PoleAim } from './poleShadow';
import { nightQa } from '../qa';

/** What the lamp lights and the posts share: the grid for the nearest lamps, and the tiles whose posts are in the scene. */
export type LampState = { grid: LampGrid | null; live: Set<string> };
export const createLampState = (): LampState => ({ grid: null, live: new Set() });

/** The lamps' colour: warm yellow LED, about 2700 K (the Queen's Necklace today), not the old sodium orange.
 *  sRGB #ffd27a reads as warm yellow-white; set as a linear `Color` for the shaders, which tone-map once at the end. */
export const LAMP_COLOR = '#ffd27a';
const LAMP_TINT = new Color(LAMP_COLOR);
/** The pools' colour (RD1 fix 11): a little paler than the heads, so the light on the road reads as light and not as sand.
 *  Its gain is a third less than round 1's: the asphalt is lifted toward #242735 between the pools (surfaceMaterial.ts),
 *  so the pools no longer have to carry the night on their own. */
export const POOL_COLOR = '#ffe0ac';
export const POOL_GAIN = 0.09;

// ---- the post: one geometry of 40 triangles, with vertex colours (a head is bright, so it glows) ----

function limb(from: Vector3, to: Vector3, bottom: number, top: number, sides: number, colour: Color): BufferGeometry {
  const geometry = new CylinderGeometry(top, bottom, from.distanceTo(to), sides, 1, true);
  const up = new Vector3(0, 1, 0);
  const axis = to.clone().sub(from).normalize();
  geometry.applyMatrix4(new Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), new Quaternion().setFromUnitVectors(up, axis), new Vector3(1, 1, 1)));
  return paint(geometry, colour);
}

function paint(geometry: BufferGeometry, colour: Color): BufferGeometry {
  const count = geometry.getAttribute('position').count;
  const colours = new Float32Array(count * 3);
  for (let k = 0; k < count; k++) colour.toArray(colours, k * 3);
  geometry.setAttribute('color', new BufferAttribute(colours, 3));
  geometry.deleteAttribute('uv');
  return geometry;
}

/** The tall bent-arm post, its arm toward -z (the lamp's yaw turns that toward the road); the shorter posts scale it. */
export function postGeometry(): BufferGeometry {
  const steel = new Color(0.16, 0.16, 0.17);
  const top = LAMP.height - 0.55;
  const pole = limb(new Vector3(0, 0, 0), new Vector3(0, top, 0), 0.085, 0.05, 8, steel); // 16 triangles
  const rise = limb(new Vector3(0, top, 0), new Vector3(0, top + 0.6, -0.9), 0.05, 0.04, 4, steel); // 8
  const reach = limb(new Vector3(0, top + 0.6, -0.9), new Vector3(0, top + 0.55, -LAMP.arm + 0.3), 0.04, 0.035, 4, steel); // 8
  const head = new BoxGeometry(0.4, 0.14, 0.95); // 12
  head.translate(0, LAMP.height - 0.1, -LAMP.arm);
  const merged = mergeGeometries([pole, rise, reach, paint(head, LAMP_TINT)])!;
  merged.computeBoundingSphere();
  return merged;
}

// The parts below are made per world (by a LampField) and disposed with it: a renderer keeps a 'dispose' listener on each
// geometry and material it has uploaded, so module-level ones would keep every closed renderer alive.
const makePostMaterial = () => {
  const postMaterial = new MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.5, emissive: LAMP_TINT, emissiveIntensity: 2.2 });
  postMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uLamps = lampLevel;
    // `night` itself, not a second copy of it: the two are written from the same preset and eased the same way (C1 fix C
    // round 2), so one uniform's object serves both and nothing can drift between them.
    shader.uniforms.uLampNight = night;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLamps;\nuniform float uLampNight;')
      // Only the head (bright vertices) glows, and only as brightly as the preset's lamps — and much less in daylight,
      // where the same emissive head read as an overexposed white blob (C1 fixes 9 and C round 2: squared, so golden hour
      // gets about a third of its round-1 brightness and the night is unchanged).
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= step(0.5, vColor.r) * uLamps * mix(0.15, 1.0, uLampNight * uLampNight);');
  };
  postMaterial.customProgramCacheKey = () => 'garage-lamp-post';
  return postMaterial;
};

// ---- glows: a quad per lamp, billboarded in the vertex shader, never smaller than a few pixels ----

/** The glow's profile, authored as a display shape (G1 fix 3): a small core and a much smaller halo, squared to a display
 *  response before the colour. The halo is cut so the far necklace stays a string of points, not a continuous white line. */
export const GLOW = { coreGain: 1.6, corePower: 3, haloGain: 0.04, haloPower: 2, gamma: 2.2 };
/** The glow's brightness at radius `r` (0 at the centre, 1 at the rim): the same profile the shader draws. */
export const glowProfile = (r: number): number =>
  Math.pow(GLOW.coreGain * Math.pow(Math.max(1 - r, 0), GLOW.corePower) + GLOW.haloGain * Math.pow(Math.max(1 - r, 0), GLOW.haloPower), GLOW.gamma);

export const makeGlowMaterial = () => new ShaderMaterial({
  uniforms: { uLamps: lampLevel, uLampNight: night, uColor: { value: LAMP_TINT }, uPixel: { value: 0.002 } },
  vertexShader: /* glsl */ `
    attribute vec3 aHead;
    attribute vec2 aSize; // the glow's size in metres, and its least size on the screen in pixels
    attribute float aFade; // how far its tile's glows have come up (G2 fix 2): 0 just attached, 1 after a second
    uniform float uPixel; // metres per pixel at a distance of 1 m
    varying vec2 vUv;
    varying float vFade;
    void main() {
      vec4 view = viewMatrix * vec4(aHead, 1.0);
      float dist = max(-view.z, 0.5);
      float size = max(aSize.x, aSize.y * uPixel * dist);
      view.xy += position.xy * size;
      view.z += min(0.8, dist * 0.5);
      vUv = position.xy * 2.0;
      vFade = aFade;
      gl_Position = projectionMatrix * view;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uLamps;
    uniform float uLampNight;
    uniform vec3 uColor;
    varying vec2 vUv;
    varying float vFade;
    void main() {
      float r = length(vUv);
      float core = pow(max(1.0 - r, 0.0), ${GLOW.corePower.toFixed(1)});
      float halo = ${GLOW.haloGain.toFixed(2)} * pow(max(1.0 - r, 0.0), ${GLOW.haloPower.toFixed(1)});
      float profile = pow(core * ${GLOW.coreGain.toFixed(1)} + halo, ${GLOW.gamma.toFixed(1)});
      // C1 fixes 9 and C round 2: at golden hour the sky still lights the street, so the same glow read as a white
      // flare; it comes up with the night, squared, so golden hour keeps about a third of it and the night is unchanged.
      gl_FragColor = vec4(uColor * profile * uLamps * mix(0.15, 1.0, uLampNight * uLampNight) * vFade, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
  blending: AdditiveBlending,
  transparent: true,
  depthWrite: false,
  fog: false,
});

// ---- pools: a soft round decal of light on the road under a lamp ----

const makePoolMaterial = () => new ShaderMaterial({
  uniforms: { uLamps: lampLevel, uColor: { value: new Color(POOL_COLOR) }, uRange: { value: 250 }, uGain: { value: POOL_GAIN } },
  vertexShader: /* glsl */ `
    uniform float uRange;
    varying vec2 vUv;
    varying float vFade;
    void main() {
      vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
      vUv = position.xz;
      vFade = 1.0 - smoothstep(uRange * 0.6, uRange, distance(cameraPosition, world.xyz));
      // Out of range: off the screen, so the far lamps' pools cost no pixels.
      gl_Position = vFade <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * world;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform float uLamps;
    uniform vec3 uColor;
    uniform float uGain;
    varying vec2 vUv;
    varying float vFade;
    void main() {
      // C1 fix 9: a wider, softer falloff than the old squared one, so the pools are light on the road rather than
      // evenly spaced circles.
      float r2 = dot(vUv, vUv);
      float pool = pow(max(1.0 - r2, 0.0), 1.5);
      gl_FragColor = vec4(uColor * pool * uGain * uLamps * vFade, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
  blending: AdditiveBlending,
  transparent: true,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
  fog: false,
});

const QUAD = new PlaneGeometry(1, 1);
const makeFlat = () => new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);

/** Lamp indices by the tile they stand in. */
export function bucketLamps(lamps: number[]): Map<string, number[]> {
  const buckets = new Map<string, number[]>();
  for (let index = 0; index < lamps.length / LAMPS; index++) {
    const name = tileName(Math.floor(lamps[index * LAMPS]! / TILE), Math.floor(lamps[index * LAMPS + 1]! / TILE));
    const bucket = buckets.get(name);
    if (bucket) bucket.push(index);
    else buckets.set(name, [index]);
  }
  return buckets;
}

/**
 * Every lamp that has come with its tile, in a few draw calls: the posts (a mesh a block), the glows and the pools, each one instanced
 * mesh with room for all the area's lamps (a draw call each is what a tile at a time cost: 300 of the night's 700).
 * A tile's lamps are appended when the tile joins the scene (`add`), and stay until the world closes: tiles only come.
 */
/** Posts are in blocks of 2 x 2 tiles (512 m), one instanced mesh each, so the ones out of view are culled. */
const BLOCK = TILE * 2;
const blockOf = (x: number, z: number): string => `${Math.floor(x / BLOCK)}_${Math.floor(z / BLOCK)}`;

class LampField {
  /** The posts' blocks, as one group. */
  posts = new Group();
  private blocks = new Map<string, { mesh: InstancedMesh; centre: Vector3; radius: number; hidden: boolean }>();
  pools: InstancedMesh;
  /** The post's own shadow on the ground (C1 fix 4): one instanced decal, aimed from the sun's altitude. */
  shadows: InstancedMesh;
  glows: Mesh;
  count = 0;
  private glowCount = 0;
  private added = new Set<string>();
  private glowGeometry = new InstancedBufferGeometry();
  private postGeometry = postGeometry();
  private flat = makeFlat();
  private postMaterial = makePostMaterial();
  glowMaterial = makeGlowMaterial();
  poolMaterial = makePoolMaterial();
  shadowMaterial = poleShadowMaterial();
  /** The shadow the field's posts cast now (`null` when the sun is down), and the sun it was aimed from. */
  aims: PoleAim | null = null;
  private aimed = { x: NaN, y: NaN, z: NaN };
  /** The lamp index each drawn instance came from, so its shadow can be aimed from the post's own foot. */
  private order: number[] = [];
  private heads: InstancedBufferAttribute;
  private sizes: InstancedBufferAttribute;
  private faces: InstancedBufferAttribute;
  /** Each post's shadow darkness (C1 fix C round 2): a shorter post's shadow is shorter, and so a little less soft. */
  private darks: InstancedBufferAttribute;
  private fades = createGlowFades();
  // One set of scratch objects for laying shadows (C1 fix C round 2): neither a tile's attach nor a preset's sun change
  // allocates anything per lamp.
  private spot = { yaw: 0, length: 0, width: 0, dark: 0 };
  private field = { yaw: 0, length: 0, width: 0, dark: 0 };
  private at = new Vector3();
  private scale = new Vector3();
  private turn = new Quaternion();
  private euler = new Euler();
  private matrix = new Matrix4();

  private lamps: number[];
  private tier: NightTier;
  private buckets: Map<string, number[]>;

  constructor(lamps: number[], tier: NightTier, buckets: Map<string, number[]>) {
    this.lamps = lamps;
    this.tier = tier;
    this.buckets = buckets;
    const capacity = lamps.length / LAMPS;
    this.pools = new InstancedMesh(this.flat, this.poolMaterial, capacity);
    this.pools.count = 0;
    this.shadows = new InstancedMesh(poleShadowGeometry(), this.shadowMaterial, capacity);
    this.shadows.count = 0;
    // One darkness per instance, in the same program: a post's own shadow, not the tall post's (C1 fix C round 2).
    this.darks = new InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.shadows.geometry.setAttribute('aDark', this.darks);
    const sizes = new Map<string, number>();
    for (let index = 0; index < capacity; index++) {
      const key = blockOf(lamps[index * LAMPS]!, lamps[index * LAMPS + 1]!);
      sizes.set(key, (sizes.get(key) ?? 0) + 1);
    }
    for (const [key, size] of sizes) {
      const [bi, bj] = key.split('_').map(Number);
      const mesh = new InstancedMesh(this.postGeometry, this.postMaterial, size);
      mesh.count = 0;
      const centre = new Vector3((bi! + 0.5) * BLOCK, 4, (bj! + 0.5) * BLOCK);
      const radius = BLOCK * Math.SQRT1_2 + 12;
      mesh.boundingSphere = new Sphere(centre, radius);
      mesh.name = `lamp-posts-${key}`;
      this.blocks.set(key, { mesh, centre, radius, hidden: false });
      this.posts.add(mesh);
    }
    this.glowGeometry.index = QUAD.index;
    this.glowGeometry.setAttribute('position', QUAD.getAttribute('position'));
    this.heads = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.sizes = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    // Zero until its tile has come, and up over a second after (G2 fix 2): an unfogged, additive quad on a tile that
    // attaches after the reveal must not be on the screen at full brightness in its first frame.
    this.faces = new InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.glowGeometry.setAttribute('aHead', this.heads);
    this.glowGeometry.setAttribute('aSize', this.sizes);
    this.glowGeometry.setAttribute('aFade', this.faces);
    this.glowGeometry.instanceCount = 0;
    this.glows = new Mesh(this.glowGeometry, this.glowMaterial);
    this.glows.name = 'lamp-glows';
    this.pools.name = 'lamp-pools';
    this.shadows.name = 'lamp-shadows';
    this.glows.renderOrder = 2;
    this.pools.renderOrder = 1;
    // The shadows darken the pools they lie on, so they come after them; the glows are light in the air and keep theirs.
    this.shadows.renderOrder = 2;
    this.shadows.visible = false;
    // Glows, pools and shadows are one cheap mesh each, and are not culled; the posts (40 triangles each) are, by block.
    this.pools.frustumCulled = this.glows.frustumCulled = this.shadows.frustumCulled = false;
  }

  /** The lamps of tile `name`, once. */
  add(name: string): void {
    const indices = this.buckets.get(name);
    if (!indices || this.added.has(name)) return;
    this.added.add(name);
    const { lamps, tier } = this;
    for (const index of indices) {
      const [x, z, yaw, kind] = [lamps[index * LAMPS]!, lamps[index * LAMPS + 1]!, lamps[index * LAMPS + 2]!, lamps[index * LAMPS + 3]!];
      const s = scaleOf(kind);
      const head = headOf(lamps, index);
      const at = this.count++;
      this.order[at] = index;
      const block = this.blocks.get(blockOf(x, z))!;
      block.mesh.setMatrixAt(block.mesh.count++, this.matrix.compose(this.at.set(x, 0, z), this.turn.setFromEuler(this.euler.set(0, yaw, 0)), this.scale.set(s, s, s)));
      // Slightly elongated along the arm, and softer (C1 fix 9): light on the road, not an evenly spaced circle.
      this.pools.setMatrixAt(at, this.matrix.compose(this.at.set(head.x, 0.07, head.z), this.turn.setFromEuler(this.euler.set(0, yaw, 0)), this.scale.set(9.5, 1, 15)));
      // Only the new instance's shadow is laid here (C1 fix C round 2): the ones already in the field have not moved.
      this.lay(at);
      if (tier.glowKinds.includes(kind)) {
        const glow = this.glowCount++;
        this.heads.setXYZ(glow, head.x, head.y - 0.12, head.z);
        this.sizes.setXY(glow, kind === 0 ? 1.9 : 1.4, kind === 0 ? 7 : 5);
        // Its tile's glows come up over a second (G2 fix 2), not in the frame the tile attached.
        this.fades.begin(glow);
      }
    }
    this.pools.count = this.count;
    this.shadows.count = this.count;
    this.glowGeometry.instanceCount = this.glowCount;
    for (const { mesh } of this.blocks.values()) mesh.instanceMatrix.needsUpdate = true;
    this.pools.instanceMatrix.needsUpdate = true;
    this.heads.needsUpdate = this.sizes.needsUpdate = true;
    this.faces.needsUpdate = true;
    this.darks.needsUpdate = true;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.shadows.visible = this.aims !== null && this.count > 0;
    nightQa.instances = this.count;
  }

  /**
   * Lays one drawn instance's shadow from its own post (C1 fix C round 2): its height scales the length and the width and
   * sets its darkness, and the decal lies on the pavement's / promenade's top, not under it. The scratch objects are the
   * field's, so a tile's attach allocates nothing per lamp; a sun below the horizon lays nothing at all.
   */
  private lay(at: number): void {
    const index = this.order[at]!;
    const kind = this.lamps[index * LAMPS + 3]!;
    const height = LAMP.height * scaleOf(kind);
    const aim = poleAimAt(poleSun, height, this.spot);
    if (!aim) return;
    const x = this.lamps[index * LAMPS]!;
    const z = this.lamps[index * LAMPS + 1]!;
    const sin = Math.sin(aim.yaw);
    const cos = Math.cos(aim.yaw);
    // The plane's local +z runs away from the sun, so the decal's centre is half its length along it from the post's foot.
    const half = aim.length * 0.5;
    this.shadows.setMatrixAt(at, this.matrix.compose(this.at.set(x + sin * half, POLE_SHADOW.seat, z + cos * half), this.turn.setFromEuler(this.euler.set(0, aim.yaw, 0)), this.scale.set(aim.width, 1, aim.length)));
    this.darks.setX(at, aim.dark);
  }

  /**
   * Re-lays every post's shadow when the sun has moved (a preset, or Live's minute) — never on a tile's attach, and never
   * unless the sun really moved. A sun below the horizon lays none, so the decal is hidden at night.
   */
  aim(): void {
    const sun = poleSun;
    const same = Math.abs(sun.x - this.aimed.x) < 1e-4 && Math.abs(sun.y - this.aimed.y) < 1e-4 && Math.abs(sun.z - this.aimed.z) < 1e-4;
    if (same) return;
    this.aimed.x = sun.x;
    this.aimed.y = sun.y;
    this.aimed.z = sun.z;
    // The tall post's aim says whether any shadow is drawn at all; the instances carry their own lengths and darknesses.
    this.aims = poleAimAt(sun, LAMP.height, this.field);
    if (!this.aims) {
      this.shadows.visible = false;
      return;
    }
    for (let at = 0; at < this.count; at++) this.lay(at);
    this.shadows.instanceMatrix.needsUpdate = true;
    this.darks.needsUpdate = true;
    this.shadows.visible = this.count > 0;
  }

  /** One frame of the glow fades: every tile that has just attached comes up over `GLOW_FADE` seconds. */
  fade(dt: number): void {
    if (!this.fades.pending()) return;
    this.fades.step(dt, (index, share) => this.faces.setX(index, share));
    this.faces.needsUpdate = true;
  }

  /**
   * Blocks whose nearest point is beyond the haze are drawn, and the rest are not: `policy` is the preset's daytime detail
   * policy (show at the fog's 80%, hide again at 85%, with hysteresis per block), and `null` at night, where there is no
   * haze to hide them at this range: the necklace's posts are drawn all the way across the bay, as before.
   */
  cull(camera: Camera, policy: DetailPolicy | null): void {
    const view = frameView(camera);
    for (const block of this.blocks.values()) {
      const away = policy ? awayAt(sphereDepth(block.centre, block.radius, view), block.hidden, policy) : false;
      block.hidden = away;
      block.mesh.visible = !away;
    }
  }

  dispose(): void {
    for (const { mesh } of this.blocks.values()) mesh.dispose();
    this.pools.dispose();
    this.shadows.geometry.dispose();
    this.shadows.dispose();
    this.shadowMaterial.dispose();
    this.glowGeometry.dispose();
    this.postGeometry.dispose();
    this.flat.dispose();
    this.postMaterial.dispose();
    this.glowMaterial.dispose();
    this.poolMaterial.dispose();
    nightQa.instances = 0;
  }
}

/**
 * The lamps of the tiles that are in the scene (`tiles`, by name), as posts, glows and pools. Mount it inside the
 * drive world's canvas; the lamp state tells `LampLights` which lamps have been drawn.
 */
export function StreetLights({ lamps, tiles, tier, state }: { lamps: number[]; tiles: string[]; tier: NightTier; state: LampState }) {
  const buckets = useMemo(() => bucketLamps(lamps), [lamps]);
  const field = useMemo(() => new LampField(lamps, tier, buckets), [lamps, tier, buckets]);
  useEffect(() => () => field.dispose(), [field]);
  const { camera, size } = useThree();
  useEffect(() => {
    state.grid = createLampGrid(lamps);
    return () => {
      state.grid = null;
    };
  }, [lamps, state]);
  useLayoutEffect(() => {
    for (const name of tiles) field.add(name);
    state.live = new Set(tiles);
  }, [tiles, field, state]);
  useEffect(() => {
    field.poolMaterial.uniforms.uRange!.value = tier.poolRange;
  }, [tier, field]);
  // Metres per pixel at a distance of one metre: the glows' least size is in pixels of the screen. And glows and pools
  // are for the night.
  useCutoff((view, dt) => {
    // The posts are culled to the day's haze with hysteresis (G2 fix 5); at night nothing is hidden at this range, and the
    // necklace's posts are drawn across the bay as they were. The glows of a tile that has just arrived come up over a
    // second (G2 fix 2), so they never pop on at full brightness.
    field.cull(view, night.value > 0.5 ? null : haze);
    field.fade(dt);
    field.glowMaterial.uniforms.uPixel!.value = 2 / ((view as { projectionMatrix: Matrix4 }).projectionMatrix.elements[5]! * size.height);
    field.glows.visible = field.pools.visible = lampLevel.value > 0.01;
    // The posts' shadows are aimed from the sun: long at golden hour, short by day, none at night (poleShadow.ts). They
    // are light, not lamps, so they are drawn whatever the lamps are doing: the day has the sharpest ones.
    field.aim();
    field.shadows.visible = field.aims !== null && night.value < 0.9;
  });
  return (
    <>
      <primitive object={field.posts} />
      <primitive object={field.glows} />
      <primitive object={field.pools} />
      <primitive object={field.shadows} />
    </>
  );
}

// ---- the real lights ----

/** The real lights' brightness: 25, the old 40 read once Night's exposure (1.3) and the LED colour's luminance (×1.21)
 *  are counted (G1 fix 3). Their reach is unchanged. */
export const LIGHT = { color: LAMP_COLOR, intensity: 25, reach: 24 };
/** How often the lights are given to the lamps nearest the camera (s). */
const REASSIGN_EVERY = 0.25;
/** How fast a light goes out and comes on as it moves to another lamp (1 per second: a full change in this many). */
const FADE_PER_SECOND = 6;
const RANGE = 150;

type Slot = { emitter: LightEmitter | null; lamp: number; target: number; fade: number };

function LampLight({ index, slots }: { index: number; slots: RefObject<Slot[]> }) {
  const emitter = useLight({ kind: 'point', color: LIGHT.color, intensity: 0, distance: LIGHT.reach, decay: 2 });
  useEffect(() => {
    const slot = slots.current?.[index];
    if (slot) slot.emitter = emitter;
    return () => {
      const slot = slots.current?.[index];
      if (slot) slot.emitter = null;
    };
  }, [emitter, index, slots]);
  return <object3D ref={emitter.ref as RefObject<Object3D>} />;
}

/**
 * `count` real lights, through runek's light pool (`<World lightBudget>` with at least that many points), each held
 * on a lamp near the camera. Every 0.25 s the nearest lamps in front of it (from the grid) are picked; a light whose lamp
 * is still among them stays, the others go out over a sixth of a second, move, and come on at their new one. Mount it
 * with the world, before its shaders are compiled: the lights are in the scene from the start, dark by day and where
 * there is no lamp, and their number never changes.
 */
export function LampLights({ count, state }: { count: number; state: LampState }) {
  const slots = useRef<Slot[]>([]);
  if (slots.current.length !== count) slots.current = Array.from({ length: count }, () => ({ emitter: null, lamp: -1, target: -1, fade: 0 }));
  const since = useRef(REASSIGN_EVERY);
  const forward = useMemo(() => new Vector3(), []);

  useEffect(() => {
    nightQa.lights = () => {
      const assigned = slots.current.filter(({ lamp, fade }) => lamp >= 0 && fade > 0.5);
      return { count, assigned: assigned.length, at: assigned.map(({ lamp }) => [state.grid!.lamps[lamp * LAMPS]!, state.grid!.lamps[lamp * LAMPS + 1]!] as [number, number]) };
    };
    return () => void (nightQa.lights = () => ({ count: 0, assigned: 0, at: [] }));
  }, [count, state]);

  useFrame(({ camera }, dt) => {
    const { grid, live } = state;
    since.current += dt;
    if (grid && lampLevel.value > 0.01 && since.current >= REASSIGN_EVERY) {
      since.current = 0;
      camera.getWorldDirection(forward);
      const flat = Math.hypot(forward.x, forward.z) || 1;
      const lamps = grid.lamps;
      const picks = nearestLamps(grid, { x: camera.position.x, z: camera.position.z, dx: forward.x / flat, dz: forward.z / flat }, count, {
        range: RANGE,
        include: (index) => live.has(tileName(Math.floor(lamps[index * LAMPS]! / TILE), Math.floor(lamps[index * LAMPS + 1]! / TILE))),
      });
      const free: Slot[] = [];
      const wanted = new Set(picks);
      for (const slot of slots.current) {
        if (wanted.has(slot.target)) wanted.delete(slot.target);
        else free.push(slot);
      }
      for (const slot of free) {
        const next = wanted.values().next();
        slot.target = next.done ? -1 : next.value;
        if (!next.done) wanted.delete(next.value);
      }
    } else if (lampLevel.value <= 0.01) {
      for (const slot of slots.current) slot.target = -1;
    }
    for (const slot of slots.current) {
      const { emitter } = slot;
      if (!emitter) continue;
      if (slot.lamp !== slot.target) {
        slot.fade = Math.max(0, slot.fade - dt * FADE_PER_SECOND);
        if (slot.fade === 0) {
          slot.lamp = slot.target;
          if (slot.lamp >= 0 && state.grid && emitter.ref.current) {
            const head = headOf(state.grid.lamps, slot.lamp);
            emitter.ref.current.position.set(head.x, head.y - 0.4, head.z);
          }
        }
      } else if (slot.lamp >= 0) slot.fade = Math.min(1, slot.fade + dt * FADE_PER_SECOND);
      emitter.intensity = LIGHT.intensity * slot.fade * lampLevel.value;
    }
  });

  return (
    <>
      {Array.from({ length: count }, (_, k) => (
        <LampLight key={k} index={k} slots={slots} />
      ))}
    </>
  );
}
