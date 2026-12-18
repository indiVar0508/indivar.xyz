import { describe, expect, it } from 'vitest';
import { decodeLand, encodeLand, LAND_CELLS, landEdges, landRuns, landShare, standIn, type Land } from './land';

const mask = (cells: [number, number][]): Land => {
  const land = new Uint8Array(LAND_CELLS * LAND_CELLS);
  for (const [x, z] of cells) land[z * LAND_CELLS + x] = 1;
  return land;
};

describe('a land mask', () => {
  it('packs to base64 and back, bit for bit', () => {
    const land = mask([[0, 0], [31, 0], [5, 7], [31, 31], [16, 16]]);
    const packed = encodeLand(land);
    expect(atob(packed)).toHaveLength(128);
    expect(decodeLand(packed)).toEqual(land);
  });

  it('is an empty string for a tile with no land, which decodes to all water', () => {
    expect(encodeLand(new Uint8Array(1024))).toBe('');
    const water = decodeLand('');
    expect(water).toHaveLength(1024);
    expect(landShare(water)).toBe(0);
    expect(landRuns(water)).toEqual([]);
    expect(landEdges(water)).toEqual([]);
  });

  it('refuses a mask of the wrong size', () => {
    expect(() => encodeLand(new Uint8Array(10))).toThrow(/1024/);
    expect(() => decodeLand(btoa('abc'))).toThrow(/128/);
  });

  it('joins a run to the one above it with the same ends', () => {
    const land = mask([[2, 1], [3, 1], [2, 2], [3, 2], [2, 3]]);
    expect(landRuns(land)).toEqual([
      { x0: 2, x1: 4, z0: 1, z1: 3 },
      { x0: 2, x1: 3, z0: 3, z1: 4 },
    ]);
  });

  it('puts a box over each horizontal run of land in a row', () => {
    const land = mask([[2, 1], [3, 1], [4, 1], [8, 1], [2, 2]]);
    expect(landRuns(land)).toEqual([
      { x0: 2, x1: 5, z0: 1, z1: 2 },
      { x0: 8, x1: 9, z0: 1, z1: 2 },
      { x0: 2, x1: 3, z0: 2, z1: 3 },
    ]);
  });
});

describe('the walls where land meets water', () => {
  it('runs along each edge of a lone cell', () => {
    const edges = landEdges(mask([[3, 4]]));
    expect(edges).toHaveLength(4);
    expect(edges).toContainEqual({ x0: 3, z0: 4, x1: 4, z1: 4 });
    expect(edges).toContainEqual({ x0: 3, z0: 5, x1: 4, z1: 5 });
    expect(edges).toContainEqual({ x0: 3, z0: 4, x1: 3, z1: 5 });
    expect(edges).toContainEqual({ x0: 4, z0: 4, x1: 4, z1: 5 });
  });

  it('joins a straight run into one wall and leaves land-to-land edges open', () => {
    const edges = landEdges(mask([[3, 4], [4, 4], [5, 4], [3, 5], [4, 5], [5, 5]]));
    // A 3 x 2 block: two walls 3 long, two 2 long, none inside.
    expect(edges).toHaveLength(4);
    expect(edges.map((e) => Math.hypot(e.x1 - e.x0, e.z1 - e.z0)).sort()).toEqual([2, 2, 3, 3]);
  });

  it("walls the tile's edge only where the next tile has no land", () => {
    const land = mask([[31, 10], [31, 11], [0, 20]]);
    const open = landEdges(land, (x, z) => x === 32 && z === 10);
    // (31, 10) has land beyond its east edge: no wall there; (31, 11) has water beyond: a wall.
    expect(open).not.toContainEqual({ x0: 32, z0: 10, x1: 32, z1: 11 });
    expect(open).toContainEqual({ x0: 32, z0: 11, x1: 32, z1: 12 });
    expect(open).toContainEqual({ x0: 0, z0: 20, x1: 0, z1: 21 });
  });

  it('has a wall on every land-to-water edge and nowhere else, whatever the shape', () => {
    const cells: [number, number][] = [];
    for (let z = 0; z < 32; z++) for (let x = 0; x < 32; x++) if ((x * 7 + z * 13) % 5 < 2 || x < 6) cells.push([x, z]);
    const land = mask(cells);
    const lands = (x: number, z: number) => x >= 0 && z >= 0 && x < 32 && z < 32 && land[z * 32 + x] === 1;
    const wanted = new Set<string>();
    for (let z = 0; z < 32; z++) for (let x = 0; x < 32; x++) {
      if (!lands(x, z)) continue;
      if (!lands(x, z - 1)) wanted.add(`h${x},${z}`);
      if (!lands(x, z + 1)) wanted.add(`h${x},${z + 1}`);
      if (!lands(x - 1, z)) wanted.add(`v${x},${z}`);
      if (!lands(x + 1, z)) wanted.add(`v${x + 1},${z}`);
    }
    const got = new Set<string>();
    for (const e of landEdges(land)) {
      if (e.z0 === e.z1) for (let x = e.x0; x < e.x1; x++) got.add(`h${x},${e.z0}`);
      else for (let z = e.z0; z < e.z1; z++) got.add(`v${e.x0},${z}`);
    }
    expect(got).toEqual(wanted);
  });
});

describe('what stands in for a pending tile', () => {
  const masks = (entries: Record<string, [number, number][]>) => new Map(Object.entries(entries).map(([name, cells]) => [name, mask(cells)]));

  it('has a floor over land only, its top at y = 0', () => {
    const { floor } = standIn(masks({ '1_2': [[0, 0], [1, 0]] }), 1, 2, 256);
    expect(floor).toEqual([{ position: [256 + 8, -0.5, 512 + 4], half: [8, 0.5, 4] }]);
  });

  it('has no floor and no wall for a tile of water, or one that is not listed', () => {
    expect(standIn(masks({ '0_0': [] }), 0, 0, 256)).toEqual({ floor: [], walls: [] });
    expect(standIn(masks({}), 3, 3, 256)).toEqual({ floor: [], walls: [] });
  });

  it('puts walls 1.5 m high with their centre exactly on each land-to-water edge', () => {
    const { walls } = standIn(masks({ '0_0': [[3, 4]] }), 0, 0, 256);
    expect(walls).toHaveLength(4);
    // The north edge of cell (3, 4): z = 32, x from 24 to 32.
    expect(walls).toContainEqual({ position: [28, 0.75, 32], half: [4, 0.75, 0.25] });
    // The east edge: x = 32, z from 32 to 40.
    expect(walls).toContainEqual({ position: [32, 0.75, 36], half: [0.25, 0.75, 4] });
  });

  it('leaves no wall where the next tile has land across the border, and a wall where it has water', () => {
    const both = masks({ '0_0': [[31, 5], [31, 6]], '1_0': [[0, 5]] });
    const { walls } = standIn(both, 0, 0, 256);
    const east = walls.filter((w) => w.position[0] === 256);
    expect(east).toEqual([{ position: [256, 0.75, 6.5 * 8], half: [0.25, 0.75, 4] }]);
  });
});
