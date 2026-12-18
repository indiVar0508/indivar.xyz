// The drive world's files, as tools/bake-world.ts writes them into public/world/mumbai/ and the world reads them
// (spec 2026-11-28 §5.2). The world's chunk bundles this file, so it imports nothing, Node's modules least of all.
//
// Coordinates are the area's local metres: x east, y up, z = -north, the origin at the area's centre (the tangent
// plane of tools/world/project.ts). The ground is at y = 0.

/** The side of a tile, in metres. Tile (i, j) covers x from 256 i to 256 (i + 1) and z from 256 j to 256 (j + 1). */
export const TILE = 256;
/** The sea's surface, in metres above the ground: mid-to-high tide, so the water reaches the outer half of the sea face's
 *  revetment (tools/world/seaface.ts). The Ocean is drawn at this height. */
export const WATER_LEVEL = -0.5;
export const CREDIT = '© OpenStreetMap contributors';

/** The road classes the area's roads are indexed by, in `roadInfo`'s `cls` order. */
export const ROAD_CLASSES = ['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'living_street', 'unclassified', 'link'] as const;

/** `roadInfo` has this many numbers per road: dir, lanes forward, lanes backward, class, carriageway half-width in decimetres. */
export const ROAD_INFO = 5;
/** `lamps` has this many numbers per lamp: x, z, yaw, kind. */
export const LAMPS = 4;
/** `median` has this many numbers per planted piece: x, z, yaw, kind, width, length, station (tools/world/median.ts). */
export const MEDIAN = 7;
/** `people` has this many numbers per person on the promenade (tools/world/people.ts): x, z, y, yaw, pose, height, build,
 *  the upper garment's sRGB hex, the lower's, the skin's, the station along the sea face's kerb line, the lateral from it,
 *  and the signed speed (m/s; walkers and joggers move along the station). */
export const PERSON = 13;
/** `street` has this many numbers per piece of the promenade's furniture: x, z, yaw, kind, length (people.ts). */
export const STREET = 5;
/** `tanks` has this many numbers per rooftop water tank: x, z, the roof it stands on, how weathered its black is (0 to 1),
 *  and the tile its roof is in (i, j) — so it streams in with the roof under it and never floats on its own. */
export const TANKS = 6;

/** One person on the promenade: see PERSON for the numbers' meaning. `pose` indexes the bake's POSES. */
export type Person = { x: number; z: number; y: number; yaw: number; pose: number; height: number; build: number; top: number; bottom: number; skin: number; station: number; lateral: number; speed: number };
/** One piece of the promenade's furniture: `kind` indexes STREET_KINDS (`bench`, `bin`); `length` runs along its x. */
export type StreetPiece = { x: number; z: number; yaw: number; kind: number; length: number };
/** The promenade furniture's kinds, in the order tools/world/people.ts places them. */
export const STREET_KINDS = ['bench', 'bin'] as const;

/** One road's traffic metadata: `dir` is 1 one-way along its points, 0 two-way; `cls` indexes ROAD_CLASSES; `halfWidth` is the baked carriageway's half-width in decimetres (kerb to kerb, the narrower side, 0 if unknown). */
export type RoadInfo = { dir: 0 | 1; lanesForward: number; lanesBackward: number; cls: number; halfWidth: number };
/** A street lamp: `yaw` is the direction its arm points, toward the road, as `forward(yaw)`; `kind` is 0 necklace, 1 median, 2 major road, 3 minor road. */
export type Lamp = { x: number; z: number; yaw: number; kind: number };
/** One piece of a planted median: `kind` indexes MEDIAN_KINDS (median.ts); `width` is across the median and `length` along
 *  it; `station` is its own place along its strip (m), which the kerb's paint alternates by. */
export type Median = { x: number; z: number; yaw: number; kind: number; width: number; length: number; station: number };
/** The median pieces' kinds, in the order tools/world/median.ts places them: the painted kerb blocks, the foliage clusters,
 *  the taller shrubs, the bougainvillea (a green shrub under magenta flower lobes), the palms and the narrow ashoka trees. */
export const MEDIAN_KINDS = ['kerb', 'cluster', 'shrub', 'bougainvillea', 'palm', 'ashoka'] as const;

/** The version of `area.json` this code reads. The file is asked for by it (`area.json?v=8`), and so are the tiles
 *  (`tiles/<name>.glb?v=8`, `.col`, `.tet`): a cached older file is never paired with newer code. Version 6 (M3
 *  checkpoint 2) has the road's surface coordinates, the buildings' facade attributes and trim, the median, the rooftop
 *  tanks and each tile's tetrapod count (its `.tet` file). Version 7 was used twice, by loading (LD1: packed world files,
 *  src/world/packed.ts) and by the promenade (PE1: people, furniture, the median's bougainvillea and trees); version 8
 *  is the two together, so no cached file from either half is read by the merged code. */
export const AREA_VERSION = 8;

/** Throws a clear error if the loaded area.json is not the version this code reads. */
export function checkAreaVersion(file: { version?: unknown }): void {
  if (file.version !== AREA_VERSION) {
    throw new Error(`area.json is version ${String(file.version)}; this build reads version ${AREA_VERSION}. Reload the page to get the current files.`);
  }
}

/** `area.json`. */
export type Area = {
  version: 8;
  tile: typeof TILE;
  /** The bake area's extent. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /**
   * The tiles that hold anything (open sea holds nothing). `triangles` are the GLB's; `bytes` are its GLB, .col and .tet
   * together; `land` is its land mask, packed (land.ts); `tetrapods` is how many units its `.tet` file holds (0: none).
   */
  tiles: { i: number; j: number; triangles: number; bytes: number; land: string; tetrapods: number }[];
  /**
   * Where the car starts, its body at rest height. `heading` is in radians about +y, anticlockwise seen from above:
   * 0 faces north (-z) and π/2 faces west (-x), so the car faces `forward(heading)`. It is the `rotation.y` of an
   * object whose front is -z.
   */
  spawn: { position: [number, number, number]; heading: number };
  /** Each drivable road's centreline, [x, z] in metres. */
  roads: [number, number][][];
  /** Per road, in the same order as `roads`, ROAD_INFO numbers: direction, lanes forward, lanes backward, class, carriageway half-width. */
  roadInfo: number[];
  /** Street lamps, LAMPS numbers each: x, z, yaw toward the road, and kind. */
  lamps: number[];
  /** The planted medians' pieces, MEDIAN numbers each: x, z, yaw, kind, width, length, station. */
  median: number[];
  /** The promenade's people, PERSON numbers each (tools/world/people.ts): where they stand, what they wear, which way they
   *  face and, for a walker, where they walk. */
  people: number[];
  /** The promenade's furniture (the benches and bins on its road side), STREET numbers each. */
  street: number[];
  /** Rooftop water tanks, TANKS numbers each: x, z, the roof height it stands on, its weather (0 black, 1 grey), and the
   *  tile (i, j) its roof is in. */
  tanks: number[];
  /**
   * The classic sea face's cross-section, from Nariman Point north, as [x, z] polylines (tools/world/seaface.ts): the
   * seaward kerb the promenade starts at, the wall's seaward face where the revetment starts and the land ends, and the
   * revetment's outer edge under the water. Checkpoint 2's tetrapods and foam read them.
   */
  seaface: { kerb: [number, number][]; wall: [number, number][]; revetment: [number, number][] };
  credit: typeof CREDIT;
};

/** One road's traffic metadata from `roadInfo`. */
export function roadInfoOf(area: Pick<Area, 'roadInfo'>, road: number): RoadInfo {
  const at = road * ROAD_INFO;
  return { dir: area.roadInfo[at] as 0 | 1, lanesForward: area.roadInfo[at + 1], lanesBackward: area.roadInfo[at + 2], cls: area.roadInfo[at + 3], halfWidth: area.roadInfo[at + 4] };
}

/** One lamp from `lamps`. */
export function lampAt(area: Pick<Area, 'lamps'>, index: number): Lamp {
  const at = index * LAMPS;
  return { x: area.lamps[at], z: area.lamps[at + 1], yaw: area.lamps[at + 2], kind: area.lamps[at + 3] };
}

/** One median piece from `median`. */
export function medianAt(area: Pick<Area, 'median'>, index: number): Median {
  const at = index * MEDIAN;
  return { x: area.median[at], z: area.median[at + 1], yaw: area.median[at + 2], kind: area.median[at + 3], width: area.median[at + 4], length: area.median[at + 5], station: area.median[at + 6] };
}

/** One person from `people`. */
export function personAt(area: Pick<Area, 'people'>, index: number): Person {
  const at = index * PERSON;
  return {
    x: area.people[at],
    z: area.people[at + 1],
    y: area.people[at + 2],
    yaw: area.people[at + 3],
    pose: area.people[at + 4],
    height: area.people[at + 5],
    build: area.people[at + 6],
    top: area.people[at + 7],
    bottom: area.people[at + 8],
    skin: area.people[at + 9],
    station: area.people[at + 10],
    lateral: area.people[at + 11],
    speed: area.people[at + 12],
  };
}

/** One piece of the promenade's furniture from `street`. */
export function streetAt(area: Pick<Area, 'street'>, index: number): StreetPiece {
  const at = index * STREET;
  return { x: area.street[at], z: area.street[at + 1], yaw: area.street[at + 2], kind: area.street[at + 3], length: area.street[at + 4] };
}

/** A rooftop water tank: its centre in plan, the roof it stands on, how weathered its black is (0 new, 1 grey) and the
 *  tile (i, j) of the roof triangle under it. */
export type Tank = { x: number; z: number; y: number; tone: number; tile: [number, number] };

/** One tank from `tanks`. */
export function tankAt(area: Pick<Area, 'tanks'>, index: number): Tank {
  const at = index * TANKS;
  return { x: area.tanks[at], z: area.tanks[at + 1], y: area.tanks[at + 2], tone: area.tanks[at + 3], tile: [area.tanks[at + 4], area.tanks[at + 5]] };
}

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
