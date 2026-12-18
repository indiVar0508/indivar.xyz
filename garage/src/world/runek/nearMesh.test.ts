// The near water's mesh (M3 SF2): the ocean's 200 × 200 quads, warped so the vertices sit where the car sees the water and
// thin out under the haze. The swell is displaced in these vertices only (Ocean.tsx), so the grid's own spacing is what the
// LOD fade in swell.ts is read against: if `stepAt` and the geometry disagree, a 5 m chop would alias into a sawtooth.
//
// Measured here, not restated: the endpoints, monotonicity and symmetry of the warp, that `stepAt` is the warp's own
// difference quotient, that `distanceOfStep` inverts it (the swell's fade distances are read that way), and that the
// geometry is the grid the shader is told it is — same vertex and index counts, inside the patch, wound front-face-up.
import { describe, expect, it } from 'vitest';
import { distanceOfStep, stepAt, WARP, warp, warpedPlane } from './nearMesh';
import { LOD_FAR, LOD_NEAR } from './swell';

/** The desktop patch: the tier's own size and segments (DriveWorld.tsx's `Sea`). */
const SIZE = 1500;
const SEGMENTS = 200;
const HALF = SIZE / 2;
const COUNT = SEGMENTS + 1;

describe('the warp', () => {
  it('is the patch’s own span at its ends, zero at the centre, and symmetric', () => {
    expect(warp(-1, HALF)).toBeCloseTo(-HALF, 9);
    expect(warp(0, HALF)).toBe(0);
    expect(warp(1, HALF)).toBeCloseTo(HALF, 9);
    expect(warp(0.37, HALF)).toBeCloseTo(-warp(-0.37, HALF), 12);
    // Strictly increasing, so a quad never folds over itself.
    let last = -Infinity;
    for (let i = 0; i <= 400; i++) {
      const value = warp(-1 + i / 200, HALF);
      expect(value).toBeGreaterThan(last);
      last = value;
    }
  });

  it('thins out with distance: about 0.4 m between vertices at the camera and 22 m at the rim', () => {
    // The numbers nearMesh.ts and swell.ts's LOD budget are written against: 0.4 m at the centre, 2.4 m by 45 m, 5 m by
    // 105 m, 14 m by 320 m, 34 m at the rim.
    const spacing = (metres: number) => stepAt(warpCoordinate(metres), HALF, SEGMENTS);
    expect(stepAt(0, HALF, SEGMENTS)).toBeCloseTo(0.38, 1);
    expect(spacing(45)).toBeGreaterThan(1.5);
    expect(spacing(45)).toBeLessThan(3.5);
    expect(spacing(105)).toBeGreaterThan(4);
    expect(spacing(105)).toBeLessThan(6.5);
    expect(spacing(320)).toBeGreaterThan(11);
    expect(spacing(320)).toBeLessThan(18);
    expect(stepAt(1, HALF, SEGMENTS)).toBeCloseTo(34.1, 0);
    // The mesh is denser where the eye is, and by a wide margin: the swell's three metres are not three quads.
    expect(stepAt(0, HALF, SEGMENTS) * 8).toBeLessThan(spacing(105));
    // And it is the same warp at the phone's 160 segments, only a little coarser at the centre (0.47 m).
    expect(stepAt(0, HALF, 160)).toBeCloseTo(0.4737, 3);
    expect(WARP).toBeGreaterThan(3);
  });

  it('has `stepAt` as its own difference quotient, at every t', () => {
    for (const t of [-0.95, -0.6, -0.2, 0, 0.1, 0.5, 0.9]) {
      const h = 1e-6;
      const measured = (warp(t + h, HALF) - warp(t, HALF)) / h * (2 / SEGMENTS);
      expect(stepAt(t, HALF, SEGMENTS)).toBeCloseTo(Math.abs(measured), 2);
    }
  });

  it('has `distanceOfStep` as the inverse the swell’s fade is read with', () => {
    // swell.ts fades a wave between LOD_NEAR × its length and LOD_FAR × its length: both are distances whose spacing the
    // test can ask for, and get the spacing it named.
    for (const [spacing, expected] of [
      [stepAt(0, HALF, SEGMENTS), 0],
      [3, null],
      [5, null],
      [stepAt(1, HALF, SEGMENTS), HALF],
    ] as [number, number | null][]) {
      const at = distanceOfStep(spacing, HALF, SEGMENTS);
      if (expected !== null) expect(at).toBeCloseTo(expected, 1);
      expect(stepAt(warpCoordinate(at), HALF, SEGMENTS)).toBeCloseTo(spacing, 2);
    }
    // Monotone: a coarser grid is further away.
    const far = distanceOfStep(10, HALF, SEGMENTS);
    const near = distanceOfStep(1, HALF, SEGMENTS);
    expect(far).toBeGreaterThan(near);
    expect(near).toBeGreaterThan(0);
    // The fade's own ends: where the 5 m chop has gone, and where the 35 m swell has.
    expect(distanceOfStep(5, HALF, SEGMENTS)).toBeGreaterThan(60);
    expect(distanceOfStep(5, HALF, SEGMENTS)).toBeLessThan(150);
    expect(LOD_FAR * 35).toBeGreaterThan(distanceOfStep(5, HALF, SEGMENTS));
    expect(LOD_NEAR * 5).toBeLessThan(HALF);
  });
});

/** The warp coordinate of a distance (m) from the centre: the inverse of `warp` for a positive position. */
function warpCoordinate(metres: number, half = HALF, k = WARP): number {
  if (metres === 0) return 0;
  const e = Math.exp(k) - 1;
  return Math.log(1 + (metres * e) / half) / k;
}

describe('the patch’s geometry', () => {
  const geometry = warpedPlane(SIZE, SEGMENTS);
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;

  it('is the grid the shader is told it is: (segments + 1)² vertices, segments² quads, front face up', () => {
    expect(position.count).toBe(COUNT * COUNT);
    expect(index.count).toBe(SEGMENTS * SEGMENTS * 6);
    expect(geometry.getAttribute('normal')).toBeUndefined(); // flat: the shader writes its own swelling normal
    // A plane in its own frame: local z is the displacement axis, and nothing is displaced until the shader runs.
    for (let i = 0; i < position.count; i++) expect(position.getZ(i)).toBe(0);
    // Wound counter-clockwise seen from +z, so the mesh's -90° turn about x shows three the front face: every triangle's
    // own normal points +z. (A reversed winding would make the sea invisible from above.)
    let checked = 0;
    for (let t = 0; t < index.count; t += 3) {
      const [i0, i1, i2] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
      expect(new Set([i0, i1, i2]).size).toBe(3); // no degenerate triangle
      // (b - a) x (c - a), its z component: positive means counter-clockwise seen from +z.
      const ax = position.getX(i0);
      const ay = position.getY(i0);
      const z = (position.getX(i1) - ax) * (position.getY(i2) - ay) - (position.getY(i1) - ay) * (position.getX(i2) - ax);
      expect(z).toBeGreaterThan(0);
      if (checked++ > 2000) break;
    }
    // Every index addresses a vertex.
    for (let i = 0; i < index.count; i++) expect(index.getX(i)).toBeLessThan(position.count);
  });

  it('is inside the patch and dense at its centre: a vertex every 0.4 m there, 22 m at the rim', () => {
    let minX = Infinity;
    let maxX = -Infinity;
    let nearCentre = 0;
    for (let i = 0; i < position.count; i++) {
      const [x, y] = [position.getX(i), position.getY(i)];
      minX = Math.min(minX, x, y);
      maxX = Math.max(maxX, x, y);
      if (Math.hypot(x, y) < 10) nearCentre++;
    }
    expect(minX).toBeCloseTo(-HALF, 9);
    expect(maxX).toBeCloseTo(HALF, 9);
    // A uniform 7.5 m grid would hold 9 vertices within 10 m of the centre; the warp holds hundreds.
    expect(nearCentre).toBeGreaterThan(200);
    // The centre quad's own side is the spacing the swell's chop is drawn at: 0.388 m over one step, the average of the
    // interval whose instantaneous spacing at its start is `stepAt(0)`'s 0.379.
    const centre = (SEGMENTS / 2) * COUNT + SEGMENTS / 2;
    const step = position.getX(centre + 1) - position.getX(centre);
    expect(step).toBeCloseTo(stepAt(0, HALF, SEGMENTS), 1);
    expect(step).toBeGreaterThan(stepAt(0, HALF, SEGMENTS));
    expect(step).toBeLessThan(0.5);
    // The geometry is culled as one patch: its own bounds are its bounding sphere's.
    expect(geometry.boundingSphere!.radius).toBeCloseTo(Math.hypot(HALF, HALF), 2);
    expect(Number.isFinite(geometry.boundingSphere!.radius)).toBe(true);
  });

  it('puts its vertices where `warp` says, so the shader’s world positions are the ones the fade was measured at', () => {
    for (const [i, j] of [
      [0, 0],
      [1, 1],
      [SEGMENTS / 2, SEGMENTS / 2],
      [SEGMENTS, 3],
      [COUNT - 1, COUNT - 1],
    ] as [number, number][]) {
      const at = j * COUNT + i;
      // Float32 vertices: the storage's own precision, not a double's.
      expect(position.getX(at)).toBeCloseTo(warp(-1 + (2 * i) / SEGMENTS, HALF), 2);
      expect(position.getY(at)).toBeCloseTo(warp(-1 + (2 * j) / SEGMENTS, HALF), 2);
    }
  });
});
