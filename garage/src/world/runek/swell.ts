// The sea's swell (M3 SF2, spec 2026-12-14 §4 "The ocean"): a sum of four Gerstner waves — one 35 m swell, the 22 m and
// 11 m seas, and 5 m chop — all of them running into the bay within 35° of the shore's own normal, and all of them the
// same sum the vertex displacement, the surface normal, the foam's surge and the glitter read. One source: the numbers
// below are turned into the GLSL by `SWELL_GLSL`, so the shader cannot drift from what `swell.test.ts` measures.
//
// Why these numbers:
// - The wavelengths are the spec's (35 m swell, 22 m, 11 m, 5 m chop). Their speeds come from the deep-water dispersion
//   relation ω = sqrt(g k) — a 35 m swell rolls at 7.4 m/s (a 4.7 s period at one point), the 5 m chop at 2.8 m/s — so the
//   long swell is what the eye follows and the chop what breaks up the light.
// - The total amplitude is 0.33 m: the brief's 0.15–0.35 m, and the sum's own peak is 0.324 m (they never all line up). At
//   mid-to-high tide (TIDE, 0.15 m over the bake's WATER_LEVEL, which is 0.45 m under the outer tetrapods' crests) the mean
//   surface sits 0.3 m below the outer row: a crest just washes the outermost tips and the troughs stay well under the bed,
//   so the water never crosses the stones' bed visibly while the white water still shows among the outer rows.
// - The directions are within ±35° of onshore. Onshore is the shore normal pointing INTO the land: the sea face's own
//   line (area.json's `seaface.revetment`) runs roughly north along the road with its normal about (-0.994, -0.112) —
//   west-south-west, which is the way the bay faces here — so the waves travel toward (+0.994, +0.112) and the four of
//   them fan out within 31° of it. `swell.test.ts` measures the normal from that line and checks every wave against it.
// - Gerstner, not a plain sine: each wave also shifts the surface horizontally along its own direction (steepness 0.3–0.5
//   of its amplitude), which sharpens the crests and rounds the troughs, as a real swell's do. The displacement is in the
//   near patch's vertices only (Ocean.tsx); the far plane keeps the same sum as normals, per pixel.

/** The seaward normal of the sea face near the start, unit, in world [x, z]: area.json's revetment line's own normal there
 *  (−0.994, −0.112) to the three decimals the bake's line gives it, normalised so a direction built from it is unit
 *  (measured by `swell.test.ts`; about west-south-west). Waves travel the other way — onshore — so it is negated below. */
export const SEAWARD: readonly [number, number] = [-0.9937118653325242, -0.11196753412197455];

/** The way the swell runs: into the land, the negation of the seaward normal. */
export const ONSHORE: readonly [number, number] = [-SEAWARD[0], -SEAWARD[1]];

/** One Gerstner wave: its length (m), the direction it runs (unit, world xz), its amplitude (m) and its steepness. */
export type SwellWave = {
  /** Crest-to-crest length, m. */
  length: number
  /** Direction of travel, unit vector in world xz. */
  dir: readonly [number, number]
  /** Amplitude, m: half the crest-to-trough height. */
  amplitude: number
  /** Gerstner steepness, 0..1: the horizontal offset is this much of the amplitude. */
  steepness: number
  /** Phase offset (rad), so the four crests never line up into one wall. */
  phase: number
}

/** Turn a direction `degrees` off onshore (positive toward +x) into a unit world xz vector. */
const offOnshore = (degrees: number): [number, number] => {
  const a = (degrees * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [ONSHORE[0] * c - ONSHORE[1] * s, ONSHORE[0] * s + ONSHORE[1] * c]
}

/** The swell, longest first. The angles are off onshore, and all of them are inside ±35°. */
export const SWELL: readonly SwellWave[] = [
  // The long swell: the one the eye follows, running straight in at the bay.
  { length: 35, dir: offOnshore(-8), amplitude: 0.13, steepness: 0.35, phase: 0.0 },
  // The 22 m sea, a little to the north of it.
  { length: 22, dir: offOnshore(24), amplitude: 0.1, steepness: 0.4, phase: 1.7 },
  // The 11 m sea, the other way, crossing the swell.
  { length: 11, dir: offOnshore(-31), amplitude: 0.06, steepness: 0.45, phase: 4.1 },
  // 5 m chop on top, the steepest of them.
  { length: 5, dir: offOnshore(12), amplitude: 0.035, steepness: 0.5, phase: 2.6 },
]

/** Gravity (m/s²), for the waves' own speeds. */
export const GRAVITY = 9.81

/** The angular wavenumber of a wave of `length` m (2π/L). */
export const wavenumber = (length: number): number => (2 * Math.PI) / length

/** Its angular frequency (rad/s): deep-water dispersion, ω = sqrt(g k). */
export const frequency = (length: number): number => Math.sqrt(GRAVITY * wavenumber(length))

/** Its crest speed (m/s), ω/k = sqrt(g/k), and the period (s) between its crests at one point, 2π/ω. */
export const speedOf = (length: number): number => frequency(length) / wavenumber(length)
export const periodOf = (length: number): number => (2 * Math.PI) / frequency(length)

/** The swell's total amplitude (m): the most the surface can rise above its mean, with every crest in phase. */
export const SWELL_AMPLITUDE = SWELL.reduce((sum, wave) => sum + wave.amplitude, 0)

/** How far above the mean the swell's crests go (m): the number the tide and the stone's budget are read against. */
export const SWELL_CREST = SWELL_AMPLITUDE

/**
 * The sign the Gerstner horizontal shift carries (SF2fix: −1). The height is `A cos θ`, so the shift has to be
 * `−d Q A sin θ`: then the surface's parameter map compresses where the crest is (∂X/∂x = 1 − Q A k cos θ), which is what
 * sharpens a crest and rounds a trough. With `+sin` it does the opposite — broad crests, pinched troughs — which is how
 * SF2 shipped it. The GLSL below writes this constant, and `displacedAt` uses it, so the shader and its measurements
 * cannot disagree; `swell.test.ts` measures a crest against a trough and reads the sign back out of the GLSL.
 */
export const SHIFT_SIGN = -1

/**
 * The displaced surface at the parameter point `q` (world xz) at time `t`: the point the surface shows there, as
 * [world x, height y, world z] — the Gerstner sum itself (height `A cos θ`, horizontal shift `SHIFT_SIGN · d Q A sin θ`),
 * with each wave faded by the near mesh's own LOD weight when a `lod` distance (m) is given. The shader's vertices carry
 * the same thing; the tests measure this.
 */
export function displacedAt(q: readonly [number, number], t: number, lod = Number.POSITIVE_INFINITY, waves: readonly SwellWave[] = SWELL): [number, number, number] {
  let [h, dx, dz] = [0, 0, 0]
  for (const wave of waves) {
    const k = wavenumber(wave.length)
    const fade = lodWeight(wave, lod)
    const theta = k * (wave.dir[0] * q[0] + wave.dir[1] * q[1]) - frequency(wave.length) * t + wave.phase
    h += wave.amplitude * Math.cos(theta) * fade
    const shift = SHIFT_SIGN * wave.steepness * wave.amplitude * Math.sin(theta) * fade
    dx += wave.dir[0] * shift
    dz += wave.dir[1] * shift
  }
  return [q[0] + dx, h, q[1] + dz]
}

/** How much of a wave the near mesh's vertices carry at `lod` metres from the camera (swell.ts's LOD window; 1 everywhere
 *  when the shading is evaluated, which carries the whole sum). */
export function lodWeight(wave: SwellWave, lod: number): number {
  if (!Number.isFinite(lod)) return 1
  const x = Math.min(1, Math.max(0, (lod - LOD_NEAR * wave.length) / ((LOD_FAR - LOD_NEAR) * wave.length)))
  return 1 - x * x * (3 - 2 * x)
}

/**
 * The displaced surface's analytic normal at `q`, unit, in world axes with y up: the standard Gerstner normal, from the
 * surface's own tangents `∂P/∂x = (1 + ∂Dx/∂x, ∂h/∂x, ∂Dz/∂x)` and `∂P/∂z = (∂Dx/∂z, ∂h/∂z, 1 + ∂Dz/∂z)` crossed — the
 * same two tangents `waveNormalAt`'s GLSL twin in `SWELL_GLSL` (waveJacobian) computes per pixel. `swell.test.ts` holds it
 * to a fine central difference of `displacedAt`, wave by wave.
 */
export function waveNormalAt(q: readonly [number, number], t: number, lod = Number.POSITIVE_INFINITY, waves: readonly SwellWave[] = SWELL): [number, number, number] {
  const j = waveJacobian(q, t, lod, waves)
  const tx = [1 + j.ddx[0], j.dh[0], j.ddz[0]]
  const tz = [j.ddx[1], j.dh[1], 1 + j.ddz[1]]
  // cross(tz, tx): the up normal, which for no pinch is (-∂h/∂x, 1, -∂h/∂z).
  const n = [tz[1] * tx[2] - tz[2] * tx[1], tz[2] * tx[0] - tz[0] * tx[2], tz[0] * tx[1] - tz[1] * tx[0]]
  const length = Math.hypot(n[0]!, n[1]!, n[2]!)
  return [n[0]! / length, n[1]! / length, n[2]! / length]
}

/** The displaced surface's Jacobian at `q`: the height's gradient `dh` and the horizontal shift's own 2×2 (`ddx` = the
 *  columns' x derivatives, `ddz` = the z derivatives), unitless, in world xz. */
export function waveJacobian(q: readonly [number, number], t: number, lod = Number.POSITIVE_INFINITY, waves: readonly SwellWave[] = SWELL) {
  let dh: [number, number] = [0, 0]
  let ddx: [number, number] = [0, 0]
  let ddz: [number, number] = [0, 0]
  for (const wave of waves) {
    const k = wavenumber(wave.length)
    const fade = lodWeight(wave, lod)
    const theta = k * (wave.dir[0] * q[0] + wave.dir[1] * q[1]) - frequency(wave.length) * t + wave.phase
    const [s, c] = [Math.sin(theta), Math.cos(theta)]
    const [dx, dz] = wave.dir
    const qa = wave.steepness * wave.amplitude * k
    dh = [dh[0] - wave.amplitude * k * s * dx * fade, dh[1] - wave.amplitude * k * s * dz * fade]
    ddx = [ddx[0] - qa * c * dx * dx * fade, ddx[1] - qa * c * dx * dz * fade]
    ddz = [ddz[0] - qa * c * dz * dx * fade, ddz[1] - qa * c * dz * dz * fade]
  }
  return { dh, ddx, ddz }
}

const f = (value: number): string => {
  // Enough decimals for a direction's components and a constant, and no exponent three's shader parser would choke on.
  const text = value.toFixed(6)
  return text.includes('e') ? value.toFixed(12) : text
}

const list = (values: readonly string[]): string => values.join(', ')

/** Where the near patch's vertices stop carrying a wave (m from the camera): the warped grid's spacing grows with
 *  distance (about 0.4 m at the camera, 2 m at 45 m, 5 m at 105 m, 14 m at 320 m), so a 5 m chop is gone by 40–70 m and the
 *  35 m swell by 280–490 m. Beyond that the geometry is flat there and the far sea's per-pixel normals carry the swell. */
export const LOD_NEAR = 8
export const LOD_FAR = 14

/**
 * The swell as GLSL: its four waves as constants, `waveH(q, t)` (the height at a world xz position `q`, seconds `t`),
 * `waveLodH(q, t, dist)` (the same sum with each wave faded out where the near mesh's own vertices are too far apart to
 * carry it — the geometry's share of the swell, never the shading's), `waveShift(q, t, dist)` (the horizontal Gerstner
 * offset), `swellCrest(q, t)` (the long swell's own crest share at q, 0..1, for the white water on the stones) and the
 * displaced surface's normals (SF2fix): `waveJacobian`/`waveLodJacobian` (its tangents), `waveNormal` (the whole sum, for
 * the far sea), `waveLodNormal` (the near patch's, faded with its vertices) and `wavePatchNormal` (the same, in the patch's
 * own frame).
 */
export const SWELL_GLSL = /* glsl */ `
  // The sea's swell: ${SWELL.length} Gerstner waves, from one source in swell.ts (see there for why these numbers).
  const int SW_N = ${SWELL.length};
  const vec2 SW_DIR[${SWELL.length}] = vec2[${SWELL.length}](${list(SWELL.map((wave) => `vec2(${f(wave.dir[0])}, ${f(wave.dir[1])})`))});
  const float SW_K[${SWELL.length}] = float[${SWELL.length}](${list(SWELL.map((wave) => f(wavenumber(wave.length))))});
  const float SW_W[${SWELL.length}] = float[${SWELL.length}](${list(SWELL.map((wave) => f(frequency(wave.length))))});
  const float SW_A[${SWELL.length}] = float[${SWELL.length}](${list(SWELL.map((wave) => f(wave.amplitude)))});
  const float SW_Q[${SWELL.length}] = float[${SWELL.length}](${list(SWELL.map((wave) => f(wave.steepness)))});
  const float SW_P[${SWELL.length}] = float[${SWELL.length}](${list(SWELL.map((wave) => f(wave.phase)))});
  // Where each wave leaves the near mesh's vertices: LOD_NEAR × its length to LOD_FAR × its length, in metres.
  const float SW_L0[${SWELL.length}] = float[${SWELL.length}](${list(SWELL.map((wave) => f(LOD_NEAR * wave.length)))});
  const float SW_L1[${SWELL.length}] = float[${SWELL.length}](${list(SWELL.map((wave) => f(LOD_FAR * wave.length)))});

  float swPhase(int i, vec2 q, float t) {
    return SW_K[i] * dot(SW_DIR[i], q) - SW_W[i] * t + SW_P[i];
  }

  // The whole swell at q, metres. The same function the far sea is shaded from, per pixel.
  float waveH(vec2 q, float t) {
    float h = 0.0;
    for (int i = 0; i < SW_N; i++) h += SW_A[i] * cos(swPhase(i, q, t));
    return h;
  }

  // The same sum, each wave faded out where the near mesh cannot carry it: the displacement's own share.
  float waveLodH(vec2 q, float t, float dist) {
    float h = 0.0;
    for (int i = 0; i < SW_N; i++) {
      h += SW_A[i] * cos(swPhase(i, q, t)) * (1.0 - smoothstep(SW_L0[i], SW_L1[i], dist));
    }
    return h;
  }

  // The Gerstner pinch: each wave also pulls the surface sideways along its own direction, which sharpens the crests and
  // rounds the troughs. The sign is what does it (SHIFT_SIGN, −1): paired with the height's cosine, a negative sine
  // compresses the surface's map where the crest is, so a crest is narrower than its trough. Small — the steepest shift is
  // a twentieth of a metre — but it is what makes a crest a crest, not a sine.
  vec2 waveShift(vec2 q, float t, float dist) {
    vec2 shift = vec2(0.0);
    for (int i = 0; i < SW_N; i++) {
      shift += SW_DIR[i] * (${SHIFT_SIGN < 0 ? '-' : ''}SW_Q[i] * SW_A[i] * sin(swPhase(i, q, t)) * (1.0 - smoothstep(SW_L0[i], SW_L1[i], dist)));
    }
    return shift;
  }

  // The displaced surface's Jacobian (SF2fix): the height's gradient (dh) and the horizontal shift's own 2×2 (ddx and ddz
  // are its columns' x and z derivatives). With h = Σ A cos θ and D = SHIFT_SIGN · Σ d Q A sin θ, the surface point is
  // P(q) = (q.x + D.x, h, q.y + D.z) and its two tangents are
  //   ∂P/∂x = (1 + ∂Dx/∂x, ∂h/∂x, ∂Dz/∂x),   ∂P/∂z = (∂Dx/∂z, ∂h/∂z, 1 + ∂Dz/∂z).
  // The shading's version carries the whole sum; the geometry's fades each wave as the near mesh's vertices do.
  void waveJacobian(vec2 q, float t, out vec2 dh, out vec2 ddx, out vec2 ddz) {
    dh = vec2(0.0); ddx = vec2(0.0); ddz = vec2(0.0);
    for (int i = 0; i < SW_N; i++) {
      vec2 d = SW_DIR[i];
      float theta = swPhase(i, q, t);
      float s = sin(theta);
      float c = cos(theta);
      float qa = SW_Q[i] * SW_A[i] * SW_K[i];
      dh += -SW_A[i] * SW_K[i] * s * d;
      ddx += -qa * c * vec2(d.x * d.x, d.x * d.y);
      ddz += -qa * c * vec2(d.y * d.x, d.y * d.y);
    }
  }

  void waveLodJacobian(vec2 q, float t, float dist, out vec2 dh, out vec2 ddx, out vec2 ddz) {
    dh = vec2(0.0); ddx = vec2(0.0); ddz = vec2(0.0);
    for (int i = 0; i < SW_N; i++) {
      vec2 d = SW_DIR[i];
      float theta = swPhase(i, q, t);
      float s = sin(theta);
      float c = cos(theta);
      float qa = SW_Q[i] * SW_A[i] * SW_K[i];
      float w = 1.0 - smoothstep(SW_L0[i], SW_L1[i], dist);
      dh += -SW_A[i] * SW_K[i] * s * d * w;
      ddx += -qa * c * vec2(d.x * d.x, d.x * d.y) * w;
      ddz += -qa * c * vec2(d.y * d.x, d.y * d.y) * w;
    }
  }

  // The surface's up normal from those tangents: cross(∂P/∂z, ∂P/∂x), which is (−∂h/∂x, 1, −∂h/∂z) when there is no pinch.
  // This replaces SF2's two 1.5 m forward differences (SF2fix): those ignored the horizontal shift and put a quarter of the
  // chop's period into its slope — about 51° of phase error at 5 m.
  vec3 waveNormal(vec2 q, float t, float scale) {
    vec2 dh, ddx, ddz;
    waveJacobian(q, t, dh, ddx, ddz);
    vec3 tx = vec3(1.0 + ddx.x, dh.x * scale, ddz.x);
    vec3 tz = vec3(ddx.y, dh.y * scale, 1.0 + ddz.y);
    return normalize(cross(tz, tx));
  }

  vec3 waveLodNormal(vec2 q, float t, float dist, float scale) {
    vec2 dh, ddx, ddz;
    waveLodJacobian(q, t, dist, dh, ddx, ddz);
    vec3 tx = vec3(1.0 + ddx.x, dh.x * scale, ddz.x);
    vec3 tz = vec3(ddx.y, dh.y * scale, 1.0 + ddz.y);
    return normalize(cross(tz, tx));
  }

  // The near patch's own frame: the plane is turned -90° about x, so its local (x, y, z) are the world's (x, -z, y) — a
  // rotation, so the world's normal turns with it: local = (n.x, -n.z, n.y). With no pinch that is (-∂h/∂x, +∂h/∂z, 1), the
  // sign convention waveNormal.test.ts guards.
  vec3 wavePatchNormal(vec2 q, float t, float dist, float scale) {
    vec3 n = waveLodNormal(q, t, dist, scale);
    return normalize(vec3(n.x, -n.z, n.y));
  }

  // The long swell's crest at q, 0..1: 1 as a crest of the 35 m wave arrives at that point, 0 in its trough. This is what
  // the white water on the stones breaks with.
  float swellCrest(vec2 q, float t) {
    return 0.5 + 0.5 * cos(swPhase(0, q, t));
  }
`
