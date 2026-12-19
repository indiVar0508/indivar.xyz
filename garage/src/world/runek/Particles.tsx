// A procedural particle component in runek's style (M4 S6): one InstancedMesh of camera-facing quads, a fixed ring per
// emitter, a soft sprite drawn in code, and a simulation that allocates nothing per frame. It is the shared system the
// drive's sea spray, tyre smoke and exhaust puffs all draw from; the effects' signals are wired in src/world/Effects.tsx,
// never here — this component knows only the three presets below and the imperative `spawn` calls it is given.
//
// One mesh, not one per kind: the launch note's budget is one or two draw calls for every particle in the frame, so all
// three effects share the one InstancedMesh, the one ShaderMaterial and therefore the one shader program. Different
// effects are different ring ranges and different presets, not different geometry.
//
// WebGL only: the shader below is GLSL and has no TSL twin yet (the drive runs WebGL only in M4).
//
// Lighting: the sprite is tinted by the world's own lights, read from the scene each frame (the sun, the hemisphere and
// the ambient), so smoke is warm at golden hour and almost black at night without any preset knowledge here. Fog is the
// scene's linear fog, mixed after the tone mapping as the ocean does.

import { useFrame, useThree } from '@react-three/fiber';
import { sub, useWorld } from '@runek/core';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import {
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  Fog,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  NormalBlending,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  UnsignedByteType,
  Vector3,
  type AmbientLight,
  type DirectionalLight,
  type HemisphereLight,
} from 'three';
import { clearField, createField, rngFrom, softSprite, spawnParticle, stepField, type ParticleField, type ParticleSpawn } from './particles';

/** The emitters a kind gets by default: one per wheel for smoke, one per nearby revetment sample for spray, one per
 *  nearby vehicle for exhaust. */
export const DEFAULT_EMITTERS = { smoke: 4, spray: 18, exhaust: 8 } as const;
/** How many particles each emitter keeps in its ring by default: enough for a burst, small enough that the whole field
 *  stays inside a few hundred instances. */
export const DEFAULT_RINGS = { smoke: 30, spray: 8, exhaust: 6 } as const;
/** The default total the rings add up to is 4×30 + 18×8 + 8×6 = 312, inside this capacity. */
export const DEFAULT_CAPACITY = 512;

export type ParticlesProps = {
  /** Where the field's origin sits: particles are spawned in world space, so this stays [0, 0, 0] in the drive. */
  position?: [number, number, number];
  /** The field's own rotation (radians, xyz): only affects the instanced mesh, never the simulation. */
  rotation?: [number, number, number];
  /** The seed of every emitter's spawn stream and of the sprite's own noise: the same seed and the same spawn calls give
   *  the same frame. */
  seed?: number;
  /** The most particles the field can hold, across every emitter. The rings are clamped to it. */
  capacity?: number;
  /** How many emitters each effect kind gets (smoke, spray, exhaust), in that order. */
  emit?: { smoke?: number; spray?: number; exhaust?: number };
  /** How many ring slots each emitter gets, by kind. The total is clamped to `capacity`. */
  ring?: { smoke?: number; spray?: number; exhaust?: number };
  /** The soft sprite's side in pixels: 16–256, drawn in code from `seed`. */
  spriteSize?: number;
};

/** What the app calls on the mounted component: one method an effect preset. Emitter numbers are local to their kind.
 *  The numbers are passed one by one rather than as an object, so a spawn in a frame allocates nothing. */
export type ParticlesHandle = {
  /** Tyre smoke at a contact patch: the patch's world position and velocity, and how hard the tyre is sliding (0..1). */
  smoke(emitter: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, strength: number): void;
  /** Sea spray thrown off the stone: the sample's world position, the seaward normal (unit xz) and the burst's strength. */
  spray(emitter: number, x: number, y: number, z: number, nx: number, nz: number, strength: number): void;
  /** An exhaust puff: the tailpipe's world position, the vehicle's backward direction (unit xz), the strength and how
   *  dark the vehicle's smoke is (0 a petrol car, 1 a bus's diesel). */
  exhaust(emitter: number, x: number, y: number, z: number, bx: number, bz: number, strength: number, dark: number): void;
  /** Empties every ring (a car reset, or a cut to black). */
  clear(): void;
  /** Live particles now (the mesh's instance count). */
  readonly count: number;
  /** Live particles by kind, smoke, spray, exhaust: what the QA probe checks when all three run at once. */
  counts(): [number, number, number];
  /** QA only: the screen position, radius and alpha of the live particles (up to 60), so a shot's pixels can be measured
   *  where the effect actually is rather than by a full-frame diff against an animated sea. */
  spots(): { x: number; y: number; radius: number; alpha: number; kind: number }[];
};

/** What the QA hooks read of the particles (S6): live instances, spawns and the draw call they cost. */
export const particleStats = { live: 0, spawned: 0, drawn: 0 };

/** QA only: freeze the simulation so a screenshot and the particle positions written beside it are the same frame. The
 *  uniforms, the light and the fog still update; no particle moves and nothing spawns while this is on. */
export const particlePause = { on: false };

/** The linear colours the presets start from and fade to. They are multiplied by the world's light in the shader. */
const SMOKE = { from: [0.52, 0.5, 0.47] as [number, number, number], to: [0.33, 0.32, 0.31] as [number, number, number] };
const SPRAY = { from: [0.82, 0.86, 0.88] as [number, number, number], to: [0.58, 0.63, 0.66] as [number, number, number] };
const EXHAUST = { from: [0.4, 0.39, 0.37] as [number, number, number], to: [0.27, 0.27, 0.27] as [number, number, number] };

const VERTEX = /* glsl */ `
  attribute vec3 aCenter;
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aSeed;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;
  varying float vDepth;
  uniform float uPixelsPerMetre;
  uniform float uMaxPixels;

  // Camera-facing quads: the centre is moved to view space, the quad's own vertex is added there, so the billboard is
  // always square to the camera without a matrix written per particle on the CPU. A particle close enough to the lens to
  // cover more than uMaxPixels is shrunk, which caps the overdraw a single puff can cost (the iGPU's real risk).
  void main() {
    vec4 view = modelViewMatrix * vec4(aCenter, 1.0);
    float size = aSize;
    float metresPerPixel = max(0.0001, -view.z) / uPixelsPerMetre;
    float pixels = size / metresPerPixel;
    if (pixels > uMaxPixels) size = uMaxPixels * metresPerPixel;
    view.xy += position.xy * size;
    vUv = uv;
    vColor = aColor;
    vAlpha = aAlpha;
    vSeed = aSeed;
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uSprite;
  uniform vec3 uLight;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;
  varying float vDepth;

  void main() {
    vec4 tex = texture2D(uSprite, vUv);
    float alpha = tex.a * vAlpha;
    if (alpha < 0.004) discard;
    // The self-lit share: the spray keeps a little of the sky at night (white water reads against the dark sea), while
    // smoke and exhaust are lit by the world's sun and ambient alone.
    vec3 colour = tex.rgb * vColor * (uLight + vec3(vSeed * 0.5));
    gl_FragColor = vec4(colour, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // The scene's linear fog, after the output chunks and in the renderer's output space (the ocean's own order).
    float fogF = smoothstep(uFogNear, uFogFar, vDepth);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fogF);
    gl_FragColor.a = mix(gl_FragColor.a, 1.0, fogF);
  }
`;

/** The lights the tint follows, cached on mount: the drive's LightRig is its own, so this reads its objects rather than
 *  runek's sun (which the preset overrides). The same objects are written when a preset changes; nothing is rebuilt. */
type Lighting = { sun: DirectionalLight | null; hemisphere: HemisphereLight | null; ambient: AmbientLight | null };

/**
 * A procedural, seeded particle field: one InstancedMesh of camera-facing soft quads, one ring buffer per emitter, and
 * an imperative handle that spawns the smoke, spray and exhaust presets. Render it with no props and it draws nothing
 * until it is spawned into; call `clear()` when the world is reset.
 */
export function Particles({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  seed = 11,
  capacity = DEFAULT_CAPACITY,
  emit = DEFAULT_EMITTERS,
  ring = DEFAULT_RINGS,
  spriteSize = 128,
  ref,
}: ParticlesProps & { ref?: Ref<ParticlesHandle> }) {
  const { unit } = useWorld();
  const scene = useThree((state) => state.scene);
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);

  // The rings, clamped to the one capacity: smoke, then spray, then exhaust, so the emitter's global index is its kind's
  // offset plus its local number. A total over capacity shrinks each ring proportionally, so the field is bounded by
  // construction whatever the props ask for.
  const layout = useMemo(() => {
    const kinds = ['smoke', 'spray', 'exhaust'] as const;
    const counts = kinds.map((kind) => Math.max(1, Math.round(emit[kind] ?? DEFAULT_EMITTERS[kind])));
    const sizes = kinds.map((kind) => Math.max(1, Math.round(ring[kind] ?? DEFAULT_RINGS[kind])));
    let total = counts.reduce((sum, n, i) => sum + n * sizes[i]!, 0);
    if (total > capacity) {
      const scale = capacity / total;
      for (let i = 0; i < sizes.length; i++) sizes[i] = Math.max(1, Math.floor(sizes[i]! * scale));
      total = counts.reduce((sum, n, i) => sum + n * sizes[i]!, 0);
      // The rounding can still leave a ring over the line: trim the last ones.
      while (total > capacity) {
        const i = sizes.findIndex((size) => size > 1);
        if (i < 0) break;
        sizes[i]!--;
        total -= counts[i]!;
      }
    }
    const rings: number[] = [];
    for (let kind = 0; kind < kinds.length; kind++) for (let i = 0; i < counts[kind]!; i++) rings.push(sizes[kind]!);
    const offsets = [0, counts[0]!, counts[0]! + counts[1]!];
    return { counts, offsets, rings };
  }, [emit, ring, capacity]);

  const field = useMemo(() => createField(layout.rings), [layout]);
  // One seeded stream per emitter: a wheel's jitter cannot depend on how many puffs a bus made earlier.
  const streams = useMemo(() => layout.rings.map((_, i) => rngFrom(sub(seed, i + 1))), [layout, seed]);

  const sprite = useMemo(() => {
    const { pixels, size } = softSprite(spriteSize, seed);
    const texture = new DataTexture(pixels, size, size, RGBAFormat, UnsignedByteType);
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = ClampToEdgeWrapping;
    texture.wrapT = ClampToEdgeWrapping;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  }, [spriteSize, seed]);

  // One geometry, one material, one program for every effect.
  const geometry = useMemo(() => {
    const plane = new PlaneGeometry(1, 1);
    const centre = new InstancedBufferAttribute(field.drawPos, 3);
    const size = new InstancedBufferAttribute(field.drawSize, 1);
    const colour = new InstancedBufferAttribute(field.drawTint, 3);
    const alpha = new InstancedBufferAttribute(field.drawAlpha, 1);
    const phase = new InstancedBufferAttribute(field.drawSeed, 1);
    for (const attribute of [centre, size, colour, alpha, phase]) {
      attribute.setUsage(DynamicDrawUsage);
      // The simulation rewrites every live particle each step, so the buffer is uploaded again each frame.
      attribute.needsUpdate = true;
    }
    plane.setAttribute('aCenter', centre);
    plane.setAttribute('aSize', size);
    plane.setAttribute('aColor', colour);
    plane.setAttribute('aAlpha', alpha);
    plane.setAttribute('aSeed', phase);
    return plane;
  }, [field]);

  const material = useMemo(
    () =>
      new ShaderMaterial({
        name: 'particles',
        uniforms: {
          uSprite: { value: sprite },
          uLight: { value: new Color(1, 1, 1) },
          uFogColor: { value: new Color('#ffffff') },
          uFogNear: { value: 1e6 },
          uFogFar: { value: 1e7 },
          uPixelsPerMetre: { value: 500 },
          uMaxPixels: { value: 220 },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: DoubleSide,
        // Normal blending, not additive: smoke must darken what is behind it as its alpha falls, and the spray reads as
        // white water rather than a glow.
        blending: NormalBlending,
      }),
    [sprite],
  );

  const mesh = useRef<InstancedMesh>(null);

  useEffect(() => {
    if (mesh.current) mesh.current.count = 0;
  }, []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
      sprite.dispose();
    },
    [geometry, material, sprite],
  );

  // The lights are the scene's own: found once, read every frame. A world with no lights (the component used on its own)
  // falls back to a neutral tint, so it still draws something sensible.
  const lighting = useRef<Lighting>({ sun: null, hemisphere: null, ambient: null });
  useLayoutEffect(() => {
    const found: Lighting = { sun: null, hemisphere: null, ambient: null };
    scene.traverse((object) => {
      if ((object as DirectionalLight).isDirectionalLight) found.sun ??= object as DirectionalLight;
      else if ((object as HemisphereLight).isHemisphereLight) found.hemisphere ??= object as HemisphereLight;
      else if ((object as AmbientLight).isAmbientLight) found.ambient ??= object as AmbientLight;
    });
    lighting.current = found;
  }, [scene]);

  // One reusable spawn template: the handle fills it and spawnParticle reads it, so a frame of spawning allocates nothing.
  const template = useMemo<ParticleSpawn>(
    () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size0: 0.2, size1: 1, alpha: 0.4, drag: 1, lift: 0, from: [1, 1, 1], to: [1, 1, 1] }),
    [],
  );

  useImperativeHandle(
    ref,
    () => {
      // Fills the one reusable spawn template (no object is made per spawn) and asks the field for a slot.
      const spawn = (emitter: number, preset: 'smoke' | 'spray' | 'exhaust'): void => {
        const r = streams[emitter];
        if (!r) return;
        const s = template;
        if (preset === 'smoke') {
          s.x += (r() - 0.5) * 0.2 * unit;
          s.z += (r() - 0.5) * 0.2 * unit;
          s.vx += (r() - 0.5) * 0.7;
          s.vz += (r() - 0.5) * 0.7;
          s.vy += 0.35 + r() * 0.9;
          s.life = 0.85 + s.alpha * 1.7 + r() * 0.3;
          s.size0 = 0.26 + r() * 0.14;
          s.size1 = 1.2 + 1.7 * s.alpha + r() * 0.4;
          s.drag = 1.25;
          s.lift = 0.5;
          s.from = SMOKE.from;
          s.to = SMOKE.to;
        } else if (preset === 'spray') {
          s.x += (r() - 0.5) * 0.5 * unit;
          s.y += r() * 0.3 * unit;
          s.z += (r() - 0.5) * 0.5 * unit;
          // Thrown up and seaward: the horizontal push is the seaward normal plus a little alongshore scatter.
          s.vx = s.vx * (0.7 + r() * 1.2);
          s.vz = s.vz * (0.7 + r() * 1.2);
          s.vy = 2.6 + r() * 2.4;
          s.life = 0.6 + s.alpha * 1.3 + r() * 0.2;
          s.size0 = 0.24 + r() * 0.14;
          s.size1 = 1.0 + 0.8 * s.alpha + r() * 0.25;
          s.drag = 0.55;
          s.lift = -5.5;
          s.from = SPRAY.from;
          s.to = SPRAY.to;
        } else {
          s.x += (r() - 0.5) * 0.1 * unit;
          s.z += (r() - 0.5) * 0.1 * unit;
          s.vx = s.vx * (0.9 + r() * 0.8) + (r() - 0.5) * 0.25;
          s.vz = s.vz * (0.9 + r() * 0.8);
          s.vy = 0.25 + r() * 0.4;
          s.life = 0.5 + s.alpha * 1.6 + r() * 0.2;
          s.size0 = 0.12 + r() * 0.07;
          s.size1 = 0.5 + 0.8 * s.alpha + r() * 0.15;
          s.drag = 2.1;
          s.lift = 0.35;
          s.from = EXHAUST.from;
          s.to = EXHAUST.to;
        }
        // `self` is the share of the sky the particle carries: the spray is white water, the smoke and exhaust are
        // surfaces lit only by the world's lights (so they go dark at night and warm at golden hour).
        spawnParticle(field, emitter, s, preset === 'spray' ? 0.85 : preset === 'smoke' ? 0.12 : 0.06);
        particleStats.spawned++;
      };
      return {
        smoke(emitter, x, y, z, vx, vy, vz, strength) {
          const at = layout.offsets[0]! + Math.abs(emitter | 0) % layout.counts[0]!;
          template.x = x;
          template.y = y;
          template.z = z;
          template.vx = vx;
          template.vy = vy;
          template.vz = vz;
          template.alpha = 0.24 + 0.38 * Math.min(1, Math.max(0, strength));
          spawn(at, 'smoke');
        },
        spray(emitter, x, y, z, nx, nz, strength) {
          const at = layout.offsets[1]! + Math.abs(emitter | 0) % layout.counts[1]!;
          const push = 0.6 + 1.4 * Math.min(1, Math.max(0, strength));
          template.x = x;
          template.y = y;
          template.z = z;
          template.vx = nx * push;
          template.vy = 0;
          template.vz = nz * push;
          template.alpha = 0.32 + 0.4 * Math.min(1, Math.max(0, strength));
          spawn(at, 'spray');
        },
        exhaust(emitter, x, y, z, bx, bz, strength, dark) {
          const at = layout.offsets[2]! + Math.abs(emitter | 0) % layout.counts[2]!;
          const push = 0.7 + 1.3 * Math.min(1, Math.max(0, strength));
          template.x = x;
          template.y = y;
          template.z = z;
          template.vx = bx * push;
          template.vy = 0;
          template.vz = bz * push;
          template.alpha = (0.16 + 0.3 * Math.min(1, Math.max(0, strength))) * (1 - 0.25 * Math.min(1, Math.max(0, dark)));
          spawn(at, 'exhaust');
        },
        clear() {
          clearField(field);
          particleStats.live = 0;
        },
        get count() {
          return field.live;
        },
        spots() {
          const found: { x: number; y: number; radius: number; alpha: number; kind: number }[] = [];
          if (!camera) return found;
          const width = gl.domElement.width;
          const height = gl.domElement.height;
          const world = new Vector3();
          for (let kind = 0; kind < 3; kind++) {
            const first = kind === 0 ? 0 : layout.offsets[kind - 1]! + layout.counts[kind - 1]!;
            const last = first + layout.counts[kind]!;
            for (let e = first; e < last; e++) {
              const ring = field.emitters[e]!;
              for (let i = ring.start; i < ring.start + ring.capacity; i++) {
                if (field.life[i]! <= 0 || field.age[i]! >= field.life[i]!) continue;
                world.set(field.px[i]!, field.py[i]!, field.pz[i]!).project(camera);
                if (world.z < -1 || world.z > 1) continue;
                const depth = Math.max(0.2, camera.position.distanceTo(new Vector3(field.px[i]!, field.py[i]!, field.pz[i]!)));
                const px = ((world.x + 1) / 2) * width;
                const py = ((1 - world.y) / 2) * height;
                const t = field.age[i]! / field.life[i]!;
                const size = field.size0[i]! + (field.size1[i]! - field.size0[i]!) * t;
                found.push({ x: Math.round(px), y: Math.round(py), radius: Math.round((size * material.uniforms.uPixelsPerMetre!.value) / depth / 2), alpha: field.alpha[i]! * Math.pow(1 - t, 1.4), kind });
                if (found.length >= 60) return found;
              }
            }
          }
          return found;
        },
        counts() {
          const out: [number, number, number] = [0, 0, 0];
          for (let kind = 0; kind < 3; kind++) {
            const first = kind === 0 ? 0 : layout.offsets[kind - 1]! + layout.counts[kind - 1]!;
            const last = first + layout.counts[kind]!;
            for (let e = first; e < last; e++) {
              const ring = field.emitters[e]!;
              for (let i = ring.start; i < ring.start + ring.capacity; i++) if (field.life[i]! > 0 && field.age[i]! < field.life[i]!) out[kind]!++;
            }
          }
          return out;
        },
      } satisfies ParticlesHandle;
    },
    [field, layout, streams, template, unit, camera, gl, material],
  );

  const light = useMemo(() => new Color(1, 1, 1), []);
  const fogColour = useMemo(() => new Color('#ffffff'), []);
  useFrame((state, delta) => {
    const dt = Math.min(0.1, delta);
    // The field steps once a frame; the attributes are the compacted arrays, so the count is the only draw state.
    const live = particlePause.on ? field.live : stepField(field, dt);
    particleStats.live = live;
    if (mesh.current) {
      mesh.current.count = live;
      // Nothing live, nothing drawn: at rest the field costs no draw call and no triangles (the night's ceiling is close).
      mesh.current.visible = live > 0;
      if (live > 0) {
        const attributes = geometry.attributes;
        for (const name of ['aCenter', 'aSize', 'aColor', 'aAlpha', 'aSeed']) {
          const attribute = attributes[name] as InstancedBufferAttribute | undefined;
          if (attribute) attribute.needsUpdate = true;
        }
      }
      particleStats.drawn = live > 0 ? 1 : 0;
    }
    // The world's own light, as a tint: sun + sky fill + ambient, so golden hour is warm and the night is nearly black.
    // A floor keeps the white water (and the smoke under the lamps) readable after dark: a particle is not a lit surface,
    // and at the night's 0.1 it would vanish against the sea's own lit foam.
    const { sun, hemisphere, ambient } = lighting.current;
    const a = ambient ? ambient.intensity : 0.22;
    const h = hemisphere ? hemisphere.intensity : 0.3;
    const d = sun ? sun.intensity : 1.1;
    const channel = (ambientColor: number, skyColor: number, sunColor: number): number =>
      Math.max(
        0.18,
        0.04 + ambientColor * a + skyColor * h * 0.55 + sunColor * d * 0.2,
      );
    light.setRGB(
      channel(ambient ? ambient.color.r : 1, hemisphere ? hemisphere.color.r : 0.7, sun ? sun.color.r : 1),
      channel(ambient ? ambient.color.g : 1, hemisphere ? hemisphere.color.g : 0.8, sun ? sun.color.g : 0.97),
      channel(ambient ? ambient.color.b : 1, hemisphere ? hemisphere.color.b : 1, sun ? sun.color.b : 0.9),
    );
    material.uniforms.uLight!.value.copy(light);
    const fog = state.scene.fog;
    if (fog instanceof Fog) {
      fog.color.getRGB(fogColour, state.gl.outputColorSpace);
      material.uniforms.uFogColor!.value.copy(fogColour);
      material.uniforms.uFogNear!.value = fog.near;
      material.uniforms.uFogFar!.value = fog.far;
    }
    // How many pixels a metre is at the camera's centre: the screen-space cap on a puff's size (overdraw, not count).
    const perspective = camera as { fov?: number };
    const fov = ((perspective.fov ?? 50) * Math.PI) / 180;
    material.uniforms.uPixelsPerMetre!.value = gl.domElement.height / (2 * Math.tan(fov / 2));
  });

  return (
    <instancedMesh
      ref={mesh}
      args={[geometry, material, Math.max(1, field.capacity)]}
      position={position}
      rotation={rotation}
      frustumCulled={false}
      // After the transparent ocean: both write no depth, so draw order is what keeps a puff in front of the water.
      renderOrder={4}
    />
  );
}

// A component that draws only what it is spawned into: a streamed world must mount its app's own effects, not this.
Particles.stream = false;
