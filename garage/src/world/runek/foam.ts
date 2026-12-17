// White water: the broken foam where the sea meets the sea face's stone (spec 2026-12-14 §4, "The ocean"). It is worked out
// in the water's own fragment shader, so it costs no geometry and no shader program of its own: the patch and the far plane
// already carry it.
//
// Where it is (a SF1 fix): the strongest foam is in the 2–4 m where the swells meet the outer tetrapods — the band right at
// the stones — and it is broken into pieces 0.2–0.5 m across, with thin white channels running out between the arms and a
// weaker, looser line of broken water beyond (the open-water streaks). Round 1's band was built to reach 10 m out and its
// breakup was metre-scale, so it read as painted streaks on the water rather than water breaking on stone.
//
// How the distance is found (a SF1 fix): not by walking the coast's line segment by segment in every fragment (round 1:
// 36 of them a fragment). The distance to the coast comes from a field baked once at load (src/world/shoreField.ts,
// src/world/shoreTexture.ts): one RG8 texture, one fetch. `shoreDistance(q)` is that field's R channel.
//
// The composition pass (`?qa&classes`) draws the same water shader in its class mode (FOAM_CLASS_MODE), so the foam's pixels
// are counted from the very field the shipped frame draws, water and foam each in their one exact colour.

/** The uniform that switches the water to the composition pass's flat water-and-foam colours (0: the real sea). */
export const FOAM_CLASS_MODE = 'uClassMode'

/** How far out (m) the foam still shows, at its loosest: past this the sea is open water. The strongest band is inside
 *  FOAM_CORE metres, where the swells reach the outer stone. */
export const FOAM_CORE = 4
export const FOAM_EDGE = 26

/** The GLSL the water's fragment shader needs: the coast's field (SHORE_FIELD_GLSL, src/world/shoreField.ts), the foam's
 *  own noise, and `foamAt(q, t, wave)`, which returns the foam's cover (0 to 1) at a world xz position `q`, at time `t`,
 *  with the surface's swell height `wave`. */
export const FOAM_GLSL = /* glsl */ `
  uniform vec3 uFoamColor;
  uniform float uFoamStrength;
  /** The murky water at the stone (Ocean.tsx): its colour and how much of it shows. */
  uniform vec3 uNearShoreColor;
  uniform float uNearShore;
  /** The composition pass's class mode (composition.tsx): the water and its foam as two exact colours. */
  uniform float uClassMode;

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

  // The foam's cover at q: a band a few metres wide at the stone, breathing with the swell, broken into 0.2–0.5 m pieces,
  // with white channels between the arms and a weaker loose line beyond. On top of that (SF2) the long swell's own crests:
  // where one arrives at the outer rows it throws a burst of white water that runs out over the stone and dies away, once
  // every 4.7 s at one point, and out of step along the shore because the swell comes in at an angle (its crest line meets
  // the coast about 100 m apart), so the bursts run along the sea face rather than firing all at once.
  float foamAt(vec2 q, float t, float wave) {
    if (uFieldReady < 0.5) return 0.0;
    float d = shoreDistance(q);
    if (d > ${FOAM_EDGE.toFixed(1)}) return 0.0;
    // The swell's own phase: the band reaches further out as one arrives, and recedes between them.
    float surge = 0.5 + 0.5 * sin(t * 0.9 + dot(q, vec2(0.045, 0.06)) + wave * 2.2);
    // The long swell, from the same sum the surface's height is (swell.ts): 1 as its crest reaches this point.
    float crest = swellCrest(q, t);
    float burst = smoothstep(0.42, 0.95, crest);
    float reach = ${FOAM_CORE.toFixed(1)} + 3.5 * surge + 1.2 * wave + 3.0 * burst;
    // Strongest in the first 2–4 m: full cover at the stone, gone by the reach.
    float core = 1.0 - smoothstep(reach * 0.55, reach, d);
    // The breakup: two scales of drifting noise, the finer one 0.2–0.5 m across (a period of about 0.31 m at 3.2/m).
    float fine = foamNoise(q * 3.2 - vec2(t * 0.5, t * 0.34));
    float coarse = foamNoise(q * 0.9 + vec2(t * 0.16, -t * 0.11));
    float lace = smoothstep(0.34, 0.72, fine * 0.62 + coarse * 0.38 + core * 0.2);
    // The channels: thin lines of white running out between the stone's arms, stretched along the shore normal's tangent
    // direction, and only near the stone.
    vec2 alongShore = normalize(vec2(uFieldOrigin.w, -uFieldOrigin.z));
    vec2 acrossShore = vec2(-alongShore.y, alongShore.x);
    float run = foamNoise(vec2(dot(q, alongShore) * 2.6, dot(q, acrossShore) * 0.55) + vec2(t * 0.1, 0.0));
    float channel = smoothstep(0.72, 0.9, run) * (1.0 - smoothstep(reach * 0.7, reach * 1.5, d));
    // Beyond the core: the looser, weaker broken water of the open sea.
    float loose = smoothstep(reach * 0.8, reach * 2.0, d) * (1.0 - smoothstep(reach * 2.2, ${FOAM_EDGE.toFixed(1)}, d));
    float open = loose * smoothstep(0.5, 0.78, coarse * 0.75 + fine * 0.25) * 0.6;
    // The burst: the crest's own white water, thrown out over the stone as it arrives and gone as it passes — the pieces
    // are the finest noise there is, so it reads as broken water rather than a brighter band, and it is uneven along the
    // shore (the slow modulation) because no two stretches of the sea face take a swell the same way.
    float uneven = 0.55 + 0.45 * sin(dot(q, alongShore) * 0.041 - t * 0.31 + foamNoise(q * 0.05) * 6.2832);
    float thrown = burst * uneven * (1.0 - smoothstep(reach * 0.35, reach * 1.25, d));
    float spray = thrown * smoothstep(0.45, 0.75, fine * 0.7 + foamNoise(q * 6.1 + vec2(t * 0.9, -t * 0.6)) * 0.3);
    return clamp(core * (0.45 + 0.85 * lace) + 0.65 * channel * (0.5 + 0.5 * core) + open + 0.55 * spray, 0.0, 1.0);
  }
`
