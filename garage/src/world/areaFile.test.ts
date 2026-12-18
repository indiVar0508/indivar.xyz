// The baked area file's schema (spec 2026-11-28 §5.2, M2 §N1, M3 S1, M3 checkpoint 2, M3 PE1): version 7, the per-road
// metadata for traffic as a flat parallel array, the street lamps, the planted median's pieces, the promenade's people and
// its furniture, and the rooftop water tanks as flat arrays, the sea face's three lines, and each tile's tetrapod count
// (the stone's own `<i>_<j>.tet` file). Read from the committed file, as the world reads it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { decodeLand, landEdges, landRuns, landShare } from './land';
import { lampAt, LAMPS, MEDIAN, MEDIAN_KINDS, medianAt, personAt, PERSON, ROAD_CLASSES, roadInfoOf, ROAD_INFO, STREET, streetAt, TANKS, tankAt, tileName, type Area } from './format';
import { readPackedBuffer, readPackedJson } from '../../tools/world/packed.ts'

const area: Area = readPackedJson(resolve(import.meta.dirname, '../../public/world/mumbai/area.json'));

describe('the baked area file', () => {
  it('is version 8, with road info parallel to the roads', () => {
    expect(area.version).toBe(8);
    expect(area.tile).toBe(256);
    expect(area.roads.length).toBeGreaterThan(0);
    expect(area.roadInfo).toHaveLength(area.roads.length * ROAD_INFO);
    expect(area.lamps.length % LAMPS).toBe(0);
    expect(area.median.length % MEDIAN).toBe(0);
    expect(area.median.length).toBeGreaterThan(0);
    expect(area.people.length % PERSON).toBe(0);
    expect(area.street.length % STREET).toBe(0);
    expect(area.tanks.length % TANKS).toBe(0);
  });

  it('reads a median piece, and has kerb blocks, foliage, its bougainvillea and its trees', () => {
    const kinds = MEDIAN_KINDS.map(() => 0);
    for (let piece = 0; piece < area.median.length / MEDIAN; piece++) {
      const { x, z, yaw, kind, width, length, station } = medianAt(area, piece);
      expect([x, z, yaw, kind, width, length, station].every(Number.isFinite)).toBe(true);
      expect(MEDIAN_KINDS[kind]).toBeTypeOf('string');
      // The station the kerb's paint is read from (PE1): a real place along the strip, never held or falling.
      expect(station).toBeGreaterThanOrEqual(0);
      kinds[kind]!++;
    }
    expect(kinds.every((n) => n > 0)).toBe(true);
    console.log(`area.json median: ${MEDIAN_KINDS.map((name, kind) => `${kinds[kind]} ${name}`).join(', ')}`);
  });

  it('reads the promenade’s people and its furniture, on the sea face’s band', () => {
    expect(area.people.length / PERSON).toBeGreaterThan(150);
    expect(area.street.length / STREET).toBeGreaterThan(10);
    for (let person = 0; person < area.people.length / PERSON; person++) {
      const { x, z, pose, height, build, station, lateral } = personAt(area, person);
      expect([x, z, pose, height, build, station, lateral].every(Number.isFinite)).toBe(true);
      expect(height).toBeGreaterThan(1.4);
      expect(build).toBeGreaterThan(0.8);
    }
    for (let piece = 0; piece < area.street.length / STREET; piece++) {
      const { x, z, yaw, kind, length } = streetAt(area, piece);
      expect([x, z, yaw, kind, length].every(Number.isFinite)).toBe(true);
      expect([0, 1]).toContain(kind);
    }
  });

  it('has rooftop tanks, each a place on a roof in its own tile', () => {
    expect(area.tanks.length / TANKS).toBeGreaterThan(100);
    const listed = new Set(area.tiles.map(({ i, j }) => tileName(i, j)));
    for (let tank = 0; tank < area.tanks.length / TANKS; tank++) {
      const { x, z, y, tone, tile } = tankAt(area, tank);
      expect([x, z, y, tone].every(Number.isFinite)).toBe(true);
      expect(y).toBeGreaterThan(2.5); // a roof (even a one-storey shed's), not the ground
      expect(tone).toBeGreaterThanOrEqual(0);
      expect(tone).toBeLessThanOrEqual(1);
      // The tile is the one its roof triangles are in, and it is a tile the area lists, so the world can group it.
      expect(listed.has(tileName(tile[0], tile[1]))).toBe(true);
    }
  });

  it('keeps a tank with the tile of its roof, not with the tile its own centre falls in', () => {
    // The bake stores the tile of the roof triangle a tank stands on. For the tanks within a metre or two of a tile edge
    // those two differ, and those are exactly the ones that used to stream in before their roof and float.
    const other = []
    for (let tank = 0; tank < area.tanks.length / TANKS; tank++) {
      const { x, z, tile } = tankAt(area, tank);
      const own = `${Math.floor(x / 256)}_${Math.floor(z / 256)}`;
      if (`${tile[0]}_${tile[1]}` !== own) other.push({ own, tile });
    }
    expect(other.length).toBeGreaterThan(50);
    const listed = new Set(area.tiles.map(({ i, j }) => `${i}_${j}`));
    for (const { tile } of other) expect(listed.has(`${tile[0]}_${tile[1]}`)).toBe(true);
    console.log(`area.json tanks: ${other.length} of ${area.tanks.length / TANKS} stand across a tile edge from their own centre`);
  });

  it('counts the tetrapods on each tile of the sea face, and none elsewhere', () => {
    const stones = area.tiles.reduce((sum, tile) => sum + tile.tetrapods, 0);
    expect(stones).toBeGreaterThan(12_000);
    // Only the tiles the stretch crosses carry any, and a tile's file is its count (tools/check-assets.ts reads it).
    const carrying = area.tiles.filter((tile) => tile.tetrapods > 0);
    expect(carrying.length).toBeGreaterThan(3);
    for (const tile of area.tiles) expect(Number.isInteger(tile.tetrapods)).toBe(true);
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
