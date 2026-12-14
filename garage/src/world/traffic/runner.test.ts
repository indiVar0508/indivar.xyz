import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Area } from '../format';
import { buildLanes } from './lanes';
import { createRunner, STEP_MS } from './runner';
import { decode } from './snapshot';

const area: Area = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../public/world/mumbai/area.json'), 'utf8'));
const graph = buildLanes(area.roads, area.roadInfo);
const [sx, , sz] = area.spawn.position;
const player = { x: sx, z: sz, heading: area.spawn.heading, speed: 0 };

describe('the traffic runner (what the worker runs)', () => {
  it('steps at a fixed 30 Hz however the clock arrives, and snapshots only after it has stepped', () => {
    const runner = createRunner(graph, 7, 15);
    runner.setPlayer(player);
    expect(STEP_MS).toBeCloseTo(33.33, 1);
    expect(runner.advance(10)).toBeNull();
    expect(runner.advance(30)).not.toBeNull();
    // A stall is capped to a few steps, not a burst of seconds of simulation.
    const t0 = runner.steps;
    runner.advance(5000);
    expect(runner.steps - t0).toBeLessThanOrEqual(3);
  });

  it('fills to the target, keeps clear of the start, and follows setTarget', () => {
    const runner = createRunner(graph, 7, 15);
    runner.setPlayer(player);
    let snap = runner.advance(STEP_MS)!;
    for (let i = 0; i < 60; i++) snap = runner.advance(STEP_MS) ?? snap;
    const near = decode(snap).filter((v) => Math.hypot(v.x - sx, v.z - sz) <= 450);
    expect(near.length).toBeGreaterThanOrEqual(10);
    for (const v of decode(snap)) expect(Math.hypot(v.x - sx, v.z - sz)).toBeGreaterThan(20);
    runner.setTarget(0);
    snap = runner.advance(STEP_MS)!;
    expect(decode(snap)).toEqual([]);
    runner.setTarget(40);
    for (let i = 0; i < 200; i++) snap = runner.advance(STEP_MS) ?? snap;
    expect(decode(snap).length).toBeGreaterThan(15);
  }, 30_000);
});
