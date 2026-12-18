// The lamp posts' shadows on the ground (C1 fix 4, Codex 4): a low sun leaves no trace of its direction in the drive, and
// a row of posts that cast nothing looks pasted onto the promenade. One instanced decal (`InstancedMesh`, one small
// ShaderMaterial) draws a soft dark streak at every post's foot, laid away from the sun, its length from that post's own
// height and the sun's altitude: nearly a pole's height by day, long across the carriageway at golden hour, and none at
// night (the sun is below the horizon and the moon casts nothing here). It is drawn with multiply blending, so it darkens
// whatever road, pavement or promenade is under it without knowing what that is, and a polygon offset keeps it off the
// surface it lies on. The maths is here, pure, so the aim can be tested without a renderer.
//
// C1 fix C round 2: the decal is seated on the surface it falls on (the pavements and the promenade top out at 0.15 m, so a
// decal at 0.05 m lay under them and was invisible), each post's shadow is as long as that post is tall (`scaleOf(kind)`),
// and a decal is clipped as a whole (its whole instance fades) rather than vertex by vertex, which stretched a decal that
// straddled the range's edge.
import { MultiplyBlending, PlaneGeometry, ShaderMaterial } from 'three';
import { LAMP } from '../lampGrid';

/** The sun the posts are lit by: a unit direction toward it, in the world's axes. Written by the world when a preset is
 *  read (`DriveWorld`'s Atmosphere); the streets only read it. */
export const poleSun = { x: 0.35, y: 0.12, z: -0.9 };

/** A post's shadow: how long it may get (m), its width at the foot and at the tip (m), how dark it may be, and the height
 *  of the surface it is laid on. */
export const POLE_SHADOW = {
  /** The longest a shadow is drawn: a 9.2 m post is 75 m long at 7°, which crosses the road and the far pavement; past
   *  this it is a line on the ground rather than a shadow, so it is cut here and faded out at its tip. */
  longest: 34,
  /** The shortest, so a noon sun still leaves a pool at the foot (m). */
  shortest: 0.8,
  /** How wide the shadow is at the foot and at its tip (m): a post is narrow, its penumbra is not. */
  width: [0.5, 1.5] as const,
  /** The shadow's darkness where it is darkest, at a high sun: the factor it multiplies the ground by (1 is nothing). */
  shade: 0.6,
  /** The height the decal is laid at (m): the pavements' and the promenade's tops are at 0.15, so a decal below that was
   *  under the paving and never drew. Just above it, over the road too: a decal at the kerb's height still reads on the
   *  carriageway it crosses. */
  seat: 0.16,
};

/** Where a post's shadow lies: the yaw it points (`atan2(x, z)`, the direction away from the sun), its length and width
 *  (m), and how dark it is (0 to 1). */
export type PoleAim = { yaw: number; length: number; width: number; dark: number };

/** How much of its darkness a shadow keeps when it is this long: the longer the shadow, the softer and fainter it is. */
const soften = (length: number): number => 1 - 0.18 * Math.min(1, (length - POLE_SHADOW.shortest) / (POLE_SHADOW.longest - POLE_SHADOW.shortest));

const DEG = Math.PI / 180;

/** How far the shadow has come up as the sun rises: gone under half a degree above the horizon, full by three. */
const visible = (altitude: number): number => {
  const t = Math.min(1, Math.max(0, (altitude / DEG - 0.5) / 2.5));
  return t * t * (3 - 2 * t);
};

/**
 * The shadow of a post `height` m tall under a sun `sun` (a unit vector toward it), written into `out` so a field of
 * thousands of posts allocates nothing: `null` when the sun is down (no shadow at night), otherwise its direction, its
 * length (the post's height over the tangent of the sun's altitude, cut at `longest`), its width (a little wider at the
 * tip) and its darkness (fainter as the sun sinks, and as the shadow grows long).
 */
export function poleAimAt(sun: { x: number; y: number; z: number }, height: number, out: PoleAim): PoleAim | null {
  const flat = Math.hypot(sun.x, sun.z);
  if (!(sun.y > 1e-4) || !(flat > 1e-6)) return null;
  const altitude = Math.atan2(sun.y, flat);
  const raw = height / Math.tan(altitude);
  out.length = Math.min(POLE_SHADOW.longest, Math.max(POLE_SHADOW.shortest, raw));
  // Away from the sun, on the ground.
  out.yaw = Math.atan2(-sun.x, -sun.z);
  // A sun near the horizon's shadow is long and soft; a high one's is short and dark. Below ~2° nothing is drawn at all.
  const low = Math.min(1, altitude / (25 * DEG));
  out.dark = POLE_SHADOW.shade * (0.62 + 0.38 * low) * soften(out.length) * visible(altitude);
  const [foot, tip] = POLE_SHADOW.width;
  out.width = foot + (tip - foot) * Math.min(1, out.length / POLE_SHADOW.longest);
  return out;
}

/** `poleAimAt` with an aim of its own: the tall post's shadow, for the tests and for a quick read of the sun. */
export function poleAim(sun: { x: number; y: number; z: number }, height = LAMP.height): PoleAim | null {
  return poleAimAt(sun, height, { yaw: 0, length: 0, width: 0, dark: 0 });
}

const VERTEX = /* glsl */ `
  uniform float uRange;
  attribute float aDark;
  varying vec2 vUv;
  varying float vFade;
  varying float vDark;
  void main() {
    mat4 placed = modelMatrix * instanceMatrix;
    vec4 world = placed * vec4(position, 1.0);
    vUv = position.xz;
    vDark = aDark;
    // The whole decal fades by its own centre, so one that straddles the range's edge is faded out whole, never stretched.
    float fade = 1.0 - smoothstep(uRange * 0.6, uRange, distance(cameraPosition, (placed * vec4(0.0, 0.0, 0.0, 1.0)).xyz));
    vFade = fade;
    // Out of range is off the screen, so the far posts' shadows cost no pixels (all four vertices of the quad move together).
    gl_Position = fade <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * world;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uDark;
  varying vec2 vUv;
  varying float vFade;
  varying float vDark;
  void main() {
    // Across the streak (0 at its middle, 1 at its edge) and along it, from the post's foot (0) to its tip (1).
    float across = abs(vUv.x) * 2.0;
    float along = clamp(vUv.y + 0.5, 0.0, 1.0);
    float band = 1.0 - smoothstep(0.4, 1.0, across);
    // Nothing right at the foot (the post stands there), and the tip fades into the ground rather than ending on a line.
    float foot = smoothstep(0.0, 0.04, along);
    float tip = 1.0 - smoothstep(0.6, 1.0, along);
    // Multiply blending: white changes nothing, grey darkens what is under it.
    float shade = band * foot * tip * vFade * vDark * uDark;
    gl_FragColor = vec4(vec3(1.0 - shade), 1.0);
  }
`;

/** The decal's material: multiply blending, no depth write, lifted off the road by a polygon offset. One program, shared by
 *  every post in the field. `uDark` is the whole field's strength (1, unless a tier turns the shadows down). */
export function poleShadowMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uDark: { value: 1 }, uRange: { value: 160 } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    // Three asks a multiply-blended material for this (it changes nothing to the blend, whose source factor is zero, but
    // its state check warns without it).
    premultipliedAlpha: true,
    depthWrite: false,
    blending: MultiplyBlending,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    fog: false,
  });
}

/** The decal's one geometry: a flat square the instance matrices stretch along a post's shadow. */
export function poleShadowGeometry(): PlaneGeometry {
  return new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
}
