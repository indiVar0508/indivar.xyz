// The baked area file's schema (spec 2026-11-28 §5.2, M2 §N1, M3 S1, M3 RD1): version 5, the per-road metadata for
// traffic as a flat parallel array, the street lamps and the planted median's pieces as flat arrays, and the sea face's
// three lines. Read from the committed file, as the world reads it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeLand, landEdges, landRuns, landShare } from './land';
import { lampAt, LAMPS, MEDIAN, MEDIAN_KINDS, medianAt, ROAD_CLASSES, roadInfoOf, ROAD_INFO, type Area } from './format';

const area: Area = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../public/world/mumbai/area.json'), 'utf8'));

describe('the baked area file', () => {
  it('is version 5, with road info parallel to the roads', () => {
    expect(area.version).toBe(5);
    expect(area.tile).toBe(256);
    expect(area.roads.length).toBeGreaterThan(0);
    expect(area.roadInfo).toHaveLength(area.roads.length * ROAD_INFO);
    expect(area.lamps.length % LAMPS).toBe(0);
    expect(area.median.length % MEDIAN).toBe(0);
    expect(area.median.length).toBeGreaterThan(0);
  });

  it('reads a median piece, and has hedges, their tops, shrubs and kerb blocks', () => {
    const kinds = [0, 0, 0, 0];
    for (let piece = 0; piece < area.median.length / MEDIAN; piece++) {
      const { x, z, yaw, kind, width, length } = medianAt(area, piece);
      expect([x, z, yaw, kind, width, length].every(Number.isFinite)).toBe(true);
      expect(MEDIAN_KINDS[kind]).toBeTypeOf('string');
      kinds[kind]++;
    }
    expect(kinds.filter((n) => n > 0)).toHaveLength(4);
    console.log(`area.json median: ${kinds[0]} kerb blocks, ${kinds[1]} hedges, ${kinds[2]} tops, ${kinds[3]} shrubs`);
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

  it("carries the sea face's kerb, wall and revetment lines, each a polyline from Nariman Point north", () => {
    const { kerb, wall, revetment } = area.seaface;
    expect(kerb.length).toBeGreaterThan(20);
    expect(wall).toHaveLength(kerb.length);
    expect(revetment).toHaveLength(kerb.length);
    for (const line of [kerb, wall, revetment]) {
      for (const point of line) expect(point.every(Number.isFinite)).toBe(true);
    }
    // The wall is 8.6 m seaward of the kerb and the revetment's edge 12 m beyond that: each of their points is that far
    // from the kerb's own segment (measured to its line, since a bend's mitre lands beyond a short neighbour's end),
    // not "as far as itself", which any pair of lines would pass.
    const lineOff = (p: [number, number], i: number) => {
      const [[ax, az], [bx, bz]] = [kerb[i], kerb[i + 1]];
      const [dx, dz] = [bx - ax, bz - az];
      return Math.abs((p[0] - ax) * dz - (p[1] - az) * dx) / Math.hypot(dx, dz);
    };
    for (let i = 0; i + 1 < kerb.length; i++) {
      // The lines are rounded to 0.1 m, so the offset is exact to about that.
      expect(Math.abs(lineOff(wall[i], i) - 8.6), `the wall ${i} steps along`).toBeLessThan(0.12);
      expect(Math.abs(lineOff(revetment[i], i) - 20.6), `the revetment ${i} steps along`).toBeLessThan(0.12);
    }
  });

  it('names the road classes in the order the file indexes them', () => {
    expect(ROAD_CLASSES).toEqual(['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'living_street', 'unclassified', 'link']);
  });

  it("gives every tile a land mask, and the coast tiles the share of land the bake's own ground covers", () => {
    for (const tile of area.tiles) expect(decodeLand(tile.land)).toHaveLength(1024);
    const share = (i: number, j: number) => landShare(decodeLand(area.tiles.find((t) => t.i === i && t.j === j)!.land));
    // M3 S1 cut the land back to the sea face's wall along the classic stretch, so the coast tiles hold less land than the
    // M2 sums (0.33, 0.07, 0.05): the promenade's 8 m is still land, the 6 m from the wall to the old shoreline is not.
    // 0_2's mask came out at 0.196 and 0_1's at 0.018. The other tile is off the sea face and keeps its 0.039.
    expect(Math.abs(share(0, 2) - 0.196)).toBeLessThan(0.03);
    expect(share(0, 2)).toBeLessThan(0.33);
    expect(Math.abs(share(0, 1) - 0.018)).toBeLessThan(0.03);
    expect(Math.abs(share(-1, -3) - 0.039)).toBeLessThan(0.02);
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
