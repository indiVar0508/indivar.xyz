import { useFrame } from '@react-three/fiber'
import { lazyModule, useNodeRenderer, useWorld, type Vec3 } from '@runek/core'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { WaterShape } from './nodes/water'
import { FOG_DEPTH_GLSL } from './fogDepth'
import { normalGlsl, patchNormalGlsl } from './waveNormal'
import { FOAM_CLASS_MODE, FOAM_GLSL } from './foam'
import { SHORE_FIELD_GLSL } from '../shoreField'
import { shoreUniforms } from '../shoreTexture'

// The WebGPU (TSL) twin of the shader below, loaded only under a node renderer.
const waterNodes = lazyModule(() => import('./nodes/water'))
const WATER: WaterShape = {
  freq: [0.045, 0.035, 0.018, 0.06, 0.09],
  chop: 1.4,
  eps: 1.5,
  world: true,
  sky: 0.35,
  ripple: 0.6,
  glint: [80, 0.8],
  crest: 0.35,
  alpha: [0.86, 0.14],
  fog: true,
}

export interface OceanProps {
  position?: Vec3
  rotation?: Vec3
  /** Accepted for the component contract; this component has no seeded variation yet. */
  seed?: number
  /** Plane size `[width, depth]`, in units. With `follow` on (the default) this patch tracks
   *  the camera, so keep it large enough to reach past the world fog. */
  size?: [number, number]
  /** Defaults to the world palette's `waterDeep` slot. */
  colorDeep?: string
  /** Defaults to the world palette's `waterShallow` slot. */
  colorShallow?: string
  /** Direction the sun glint comes from; pair with your Sky's `sunPosition`. */
  sunPosition?: Vec3
  waveHeight?: number
  waveSpeed?: number
  segments?: number
  /** Track the camera horizontally for an endless sea (default true). Set false to pin it. */
  follow?: boolean
  /** Local: the glint's colour (raw RGB, as the shader writes it); the default is the warm sun's. A cool one is a moon's. */
  glintColor?: Vec3
  /** Local: how tight the glint is (default 80); a lower one spreads it. */
  glintPower?: number
  /** Local: how bright the glint is (default 0.8). */
  glintStrength?: number
  /** Local: how much finer ripples tilt the water for the glint alone (default 0); at night this turns a point of light
   *  into the long path a low moon leaves across a bay. */
  glintRipple?: number
  /** Local: the sky's tint on the water at grazing angles (raw RGB). */
  skyColor?: Vec3
  /** Local: how much fine ripple varies the surface normal across the water (C1 fix 7; default 0). It is worked out per
   *  pixel from the world position, so it adds no geometry, and it is strongest near the camera. */
  ripple?: number
  /** Local: a flat plane this wide (default 14000) under the patch, in the same colours, so the sea reaches the horizon
   *  when the fog is far (the patch alone ends at its size). 0 for none. */
  farSize?: number
  /** Local: the shore the white water breaks on, in world [x, z] metres — the revetment's outer edge (area.json's
   *  `seaface.revetment`). Empty: no foam at all. */
  shore?: readonly (readonly [number, number])[]
  /** Local: the foam's colour (raw RGB), and how much of it there is (default 1). The preset gives both: near-white by
   *  day, a faint grey-blue at night. */
  foamColor?: Vec3
  foamStrength?: number
}

// Long, slow ocean swells (lower frequencies than a Lake's chop), shared by the patch's vertices and the far plane's pixels.
const WAVES = /* glsl */ `
  float waveH(vec2 q, float t) {
    float w1 = sin(q.x * 0.045 + t) * cos(q.y * 0.035 + t * 0.8);
    float w2 = sin(q.x * 0.018 - t * 0.7) * sin(q.y * 0.06 + t);
    float w3 = sin((q.x + q.y) * 0.09 + t * 1.4) * 0.25;
    return (w1 + w2 + w3) * 0.5;
  }
`

const VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uWaveHeight;
  uniform float uWaveSpeed;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vWave;

  ${WAVES}

  void main() {
    float t = uTime * uWaveSpeed;
    // World-space horizontal coords of the undisplaced vertex, so the swells stay put in the
    // world even as the mesh follows the camera (no swimming).
    vec2 wxz = (modelMatrix * vec4(position.x, position.y, 0.0, 1.0)).xz;
    float h = waveH(wxz, t);
    vWave = h;

    vec3 p = position;
    p.z += h * uWaveHeight;

    float eps = 1.5;
    float hx = waveH(wxz + vec2(eps, 0.0), t);
    float hy = waveH(wxz + vec2(0.0, eps), t);
    // The plane's local y runs along the world's -z (it is turned -90 deg about x), so the world's z slope enters the
    // local normal with the opposite sign: (-dh/dx, +dh/dz, 1), which patchNormalGlsl writes (its test guards it).
    vec3 n = ${patchNormalGlsl('(hx - h) * uWaveHeight / eps', '(hy - h) * uWaveHeight / eps')};
    vNormal = normalize(mat3(modelMatrix) * n);

    vWorldPos = (modelMatrix * vec4(p, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
  }
`

const FAR_VERTEX = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vWave;
  void main() {
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    vNormal = vec3(0.0, 1.0, 0.0);
    vWave = 0.0;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
  }
`

const FRAGMENT = /* glsl */ `
  uniform vec3 uColorDeep;
  uniform vec3 uColorShallow;
  uniform vec3 uSunDir;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform vec3 uGlintColor;
  uniform float uGlintPower;
  uniform float uGlintStrength;
  uniform float uGlintRipple;
  uniform float uRipple;
  uniform vec3 uSkyColor;
  uniform float uTime;
  uniform float uWaveHeight;
  uniform float uWaveSpeed;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vWave;

  ${SHORE_FIELD_GLSL}

  ${FOAM_GLSL}

  #ifdef FAR
  ${WAVES}
  #endif

  void main() {
    #ifdef FAR
    // The far plane has no vertices to carry the swells: the same waves, per pixel.
    float ft = uTime * uWaveSpeed;
    float fh = waveH(vWorldPos.xz, ft);
    float fx = waveH(vWorldPos.xz + vec2(1.5, 0.0), ft);
    float fy = waveH(vWorldPos.xz + vec2(0.0, 1.5), ft);
    vec3 n = ${normalGlsl('(fx - fh) * uWaveHeight / 1.5', '(fy - fh) * uWaveHeight / 1.5')};
    float vWaveF = fh;
    #else
    vec3 n = normalize(vNormal);
    float vWaveF = vWave;
    #endif
    vec3 viewDir = normalize(cameraPosition - vWorldPos);

    // C1 fix 7: a finer ripple than the swells, per pixel, so the surface's normal varies along the water instead of
    // reading as one sheet of coloured plastic. It fades with distance (the swells carry the far water) and costs no
    // geometry: the same fragment, inside the same program.
    vec3 nd = n;
    if (uRipple > 0.001) {
      float closeness = 1.0 - smoothstep(35.0, 260.0, distance(cameraPosition, vWorldPos));
      vec2 q = vWorldPos.xz;
      float rt = uTime * 0.9;
      float rx = sin(dot(q, vec2(2.1, 1.4)) + rt) + 0.6 * sin(dot(q, vec2(-1.3, 2.9)) - rt * 0.7);
      float rz = sin(dot(q, vec2(1.7, -2.2)) + rt * 1.1) + 0.6 * sin(dot(q, vec2(2.6, 1.1)) + rt * 0.6);
      nd = normalize(n + vec3(rx, 0.0, rz) * uRipple * 0.055 * (0.3 + 0.7 * closeness));
    }

    float m = smoothstep(-1.0, 1.0, vWaveF);
    vec3 col = mix(uColorDeep, uColorShallow, m);

    // sky tint at grazing angles: 0.35 rather than 0.5, so the water keeps its blue-green instead of turning into the
    // sky's own colour at the camera (C1 fix 7).
    float fresnel = pow(1.0 - max(dot(nd, viewDir), 0.0), 3.0);
    col = mix(col, uSkyColor, fresnel * 0.35);

    // The first 15–25 m of water from the stone is murky: silt and weed churned up at the sea face, blending into the slate
    // offshore. It is the same baked field the foam reads (shoreField.ts), so it follows the coast exactly, and it stops
    // before the swell and the glitter, which are a later task's.
    if (uFieldReady > 0.5) {
      float murk = 1.0 - smoothstep(8.0, 24.0, shoreDistance(vWorldPos.xz));
      col = mix(col, uNearShoreColor, murk * uNearShore);
    }

    // sun glint
    vec3 gn = nd;
    if (uGlintRipple > 0.0) {
      vec2 q = vWorldPos.xz;
      float ft2 = uTime * 1.3;
      // Several crossing ripples, not a grid of them, so the path breaks up like glitter.
      vec2 rp = 0.5 * vec2(
        sin(dot(q, vec2(1.3, 0.8)) + ft2) + 0.7 * sin(dot(q, vec2(-0.7, 1.9)) - ft2 * 0.8) + 0.5 * sin(dot(q, vec2(2.3, -1.1)) + ft2 * 1.4),
        sin(dot(q, vec2(0.9, -1.5)) - ft2) + 0.7 * sin(dot(q, vec2(1.7, 1.2)) + ft2 * 1.2) + 0.5 * sin(dot(q, vec2(-2.1, 0.6)) - ft2 * 0.7)
      );
      gn = normalize(nd + vec3(rp.x, 0.0, rp.y) * uGlintRipple * (1.0 - smoothstep(40.0, 250.0, distance(cameraPosition, vWorldPos))));
    }
    vec3 r = reflect(-uSunDir, gn);
    float glint = pow(max(dot(r, viewDir), 0.0), uGlintPower);
    col += uGlintColor * glint * uGlintStrength;

    // crest brighten
    col += pow(max(m - 0.6, 0.0), 2.0) * 0.35;

    float alpha = 0.86 + fresnel * 0.14;

    // The white water among the outer tetrapods (foam.ts): a band out from the revetment's edge, broken by the swell's
    // phase and two octaves of noise, drawn over the water and more opaque than it.
    float foam = foamAt(vWorldPos.xz, uTime, vWaveF);
    col = mix(col, uFoamColor, foam * uFoamStrength);
    alpha = mix(alpha, 1.0, foam * uFoamStrength);

    // The composition pass's class mode (?qa&classes): the very same field, drawn as one exact colour a class, so the foam
    // the shipped frame shows is the foam that is counted (composition.tsx). No tone mapping, no fog: the pass wants the
    // palette's bytes.
    if (uClassMode > 0.5) {
      // A quarter of the foam's cover is where the water is visibly white: the class counts the foam the frame shows, not
      // only where it is at its fullest.
      gl_FragColor = vec4(foam > 0.25 ? vec3(1.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0), 1.0);
      #include <colorspace_fragment>
      return;
    }

    gl_FragColor = vec4(col, alpha);
    // The one tone mapping (G1), applied once: the sea is drawn through the same pipeline as the world.
    #include <tonemapping_fragment>
    #include <colorspace_fragment>

    // The fog is mixed AFTER both chunks, in the renderer's output space, as three's standard materials do: uFogColor
    // is uploaded already in that space (getRGB with outputColorSpace), so the far sea meets the background exactly
    // instead of being tone-mapped a second time. The distance is three's own (view-space depth, vFogDepth), not the
    // distance to the camera, so the sea is hazed exactly where the land beside it is (M3 G2: fogDepth.ts).
    ${FOG_DEPTH_GLSL}
    float fogF = smoothstep(uFogNear, uFogFar, fogDepth);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fogF);
    gl_FragColor.a = mix(gl_FragColor.a, 1.0, fogF);
  }
`

/** Procedural animated ocean (no textures), decorative (no collider). It follows the camera
 *  horizontally so it reads as open sea to the horizon, with world-space swells that stay put
 *  as it moves and a fog blend that melts the far water into the sky. The surface sits at the
 *  world ground baseline by default (CONTRACT §10); an explicit `position` height wins. */
export function Ocean({
  position,
  rotation = [0, 0, 0],
  size = [400, 400],
  colorDeep,
  colorShallow,
  sunPosition = [80, 30, 40],
  waveHeight = 0.4,
  waveSpeed = 0.6,
  segments = 160,
  follow = true,
  glintColor = [1, 0.95, 0.85],
  glintPower = 80,
  glintStrength = 0.8,
  glintRipple = 0,
  ripple = 0,
  skyColor = [0.62, 0.78, 0.9],
  farSize = 14000,
  shore,
  foamColor = [0.94, 0.93, 0.88],
  foamStrength = 1,
}: OceanProps) {
  const { unit, palette, ground } = useWorld()
  const deep = colorDeep ?? palette.waterDeep
  const shallow = colorShallow ?? palette.waterShallow
  const y = position?.[1] ?? ground
  const w = size[0] * unit
  const d = size[1] * unit
  const meshRef = useRef<THREE.Mesh>(null)
  const farRef = useRef<THREE.Mesh>(null)

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uWaveHeight: { value: waveHeight * unit },
      uWaveSpeed: { value: waveSpeed },
      uColorDeep: { value: new THREE.Color(deep) },
      uColorShallow: { value: new THREE.Color(shallow) },
      uSunDir: { value: new THREE.Vector3(...sunPosition).normalize() },
      uGlintColor: { value: new THREE.Vector3(...glintColor) },
      uGlintPower: { value: glintPower },
      uGlintStrength: { value: glintStrength },
      uGlintRipple: { value: glintRipple },
      uRipple: { value: ripple },
      uSkyColor: { value: new THREE.Vector3(...skyColor) },
      uFogColor: { value: new THREE.Color('#ffffff') },
      uFogNear: { value: 1e6 },
      uFogFar: { value: 1e7 },
      // The white water's own uniforms (foam.ts): the coast's baked field (shoreTexture.ts) and the class mode.
      ...shoreUniforms,
      uFoamColor: { value: new THREE.Color(...(foamColor as [number, number, number])) },
      // The murky grey-green of the water at the stone (#5f6b5e), and how much of it shows (the presets keep it the same:
      // it is silt, not light).
      uNearShoreColor: { value: new THREE.Color('#5f6b5e') },
      uNearShore: { value: 0.72 },
      uFoamStrength: { value: foamStrength },
      uClassMode: { value: 0 },
    }),
    // The colours, the sun and the glint are written each frame (below), so a change of time never rebuilds the
    // material and its program: the dependencies are only what the shader's own constants come from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [waveHeight, waveSpeed, unit],
  )

  const nodes = useNodeRenderer() ? waterNodes() : null
  const nodeMaterial = useMemo(
    () => nodes?.waterMaterial(uniforms, WATER) ?? null,
    [nodes, uniforms],
  )
  useEffect(() => () => nodeMaterial?.dispose(), [nodeMaterial])
  // Built around `uniforms` rather than passed as <shaderMaterial uniforms>: fiber 9.8 copies a
  // uniforms prop into records of its own, so what useFrame writes below would never reach it.
  const glslMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
      }),
    [uniforms],
  )
  useEffect(() => () => glslMaterial.dispose(), [glslMaterial])
  // The far plane: the same shader, its swells worked out per pixel, over the same uniforms.
  const farMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: FAR_VERTEX,
        fragmentShader: FRAGMENT,
        defines: { FAR: '' },
        transparent: true,
      }),
    [uniforms],
  )
  useEffect(() => () => farMaterial.dispose(), [farMaterial])
  const live = { deep, shallow, sunPosition, glintColor, glintPower, glintStrength, glintRipple, ripple, skyColor, foamColor, foamStrength }
  const latest = useRef(live)
  latest.current = live

  useFrame((state, delta) => {
    // The composition pass draws the sea in its class mode, where the class is a class wherever the swell is: the clock
    // stops there, so the foam the pass counts is the same foam on every frame and the two counts are comparable runs.
    if (uniforms.uClassMode.value < 0.5) uniforms.uTime.value += delta
    const now = latest.current
    uniforms.uColorDeep.value.set(now.deep)
    uniforms.uColorShallow.value.set(now.shallow)
    uniforms.uSunDir.value.set(...now.sunPosition).normalize()
    uniforms.uGlintColor.value.set(...now.glintColor)
    uniforms.uGlintPower.value = now.glintPower
    uniforms.uGlintStrength.value = now.glintStrength
    uniforms.uGlintRipple.value = now.glintRipple
    uniforms.uRipple.value = now.ripple
    uniforms.uSkyColor.value.set(...now.skyColor)
    uniforms.uFoamColor.value.setRGB(...(now.foamColor as [number, number, number]))
    uniforms.uFoamStrength.value = now.foamStrength
    // Mirror the world's distance fog so the ocean horizon matches everything else.
    const fog = state.scene.fog
    if (fog && 'near' in fog) {
      const linear = fog as THREE.Fog
      // The shader mixes the fog after its output chunks, so the colour must be in the renderer's output space (as
      // WebGLMaterials uploads three's own `fogColor`), not in the linear working space.
      linear.color.getRGB(uniforms.uFogColor.value, state.gl.outputColorSpace)
      uniforms.uFogNear.value = linear.near
      uniforms.uFogFar.value = linear.far
    }
    if (follow && meshRef.current) {
      meshRef.current.position.x = state.camera.position.x + (position?.[0] ?? 0)
      meshRef.current.position.z = state.camera.position.z + (position?.[2] ?? 0)
    }
    if (farRef.current) {
      farRef.current.position.x = follow ? state.camera.position.x : (position?.[0] ?? 0)
      farRef.current.position.z = follow ? state.camera.position.z : (position?.[2] ?? 0)
    }
  })

  const initX = follow ? 0 : (position?.[0] ?? 0)
  const initZ = follow ? 0 : (position?.[2] ?? 0)

  return (
    <>
      <mesh
        ref={meshRef}
        position={[initX, y, initZ]}
        rotation={[-Math.PI / 2 + rotation[0], rotation[1], rotation[2]]}
      >
        <planeGeometry args={[w, d, segments, segments]} />
        <primitive object={nodeMaterial ?? glslMaterial} attach="material" />
      </mesh>
      {farSize > 0 && !nodeMaterial && (
        // Half a metre under the swells' troughs, drawn first, so the patch's wave-tops never meet it.
        <mesh ref={farRef} position={[initX, y - 0.5 - waveHeight * unit, initZ]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1} frustumCulled={false}>
          <planeGeometry args={[farSize * unit, farSize * unit, 1, 1]} />
          <primitive object={farMaterial} attach="material" />
        </mesh>
      )}
    </>
  )
}

// Mounted wherever the viewer is when a world streams.
Ocean.stream = false
