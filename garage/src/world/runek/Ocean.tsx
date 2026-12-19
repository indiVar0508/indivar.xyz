import { useFrame } from '@react-three/fiber'
import { lazyModule, useNodeRenderer, useWorld, type Vec3 } from '@runek/core'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { WaterShape } from './nodes/water'
import { FOG_DEPTH_GLSL } from './fogDepth'
import { FOAM_CLASS_MODE, FOAM_GLSL } from './foam'
import { SWELL_AMPLITUDE, SWELL_GLSL } from './swell'
import { warpedPlane } from './nearMesh'
import { SHORE_FIELD_GLSL } from '../shoreField'
import { shoreUniforms } from '../shoreTexture'

// The WebGPU (TSL) twin of the shader below, loaded only under a node renderer.
const waterNodes = lazyModule(() => import('./nodes/water'))

/**
 * The tide (SF2): how far the surface is lifted above the bake's own level (WATER_LEVEL, format.ts). Mid-to-high tide is what
 * the spec asks for — high enough that the swell's crests break among the outer tetrapods (their crests are 0.45 m above the
 * bake's level, and the swell's own peak is 0.324 m) and low enough that the promenade stays dry. The measured mean surface
 * sits 0.30 m below the outer row's crest line, so a crest just washes the outermost tips' feet and never draws a wall in
 * front of the stones it breaks on; the troughs stay well under the bed. `swell.test.ts` holds both ends.
 */
export const TIDE = 0.15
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
  /** Local: the scale on the swell's own amplitudes (swell.ts: 0.33 m in all, crest to trough). 1 is the real swell. */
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
  /** Local: how much of the light on the water is the sun's (1 by day, 0 at night; the default keeps SF2's own look). The
   *  murk at the stones, the lift through a crest and most of the crests' brightening are sunlight, not moonlight
   *  (SF2fix): the preset's own darkness is what turns them off. */
  sunlight?: number
}

// Long, slow ocean swells (lower frequencies than a Lake's chop), shared by the patch's vertices and the far plane's pixels.
// The sum itself is swell.ts's (four Gerstner waves, one source, tested); this file only uses it.
const WAVES = SWELL_GLSL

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
    // How far this vertex is from the camera: each wave fades out where the warped grid (nearMesh.ts) is too coarse to
    // carry it, so the geometry never aliases; the far sea's per-pixel normals carry the whole swell out there.
    float dist = distance(cameraPosition.xz, wxz);
    float h = waveLodH(wxz, t, dist);
    vWave = h;

    // Gerstner: the surface also shifts sideways along each wave's own direction, which sharpens the crests. The plane is
    // turned -90 deg about x, so a world +z shift is a local -y shift.
    vec2 shift = waveShift(wxz, t, dist);
    vec3 p = position;
    p.x += shift.x;
    p.y -= shift.y;
    p.z += h * uWaveHeight;

    // The normal is the analytic one of the same displaced sum (SF2fix): the surface's own tangents, pinched and all, not
    // a difference across 1.5 m of water. wavePatchNormal turns it into the plane's frame: (-dh/dx, +dh/dz, 1) with no
    // pinch, the sign convention waveNormal.test.ts guards.
    vNormal = normalize(mat3(modelMatrix) * wavePatchNormal(wxz, t, dist, uWaveHeight));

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
  /** How much of the sky's light is the sun's (1 by day, 0 at night): the silt's murk, the crest's lift and most of the
   *  crest's brightening are sunlight on water, and at night they were a khaki glow beside the stones (SF2fix). */
  uniform float uSunlight;
  varying vec3 vWorldPos;
  varying vec3 vNormal;
  varying float vWave;

  ${SHORE_FIELD_GLSL}

  // The swell first: the foam's own crest (foam.ts) is the long swell's phase from this same sum, and GLSL wants a
  // function declared before it is called.
  ${WAVES}

  ${FOAM_GLSL}

  void main() {
    // The swell at this pixel, from the same displaced sum the near mesh's vertices carry (swell.ts): the standard
    // Gerstner normal of the surface's own tangents, whatever the mesh's spacing is where the pixel lies. (SF2fix: this
    // used to be a 1.5 m forward difference, which ignored the horizontal shift and put a quarter of the chop's period
    // into its slope.)
    float ft = uTime * uWaveSpeed;
    float fh = waveH(vWorldPos.xz, ft);
    vec3 nPixel = waveNormal(vWorldPos.xz, ft, uWaveHeight);
    float vWaveF;
    vec3 n;
    #ifdef FAR
    // The far plane has no vertices to carry the swells: the per-pixel sum, and nothing else.
    n = nPixel;
    vWaveF = fh;
    #else
    // The near patch's vertices carry the swell where the warped grid is dense enough; beyond that the per-pixel sum does.
    // Both are the same sum, so the two meet without a change of wave, only of who evaluates it. The wave's colour term is
    // blended toward the per-pixel one on the same ramp (SF2fix): the vertices' sum is faded to nothing at the rim, while
    // the far plane beyond it carries the whole sum, so leaving vWave alone would draw a flat band of water against a
    // rippled one at the hand-over.
    float dist = distance(cameraPosition, vWorldPos);
    float handover = smoothstep(30.0, 110.0, dist);
    n = normalize(mix(normalize(vNormal), nPixel, handover));
    vWaveF = mix(vWave, fh, handover);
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

    // The swell's own crest and trough, normalised by its amplitude: 0 in a trough, 1 on a crest. The colour reads the
    // depth of the water it is over, the crest reads the light on it.
    float m = smoothstep(-1.0, 1.0, vWaveF / max(0.05, uWaveHeight * ${SWELL_AMPLITUDE.toFixed(3)}));
    vec3 col = mix(uColorDeep, uColorShallow, m);

    // sky tint at grazing angles: 0.35 rather than 0.5, so the water keeps its blue-green instead of turning into the
    // sky's own colour at the camera (C1 fix 7).
    float fresnel = pow(1.0 - max(dot(nd, viewDir), 0.0), 3.0);
    col = mix(col, uSkyColor, fresnel * 0.35);

    // The first 15–25 m of water from the stone is murky: silt and weed churned up at the sea face, blending into the slate
    // offshore. It is the same baked field the foam reads (shoreField.ts), so it follows the coast exactly.
    // SF2fix: the silt is sunlight on shallow water, so it is worth only as much of it as the preset has (uSunlight): at
    // night the band keeps the water's own dark slate instead of glowing khaki, which read as a luminous shoreline.
    if (uFieldReady > 0.5) {
      float murk = 1.0 - smoothstep(8.0, 24.0, shoreDistance(vWorldPos.xz));
      col = mix(col, uNearShoreColor, murk * uNearShore * uSunlight);
    }

    // A lighter band at the horizon (SF2): the sea's own distance, not the fog's — the far water takes the sky's light and
    // reads paler than the water at the car, which is what gives the bay its depth. Derived from the sky's tint, so night
    // keeps it (a faint grey-blue line under the stars) and the low sun warms it.
    vec3 horizonColor = mix(uColorDeep, uSkyColor + vec3(0.07, 0.075, 0.085), 0.6);
    float reach = smoothstep(160.0, 750.0, distance(cameraPosition, vWorldPos));
    col = mix(col, horizonColor, reach * 0.6);

    // The light through a crest that faces it (SF2): at golden hour the sun is low over the bay, and the crests that lean
    // toward it glow a warm green-gold from the inside — the one thing that says "sea" rather than "sheet". Gated by the
    // light's altitude, so only a low sun (or a low moon) lights the water this way.
    vec3 lightFlat = normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + vec3(1e-5, 0.0, 0.0));
    vec3 normalFlat = normalize(vec3(nd.x, 0.0, nd.z) + vec3(1e-5, 0.0, 0.0));
    float facing = max(dot(normalFlat, lightFlat), 0.0);
    float low = 1.0 - smoothstep(0.12, 0.5, uSunDir.y);
    // Only the sun lifts light through a crest (SF2fix): the moon's own path is the glint's, and a lift at night brightened
    // the water beside the stones into the same khaki as the silt.
    col += (uColorShallow * 0.85 + uGlintColor * 0.5) * (smoothstep(0.35, 0.95, m) * facing * facing * low * 0.5 * uSunlight);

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
    float lobe = max(dot(r, viewDir), 0.0);
    float glint = pow(lobe, uGlintPower);
    // The light's path (SF2): the band of sparkles on the swell's own normals. It is anisotropic — the sparkles are long
    // along the line from the water to the eye and narrow across it, so the band is a road of light toward the viewer and
    // not a wash — and it is strongest down the light's own azimuth, where the moon's (or the sun's) path lies on the bay.
    // The path is where the light is on the far side of the water from the eye: the pixel's own view direction points at
    // the light's azimuth there, and away from it beside the path. (The other sign would put a moon's path behind the
    // camera, where the eye cannot see it.)
    vec2 lightFlat2 = normalize(uSunDir.xz + vec2(1e-5, 0.0));
    vec2 viewerFlat = normalize(cameraPosition.xz - vWorldPos.xz + vec2(1e-5, 0.0));
    // A narrow cone under the light's azimuth (SF2fix: 4 was a wash — a fifth of the sea sparkled; 32 is the moon's path
    // and little else), while the broad reflection below keeps the rest of the water alive.
    float path = pow(max(-dot(lightFlat2, viewerFlat), 0.0), 32.0);
    // The sparkles' lattice is built on a FIXED basis, the light's own azimuth (SF2fix): it used to be the pixel-to-eye
    // direction, so the noise pattern swung with the camera and the glitter swam as the car moved. A cell now belongs to a
    // place in the world: moving the camera moves the view over it, never the sparkle within it.
    vec2 sptAlong = lightFlat2;
    vec2 sptAcross = vec2(-lightFlat2.y, lightFlat2.x);
    vec2 spt = vec2(dot(vWorldPos.xz, sptAlong) * 2.2, dot(vWorldPos.xz, sptAcross) * 12.0) - vec2(uTime * 0.55, uTime * 0.19);
    float sparkle = smoothstep(0.66, 0.93, foamNoise(spt) * 0.62 + foamNoise(spt * 2.3 + 17.0) * 0.38);
    // The sheen: the broad lobe around the reflected direction, so a sparkle only shows where the light could reach the eye.
    float sheen = pow(lobe, max(4.0, uGlintPower * 0.16));
    // The broad reflection keeps its floor so the water still catches the light away from the path; the sparkles have none
    // (SF2fix): they are the path's own, and a 20 % floor scattered them over the whole bay.
    col += uGlintColor * (glint * uGlintStrength * (0.4 + 0.8 * path) + sheen * path * sparkle * uGlintStrength * 1.15);

    // crest brighten: a sunlit crest's own light, so at night only a trace of it (SF2fix: it was a flat lift over the
    // whole sea and brightened the shore band as much as the crests).
    col += pow(max(m - 0.6, 0.0), 2.0) * 0.35 * mix(0.3, 1.0, uSunlight);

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

/**
 * The ocean's elapsed time (s): the clock the swell, the foam's bursts and (S6) the sea spray are all worked out on. It
 * is the water shader's own `t` (`uTime` × `uWaveSpeed`), published read-only so a TS effect can be in the same instant
 * as the pixel the shader draws. It stops with the composition pass's frozen clock, exactly as the uniform does.
 */
export const seaClock = { seconds: 0 };

/** Whether the composition pass keeps the water's clock running (`?qa&classes&clock`): the foam's bursts measured over
 *  time, at the cost of the frozen instant the class pass otherwise counts. */
const liveClock = typeof location !== 'undefined' && new URLSearchParams(location.search).has('clock')

/** Procedural animated ocean (no textures), decorative (no collider). It follows the camera
 *  horizontally so it reads as open sea to the horizon, with world-space swells that stay put
 *  as it moves and a fog blend that melts the far water into the sky. The surface sits at the
 *  world ground baseline plus this sea's tide (TIDE above, SF2's mid-to-high tide); an explicit
 *  `position` height wins over the baseline, and the tide is added to either of them. */
export function Ocean({
  position,
  rotation = [0, 0, 0],
  size = [400, 400],
  colorDeep,
  colorShallow,
  sunPosition = [80, 30, 40],
  waveHeight = 1,
  waveSpeed = 1,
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
  sunlight = 1,
}: OceanProps) {
  const { unit, palette, ground } = useWorld()
  const deep = colorDeep ?? palette.waterDeep
  const shallow = colorShallow ?? palette.waterShallow
  const y = (position?.[1] ?? ground) + TIDE
  const w = size[0] * unit
  const d = size[1] * unit
  const meshRef = useRef<THREE.Mesh>(null)
  const farRef = useRef<THREE.Mesh>(null)
  // The near water's mesh (nearMesh.ts): the same 200 x 200 quads, warped so the vertices are dense where the water is seen
  // from the car and coarse at the rim under the haze. The swell is displaced in these vertices (VERTEX) and in none else.
  const near = useMemo(() => warpedPlane(w, segments), [w, segments])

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
      uSunlight: { value: sunlight },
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
  useEffect(() => () => near.dispose(), [near])
  // The far plane: the same shader, its swells worked out per pixel, over the same uniforms.
  const farMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: FAR_VERTEX,
        fragmentShader: FRAGMENT,
        defines: { FAR: '' },
        transparent: true,
        // The far plane is a backdrop (SF2fix): it sits at the near water's own mean height, so over the near patch it is
        // coplanar with it, and the near mesh — drawn after it — must always be the surface where it exists, troughs and
        // all. Writing no depth is what makes that true.
        depthWrite: false,
      }),
    [uniforms],
  )
  useEffect(() => () => farMaterial.dispose(), [farMaterial])
  const live = { deep, shallow, sunPosition, glintColor, glintPower, glintStrength, glintRipple, ripple, skyColor, foamColor, foamStrength, sunlight }
  const latest = useRef(live)
  latest.current = live

  // A new ocean starts its clock at zero, as its uniforms do: the spray must not inherit the last world's swell.
  useEffect(() => {
    seaClock.seconds = 0;
  }, []);

  useFrame((state, delta) => {
    // The composition pass draws the sea in its class mode, where the class is a class wherever the swell is: the clock
    // stops there, so the foam the pass counts is the same foam on every frame and the two counts are comparable runs.
    // `?qa&classes&clock` keeps it running, so the white water's own coverage can be counted as the crests come and go
    // (SF2fix: the only way to measure the foam's bursts over ten seconds, since the frozen clock is one instant).
    if (uniforms.uClassMode.value < 0.5 || liveClock) uniforms.uTime.value += delta
    // The one clock (S6): the shader's own `t`, after this frame's advance, for effects that must break with the foam.
    seaClock.seconds = uniforms.uTime.value * uniforms.uWaveSpeed.value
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
    uniforms.uSunlight.value = now.sunlight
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
        <primitive object={near} attach="geometry" />
        <primitive object={nodeMaterial ?? glslMaterial} attach="material" />
      </mesh>
      {farSize > 0 && !nodeMaterial && (
        // The far water at the near water's own mean height (SF2fix): it used to sit 0.5 m below the troughs, so at the
        // patch's rim — where every wave is faded out and the near surface is flat at the mean — the sea stepped down a
        // metre in the haze and the same screen row was 170 m further away. Drawn first and writing no depth, it is a
        // backdrop: the near mesh is always the surface where it exists, even in its troughs.
        <mesh ref={farRef} position={[initX, y, initZ]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1} frustumCulled={false}>
          <planeGeometry args={[farSize * unit, farSize * unit, 1, 1]} />
          <primitive object={farMaterial} attach="material" />
        </mesh>
      )}
    </>
  )
}

// Mounted wherever the viewer is when a world streams.
Ocean.stream = false
