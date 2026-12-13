// The baked area file's schema (spec 2026-11-28 §5.2, M2 §N1): version 2, the per-road metadata for traffic as a
// flat parallel array, and the street lamps as a flat array. Read from the committed file, as the world reads it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lampAt, LAMPS, ROAD_CLASSES, roadInfoOf, ROAD_INFO, type Area } from './format';

const area: Area = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../public/world/mumbai/area.json'), 'utf8'));

describe('the baked area file', () => {
  it('is version 2, with road info parallel to the roads', () => {
    expect(area.version).toBe(2);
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
});
