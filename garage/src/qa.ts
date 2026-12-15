const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);

/** `?qa` turns on test hooks: a readable canvas, `window.garage`, and `window.garageCamera`. */
export const QA = params.has('qa');

/** `?quality=high|low` pins the render quality (used by screenshots and tests). */
export const FORCED_QUALITY = params.get('quality');

/** `?qa&drive` opens the drive world directly, without the garage (used by tests). */
export const DRIVE = QA && params.has('drive');

/** How many shader programs the compile scheduler keeps outstanding at once (the bounded-parallelism sweep). */
export const DEFAULT_COMPILE_K = 8;

/**
 * A count from the query string: floored and kept inside [`min`, `max`], or null when absent or not a number. The two
 * experiment knobs below are read without `?qa` (the perf harness measures the real page, and `?qa` changes how it
 * renders), so the range is what stops a URL from asking for, say, a 64-light shader.
 */
export function queryCount(raw: string | null, min: number, max: number): number | null {
  if (raw === null || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : null;
}

/** `?compileK=n` overrides the scheduler's outstanding-program limit, 1–32 (L2b's sweep; no other use of the number). */
export function compileK(): number {
  return queryCount(params.get('compileK'), 1, 32) ?? DEFAULT_COMPILE_K;
}

/** `?pointLights=n` overrides runek's pooled point-light count, 0–8 (the light-budget experiment; 8 is the most a tier uses). */
export function pointLights(): number | null {
  return queryCount(params.get('pointLights'), 0, 8);
}
