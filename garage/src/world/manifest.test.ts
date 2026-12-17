import { describe, expect, it } from 'vitest';
import type { Area } from './format';
import { WORLD_MESHES, worldAssetErrors, type WorldTileFacts } from './manifest';

const tiles: WorldTileFacts[] = [
  { name: '0_0', bytes: 400_000, meshes: { road: 2_000, marking: 3_000, pavement: 4_000, ground: 50, building: 900, roof: 300 }, ground: 1_200, tetrapods: null },
  { name: '-1_0', bytes: 90_000, meshes: { ground: 20, seawall: 80, promenade: 40, wall: 30, revetment: 12, barrier: 12 }, ground: 20, tetrapods: 240 },
];
const area: Area = {
  version: 7,
  tile: 256,
  bounds: { minX: -1200, maxX: 1200, minZ: -2050, maxZ: 2050 },
  tiles: [
    { i: 0, j: 0, triangles: 10_250, bytes: 400_000, land: '', tetrapods: 0 },
    { i: -1, j: 0, triangles: 194, bytes: 90_000, land: '', tetrapods: 240 },
  ],
  spawn: { position: [100, 0.5, 200], heading: 1.5 },
  roads: [[[0, 0], [10, 0]]],
  roadInfo: [1, 1, 0, 5, 40],
  lamps: [0, 0, 0, 0],
  median: [],
  people: [],
  street: [],
  tanks: [0, 0, 12, 0, 0, 0],
  seaface: {
    kerb: [
      [0, 0],
      [0, 10],
    ],
    wall: [
      [-8.6, 0],
      [-8.6, 10],
    ],
    revetment: [
      [-20.6, 0],
      [-20.6, 10],
    ],
  },
  credit: '© OpenStreetMap contributors',
};
const tile = (name: string, change: Partial<WorldTileFacts>) => tiles.map((t) => (t.name === name ? { ...t, ...change } : t));
const listed = (name: string, change: Partial<Area['tiles'][number]>) => area.tiles.map((t) => (`${t.i}_${t.j}` === name ? { ...t, ...change } : t));

describe('world asset contract', () => {
  it('names the materials each tile merges its geometry by', () => {
    expect(WORLD_MESHES).toEqual(['road', 'marking', 'pavement', 'ground', 'building', 'roof', 'seawall', 'promenade', 'wall', 'revetment', 'barrier']);
  });

  it('accepts an area whose tiles are inside their budget', () => {
    expect(worldAssetErrors({ area, tiles })).toEqual([]);
  });

  it('refuses a tile over 1.5 MB', () => {
    const big = { area: { ...area, tiles: listed('0_0', { bytes: 1_600_000 }) }, tiles: tile('0_0', { bytes: 1_600_000 }) };
    expect(worldAssetErrors(big)).toEqual(['tile 0_0 is 1.53 MB; budget is 1.5 MB']);
  });

  it('refuses a tile over 120,000 triangles', () => {
    const meshes = { ...tiles[0].meshes, pavement: 115_000 };
    const dense = { area: { ...area, tiles: listed('0_0', { triangles: 121_250 }) }, tiles: tile('0_0', { meshes }) };
    expect(worldAssetErrors(dense)).toEqual(['tile 0_0 has 121250 triangles; budget is 120000']);
  });

  it('refuses a tile with roads but no ground to drive on', () => {
    expect(worldAssetErrors({ area, tiles: tile('0_0', { ground: 0 }) })).toEqual(['tile 0_0 has roads but no ground triangles']);
    expect(worldAssetErrors({ area, tiles: tile('0_0', { ground: null }) })).toEqual(['tile 0_0 has no collision file']);
  });

  it('refuses an area without its credit', () => {
    const { credit: _, ...uncredited } = area;
    expect(worldAssetErrors({ area: uncredited, tiles })).toEqual(["area.json has no credit; it must read '© OpenStreetMap contributors'"]);
  });

  it('refuses tiles the area does not list, listed tiles without files, and stale counts', () => {
    expect(worldAssetErrors({ area: { ...area, tiles: [area.tiles[0], { i: 2, j: 2, triangles: 1, bytes: 1, land: '', tetrapods: 0 }] }, tiles })).toEqual([
      'area.json lists tile 2_2, which has no files',
      'tile -1_0 is not listed in area.json',
      'area.json says tile -1_0 has 0 tetrapods; its files have 240',
    ]);
    expect(worldAssetErrors({ area: { ...area, tiles: listed('-1_0', { triangles: 99 }) }, tiles })).toEqual([
      'area.json says tile -1_0 has 99 triangles in 90000 bytes; its files have 194 in 90000',
    ]);
  });

  it('refuses a mesh it does not know, a spawn outside the area and an area without roads', () => {
    expect(worldAssetErrors({ area, tiles: tile('-1_0', { meshes: { ground: 20, sea: 80, barrier: 94 } }) })).toEqual(['tile -1_0 has a mesh named sea']);
    expect(worldAssetErrors({ area: { ...area, spawn: { position: [5000, 0.5, 0], heading: 0 } }, tiles })).toEqual(['the spawn is outside the area']);
    expect(worldAssetErrors({ area: { ...area, roads: [] }, tiles })).toEqual(['area.json has no roads']);
  });

  it('refuses a tile whose land mask is missing or the wrong size', () => {
    expect(worldAssetErrors({ area: { ...area, tiles: listed('0_0', { land: 'AAAA' }) }, tiles })).toEqual(['area.json has no valid land mask for tile 0_0']);
  });

  it('refuses road info that does not match the roads, and lamps that are not whole', () => {
    expect(worldAssetErrors({ area: { ...area, roadInfo: [1, 1, 0] }, tiles })).toEqual(['area.json has 3 road info values; 1 roads need 5']);
    expect(worldAssetErrors({ area: { ...area, lamps: [0, 0, 0] }, tiles })).toEqual(['area.json has 3 lamp values; they are 4 per lamp']);
  });
});
