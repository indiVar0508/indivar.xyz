// A tile's land mask (area.json v3): which 8 m cells of its 256 m square the car can stand on. Until a tile's own
// colliders arrive the world lays a floor over its land cells only, with low walls where land meets water, so the car
// can't drive out onto the sea over a floor that isn't there (and fall when the real tile replaces it). The bake's
// tools/world/surface.ts makes the masks; this file is the part the world reads them with, so it imports nothing.
//
// A mask is 32 × 32 cells, row by row from the tile's north-west corner (z first, then x), one bit a cell, packed
// eight to a byte, low bit first, and written as base64. A tile with no land at all is ''.

/** Cells along a tile's side. */
export const LAND_CELLS = 32;
/** The side of a cell, in metres, for a tile of `tile` metres. */
export const cellSize = (tile: number): number => tile / LAND_CELLS;

/** A mask as 1024 cells, 1 for land. */
export type Land = Uint8Array;

/** The mask packed to base64 ('' if it holds no land). */
export function encodeLand(cells: ArrayLike<number>): string {
  if (cells.length !== LAND_CELLS * LAND_CELLS) throw new Error(`a land mask has ${LAND_CELLS * LAND_CELLS} cells, not ${cells.length}`);
  const bytes = new Uint8Array((LAND_CELLS * LAND_CELLS) / 8);
  let any = false;
  for (let k = 0; k < cells.length; k++) {
    if (cells[k]) {
      bytes[k >> 3] |= 1 << (k & 7);
      any = true;
    }
  }
  return any ? btoa(String.fromCharCode(...bytes)) : '';
}

/** The cells of a packed mask. */
export function decodeLand(packed: string): Land {
  const cells = new Uint8Array(LAND_CELLS * LAND_CELLS);
  if (!packed) return cells;
  const bytes = atob(packed);
  if (bytes.length !== cells.length / 8) throw new Error(`a packed land mask is ${cells.length / 8} bytes, not ${bytes.length}`);
  for (let k = 0; k < cells.length; k++) cells[k] = (bytes.charCodeAt(k >> 3) >> (k & 7)) & 1;
  return cells;
}

/** The share of the cells that are land. */
export const landShare = (cells: Land): number => cells.reduce((sum, c) => sum + c, 0) / cells.length;

/** A box of cells: x from `x0` to `x1`, z from `z0` to `z1`, in cell units from the tile's north-west corner. */
export type Run = { x0: number; x1: number; z0: number; z1: number };

/** The land as boxes: one per horizontal run of land cells in a row, and a run with the same ends as the one above it joins it, so a tile takes few colliders. */
export function landRuns(cells: Land): Run[] {
  const runs: Run[] = [];
  for (let z = 0; z < LAND_CELLS; z++) {
    let x = 0;
    while (x < LAND_CELLS) {
      if (!cells[z * LAND_CELLS + x]) {
        x++;
        continue;
      }
      const x0 = x;
      while (x < LAND_CELLS && cells[z * LAND_CELLS + x]) x++;
      const above = runs.find((run) => run.z1 === z && run.x0 === x0 && run.x1 === x);
      if (above) above.z1 = z + 1;
      else runs.push({ x0, x1: x, z0: z, z1: z + 1 });
    }
  }
  return runs;
}

/** A straight wall along cell edges, from (x0, z0) to (x1, z1) in cell units; one of the two spans is 0. */
export type Edge = { x0: number; z0: number; x1: number; z1: number };

/**
 * Where this tile's land meets water: the cell edges with one of this tile's land cells on one side and no land on the
 * other, runs of them joined into one wall each. `beyond(x, z)` says whether a cell outside the mask (x or z is -1 or
 * 32) is land, as the neighbouring tile's mask has it; its own cells are read from `cells`.
 */
export function landEdges(cells: Land, beyond: (x: number, z: number) => boolean = () => false): Edge[] {
  const own = (x: number, z: number) => x >= 0 && z >= 0 && x < LAND_CELLS && z < LAND_CELLS && cells[z * LAND_CELLS + x] === 1;
  const land = (x: number, z: number) => (x < 0 || z < 0 || x >= LAND_CELLS || z >= LAND_CELLS ? beyond(x, z) : own(x, z));
  const edges: Edge[] = [];
  for (const horizontal of [true, false]) {
    for (let edge = 0; edge <= LAND_CELLS; edge++) {
      let start = -1;
      for (let k = 0; k <= LAND_CELLS; k++) {
        // The two cells either side of this edge's k-th unit: before = north or west, after = south or east.
        const [bx, bz, ax, az] = horizontal ? [k, edge - 1, k, edge] : [edge - 1, k, edge, k];
        const wall = k < LAND_CELLS && ((own(bx, bz) && !land(ax, az)) || (own(ax, az) && !land(bx, bz)));
        if (wall && start < 0) start = k;
        if (!wall && start >= 0) {
          edges.push(horizontal ? { x0: start, z0: edge, x1: k, z1: edge } : { x0: edge, z0: start, x1: edge, z1: k });
          start = -1;
        }
      }
    }
  }
  return edges;
}

/** A box collider: its centre and half-extents, in the area's metres. */
export type Box = { position: [number, number, number]; half: [number, number, number] };
/** The walls stand this high, and reach this far to each side of the line between land and water. */
export const WALL_HEIGHT = 1.5;
export const WALL_HALF_THICKNESS = 0.25;

/** The masks of the area's tiles, by tile name, decoded. */
export type Masks = Map<string, Land>;

/**
 * What stands in for tile (i, j) until its own colliders arrive: a floor, top at y = 0, over its land cells, and a
 * wall along every edge between its land and water, WALL_HEIGHT high, centred on that edge.
 */
export function standIn(masks: Masks, i: number, j: number, tile: number): { floor: Box[]; walls: Box[] } {
  const cells = masks.get(`${i}_${j}`);
  if (!cells) return { floor: [], walls: [] };
  const size = cellSize(tile);
  const [ox, oz] = [i * tile, j * tile];
  const beyond = (x: number, z: number) => {
    const [ni, nj] = [i + Math.floor(x / LAND_CELLS), j + Math.floor(z / LAND_CELLS)];
    const other = masks.get(`${ni}_${nj}`);
    return other ? other[(((z % LAND_CELLS) + LAND_CELLS) % LAND_CELLS) * LAND_CELLS + (((x % LAND_CELLS) + LAND_CELLS) % LAND_CELLS)] === 1 : false;
  };
  const floor = landRuns(cells).map(({ x0, x1, z0, z1 }): Box => ({
    position: [ox + ((x0 + x1) / 2) * size, -0.5, oz + ((z0 + z1) / 2) * size],
    half: [((x1 - x0) / 2) * size, 0.5, ((z1 - z0) / 2) * size],
  }));
  const walls = landEdges(cells, beyond).map((e): Box => ({
    position: [ox + ((e.x0 + e.x1) / 2) * size, WALL_HEIGHT / 2, oz + ((e.z0 + e.z1) / 2) * size],
    half: [((e.x1 - e.x0) / 2) * size + (e.x1 === e.x0 ? WALL_HALF_THICKNESS : 0), WALL_HEIGHT / 2, ((e.z1 - e.z0) / 2) * size + (e.z1 === e.z0 ? WALL_HALF_THICKNESS : 0)],
  }));
  return { floor, walls };
}
