// The baked area file's schema (spec 2026-11-28 §5.2, M2 §N1): version 3, the per-road metadata for traffic as a
// flat parallel array, and the street lamps as a flat array. Read from the committed file, as the world reads it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeLand, landEdges, landRuns, landShare } from './land';
import { lampAt, LAMPS, ROAD_CLASSES, roadInfoOf, ROAD_INFO, type Area } from './format';

const area: Area = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../public/world/mumbai/area.json'), 'utf8'));

describe('the baked area file', () => {
  it('is version 3, with road info parallel to the roads', () => {
    expect(area.version).toBe(3);
    expect(area.tile).toBe(256);
    expect(area.roads.length).toBeGreaterThan(0);
    expect(area.roadInfo).toHaveLength(area.roads.length * ROAD_INFO);
    expect(area.lamps.length % LAMPS).toBe(0);
  });

  it("reads a road's direction, lanes and class", () => {
    for (let road = 0; road < area.roads.length; road++) {
      const { dir, lanesForward, lanesBackward, cls } = roadInfoOf(area, road);
      expect([0, 1]).toContain(dir);
      expect(ROAD_CLASSES[cls]).toBeTypeOf('string');
      expect(lanesForward).toBeGreaterThanOrEqual(1);
      expect(lanesBackward).toBeGreaterThanOrEqual(0);
      if (dir === 0) expect(lanesBackward).toBeGreaterThanOrEqual(1);
    }
  });

  it('reads a lamp, and has lamps of every kind', () => {
    const counts = [0, 0, 0, 0];
    for (let lamp = 0; lamp < area.lamps.length / LAMPS; lamp++) {
      const { x, z, yaw, kind } = lampAt(area, lamp);
      expect([x, z, yaw, kind].every(Number.isFinite)).toBe(true);
      expect([0, 1, 2, 3]).toContain(kind);
      counts[kind]++;
    }
    console.log(`area.json lamps: ${counts[0]} necklace, ${counts[1]} median, ${counts[2]} major, ${counts[3]} minor`);
    expect(counts.filter((n) => n > 0)).toHaveLength(4);
  });

  it('names the road classes in the order the file indexes them', () => {
    expect(ROAD_CLASSES).toEqual(['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'living_street', 'unclassified', 'link']);
  });

  it("gives every tile a land mask, and the coast tiles the share of land the bake's own ground covers", () => {
    for (const tile of area.tiles) expect(decodeLand(tile.land)).toHaveLength(1024);
    const share = (i: number, j: number) => landShare(decodeLand(area.tiles.find((t) => t.i === i && t.j === j)!.land));
    // The review summed the ground triangles' areas: 0.33, 0.07, 0.05. For 0_2 that counts the land and the road over it
    // twice (and road triangles reaching past the tile); the land they actually cover is 0.24 (a Monte Carlo of the
    // union gives 0.242), so that is what the mask must have. The other two sum to what they cover.
    expect(Math.abs(share(0, 2) - 0.24)).toBeLessThan(0.05);
    expect(share(0, 2)).toBeLessThan(0.33);
    expect(Math.abs(share(0, 1) - 0.07)).toBeLessThan(0.05);
    expect(Math.abs(share(-1, -3) - 0.05)).toBeLessThan(0.05);
  });

  it('floors only land: a tile with no land gets no floor and no wall', () => {
    const water = area.tiles.filter((t) => !t.land);
    console.log(`area.json: ${water.length} of ${area.tiles.length} tiles have no land`);
    for (const tile of water) {
      expect(landRuns(decodeLand(tile.land))).toEqual([]);
      expect(landEdges(decodeLand(tile.land))).toEqual([]);
    }
  });

  it('measures each road\'s carriageway half-width in decimetres', () => {
    for (let road = 0; road < area.roads.length; road++) {
      const { halfWidth } = roadInfoOf(area, road);
      expect(Number.isInteger(halfWidth)).toBe(true);
      expect(halfWidth).toBeGreaterThanOrEqual(0);
      expect(halfWidth).toBeLessThanOrEqual(120);
    }
  });
});
