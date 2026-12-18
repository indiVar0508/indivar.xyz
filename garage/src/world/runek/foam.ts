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

/** The alongshore wavelength of the crest bursts (m): the distance the long swell's own crest line meets the coast at, so
 *  neighbouring stretches of the sea face break about every 100 m and the white runs along the stones instead of firing
 *  all at once. SF2's figure was 153 m of modulation (and about 252 m between the fronts as they travelled); the brief
 *  and the swell's own geometry both say about 100 (SF2fix). The GLSL below is generated from this number. */
export const BURST_SPACING = 100

/** How much of the band's white is the persistent core, and how much of the crest's burst (0..1 shares of the two terms):
 *  SF2fix moves the balance from the painted edge to the water that breaks — 0.28 + 0.95·lace against 0.45 + 0.85·lace,
 *  and the burst's own weight 0.85 against 0.55. */
export const CORE_WHITE = 0.28
export const BURST_WHITE = 0.85

/**
 * The foam's own hash as JavaScript: the GLSL's twin (same constants), so the lattice wrap and the noise can be measured
 * in a test rather than argued about. `foamHash` takes a lattice point and returns 0..1; `foamNoise` is the smoothed noise
 * `foamAt` breaks the band up with, at a continuous position (in the shader's own 3.2/m scale, i.e. one cell ≈ 0.31 m).
 */
export function foamHash(x: number, y: number): number {
  let [px, py] = [x % 1024, y % 1024]
  px = frac(px * 123.34)
  py = frac(py * 456.21)
  const d = px * (px + 45.32) + py * (py + 45.32)
  px += d
  py += d
  return frac(px * py)
}

export function foamNoise(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)]
  const [fx, fy] = [x - i, y - j]
  const [ux, uy] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)]
  const a = foamHash(i, j)
  const b = foamHash(i + 1, j)
  const c = foamHash(i, j + 1)
  const d = foamHash(i + 1, j + 1)
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy
}

/** The fractional part, as GLSL's `fract`: never negative. */
const frac = (v: number): number => v - Math.floor(v)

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

  // The lattice point wrapped by an integer number of cells before it is hashed (SF2fix): forty metres from the origin the
  // old hash still had its fractions, but at 10 000 m a float has about a millimetre and the multiply-then-fract lost them,
  // so whole stretches of the far sea shared one value and the breakup vanished. The wrap is exact (1024 is a whole number
  // of cells) and its period is far larger than any patch the eye reads at once.
  const float FOAM_WRAP = 1024.0;

  float foamHash(vec2 p) {
    p = mod(p, FOAM_WRAP);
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
    // SF2fix: the band's persistent core is thinner (0.28 of the way rather than 0.45) and the lace breaks it up more, so
    // the white that stays on the stone is torn water, not a painted edge; the crest's burst below carries the rest.
    float lace = smoothstep(0.34, 0.72, fine * 0.62 + coarse * 0.38 + core * 0.16);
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
    // The alongshore spacing of the bursts (SF2fix): BURST_SPACING, 100 m, the distance the long swell’s own crest line meets
    // the coast at — SF2's 0.041 put them 153 m apart, and the review measured about 252 m between the burst fronts as they
    // travelled. Neighbouring stretches of the sea face take the swell out of step, so the white runs along the stones.
    float uneven = 0.55 + 0.45 * sin(dot(q, alongShore) * ${(2 * Math.PI / BURST_SPACING).toFixed(6)} - t * 0.31 + foamNoise(q * 0.05) * 6.2832);
    float thrown = burst * uneven * (1.0 - smoothstep(reach * 0.35, reach * 1.25, d));
    float spray = thrown * smoothstep(0.45, 0.75, fine * 0.7 + foamNoise(q * 6.1 + vec2(t * 0.9, -t * 0.6)) * 0.3);
    // The burst carries more of the white now (0.85 of it rather than 0.55) and the core has less to start with.
    return clamp(core * (${CORE_WHITE.toFixed(2)} + 0.95 * lace) + 0.65 * channel * (0.5 + 0.5 * core) + open + ${BURST_WHITE.toFixed(2)} * spray, 0.0, 1.0);
  }
`
