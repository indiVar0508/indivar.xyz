// The carriageway's baked coordinates (`_ST`), read back from the committed opening tile as the world reads them (RD1 fixes
// 1 and 2): the third number is the strip's half-width, so the shader's kerb distance `half - |t|` is more than a metre and
// a half at a lane's centre and nothing at a kerb; and s is continuous along every short triangle edge of the carriageway,
// so no strip's frame is another way's.
//
// The tile is decoded here with the same glTF reader the bake writes it with, meshopt and all, so these are the bytes the
// browser gets.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { NodeIO, type Document } from '@gltf-transform/core';
import { MeshoptDecoder } from 'meshoptimizer';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Area } from '../../src/world/format.ts';
import { CONCRETE_LOOK, kerbDistanceOf } from '../../src/world/surfaceMaterial.ts';
import { readPacked, readPackedBuffer, readPackedJson } from './packed.ts'

const DIR = resolve(import.meta.dirname, '../../public/world/mumbai');
/** Every tile of the area that holds a road: s continuity is checked along every short carriageway edge in the world, not
 *  only the opening's (the worst round-1 jump was 425 m on a 5.4 m edge, in tile 4_1, a kilometre north of the spawn). */
const TILES = (() => {
  const area: Area = readPackedJson(resolve(DIR, 'area.json'));
  return area.tiles.map(({ i, j }) => `${i}_${j}`).sort();
})();

interface Built {
  name: string;
  positions: Float32Array;
  st: Float32Array;
  indices: Uint32Array;
  /** The tile's paint: the stripe's own signed coordinate (`st[1]`) and half-width (`st[2]`), and its triangles. */
  marking?: { st: Float32Array; indices: Uint32Array };
}

let tiles: Built[] = [];

beforeAll(async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const built = await Promise.all(
    TILES.map(async (name): Promise<Built | null> => {
      const document: Document = await io.readBinary(new Uint8Array(readPacked(resolve(DIR, 'tiles', `${name}.glb`))));
      const mesh = document.getRoot().listMeshes().find((m) => m.getName() === 'road');
      const paint = document.getRoot().listMeshes().find((m) => m.getName() === 'marking');
      // A tile of open sea (or of the promenade alone) has neither a road nor its paint.
      if (!mesh && !paint) return null;
      const primitive = mesh?.listPrimitives()[0];
      const markingPrimitive = paint?.listPrimitives()[0];
      const st = primitive?.getAttribute('_ST');
      if (mesh) expect(st, `${name}'s road carries its own metres`).toBeTruthy();
      const marking = markingPrimitive
        ? {
            st: markingPrimitive.getAttribute('_ST')!.getArray()!.slice() as Float32Array,
            indices: markingPrimitive.getIndices()!.getArray()!.slice() as Uint32Array,
          }
        : undefined;
      return {
        name,
        positions: (primitive?.getAttribute('POSITION')!.getArray()!.slice() ?? new Float32Array()) as Float32Array,
        st: (st?.getArray()!.slice() ?? new Float32Array()) as Float32Array,
        indices: (primitive?.getIndices()!.getArray()!.slice() ?? new Uint32Array()) as Uint32Array,
        marking,
      };
    }),
  );
  tiles = built.filter((tile): tile is Built => tile !== null);
  expect(tiles.length).toBeGreaterThan(2);
}, 180_000);

/** A vertex's baked place: s, t, half. */
const place = (tile: Built, v: number): [number, number, number] => [tile.st[v * 3]!, tile.st[v * 3 + 1]!, tile.st[v * 3 + 2]!];
/** The lane centres of a strip of `half` metres, half a lane from one kerb: the shader's own rule, for any lane count. */
const laneCentres = (half: number): number[] => {
  const count = Math.round((2 * half) / CONCRETE_LOOK.lane);
  return Array.from({ length: count }, (_, i) => -half + CONCRETE_LOOK.lane / 2 + i * CONCRETE_LOOK.lane);
};

describe('the opening carriageway’s baked coordinates', () => {
  it('bakes the half-width of the strip, not a folded distance to the kerb', () => {
    const halves = new Set<number>();
    for (const tile of tiles) {
      for (let v = 0; v < tile.st.length / 3; v++) {
        const half = place(tile, v)[2];
        if (half > 0.5) halves.add(Number(half.toFixed(2)));
      }
    }
    // Every strip's half is one of the lane widths (nothing between 0 and half the narrowest carriageway: that would be a
    // `half - |t|` baked at the kerb, the round-1 bug).
    const lanes = [...halves].sort((a, b) => a - b);
    console.log(`${tiles.length} tiles around the spawn: carriageway half-widths ${lanes.join(', ')}`);
    expect(lanes.length).toBeGreaterThan(0);
    for (const half of lanes) {
      expect(half, `half ${half} is a whole number of lanes`).toBeCloseTo(Math.round(half / (CONCRETE_LOOK.lane / 2)) * (CONCRETE_LOOK.lane / 2), 1);
      expect(half).toBeGreaterThanOrEqual(CONCRETE_LOOK.lane / 2 - 0.05);
    }
    expect(lanes.some((half) => half > 1.5)).toBe(true);
  });

  it('reads the kerb distance at the kerb as nothing, and at a lane centre as more than 1.5 m', () => {
    let atKerb = 0;
    const kerbs: number[] = [];
    let atCentre = 0;
    let lowestCentre = Infinity;
    for (const tile of tiles) {
      for (let t = 0; t + 2 < tile.indices.length; t += 3) {
        const corners = [tile.indices[t]!, tile.indices[t + 1]!, tile.indices[t + 2]!].map((v) => place(tile, v));
        for (const [s, across, half] of corners) {
          if (half <= 0.5) continue; // a junction's fill carries half 0: negative metres to the kerb, no lane features
          // A kerb vertex: the strip's edge. The shader's own distance there must be ~0.
          if (Math.abs(across) > half - 0.3) {
            kerbs.push(Math.abs(kerbDistanceOf([s, across, half])));
            atKerb++;
          }
        }
        // Where the strip's own lane centres cross this triangle's edges, the distance to the kerb is half a lane.
        for (const [a, b] of [
          [corners[0]!, corners[1]!],
          [corners[1]!, corners[2]!],
          [corners[2]!, corners[0]!],
        ] as const) {
          const half = a[2];
          if (half <= 0.5 || Math.abs(b[2] - half) > 0.05) continue;
          for (const centre of laneCentres(half)) {
            if (centre <= 0.05 + Math.min(a[1], b[1]) || centre >= -0.05 + Math.max(a[1], b[1])) continue;
            if (Math.abs(b[1] - a[1]) < 1e-6) continue;
            const u = (centre - a[1]) / (b[1] - a[1]);
            const k = kerbDistanceOf([a[0] + (b[0] - a[0]) * u, centre, half]);
            lowestCentre = Math.min(lowestCentre, k);
            atCentre++;
          }
        }
      }
    }
    kerbs.sort((a, b) => a - b);
    const median = kerbs[Math.floor(kerbs.length / 2)] ?? 0;
    const worst = kerbs[kerbs.length - 1] ?? 0;
    console.log(`${tiles.length} tiles: ${atKerb} kerb samples (median kerb distance ${median.toFixed(2)} m, worst ${worst.toFixed(2)} m), ${atCentre} lane-centre samples (least ${lowestCentre.toFixed(2)} m)`);
    expect(atKerb).toBeGreaterThan(40);
    // Nearly nothing at a kerb: a decimetre typically. osm2streets' own widths and the graph's lane counts disagree by up
    // to half a metre in a few places, which the 0.6 m drain gate still brackets (the drains stay in the gutter).
    expect(median).toBeLessThan(0.2);
    expect(worst).toBeLessThanOrEqual(0.55);
    expect(atCentre).toBeGreaterThan(40);
    expect(lowestCentre).toBeGreaterThan(1.5);
  });

  it('keeps s continuous along every short triangle edge of the carriageway', () => {
    let checked = 0;
    let worst = { jump: 0, edge: 0, at: '' };
    for (const tile of tiles) {
      for (let t = 0; t + 2 < tile.indices.length; t += 3) {
        const corners = [tile.indices[t]!, tile.indices[t + 1]!, tile.indices[t + 2]!];
        for (const [i, j] of [
          [corners[0]!, corners[1]!],
          [corners[1]!, corners[2]!],
          [corners[2]!, corners[0]!],
        ] as const) {
          const length = Math.hypot(tile.positions[i * 3]! - tile.positions[j * 3]!, tile.positions[i * 3 + 2]! - tile.positions[j * 3 + 2]!);
          if (length >= 6) continue;
          const [si, , ti] = place(tile, i);
          const [sj, , tj] = place(tile, j);
          // Across the carriageway s does not move at all; only along it does, and then a metre of road is a metre of s.
          const jump = Math.abs(si - sj);
          checked++;
          if (jump - length > worst.jump) worst = { jump: jump - length, edge: length, at: `${si.toFixed(1)} -> ${sj.toFixed(1)} over ${length.toFixed(2)} m (t ${ti.toFixed(1)}/${tj.toFixed(1)}, ${tile.name})` };
          expect(jump, `s across a ${length.toFixed(2)} m edge: ${si.toFixed(1)} -> ${sj.toFixed(1)}`).toBeLessThanOrEqual(length + 0.5);
        }
      }
    }
    console.log(`${checked} carriageway edges under 6 m checked; the worst overshoot is ${worst.jump.toFixed(2)} m on a ${worst.edge.toFixed(2)} m edge (${worst.at})`);
    expect(checked).toBeGreaterThan(40);
  });
});

// C2fix item 2: the paint's baked frame. The third number is the STRIPE's half-width and the second the signed metres
// across its centre, so the shader's `half - |t|` (src/world/surfaceMaterial.ts's MARKING_BODY) is the distance to the
// painted edge per fragment. The old third number was the distance from the edge, 0 at BOTH edges of a rectangular stripe:
// its interior interpolated to 0 and the chips erased it.
describe('the paint’s own baked frame (C2fix item 2)', () => {
  it('keeps the interior of every stripe: no marking triangle is 0 at all three corners', () => {
    let triangles = 0;
    let flat = 0;
    for (const tile of tiles) {
      const marking = tile.marking;
      if (!marking) continue;
      for (let k = 0; k + 2 < marking.indices.length; k += 3) {
        const corners = [marking.indices[k]!, marking.indices[k + 1]!, marking.indices[k + 2]!].map((v) => marking.st[v * 3 + 2]!);
        triangles++;
        // The old bake wrote `reach - |t - centre|`: 0 at every corner of a quad, so the interpolated interior was 0 too.
        if (corners.every((edge) => edge < 0.001)) flat++;
      }
    }
    console.log(`${flat} of ${triangles} marking triangles have all three edge values below 1 mm`);
    expect(triangles).toBeGreaterThan(1000);
    expect(flat).toBe(0);
  });

  it('bakes the stripe’s half-width as the third number and its signed coordinate across as the second', () => {
    let vertices = 0;
    let worstOutside = 0;
    const reached = new Map<number, number>();
    for (const tile of tiles) {
      const marking = tile.marking;
      if (!marking) continue;
      const count = marking.st.length / 3;
      for (let v = 0; v < count; v++) {
        const across = marking.st[v * 3 + 1]!;
        const half = marking.st[v * 3 + 2]!;
        vertices++;
        // Never zero (a zero would be the old folded distance). Most are lane stripes, 3-25 cm half-wide; the widest are
        // painted areas (a crossing, a hatch) at about 4 m, whose chips are at their outline.
        expect(half).toBeGreaterThan(0);
        expect(half).toBeLessThanOrEqual(6);
        worstOutside = Math.max(worstOutside, Math.abs(across) - half);
      }
      // Each stripe's vertices reach its own half-width on both sides (it is the max |t - centre| the bake measured), so a
      // stripe's centre is between its two painted edges: interpolating the paint's `t` across it runs -half to +half.
      for (let v = 0; v < count; v++) {
        const half = marking.st[v * 3 + 2]!;
        const reach = Math.abs(marking.st[v * 3 + 1]!) / half;
        const group = reached.get(Number(half.toFixed(3)));
        reached.set(Number(half.toFixed(3)), Math.max(group ?? 0, reach));
      }
    }
    const reaches = [...reached.values()];
    console.log(`${vertices} marking vertices; the furthest outside its half-width is ${worstOutside.toFixed(4)} m; ${reaches.length} half-widths, each stripe's vertices reaching ${Math.min(...reaches).toFixed(4)}-${Math.max(...reaches).toFixed(4)} of its own half-width`);
    expect(vertices).toBeGreaterThan(1000);
    // The signed coordinate never leaves the stripe — and every stripe's vertices do reach its half-width on both sides.
    expect(worstOutside).toBeLessThan(0.01);
    expect(Math.min(...reaches)).toBeGreaterThan(0.99);
    expect(Math.max(...reaches)).toBeLessThanOrEqual(1 + 1e-6);
  });
});
