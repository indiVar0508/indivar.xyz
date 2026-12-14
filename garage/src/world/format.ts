// The drive world's files, as tools/bake-world.ts writes them into public/world/mumbai/ and the world reads them
// (spec 2026-11-28 §5.2). The world's chunk bundles this file, so it imports nothing, Node's modules least of all.
//
// Coordinates are the area's local metres: x east, y up, z = -north, the origin at the area's centre (the tangent
// plane of tools/world/project.ts). The ground is at y = 0.

/** The side of a tile, in metres. Tile (i, j) covers x from 256 i to 256 (i + 1) and z from 256 j to 256 (j + 1). */
export const TILE = 256;
export const CREDIT = '© OpenStreetMap contributors';

/** `area.json`. */
export type Area = {
  version: 1;
  tile: typeof TILE;
  /** The bake area's extent. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** The tiles that hold anything (open sea holds nothing). `triangles` are the GLB's; `bytes` are its GLB and .col together. */
  tiles: { i: number; j: number; triangles: number; bytes: number }[];
  /**
   * Where the car starts, its body at rest height. `heading` is in radians about +y, anticlockwise seen from above:
   * 0 faces north (-z) and π/2 faces west (-x), so the car faces `forward(heading)`. It is the `rotation.y` of an
   * object whose front is -z.
   */
  spawn: { position: [number, number, number]; heading: number };
  /** Each drivable road's centreline, [x, z] in metres. */
  roads: [number, number][][];
  credit: typeof CREDIT;
};

export const tileName = (i: number, j: number): string => `${i}_${j}`;

/** The way a heading faces, as [x, z]. */
export const forward = (heading: number): [number, number] => [-Math.sin(heading), -Math.cos(heading)];

/**
 * A tile's collision, each list flat triangles with x, y, z per vertex: `ground` is the land and the roads, at y = 0;
 * `kerbs` the pavements, their tops at 0.15 m and their faces; `walls` everything that stops the car side on.
 */
export type Collision = { ground: Float32Array; kerbs: Float32Array; walls: Float32Array };

const MAGIC = 'COL1';
const LISTS = ['ground', 'kerbs', 'walls'] as const;
const HEADER = 4 + 4 * LISTS.length;
const FLOATS = 9; // per triangle

/** A `.col` file: "COL1", the three lists' triangle counts as little-endian u32s, then the lists as little-endian float32s. */
export function encodeCollision(collision: Collision): ArrayBuffer {
  for (const name of LISTS) {
    if (collision[name].length % FLOATS) throw new Error(`${name} is not whole triangles: ${collision[name].length} floats`);
  }
  const floats = LISTS.reduce((sum, name) => sum + collision[name].length, 0);
  const buffer = new ArrayBuffer(HEADER + 4 * floats);
  const view = new DataView(buffer);
  for (let k = 0; k < MAGIC.length; k++) view.setUint8(k, MAGIC.charCodeAt(k));
  let at = HEADER;
  LISTS.forEach((name, k) => {
    const list = collision[name];
    view.setUint32(4 + 4 * k, list.length / FLOATS, true);
    for (let i = 0; i < list.length; i++, at += 4) view.setFloat32(at, list[i], true);
  });
  return buffer;
}

/** The lists in a collision file; `name` (the tile's `.col`) heads any error, so a failed load says which file. */
export function decodeCollision(buffer: ArrayBuffer, name = 'collision file'): Collision {
  const view = new DataView(buffer);
  const magic = buffer.byteLength >= HEADER ? String.fromCharCode(...new Uint8Array(buffer, 0, 4)) : '';
  if (magic !== MAGIC) throw new Error(`${name}: not a collision file: it does not start with ${MAGIC}`);
  const counts = LISTS.map((_, k) => view.getUint32(4 + 4 * k, true));
  const triangles = counts.reduce((sum, n) => sum + n, 0);
  if (buffer.byteLength !== HEADER + 4 * FLOATS * triangles) {
    throw new Error(`${name}: ${buffer.byteLength} bytes; ${triangles} triangles need ${HEADER + 4 * FLOATS * triangles}`);
  }
  // The lists are little-endian float32s at 4-byte offsets (the header is 16 bytes): views on the file's own bytes, no copy.
  let at = HEADER;
  const read = (n: number) => {
    const list = new Float32Array(buffer, at, n * FLOATS);
    at += 4 * list.length;
    return list;
  };
  const [ground, kerbs, walls] = counts.map(read);
  return { ground, kerbs, walls };
}

/** A trimesh as Rapier takes it: its vertices (x, y, z each) and its triangles' vertex indices. */
export type Trimesh = [vertices: Float32Array, indices: Uint32Array];

/** Collision lists joined into one trimesh, each vertex its own, or null if they hold no triangles. */
export function trimesh(...lists: Float32Array[]): Trimesh | null {
  const length = lists.reduce((sum, list) => sum + list.length, 0);
  if (!length) return null;
  const vertices = new Float32Array(length);
  let at = 0;
  for (const list of lists) {
    vertices.set(list, at);
    at += list.length;
  }
  return [vertices, Uint32Array.from({ length: length / 3 }, (_, i) => i)];
}
