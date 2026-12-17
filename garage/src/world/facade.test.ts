// The facade's shared layout (M3 FA1fix): the numbers the shader draws and the bake's trim is built on. The two halves
// cannot drift because the shader's GLSL is generated from these tables; what is worth testing is that every building's
// layout stays inside them, that the packed `_LAYOUT` attribute decodes to what was encoded, and that meshopt can keep
// 16 bits of it (every number in [0, 1]).
import { describe, expect, it } from 'vitest';
import {
  BAY_PITCH,
  GROUP_BAYS,
  LAYOUTS,
  PALETTE_CYCLE,
  WINDOWS,
  decodeLayout,
  encodeLayout,
  groupWidth,
  layoutIndex,
  layoutOf,
  windowOf,
} from './facade';
import { buildingId } from '../../tools/world/buildings';

const ids = Array.from({ length: 500 }, (_, i) => buildingId(100000 + i * 7919));

describe("a building's layout", () => {
  it('stays inside the tables for every id, and covers all of them', () => {
    const groups = new Set<number>();
    const styles = new Set<number>();
    for (const id of ids) {
      const layout = layoutOf(id, 0);
      expect(layout.pitch).toBeGreaterThanOrEqual(BAY_PITCH.min);
      expect(layout.pitch).toBeLessThanOrEqual(BAY_PITCH.min + BAY_PITCH.range + 1e-9);
      expect(GROUP_BAYS).toContain(layout.groupBays);
      expect([2, 3]).toContain(layout.balconyEvery);
      expect(layout.style).toBeGreaterThanOrEqual(0);
      expect(layout.style).toBeLessThan(1);
      groups.add(layout.groupBays);
      styles.add(layoutIndex(layout.style));
      // A group is its bays and the wider pier after them, so it is always wider than its bays.
      expect(groupWidth(layout)).toBeCloseTo(layout.groupBays * layout.pitch + 0.6, 9);
    }
    expect([...groups].sort()).toEqual([...GROUP_BAYS]);
    // 6 layouts (the brief's 5 to 7), and each id picks one of them.
    expect(new Set([...styles]).size).toBe(LAYOUTS);
  });

  it('is the same on every bake, and different from its neighbour', () => {
    const [a, b] = [ids[0]!, ids[1]!];
    expect(layoutOf(a, 0)).toEqual(layoutOf(a, 0));
    expect(layoutOf(a, 0).style).not.toBeCloseTo(layoutOf(b, 0).style, 3);
  });

  it('packs into four numbers meshopt can keep at 16 bits, and decodes to itself', () => {
    for (const id of ids) {
      const layout = layoutOf(id, PALETTE_CYCLE[7 % PALETTE_CYCLE.length]!);
      const packed = encodeLayout(layout);
      for (const value of packed) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
      const back = decodeLayout(packed);
      expect(back.pitch).toBeCloseTo(layout.pitch, 9);
      expect(back.groupBays).toBe(layout.groupBays);
      expect(back.balconyEvery).toBe(layout.balconyEvery);
      expect(back.palette).toBe(layout.palette);
      expect(back.style).toBeCloseTo(layout.style, 9);
      // The 16-bit quantization the tile keeps (1 meshopt step is 1 / 65535).
      const quantized = decodeLayout(packed.map((v) => Math.round(v * 65535) / 65535) as [number, number, number, number]);
      expect(quantized.palette).toBe(layout.palette);
      expect(quantized.groupBays).toBe(layout.groupBays);
      expect(quantized.style).toBeCloseTo(layout.style, 3);
    }
  });

  it('gives each layout a window inside the storey', () => {
    for (let style = 0; style < 1; style += 0.01) {
      const { half, sill, head } = windowOf(style);
      const layout = layoutIndex(style);
      expect(WINDOWS[layout]).toEqual({ half, sill, head });
      expect(half).toBeGreaterThan(0.4);
      expect(sill).toBeGreaterThan(0.5);
      // The pane and its 10 cm frame stay inside the 3 m storey, with room for the chajja above the head.
      expect(head + 0.1).toBeLessThan(3 - 0.25);
      expect(head).toBeGreaterThan(sill + 1);
    }
  });
});
