// The drive world's asset contract (spec 2026-11-28 §5.2): area.json and each tile's GLB and .col, within budget.
// Shared by the world and tools/check-assets.ts, so it imports only what Node can load directly.
import { AREA_VERSION, CREDIT, LAMPS, ROAD_INFO, TANKS, TILE, tileName, type Area } from './format.ts';

/** The materials a tile's geometry is merged by; each is one mesh (and node) of that name in the tile's GLB. */
export const WORLD_MESHES = ['road', 'marking', 'pavement', 'ground', 'building', 'roof', 'seawall', 'promenade', 'wall', 'revetment', 'barrier'] as const;
export type WorldMesh = (typeof WORLD_MESHES)[number];

export const TILE_BUDGET = { maxBytes: 1.5 * 1024 * 1024, maxTriangles: 120_000 } as const;

export type WorldTileFacts = {
  /** "<i>_<j>", from the GLB's file name. */
  name: string;
  /** The GLB, the .col and the .tet together. */
  bytes: number;
  /** The units in its `.tet` file, or null if it has none (every tile has a `.col`; a tile need not have stone). */
  tetrapods: number | null;
  /** Triangles in the GLB, by mesh name. */
  meshes: Record<string, number>;
  /** Ground triangles in the .col, or null if the tile has none. */
  ground: number | null;
};

export type WorldAssetFacts = { area: Partial<Area>; tiles: WorldTileFacts[] };

/** A packed land mask's length: 1024 bits as 128 bytes of base64. */
const PACKED_LAND = 172;
const MB = 1024 * 1024;

export function worldAssetErrors({ area, tiles }: WorldAssetFacts): string[] {
  const errors: string[] = [];
  if (area.credit !== CREDIT) errors.push(`area.json has no credit; it must read '${CREDIT}'`);
  if (area.version !== AREA_VERSION || area.tile !== TILE) errors.push(`area.json is not version ${AREA_VERSION} with ${TILE} m tiles`);

  const files = new Map(tiles.map((tile) => [tile.name, tile]));
  const listed = new Map((area.tiles ?? []).map((tile) => [tileName(tile.i, tile.j), tile]));
  for (const [name, entry] of listed) {
    if (typeof entry.land !== 'string' || (entry.land !== '' && entry.land.length !== PACKED_LAND)) errors.push(`area.json has no valid land mask for tile ${name}`);
    const tile = files.get(name);
    if (!tile) {
      errors.push(`area.json lists tile ${name}, which has no files`);
      continue;
    }
    const triangles = Object.values(tile.meshes).reduce((sum, n) => sum + n, 0);
    if (entry.triangles !== triangles || entry.bytes !== tile.bytes) {
      errors.push(`area.json says tile ${name} has ${entry.triangles} triangles in ${entry.bytes} bytes; its files have ${triangles} in ${tile.bytes}`);
    }
  }

  for (const tile of tiles) {
    const triangles = Object.values(tile.meshes).reduce((sum, n) => sum + n, 0);
    if (!listed.has(tile.name)) errors.push(`tile ${tile.name} is not listed in area.json`);
    if (tile.bytes > TILE_BUDGET.maxBytes) errors.push(`tile ${tile.name} is ${(tile.bytes / MB).toFixed(2)} MB; budget is ${TILE_BUDGET.maxBytes / MB} MB`);
    if (triangles > TILE_BUDGET.maxTriangles) errors.push(`tile ${tile.name} has ${triangles} triangles; budget is ${TILE_BUDGET.maxTriangles}`);
    for (const name of Object.keys(tile.meshes)) {
      if (!(WORLD_MESHES as readonly string[]).includes(name)) errors.push(`tile ${tile.name} has a mesh named ${name}`);
    }
    const listedTetrapods = listed.get(tile.name)?.tetrapods ?? 0;
    if (listedTetrapods !== (tile.tetrapods ?? 0)) errors.push(`area.json says tile ${tile.name} has ${listedTetrapods} tetrapods; its files have ${tile.tetrapods ?? 0}`);
    if (tile.ground === null) errors.push(`tile ${tile.name} has no collision file`);
    else if ((tile.meshes.road ?? 0) > 0 && tile.ground === 0) errors.push(`tile ${tile.name} has roads but no ground triangles`);
  }

  const { bounds, spawn } = area;
  const [x, , z] = spawn?.position ?? [NaN, NaN, NaN];
  if (!bounds || !(x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ && Number.isFinite(spawn?.heading))) {
    errors.push('the spawn is outside the area');
  }
  if (!area.roads?.length) errors.push('area.json has no roads');
  else if (area.roadInfo?.length !== area.roads.length * ROAD_INFO) errors.push(`area.json has ${area.roadInfo?.length ?? 0} road info values; ${area.roads.length} roads need ${area.roads.length * ROAD_INFO}`);
  if (area.lamps && area.lamps.length % LAMPS) errors.push(`area.json has ${area.lamps.length} lamp values; they are ${LAMPS} per lamp`);
  if (!area.tanks || area.tanks.length % TANKS || area.tanks.some((value) => !Number.isFinite(value))) {
    errors.push(`area.json has ${area.tanks?.length ?? 0} tank values; they are ${TANKS} numbers per tank`);
  } else {
    // Each tank names the tile its roof is in (its last two numbers): a tank whose tile is not listed would never stream.
    for (let k = 0; k + TANKS <= area.tanks.length; k += TANKS) {
      const name = tileName(area.tanks[k + 4]!, area.tanks[k + 5]!);
      if (!listed.has(name)) errors.push(`area.json has a tank on tile ${name}, which is not listed`);
      else if (Number.isInteger(area.tanks[k + 4]!) !== true || Number.isInteger(area.tanks[k + 5]!) !== true) errors.push(`area.json has a tank whose tile is not a pair of tile indices`);
    }
  }
  // The sea face's three lines are parallel offsets of the same kerb: one point each, or the cross-section is broken.
  const face = area.seaface;
  const lengths = face ? [face.kerb?.length ?? 0, face.wall?.length ?? 0, face.revetment?.length ?? 0] : [];
  if (!face || lengths.some((n) => n < 2)) errors.push('area.json has no sea face: its kerb, wall and revetment lines are needed');
  else if (lengths.some((n) => n !== lengths[0])) errors.push(`area.json's sea face lines have ${lengths.join(', ')} points; they are one point each`);
  else if ([...face.kerb, ...face.wall, ...face.revetment].some((point) => !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))) {
    errors.push('area.json has a sea face point that is not a pair of metres');
  }
  return errors;
}
