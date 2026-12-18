// The facade's shared layout (M3 FA1fix, packed in LD1): the numbers the shader draws and the bake's trim is built on.
// The two halves cannot drift because the shader's GLSL is generated from these tables; what is worth testing is that
// every building's layout stays inside them, that the one packed `_LAYOUT` integer (23 bits, exact in a float32) decodes
// back to the building's layout, and that the pitch it loses to its 14 bits never moves a bay by a millimetre.
import { describe, expect, it } from 'vitest';
import {
  BAY_PITCH,
  GROUP_BAYS,
  LAYOUTS,
  PALETTE_CYCLE,
  WINDOWS,
  groupWidth,
  hasFin,
  packLayout,
  unpackLayout,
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

  it('packs into one 23-bit integer that decodes to the building it was made from', () => {
    for (const id of ids) {
      const layout = layoutOf(id, PALETTE_CYCLE[7 % PALETTE_CYCLE.length]!);
      const packed = packLayout(layout);
      // 24 bits: exact in the float32 the shader's attribute arrives as, and inside a uint32 accessor.
      expect(packed).toBeGreaterThanOrEqual(0);
      expect(packed).toBeLessThan(2 ** 24);
      const back = unpackLayout(packed);
      expect(back.groupBays).toBe(layout.groupBays);
      expect(back.balconyEvery).toBe(layout.balconyEvery);
      expect(back.palette).toBe(layout.palette);
      // The style itself is gone (the layout index carries the window shape); the fin it chose is its own bit.
      expect(hasFin(packed)).toBe(layout.style > 0.55);
      expect(layoutIndex(back.style)).toBe(layoutIndex(layout.style));
      expect(windowOf(back.style)).toEqual(windowOf(layout.style));
      // The pitch keeps 14 bits: under 0.04 mm a step, so the bays of a 150 m wall drift under 6 mm from the real trim.
      expect(Math.abs(back.pitch - layout.pitch)).toBeLessThan(0.00004);
    }
  });

  it('keeps a bay under a centimetre of drift over the longest wall the trim builds on', () => {
    for (const id of ids) {
      const layout = layoutOf(id, 0);
      const back = unpackLayout(packLayout(layout));
      // A group is up to four bays, and the farthest trim reaches 300 m (TRIM.reach): 300 / (bays * pitch) groups.
      const groups = 300 / (layout.groupBays * layout.pitch);
      expect(Math.abs(back.pitch - layout.pitch) * layout.groupBays * groups).toBeLessThan(0.01);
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
