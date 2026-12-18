// The drive's User Timing marks (plan M3 L1), in one place for both halves of the page: App marks the click, the reveal
// and the garage's teardown; the world chunk (loadMarks.ts) marks the chunk, the physics, area.json, every near tile,
// the compile batches and the first frame. Each is `performance.mark('drive:<stage>')`, and its span from the click is
// measured as `drive:span:<stage>`. Marks cost nothing, so they stay in production; App and the perf harness read them.
//
// It sits in this folder because the world chunk is what mostly marks it, but it has no world in it — only the
// browser's User Timing — so App and the garage's store (which mark the click, the reveal and the teardown, before the
// world chunk has loaded and after it has gone) import it into the garage's own chunk.

const PREFIX = 'drive:';

/** The marks made since the last Drive out: a stage marks itself once a trip, so the timeline keeps one span an event. */
const marked = new Set<string>();

/** The time of a mark, or null: the latest one of that name (a second trip marks the click again). */
function timeOf(name: string): number | null {
  const entries = performance.getEntriesByName(name, 'mark');
  return entries.length ? entries[entries.length - 1]!.startTime : null;
}

/**
 * `performance.mark('drive:<name>')`, once a trip, and its span from the click as `drive:span:<name>`. A mark made before
 * the click (the chunk, prefetched on the pointer) has no span: it did not wait for one.
 */
export function mark(name: string): void {
  const full = `${PREFIX}${name}`;
  if (marked.has(full)) return;
  marked.add(full);
  try {
    performance.mark(full);
    const [from, to] = [timeOf(`${PREFIX}click`), timeOf(full)];
    if (from !== null && to !== null && to >= from) performance.measure(`${PREFIX}span:${name}`, { start: from, end: to });
  } catch {
    // No User Timing API (or a measure refused): the marks are a measurement, never a behaviour.
  }
}

/**
 * A new trip starts at the click: every stage may mark itself again, and the spans are measured from here. The last
 * trip's marks and measures stay on the timeline; the later click is what `timeOf` finds, so they cannot be misread.
 */
export function newTrip(): void {
  marked.clear();
  try {
    performance.mark(`${PREFIX}click`);
  } catch {
    // As above: nothing to record with.
  }
}
