import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Area } from '../format';
import { buildLanes } from './lanes';
import { createRunner, STEP_MS } from './runner';
import { answersOf, decode } from './snapshot';
import { readPackedBuffer, readPackedJson } from '../../../tools/world/packed.ts'

const area: Area = readPackedJson(resolve(import.meta.dirname, '../../../public/world/mumbai/area.json'));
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

  it('when held, takes its first step (so there is a population) and then stands still until released', () => {
    const runner = createRunner(graph, 7, 15);
    runner.setPlayer(player);
    runner.hold(true);
    const first = runner.advance(STEP_MS);
    expect(first).not.toBeNull();
    const before = decode(first!);
    for (let i = 0; i < 90; i++) expect(runner.advance(STEP_MS)).toBeNull();
    expect(runner.steps).toBe(1);
    runner.hold(false);
    // Released, it runs from where it stood (no catch-up for the time it was held).
    const after = runner.advance(STEP_MS)!;
    expect(runner.steps).toBe(2);
    expect(decode(after).length).toBe(before.length);
  });

  it('fills to the target, keeps clear of the start, and follows setTarget', () => {
    const runner = createRunner(graph, 7, 15);
    runner.setPlayer(player);
    let snap = runner.advance(STEP_MS)!;
    // The reveal's 20 m clearance holds for the opening population.
    for (const v of decode(snap)) expect(Math.hypot(v.x - sx, v.z - sz)).toBeGreaterThan(20);
    for (let i = 0; i < 60; i++) snap = runner.advance(STEP_MS) ?? snap;
    const near = decode(snap).filter((v) => Math.hypot(v.x - sx, v.z - sz) <= 450);
    expect(near.length).toBeGreaterThanOrEqual(10);
    // Two seconds on, the seeded kaali-peeli has come up alongside by design (sim.test's opening test): it is still
    // twenty metres off at this point (TR1fix restores the assertion TR1 relaxed to 2 m; measured 23.976 m here).
    for (const v of decode(snap)) expect(Math.hypot(v.x - sx, v.z - sz)).toBeGreaterThan(20);
    runner.setTarget(0);
    snap = runner.advance(STEP_MS)!;
    // Thinned out of sight: only what is within 150 m in front of the car may stay, and drives on.
    for (const v of decode(snap)) expect(Math.hypot(v.x - sx, v.z - sz)).toBeLessThanOrEqual(150);
    runner.setTarget(40);
    for (let i = 0; i < 200; i++) snap = runner.advance(STEP_MS) ?? snap;
    expect(decode(snap).length).toBeGreaterThan(15);
  }, 30_000);

  it('adopts a shoved body: the vehicle goes on from where the body is, in the next snapshot', () => {
    const runner = createRunner(graph, 7, 15);
    runner.setPlayer(player);
    let snap = runner.advance(STEP_MS)!;
    for (let i = 0; i < 5; i++) snap = runner.advance(STEP_MS) ?? snap;
    const [vehicle] = decode(snap);
    expect(runner.adopt(99999, { x: vehicle!.x, z: vehicle!.z, heading: vehicle!.yaw, speed: 1 })).toBe(false);
    expect(runner.adopt(vehicle!.id, { x: vehicle!.x, z: vehicle!.z, heading: vehicle!.yaw, speed: 1 })).toBe(true);
    snap = runner.advance(STEP_MS)!;
    const after = decode(snap).find((v) => v.id === vehicle!.id)!;
    expect(Math.hypot(after.x - vehicle!.x, after.z - vehicle!.z)).toBeLessThan(2);
    expect(after.speed).toBeLessThan(3);
  });

  it('answers an adoption in the snapshot after the ask, once, and says so when it refuses (C1 fix 7, round 2)', () => {
    const runner = createRunner(graph, 7, 15);
    runner.setPlayer(player);
    let snap = runner.advance(STEP_MS)!;
    for (let i = 0; i < 5; i++) snap = runner.advance(STEP_MS) ?? snap;
    const [vehicle] = decode(snap);
    // Nothing is said until something is asked.
    expect(answersOf(snap)).toEqual([]);
    expect(runner.adopt(99999, { x: 0, z: 0, heading: 0, speed: 1 })).toBe(false);
    expect(runner.adopt(vehicle!.id, { x: vehicle!.x, z: vehicle!.z, heading: vehicle!.yaw, speed: 1 })).toBe(true);
    const next = runner.advance(STEP_MS)!;
    // One answer a request, per vehicle id, in the snapshot after it: the page waits for the answer before asking again.
    expect(answersOf(next).sort((a, b) => a.id - b.id)).toEqual([
      { id: vehicle!.id, ok: true },
      { id: 99999, ok: false },
    ]);
    expect(answersOf(runner.advance(STEP_MS)!)).toEqual([]);
  });
});
