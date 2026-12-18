// The page's own p60.wasm (spec §6.3): one instance a page, started afresh by each car. The car's rig used to be the
// only thing that started it — and the rig mounts after the area's Suspense resolves, so a wasm download and its
// instantiation sat behind the tiles' wait, with the compile after it (LD1, checkpoint 1's package B: "the engine starts
// with the area"). The area's own load now starts it (`startPageEngine`, called by Area.tsx), as soon as the world's code
// is in, so it is ready long before the compile ends. Nothing else about it changes: `cached` is the same one-instance
// promise, and the world's opening still retries a failed one (`pageEngine.retry`).
import { instantiateP60, p60Bytes, type P60Exports } from '../engine/p60'
import { cached } from './cached'
import { mark } from './driveMarks'

/** The page's p60.wasm: one load a page, the same promise to every caller. */
export const pageEngine = cached(() => p60Bytes().then(instantiateP60))

let begun = false

/**
 * Starts the engine's load now, and marks it (`drive:engine-load`), so the timeline says when it began against the
 * compile's own marks. Called by the area's load; the car's rig still awaits the same promise. A failure is not thrown
 * here — the driving car reports it, as before.
 */
export function startPageEngine(load: () => Promise<P60Exports> = pageEngine.get): Promise<P60Exports> {
  if (!begun) {
    begun = true
    mark('engine-load')
  }
  const started = load()
  void started.catch(() => undefined)
  return started
}

/** A test's own counting: whether the engine's load has been asked for. */
export const engineBegun = (): boolean => begun
