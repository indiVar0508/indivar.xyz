// The drive's environment light (M3 G1): a PMREM baked from a small gradient dome and set as `scene.environment`, so
// every PBR material — the car's paint and glass, the buildings — reflects a sky. Its format and size are fixed (a 64²
// cube, RGBA half-float) and it is made before the first compile and then kept: the SAME texture object is re-filled
// when the preset changes, so neither the scene's environment nor any material's program ever changes. Nothing is
// allocated after the first bake, so a switch costs a few milliseconds of drawing and cannot stall a frame.
import { BackSide, Color, CubeCamera, HalfFloatType, Mesh, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLCubeRenderTarget, type Texture, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { PMREMGenerator } from 'three';
import type { EnvLook, Vec3 } from './presets';

/** The dome's gradient. Colours arrive as linear RGB; the PMREM is baked without tone mapping, so it stays linear. */
const VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uGlow;
  uniform vec3 uGlowDir;
  uniform float uGlowPower;
  uniform float uGlowStrength;
  uniform vec3 uCity;
  uniform float uCityStrength;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float up = clamp(d.y, 0.0, 1.0);
    // The sky: horizon to zenith, biased so the warm band stays low.
    vec3 sky = mix(uHorizon, uZenith, pow(up, 0.55));
    // A warm city-glow band just above the horizon (at night: warm lamp glow under an indigo sky).
    sky += uCity * uCityStrength * exp(-max(d.y, 0.0) * 16.0);
    // The ground below the horizon: dark, and the horizon colour just under it, so reflections don't cut hard.
    vec3 ground = mix(uHorizon * 0.55, uGround, clamp(-d.y * 3.0, 0.0, 1.0));
    vec3 col = d.y >= 0.0 ? sky : ground;
    // A broad highlight around the light (the sun by day, the moon at night): what the paint catches.
    float c = max(dot(d, normalize(uGlowDir)), 0.0);
    col += uGlow * pow(c, uGlowPower) * uGlowStrength;
    gl_FragColor = vec4(col, 1.0);
  }
`;

/** A dome to bake the environment from, and the uniforms that make a preset. */
export type EnvDome = {
  uniforms: { [name: string]: { value: unknown } };
  /** The scene the cube camera renders (the dome alone). */
  scene: Scene;
  /** Writes `look` and its light direction into the dome's uniforms. */
  set(look: EnvLook, direction: Vec3): void;
  dispose(): void;
};

export function envDome(): EnvDome {
  const uniforms = {
    uZenith: { value: new Color() },
    uHorizon: { value: new Color() },
    uGround: { value: new Color() },
    uGlow: { value: new Color() },
    uGlowDir: { value: new Vector3(0, 1, 0) },
    uGlowPower: { value: 6 },
    uGlowStrength: { value: 1 },
    uCity: { value: new Color() },
    uCityStrength: { value: 0 },
  };
  const material = new ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: BackSide, depthWrite: false, toneMapped: false });
  // A sphere around the origin: `position` is the direction the pixel looks in. Its radius only has to sit inside the
  // cube camera's planes (0.1 to 100).
  const geometry = new SphereGeometry(10, 32, 24);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.add(mesh);
  return {
    uniforms,
    scene,
    set(look: EnvLook, direction: Vec3): void {
      (uniforms.uZenith.value as Color).copy(new Color(look.zenith));
      (uniforms.uHorizon.value as Color).copy(new Color(look.horizon));
      (uniforms.uGround.value as Color).copy(new Color(look.ground));
      (uniforms.uGlow.value as Color).copy(new Color(look.glow));
      (uniforms.uCity.value as Color).copy(new Color(look.city));
      (uniforms.uGlowDir.value as Vector3).set(...direction);
      uniforms.uGlowPower.value = look.glowPower;
      uniforms.uGlowStrength.value = look.glowStrength;
      uniforms.uCityStrength.value = look.cityStrength;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}

/**
 * The environment the world last baked, and how many bakes it has made (C1 fix C round 2): a material that needs the
 * environment's light as its own `envMap` — the car's paint, whose `envMapIntensity` three overrides with the scene's
 * whenever its own `envMap` is null — reads it from here, and follows every rebake. The world writes it beside
 * `scene.environment`, from the same bake.
 */
export const bakedEnv: { texture: Texture | null; version: number; intensity: number } = { texture: null, version: 0, intensity: 1 };

/** A renderer-side environment: the dome, the cube camera that captures it, and the PMREM targets it fills. */
export type EnvBaker = {
  /** (Re)bakes for a preset, returning the texture the scene's environment should be. The two textures alternate: both
   *  the same size and format, so no material's program changes when the environment does. */
  update(look: EnvLook, direction: Vec3): Texture;
  dispose(): void;
};

/** How big the captured cube is: the dome is a smooth gradient, so 64² is all its reflections need. It never changes. */
export const ENV_CUBE_SIZE = 64;

export function envBaker(renderer: WebGLRenderer): EnvBaker {
  const pmrem = new PMREMGenerator(renderer);
  const dome = envDome();
  const cube = new WebGLCubeRenderTarget(ENV_CUBE_SIZE, { type: HalfFloatType });
  const camera = new CubeCamera(0.1, 100, cube);
  // Two targets, made and baked together, and then written alternately: a bake never writes the texture the frame
  // before it sampled, which the driver would otherwise have to fence, stalling a frame on the first switches. Both are
  // the same size and format, so materials and their programs treat them alike.
  const targets: (WebGLRenderTarget | null)[] = [null, null];
  let next = 0;
  const bake = (): void => {
    // Six 64² faces of a gradient, then three's own cubeUV prefilter: a couple of milliseconds.
    camera.update(renderer, dome.scene);
    targets[next] = targets[next] ? pmrem.fromCubemap(cube.texture, targets[next]!) : pmrem.fromCubemap(cube.texture);
  };
  return {
    update(look, direction) {
      dome.set(look, direction);
      if (!targets[0]) {
        // The first call makes both: one for the scene, and the other ready for the first switch.
        bake();
        next = 1;
        bake();
        next = 0;
        return targets[0]!.texture;
      }
      next = (next + 1) % 2;
      bake();
      return targets[next]!.texture;
    },
    dispose() {
      for (const target of targets) target?.dispose();
      targets[0] = targets[1] = null;
      cube.dispose();
      pmrem.dispose();
      dome.dispose();
    },
  };
}
