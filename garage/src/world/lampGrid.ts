// Where the street lamps are, and which are nearest the camera: the few real lights go to those (M2 N2).
import { LAMPS } from './format';

/** A lamp's shape, for the tall bent-arm posts of Marine Drive (kinds 0 and 1); the roads' posts are `SHORT` times this. */
export const LAMP = { height: 9.2, arm: 2.2 };
/** The size of the shorter posts (kinds 2 and 3) against the tall ones. */
export const SHORT = 0.78;
/** The grid's cell, in metres. */
const CELL = 64;

export type LampGrid = { cell: number; cells: Map<number, number[]>; lamps: number[] };
export type View = { x: number; z: number; /** The way it looks, on the ground (a unit vector). */ dx: number; dz: number };

const key = (cx: number, cz: number): number => (cx + 512) * 1024 + (cz + 512);

/** The lamp's size against the tall post. */
export const scaleOf = (kind: number): number => (kind <= 1 ? 1 : SHORT);

/** Lamp `index`'s head, the light itself: out along its arm from the post, at the arm's height. */
export function headOf(lamps: number[], index: number): { x: number; y: number; z: number } {
  const at = index * LAMPS;
  const [x, z, yaw, kind] = [lamps[at]!, lamps[at + 1]!, lamps[at + 2]!, lamps[at + 3]!];
  const s = scaleOf(kind);
  return { x: x - Math.sin(yaw) * LAMP.arm * s, y: LAMP.height * s, z: z - Math.cos(yaw) * LAMP.arm * s };
}

/** A grid over the lamps (`LAMPS` numbers each), so finding the nearest never scans them all. */
export function createLampGrid(lamps: number[]): LampGrid {
  const cells = new Map<number, number[]>();
  for (let index = 0; index < lamps.length / LAMPS; index++) {
    const k = key(Math.floor(lamps[index * LAMPS]! / CELL), Math.floor(lamps[index * LAMPS + 1]! / CELL));
    const cell = cells.get(k);
    if (cell) cell.push(index);
    else cells.set(k, [index]);
  }
  return { cell: CELL, cells, lamps };
}

type Options = { range?: number; include?: (index: number) => boolean; stats?: { visited: number } };

/**
 * The `n` lamps nearest `view` that are not behind it (a few metres, so one right beside the camera counts), nearest
 * first, within `range` (200 m) of it and, if `include` says so, drawn. It looks at the cells round the camera ring by
 * ring, and stops once the ring is farther than the n-th it has.
 */
export function nearestLamps(grid: LampGrid, view: View, n: number, { range = 200, include, stats }: Options = {}): number[] {
  const { cell, cells, lamps } = grid;
  const [cx, cz] = [Math.floor(view.x / cell), Math.floor(view.z / cell)];
  const best: { index: number; d2: number }[] = [];
  const visit = (gx: number, gz: number) => {
    for (const index of cells.get(key(gx, gz)) ?? []) {
      if (stats) stats.visited++;
      const [dx, dz] = [lamps[index * LAMPS]! - view.x, lamps[index * LAMPS + 1]! - view.z];
      const d2 = dx * dx + dz * dz;
      if (d2 > range * range || dx * view.dx + dz * view.dz < -3 || (include && !include(index))) continue;
      let at = best.length;
      while (at > 0 && best[at - 1]!.d2 > d2) at--;
      if (at < n) best.splice(at, 0, { index, d2 });
      if (best.length > n) best.pop();
    }
  };
  for (let r = 0; r * cell <= range + cell; r++) {
    if (best.length >= n && best[n - 1]!.d2 <= ((r - 1) * cell) ** 2) break;
    if (r === 0) visit(cx, cz);
    else {
      for (let gx = cx - r; gx <= cx + r; gx++) {
        visit(gx, cz - r);
        visit(gx, cz + r);
      }
      for (let gz = cz - r + 1; gz <= cz + r - 1; gz++) {
        visit(cx - r, gz);
        visit(cx + r, gz);
      }
    }
  }
  return best.map(({ index }) => index);
}
