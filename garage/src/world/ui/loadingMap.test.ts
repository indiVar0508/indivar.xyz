// The loading screen's map maths (L2): the world's [x, z] metres into the overlay's SVG, the Queen's Necklace's lights
// in the order they run along the bay, and how many of them are lit at a progress. Plain numbers, no DOM.
import { describe, expect, it } from 'vitest';
import { fitView, litCount, milestone, necklaceOf, orderChain, project, roadsPath, type Bounds } from './loadingMap';

/** The real area's extent: Marine Drive runs north-south, so the map is taller than it is wide. */
const BOUNDS: Bounds = { minX: -1211.43, maxX: 1211.43, minZ: -2047.83, maxZ: 2047.79 };

describe('fitView', () => {
  it('fits the bounds inside the box by the side that runs out first, and centres the other', () => {
    // 100 m across, 40 m down, in a square with 40 of padding: the width limits the scale, 920 / 100.
    const view = fitView({ minX: -50, maxX: 50, minZ: -20, maxZ: 20 }, 1000, 1000, 40);
    expect(view.width).toBe(1000);
    expect(view.height).toBe(1000);
    expect(view.scale).toBeCloseTo(9.2, 9);
    const [x, y] = project(view, -50, -20);
    expect(x).toBeCloseTo(40, 6);
    // 40 m of map at 9.2 is 368 of the 920 there is room for: the 552 left over is 276 above and 276 below.
    expect(y).toBeCloseTo(40 + 276, 6);
    const [farX, farY] = project(view, 50, 20);
    expect(farX).toBeCloseTo(960, 6);
    expect(farY).toBeCloseTo(1000 - 40 - 276, 6);
  });

  it('keeps the aspect ratio', () => {
    const view = fitView({ minX: 0, maxX: 100, minZ: 0, maxZ: 400 }, 800, 600, 20);
    const [ax, ay] = project(view, 0, 0);
    const [bx, by] = project(view, 100, 400);
    expect((bx - ax) / (by - ay)).toBeCloseTo(100 / 400, 9);
    // The height is what limits it here: 560 / 400.
    expect(view.scale).toBeCloseTo(1.4, 9);
    expect(ay).toBeCloseTo(20, 6);
    expect(by).toBeCloseTo(580, 6);
  });

  it('fits the real area into a square viewBox with the padding all round', () => {
    const view = fitView(BOUNDS, 1000, 1000, 36);
    expect(view.scale).toBeCloseTo(928 / (BOUNDS.maxZ - BOUNDS.minZ), 9);
    const [left, top] = project(view, BOUNDS.minX, BOUNDS.minZ);
    const [right, bottom] = project(view, BOUNDS.maxX, BOUNDS.maxZ);
    expect(top).toBeCloseTo(36, 6);
    expect(bottom).toBeCloseTo(964, 6);
    // North-south is the long side, so the map is centred across the viewBox and never runs off it.
    expect(left).toBeGreaterThan(36);
    expect(right).toBeLessThan(964);
    expect(left).toBeCloseTo(1000 - right, 6);
  });
});

describe('project', () => {
  it('puts x east and z south, with nothing flipped', () => {
    const view = fitView({ minX: 0, maxX: 10, minZ: 0, maxZ: 10 }, 100, 100, 0);
    const [west, north] = project(view, 0, 0);
    const [east, south] = project(view, 10, 10);
    expect(east).toBeGreaterThan(west);
    expect(south).toBeGreaterThan(north);
  });
});

describe('roadsPath', () => {
  const view = fitView({ minX: 0, maxX: 10, minZ: 0, maxZ: 10 }, 100, 100, 0);

  it('draws every road as its own subpath of one d string', () => {
    expect(roadsPath([[[0, 0], [10, 0]], [[0, 1], [5, 1]]], view)).toBe('M 0 0 L 100 0 M 0 10 L 50 10');
  });

  it('rounds every number to 0.1', () => {
    const unit = fitView({ minX: 0, maxX: 10, minZ: 0, maxZ: 10 }, 10, 10, 0);
    expect(roadsPath([[[0.06, 0.04], [1.24, 2.06]]], unit)).toBe('M 0.1 0 L 1.2 2.1');
  });

  it('has nothing to draw when there are no roads', () => {
    expect(roadsPath([], view)).toBe('');
  });
});

describe('orderChain', () => {
  it('starts at the southernmost point and steps to the nearest one left', () => {
    const points: [number, number][] = [[0, 0], [0, 2], [0, 4]];
    expect(orderChain([points[2]!, points[0]!, points[1]!])).toEqual([[0, 4], [0, 2], [0, 0]]);
  });

  it('follows a coast that doubles back, not the order it was given', () => {
    const points: [number, number][] = [[10, 20], [0, 10], [11, 21], [0, 0]];
    expect(orderChain(points)).toEqual([[11, 21], [10, 20], [0, 10], [0, 0]]);
  });

  it('leaves the shortest chain to itself and does not touch the caller’s list', () => {
    const one: [number, number][] = [[3, 4]];
    expect(orderChain(one)).toEqual([[3, 4]]);
    expect(orderChain([])).toEqual([]);
    const points: [number, number][] = [[0, 0], [5, 5]];
    orderChain(points);
    expect(points).toEqual([[0, 0], [5, 5]]);
  });

  it('breaks a tie for the start with the first point given', () => {
    const points: [number, number][] = [[2, 9], [7, 9], [0, 0]];
    expect(orderChain(points)[0]).toEqual([2, 9]);
  });
});

describe('litCount', () => {
  it('is the share of the whole, rounded down', () => {
    expect(litCount(130, 0)).toBe(0);
    expect(litCount(130, 0.5)).toBe(65);
    expect(litCount(130, 0.62)).toBe(80);
    expect(litCount(7, 0.5)).toBe(3);
  });

  it('is all of them at 1, and never more', () => {
    expect(litCount(130, 1)).toBe(130);
    expect(litCount(130, 1.4)).toBe(130);
    expect(litCount(130, -0.2)).toBe(0);
    expect(litCount(0, 0.5)).toBe(0);
  });
});

describe('milestone', () => {
  it('rounds the share down to one of the five a screen reader hears', () => {
    expect(milestone(0)).toBe(0);
    expect(milestone(0.24)).toBe(0);
    expect(milestone(0.25)).toBe(25);
    expect(milestone(0.62)).toBe(50);
    expect(milestone(0.99)).toBe(75);
    expect(milestone(1)).toBe(100);
  });

  it('holds at the ends, and lights nothing at a missing or impossible progress', () => {
    expect(milestone(1.4)).toBe(100);
    expect(milestone(-0.3)).toBe(0);
    expect(milestone(NaN)).toBe(0);
  });

  it('changes four times as the city loads, where the visual percent changes a hundred', () => {
    const said = new Set<number>();
    for (let percent = 0; percent <= 1000; percent++) said.add(milestone(percent / 1000));
    expect([...said]).toEqual([0, 25, 50, 75, 100]);
  });
});

describe('necklaceOf', () => {
  // x, z, yaw, kind per lamp, as format.ts's LAMPS has them: only kind 0 is the necklace.
  const area = { lamps: [1, 1, 0, 0, 9, 9, 0, 3, 2, 2, 0, 0, 4, 4, 0, 2] };

  it('takes the kind 0 lamps and no others, in a chain from the south', () => {
    expect(necklaceOf(area)).toEqual([[2, 2], [1, 1]]);
  });

  it('has no necklace in an area without one', () => {
    expect(necklaceOf({ lamps: [0, 0, 0, 1, 5, 5, 0, 2] })).toEqual([]);
  });
});
