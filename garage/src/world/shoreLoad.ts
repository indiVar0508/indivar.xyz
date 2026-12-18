// The coast's field's download (LD1fix, review A1): started with the area, validated, retried twice with backoff, awaited
// beside the near tiles before the reveal, and — if it still fails — built ONCE from the area's own lines and kept for
// every later trip. Before this, a failed fetch cached null and every later trip rebuilt the 1.5–2.2 s field on the main
// thread (the freeze returned); a slow fetch did not block the reveal, so foam and the near-shore tint were missing for
// visible frames.
//
// The page-level promise is kept across world openings: a second drive during a slow first download joins it, and a
// successful field is decoded once. A failure is not cached as bytes; `decodeOrBuild` caches the built fallback, once.
import { buildShoreField, decodeShoreField, type Point2, type ShoreField } from './shoreField'

/** Bytes as they arrive (already inflated), or null if the file could not be had. */
export type ShoreReady = { bytes: ArrayBuffer | null }

/** How many times a failed fetch is retried after the first attempt: two more, with backoff. */
export const SHORE_RETRIES = 2
const BACKOFF_MS = [250, 750]

/** Fetches the field's bytes and checks them (magic, size, frame) before they are cached as good. `aborted` stops the
 *  retries: a world that closed must not keep asking for a file it gave up on. */
export async function fetchShore(
  load: () => Promise<ArrayBuffer>,
  { aborted = () => false, sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) }: { aborted?: () => boolean; sleep?: (ms: number) => Promise<void> } = {},
): Promise<ShoreReady> {
  let last: unknown
  for (let attempt = 0; attempt <= SHORE_RETRIES; attempt++) {
    if (aborted()) return { bytes: null }
    try {
      const bytes = await load()
      // Validation is the decoder itself: a short, foreign or truncated body throws here, not in a shader later.
      decodeShoreField(bytes)
      return { bytes }
    } catch (error) {
      last = error
      if (attempt < SHORE_RETRIES) await sleep(BACKOFF_MS[attempt] ?? 750)
    }
  }
  console.warn(`The coast's field could not be fetched; it is built once from the area instead:`, last)
  return { bytes: null }
}

/** The page's one field download: the same promise to every caller across world openings. */
let page: Promise<ShoreReady> | null = null
/** The field decoded from good bytes, or built once from the area when the download failed. Kept for every later trip. */
let field: ShoreField | null = null

/** Starts (or joins) the page's field download. The promise never rejects: a failure resolves to `{ bytes: null }` so the
 *  caller can build the fallback and still reveal. */
export function pageShore(load: () => Promise<ArrayBuffer>, options?: { aborted?: () => boolean; sleep?: (ms: number) => Promise<void> }): Promise<ShoreReady> {
  page ??= fetchShore(load, options)
  return page
}

/** The field for an area: its validated bytes decoded, or (a failed/absent download, or an older build) the field built
 *  from the area's lines ONCE and kept for every later trip. `shore` may be empty: then there is no field (open water). */
export function decodeOrBuild(bytes: ArrayBuffer | null, shore: readonly Point2[], kerb: readonly Point2[]): ShoreField | null {
  if (field) return field
  if (bytes) {
    try {
      field = decodeShoreField(bytes)
      return field
    } catch (error) {
      console.warn(`The coast's baked field did not decode; building it once instead:`, error)
    }
  }
  if (shore.length < 2) return null
  field = buildShoreField(shore, kerb)
  return field
}

/** Forgets the page's download and field: tests only (a page keeps them for the whole visit). */
export function resetPageShore(): void {
  page = null
  field = null
}
