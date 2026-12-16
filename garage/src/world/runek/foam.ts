// White water: the broken foam where the sea meets the sea face's stone (spec 2026-12-14 §4, "The ocean"). It is worked out
// in the water's own fragment shader from the world position, so it costs no geometry and no shader program of its own: the
// patch and the far plane already carry it.
//
// The field: the distance, in the water's plane, from the revetment's outer edge (area.json's `seaface.revetment`, handed to
// the shader as a polyline), which the shader walks segment by segment. Foam lives in a band a few metres wide out from that
// edge, where the sea meets the outer tetrapods, and it comes and goes with the swells: the band's reach is pushed out as a
// swell arrives (the wave's own phase), and two octaves of value noise break it into irregular patches — bright, lacy, not a
// painted stripe. Its colour is the preset's (`SeaLook.foam`): near-white at golden hour and day, a faint grey-blue at night.
//
// The composition pass (`?qa&classes`) draws the same water shader in its class mode (FOAM_CLASS_MODE), so the foam's pixels
// are counted from the very field the shipped frame draws, water and foam each in their one exact colour.

/** How many points of the shore line the shader can hold: the revetment's line is 37 points in the bake (the tests hold it
 *  under this, so it is never cut short). */
export const FOAM_SHORE_MAX = 64

/** The uniform that switches the water to the composition pass's flat water-and-foam colours (0: the real sea). */
export const FOAM_CLASS_MODE = 'uClassMode'

/** The GLSL the water's fragment shader needs: its uniforms, the shore distance, the noise, and `foamAt(q, t, wave)`, which
 *  returns the foam's cover (0 to 1) at a world xz position `q`, at time `t`, with the surface's swell height `wave`. */
export const FOAM_GLSL = /* glsl */ `
  #define SHORE_MAX ${FOAM_SHORE_MAX}
  uniform vec2 uShore[SHORE_MAX];
  uniform int uShoreCount;
  uniform vec3 uFoamColor;
  uniform float uFoamStrength;
  uniform float uClassMode;

  // Metres from the nearest point of the revetment's outer edge, in plan.
  float shoreDistance(vec2 q) {
    float best = 1.0e9;
    for (int i = 0; i < SHORE_MAX - 1; i++) {
      if (i >= uShoreCount - 1) break;
      vec2 a = uShore[i];
      vec2 ab = uShore[i + 1] - a;
      float t = clamp(dot(q - a, ab) / max(dot(ab, ab), 1.0e-6), 0.0, 1.0);
      best = min(best, length(q - (a + ab * t)));
    }
    return best;
  }

  float foamHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float foamNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = foamHash(i);
    float b = foamHash(i + vec2(1.0, 0.0));
    float c = foamHash(i + vec2(0.0, 1.0));
    float d = foamHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  // The foam's cover at q: a band out from the shore, breathing with the swell, broken by drifting noise.
  float foamAt(vec2 q, float t, float wave) {
    if (uShoreCount < 2) return 0.0;
    float d = shoreDistance(q);
    float surge = 0.5 + 0.5 * sin(t * 0.9 + dot(q, vec2(0.045, 0.06)) + wave * 2.2);
    // How far out from the edge the foam reaches: a few metres between swells, twice that as one arrives.
    float reach = 3.4 + 6.2 * surge + 1.6 * wave;
    float band = 1.0 - smoothstep(reach * 0.28, reach, d);
    float broad = foamNoise(q * 0.36 + vec2(t * 0.16, -t * 0.11));
    float fine = foamNoise(q * 1.2 - vec2(t * 0.29, t * 0.2));
    float lace = smoothstep(0.4, 0.72, broad * 0.6 + fine * 0.4 + band * 0.26);
    // A second, looser line of broken water a swell's width beyond the first: the sea does not foam in one stripe.
    float outer = (1.0 - smoothstep(reach * 1.1, reach * 1.9, d)) * smoothstep(reach * 0.7, reach * 1.15, d);
    float loose = smoothstep(0.52, 0.78, broad * 0.7 + fine * 0.3) * outer;
    return clamp(max(lace * band * 1.8, loose * 1.1), 0.0, 1.0);
  }
`
