// The drive's loading events, per trip and per view (C1 fix 4): the files that arrive before a Drive out are kept for
// the view they belong to, and a trip replays only the view it opened on. An old aspect's prefetch therefore cannot
// complete the new view's waterfront count.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type LoadMarks = typeof import('./loadMarks');

/** The module holds the trip's state, so each test gets a fresh one. */
async function fresh(): Promise<LoadMarks> {
  vi.resetModules();
  return import('./loadMarks');
}

const PORTRAIT = 'phone:0.4911';
const LANDSCAPE = 'phone:2.0364';

/** A finished prefetch: area.json, then every tile of its ready set. */
function prefetch(marks: LoadMarks, view: string, tiles: number): void {
  marks.loadEvent({ kind: 'map', tiles, view });
  for (let i = 1; i <= tiles; i++) marks.loadEvent({ kind: 'tile', done: i, total: tiles, tile: `${i}_0`, view });
}

describe('the drive’s loading events and the view they belong to (C1 fix 4)', () => {
  beforeEach(() => {
    // The marks are a measurement; nothing here reads them.
  });

  it('does not let a portrait prefetch complete a landscape drive’s waterfront', async () => {
    const marks = await fresh();
    // The idle prefetch ran in portrait (12 tiles), before anything was pressed.
    prefetch(marks, PORTRAIT, 12);
    // The world opens in landscape (17 tiles): its trip names that view, and none of the portrait files are in its count.
    const trip = marks.startTrip(LANDSCAPE);
    // Physics comes up while the landscape load is still starting: the bar must not say the portrait set is done.
    let shown = { label: '', total: 0, done: 0 };
    const watching = marks.watchProgress((progress) => {
      shown = { label: progress.label, total: progress.total, done: progress.done };
    });
    marks.loadEvent({ kind: 'physics', done: 1, total: 1 });
    watching();
    expect(shown.label).not.toBe('Waterfront 12 of 12 tiles');
    expect(shown.total).not.toBe(12);
    expect(trip.view).toBe(LANDSCAPE);
    expect(trip.counts.waterfront).toEqual({ done: 0, total: 0 });
    // The landscape set's own map and tiles count, from its own zero.
    marks.loadEvent({ kind: 'map', tiles: 17, view: LANDSCAPE });
    let last = '';
    const stop = marks.watchProgress((progress) => {
      last = progress.label;
    });
    marks.loadEvent({ kind: 'tile', done: 1, total: 17, tile: '0_1', view: LANDSCAPE });
    expect(last).toBe('Waterfront 1 of 17 tiles');
    // A late tile of the portrait set moves nothing (it is not even told: it is not this view's file), and the bar is
    // where the landscape set left it.
    marks.loadEvent({ kind: 'tile', done: 12, total: 12, tile: '9_9', view: PORTRAIT });
    marks.loadEvent({ kind: 'physics', done: 1, total: 1 });
    expect(last).toBe('Waterfront 1 of 17 tiles');
    stop();
  });

  it('says the prefetch’s own files again when the drive opens on that same view', async () => {
    const marks = await fresh();
    prefetch(marks, PORTRAIT, 12);
    const trip = marks.startTrip(PORTRAIT);
    expect(trip.view).toBe(PORTRAIT);
    expect(trip.counts.waterfront).toEqual({ done: 12, total: 12 });
    // It still waits for physics (the trip is the world's own start), and then the waterfront is already in.
    expect(trip.label).toBe('Physics · loading the drive');
    let label = '';
    const stop = marks.watchProgress((progress) => {
      label = progress.label;
    });
    marks.loadEvent({ kind: 'physics', done: 1, total: 1 });
    expect(label).toBe('Waterfront 12 of 12 tiles');
    stop();
  });

  it('starts a new trip with none of the last one’s counts', async () => {
    const marks = await fresh();
    prefetch(marks, LANDSCAPE, 17);
    marks.startTrip(LANDSCAPE);
    marks.loadEvent({ kind: 'map', tiles: 17, view: LANDSCAPE });
    marks.loadEvent({ kind: 'tile', done: 17, total: 17, tile: '16_0', view: LANDSCAPE });
    // The car goes back to the garage and out again, in portrait this time.
    prefetch(marks, PORTRAIT, 12);
    const trip = marks.startTrip(PORTRAIT);
    expect(trip.counts.waterfront).toEqual({ done: 12, total: 12 });
    expect(trip.trip).toBe(2);
  });
});
