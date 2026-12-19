// Where the sea spray is thrown from, and when (M4 S6). The white water itself is worked out in the ocean's fragment
// shader (foam.ts): the long 35 m swell's crest arrives at a point every 4.7 s, its white water is thrown over the stone
// as the crest passes, and the bursts run along the sea face out of step because the crest line meets the coast at an
// angle (the 100 m alongshore modulation, BURST_SPACING).
//
// The spray has to agree with that: it is thrown a metre or two above the same revetment samples at the same moment, in
// the same alongshore pattern. So the crest phase and the modulation here are the shader's own arithmetic, written once
// more in TS with swell.ts's constants and foam.ts's noise. `spray.test.ts` holds the two together, and checks that a
// sample fires once per arriving crest, not on every frame the crest is above the line.
//
// One clock: the ocean's elapsed time (seaClock.ts, written by Ocean.tsx), which freezes in the composition pass's class mode
// (`?qa&classes`). The spray reads that clock and no other, so the picture's foam and its spray are always in step —
// including the frozen instant the class pass counts.

import { SEAWARD, SWELL, frequency, wavenumber } from './swell';
import { BURST_SPACING, foamNoise } from './foam';

/** The long swell, the one whose crest throws the white water. */
const LONG = SWELL[0]!;

/** The crest phase of the long swell at (x, z), in radians: `swell.ts`'s `swPhase(0, q, t)`, the shader's own form. */
export function crestPhase(x: number, z: number, t: number): number {
  return wavenumber(LONG.length) * (LONG.dir[0] * x + LONG.dir[1] * z) - frequency(LONG.length) * t + LONG.phase;
}

/** The long swell's crest share at (x, z) at ocean time `t`: 1 as a crest arrives, 0 in a trough (`swellCrest` in the
 *  water shader). */
export function crestAt(x: number, z: number, t: number): number {
  return 0.5 + 0.5 * Math.cos(crestPhase(x, z, t));
}

/** A smoothstep, as GLSL's: 0 below `edge0`, 1 above `edge1`. */
function smoothstep(edge0: number, edge1: number, value: number): number {
  const x = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return x * x * (3 - 2 * x);
}

/**
 * How strongly the crest's own white water is thrown at (x, z, t), 0..1: the shader's `burst` times its `uneven` — the
 * alongshore pattern that puts neighbouring stretches of the sea face out of step. `alongX, alongZ` is the sea face's
 * tangent there (unit), the same direction the shader calls `alongShore`.
 */
export function burstAt(x: number, z: number, t: number, alongX: number, alongZ: number): number {
  return smoothstep(0.42, 0.95, crestAt(x, z, t)) * unevenAt(x, z, t, alongX, alongZ);
}

/** The shader's `uneven`: how strongly this stretch of the sea face takes the swell, 0.55..1, varying along the shore
 *  about every BURST_SPACING metres and drifting slowly with the ocean's clock. */
export function unevenAt(x: number, z: number, t: number, alongX: number, alongZ: number): number {
  return 0.55 + 0.45 * Math.sin((alongX * x + alongZ * z) * (2 * Math.PI / BURST_SPACING) - t * 0.31 + foamNoise(x * 0.05, z * 0.05) * Math.PI * 2);
}

/** The crest share at which a stretch of the sea face breaks: the upper part of the shader's burst range. */
export const BREAK_CREST = 0.8;

/** The least alongshore weight a break needs: a stretch at the quiet end of the modulation does not throw a burst. */
export const BREAK_UNEVEN = 0.52;

/**
 * Whether a crest has just arrived at a sample, given the crest share now and the last one seen: an upward crossing of
 * BREAK_CREST with the alongshore pattern strong enough. This is what makes a spray burst once per crest rather than on
 * every frame the crest is high — a sample that has not crossed again is not due again.
 */
export function breaking(crestNow: number, crestBefore: number, uneven: number): boolean {
  return crestNow >= BREAK_CREST && crestBefore < BREAK_CREST && uneven >= BREAK_UNEVEN;
}

/** One place along the sea face where spray is thrown: a point on the revetment line, its seaward normal (unit) and its
 *  alongshore tangent (unit). */
export type SpraySample = {
  x: number;
  z: number;
  /** Seaward normal, unit, world xz: the way the water is. */
  nx: number;
  nz: number;
  /** Alongshore tangent, unit, world xz: the direction the foam's alongshore modulation runs in. */
  ax: number;
  az: number;
  /** Metres along the line from its first point. */
  s: number;
};

/**
 * Samples along a [x, z] polyline every `spacing` metres: the revetment line's own points, interpolated. The normal is
 * the seaward side of the segment (the one nearer SWELL's SEAWARD, the sea face's own normal), so the spray is thrown
 * out over the water and not onto the promenade. Deterministic: the same line and spacing give the same samples.
 */
export function seaSamples(line: readonly (readonly [number, number])[], spacing = 8): SpraySample[] {
  const out: SpraySample[] = [];
  if (line.length < 2) return out;
  let s = 0;
  let next = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const [x0, z0] = line[i]!;
    const [x1, z1] = line[i + 1]!;
    const [dx, dz] = [x1 - x0, z1 - z0];
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const [ax, az] = [dx / length, dz / length];
    // The two sides of the segment; the seaward one is the one pointing the way the sea face's normal does.
    const [nx, nz] = [az, -ax];
    const seaward = nx * SEAWARD[0] + nz * SEAWARD[1] >= 0 ? 1 : -1;
    while (next <= s + length) {
      const at = next - s;
      out.push({ x: x0 + ax * at, z: z0 + az * at, nx: nx * seaward, nz: nz * seaward, ax, az, s: next });
      next += spacing;
    }
    s += length;
  }
  return out;
}

/** The spray is only thrown within this many metres of the camera: past it the bursts are smaller than the haze. */
export const SPRAY_RANGE = 150;
