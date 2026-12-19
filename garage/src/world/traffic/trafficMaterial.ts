// The traffic bodies' material (S3): the shared instanced-Lambert paint flag, plus two terms the plain Lambert program has
// no room for — a sky reflection on the glass, read off the vertex's own view angle, and a soft sun highlight and grazing
// sky sheen on the paint. It is one program of its own (`customProgramCacheKey`), so the stone, the tanks, the median and
// the people keep the shared Lambert program and their look exactly as it was.
//
// The sky is the current preset's environment gradient (sky/presets.ts writes the same four colours into the environment
// map), so the reflection follows golden hour, day and night without a second palette to keep in step. It has no TSL twin:
// the drive renders WebGL only (M4 rule), and this patch is on three's GLSL Lambert shader.
import { Color, Vector3, type MeshLambertMaterial } from 'three';
import { instancedVertexShader } from '../instancedLambert';

/** The program's cache key: every traffic body material links this one program. */
export const TRAFFIC_BODY_KEY = 'traffic/body-glass';

/** The preset's environment gradient, as linear RGB, and the key light's direction and colour (world axes). */
type Sky = { zenith: Color; horizon: Color; ground: Color; sun: Color };
/** The three presets' environment gradients (sky/presets.ts `env`), in the order day, golden, night. */
const PRESETS: { dark: number; sky: Sky }[] = [
  { dark: 0, sky: { zenith: new Color('#4d7fae'), horizon: new Color('#c6d7e2'), ground: new Color('#4a4a44'), sun: new Color('#fff3df') } },
  { dark: 0.42, sky: { zenith: new Color('#54759b'), horizon: new Color('#efc39d'), ground: new Color('#3b322a'), sun: new Color('#ffd7a8') } },
  { dark: 1, sky: { zenith: new Color('#05070f'), horizon: new Color('#33456b'), ground: new Color('#0b0e17'), sun: new Color('#8fa4c8') } },
];

/** The uniforms every traffic body shares: written per frame from the world's own night factor and sun. */
export const trafficUniforms = {
  uSkyZenith: { value: new Color('#4d7fae') },
  uSkyHorizon: { value: new Color('#c6d7e2') },
  uSkyGround: { value: new Color('#4a4a44') },
  uSunColor: { value: new Color('#fff3df') },
  uSunDir: { value: new Vector3(0.35, 0.5, -0.9).normalize() },
  uGlassGain: { value: 1 },
  /** What lifts a body out of the dark at night: a flat share of its own colour (the city's glow on every surface) and a
   *  cool rim along its edges, so a black taxi keeps its outline under a moon. */
  uLift: { value: new Color(0, 0, 0) },
  uRim: { value: new Color(0, 0, 0) },
  /** The dim warm of a cabin seen through the glass at night (zero by day), shaded by the pane's own grading. */
  uCabin: { value: new Color(0, 0, 0) },
};

/** Write the preset's gradient into the uniforms: `dark` is the world's own night factor (0 day, 0.42 golden, 1 night). */
export function setTrafficSky(dark: number, sun: Vector3): void {
  // The gradient between the two presets either side of `dark`: day → golden → night, so a preset change eases the glass
  // and the paint sheen with everything else.
  const [a, b, k] = dark <= PRESETS[1]!.dark ? [PRESETS[0]!, PRESETS[1]!, dark / PRESETS[1]!.dark] : [PRESETS[1]!, PRESETS[2]!, Math.min(1, (dark - PRESETS[1]!.dark) / (1 - PRESETS[1]!.dark))];
  trafficUniforms.uSkyZenith.value.copy(a.sky.zenith).lerp(b.sky.zenith, k);
  trafficUniforms.uSkyHorizon.value.copy(a.sky.horizon).lerp(b.sky.horizon, k);
  trafficUniforms.uSkyGround.value.copy(a.sky.ground).lerp(b.sky.ground, k);
  trafficUniforms.uSunColor.value.copy(a.sky.sun).lerp(b.sky.sun, k);
  trafficUniforms.uSunDir.value.copy(sun).normalize();
  // At night the glass is mostly the city's reflection: dim the sky term so a lamp-lit body does not glow blue.
  trafficUniforms.uGlassGain.value = 1 - 0.45 * dark;
  // Nothing at noon; a little at golden hour (the sun is low and the shadow side is as dark as it gets); most at night.
  const dusk = Math.min(1, dark / 0.42) * 0.35 + Math.max(0, (dark - 0.42) / 0.58) * 0.65;
  trafficUniforms.uLift.value.setRGB(0.030 * dusk, 0.034 * dusk, 0.050 * dusk).multiplyScalar(1 + 1.5 * dark);
  trafficUniforms.uRim.value.setRGB(0.09 * dark, 0.11 * dark, 0.19 * dark);
  trafficUniforms.uCabin.value.setRGB(0.050, 0.038, 0.024).multiplyScalar(dark * dark);
}

/** Patch a Lambert material into the traffic bodies' one: unpaint, glass, the sky reflection and the paint highlight. */
export function patchTrafficBody<T extends MeshLambertMaterial>(material: T): T {
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prior?.call(material, shader, renderer);
    shader.uniforms.uSkyZenith = trafficUniforms.uSkyZenith;
    shader.uniforms.uSkyHorizon = trafficUniforms.uSkyHorizon;
    shader.uniforms.uSkyGround = trafficUniforms.uSkyGround;
    shader.uniforms.uSunColor = trafficUniforms.uSunColor;
    shader.uniforms.uSunDir = trafficUniforms.uSunDir;
    shader.uniforms.uGlassGain = trafficUniforms.uGlassGain;
    shader.uniforms.uLift = trafficUniforms.uLift;
    shader.uniforms.uRim = trafficUniforms.uRim;
    shader.uniforms.uCabin = trafficUniforms.uCabin;
    // The vertex shader: the shared paint patch, then this program's own attributes and varyings. The world normal is
    // taken through the instance's own rotation, so a body that rolls or pitches reflects the sky at the right angle.
    shader.vertexShader = instancedVertexShader(shader.vertexShader)
      .replace('#include <common>', '#include <common>\nattribute float glass;\nvarying float vGlass;\nvarying vec3 vWorldN;\nvarying vec3 vWorldP;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGlass = glass;
        vWorldP = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
        vWorldN = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * objectNormal );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 uSkyZenith;\nuniform vec3 uSkyHorizon;\nuniform vec3 uSkyGround;\nuniform vec3 uSunColor;\nuniform vec3 uSunDir;\nuniform float uGlassGain;\nuniform vec3 uLift;\nuniform vec3 uRim;\nuniform vec3 uCabin;\nvarying float vGlass;\nvarying vec3 vWorldN;\nvarying vec3 vWorldP;',
      )
      .replace(
        'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
        `vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
        // The view angle decides both terms: head-on, the glass is its own dark tint; at a grazing angle it is the sky.
        vec3 N = normalize( vWorldN );
        vec3 V = normalize( cameraPosition - vWorldP );
        float facing = clamp( dot( N, V ), 0.0, 1.0 );
        vec3 R = reflect( -V, N );
        float up = clamp( R.y * 0.5 + 0.5, 0.0, 1.0 );
        vec3 sky = mix( uSkyHorizon, uSkyZenith, smoothstep( 0.42, 0.98, up ) );
        vec3 refl = mix( uSkyGround, sky, smoothstep( 0.36, 0.62, up ) ) * uGlassGain;
        // The pane's own grading (dark at its sill, light at its head) shades the reflection, so a flat pane still has a top and a bottom.
        float tint = clamp( 0.35 + 3.2 * dot( vColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.4, 1.3 );
        float fres = pow( 1.0 - facing, 2.2 );
        vec3 glassOut = mix( reflectedLight.directDiffuse * 0.55 + reflectedLight.indirectDiffuse, refl * tint, mix( 0.28, 0.95, fres ) ) + uCabin * tint * ( 1.0 - fres );
        // The paint: a broad highlight from the key light, and the sky's sheen along the shoulder at a grazing angle.
        vec3 H = normalize( V + uSunDir );
        float spec = pow( max( dot( N, H ), 0.0 ), 26.0 ) * 0.30;
        float sheen = pow( 1.0 - facing, 3.0 ) * 0.20;
        vec3 paintOut = outgoingLight + diffuseColor.rgb * uLift + uSunColor * spec + refl * sheen + uRim * pow( 1.0 - facing, 2.5 );
        outgoingLight = mix( paintOut, glassOut, vGlass );`,
      );
  };
  material.customProgramCacheKey = () => TRAFFIC_BODY_KEY;
  return material;
}
