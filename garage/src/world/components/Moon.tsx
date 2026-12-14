// The moon (M2 N2): a disc with the right phase, and a soft glow, drawn far away behind everything and following the
// camera, so it has no parallax and sits at the same place on the sky wherever the car goes. Its position and phase come
// from `moonSky` (src/world/sky/moonSky.ts).
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { AdditiveBlending, NormalBlending, Group, Mesh, PlaneGeometry, ShaderMaterial, Vector2 } from 'three';
import type { MoonSky } from '../sky/moonSky';

/** How far away it is drawn (m): inside the camera's far plane, and past everything in the world. */
export const MOON_DISTANCE = 4500;
/** The disc's angular radius (rad): the moon's real one is 0.0045; this is a pleasant, larger one (about 1.4 degrees). */
const RADIUS = 0.024;

/** The moon's authored colours, treated as display values (G1 fix 2): the rock is converted to linear in the shader, the
 *  earthshine is a display 0.025 lowered so it no longer lifts the dark side, and the halo's authored radiance is cut. */
export const MOON_SHADE = { rock: [0.96, 0.93, 0.84] as const, earthshine: 0.006, haloGain: 0.2 };
/** A display value (sRGB) as linear light: the moon's rock was authored on screen, before the one tone mapping. */
export const displayToLinear = (value: number): number => Math.pow(value, 2.2);

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 2.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// A sphere lit from one side: the terminator is where the surface normal turns from the light. The light's direction on
// the disc is `uLimb`, and the share lit is `uFraction`, as the phase angle i has (1 + cos i) / 2 lit.
const DISC = /* glsl */ `
  uniform vec2 uLimb;
  uniform float uFraction;
  uniform float uFade;
  varying vec2 vUv;
  float blob(vec2 p, vec2 c, float r) { return exp(-dot(p - c, p - c) / (r * r)); }
  void main() {
    float r = length(vUv);
    if (r > 1.02) discard;
    vec3 n = vec3(vUv, sqrt(max(1.0 - r * r, 0.0)));
    float ci = 2.0 * uFraction - 1.0;
    float si = sqrt(max(1.0 - ci * ci, 0.0));
    vec3 light = vec3(uLimb * si, ci);
    float lit = smoothstep(-0.03, 0.07, dot(n, light));
    // A few maria, and some mottling, over pale rock.
    float sea = max(max(blob(vUv, vec2(-0.28, 0.32), 0.32), blob(vUv, vec2(0.3, 0.22), 0.22)), max(blob(vUv, vec2(-0.05, -0.08), 0.26), blob(vUv, vec2(0.18, -0.45), 0.22)));
    float mottle = 0.5 + 0.5 * sin(vUv.x * 23.0 + sin(vUv.y * 17.0) * 2.0) * sin(vUv.y * 19.0 - vUv.x * 7.0);
    // The authored rock is a display colour: one conversion to linear, then the output chunks encode it once.
    vec3 rock = pow(vec3(${MOON_SHADE.rock.join(', ')}) * (1.0 - 0.3 * sea) * (0.93 + 0.07 * mottle), vec3(2.2));
    // The dark side keeps a trace of earthshine.
    vec3 col = rock * (lit + ${MOON_SHADE.earthshine});
    float edge = 1.0 - smoothstep(0.97, 1.0, r);
    gl_FragColor = vec4(col * 1.25, edge * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const GLOW = /* glsl */ `
  uniform float uFraction;
  uniform float uFade;
  varying vec2 vUv;
  void main() {
    float r = length(vUv);
    float halo = exp(-r * r * 9.0) * 0.28 + exp(-r * 3.2) * 0.07;
    gl_FragColor = vec4(vec3(0.62, 0.74, 1.0) * halo * ${MOON_SHADE.haloGain} * (0.35 + 0.65 * uFraction) * uFade, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const HALO = 9;

/** The moon, from `moonSky`'s state. Mount it inside the world; it follows the camera and hides itself while `moon.visible` is false. */
export function Moon({ moon }: { moon: MoonSky }) {
  const group = useRef<Group>(null);
  const uniforms = useMemo(() => ({ uLimb: { value: new Vector2(1, 0) }, uFraction: { value: 0.8 }, uFade: { value: 1 } }), []);
  const [disc, glow] = useMemo(() => {
    const make = (fragmentShader: string, additive: boolean) =>
      new ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader, transparent: true, depthWrite: false, fog: false, blending: additive ? AdditiveBlending : NormalBlending });
    return [make(DISC, false), make(GLOW, true)] as const;
  }, [uniforms]);
  useEffect(() => () => void [disc, glow].forEach((material) => material.dispose()), [disc, glow]);

  uniforms.uLimb.value.set(...moon.limb);
  uniforms.uFraction.value = moon.fraction;
  const quad = useMemo(() => new PlaneGeometry(1, 1), []);
  useEffect(() => () => quad.dispose(), [quad]);

  const size = MOON_DISTANCE * Math.tan(RADIUS) * 2;
  useFrame(({ camera }) => {
    const g = group.current;
    if (!g) return;
    g.visible = moon.visible;
    // Centred on the camera; the quads sit on the moon's direction, turned to face it (the camera's own axes: it has no roll).
    g.position.copy(camera.position);
    g.quaternion.copy(camera.quaternion);
    const [x, y, z] = moon.direction;
    const place = (mesh: Mesh | undefined) => mesh?.position.set(x, y, z).multiplyScalar(MOON_DISTANCE).applyQuaternion(camera.quaternion.clone().invert());
    place(g.children[0] as Mesh);
    place(g.children[1] as Mesh);
  });

  return (
    <group ref={group} visible={false}>
      <mesh geometry={quad} material={glow} scale={[size * HALO, size * HALO, 1]} renderOrder={-2} frustumCulled={false} />
      <mesh geometry={quad} material={disc} scale={[size, size, 1]} renderOrder={-1} frustumCulled={false} />
    </group>
  );
}
