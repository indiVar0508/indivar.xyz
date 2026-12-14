// The loading screen's map (L2): the area's roads and the Queen's Necklace drawn small while Mumbai comes in. The
// world's [x, z] metres go to SVG user units one way only — x east, z south — so a north-up map needs no flip.
// Nothing here needs a browser or React, so the tests run on plain numbers.
import { lampAt, LAMPS, type Area } from '../format';

/** The area's extent, in the world's metres. */
export type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };

/**
 * Where the world's metres land in the SVG: `x * scale + offsetX` across, `z * scale + offsetY` down, and the viewBox
 * `0 0 width height` that holds them. One `scale` keeps the map's aspect ratio.
 */
export type View = { width: number; height: number; scale: number; offsetX: number; offsetY: number };

/** Rounds to the 0.1 an SVG path wants, without the trailing `.0`. */
const round = (value: number): number => Math.round(value * 10) / 10;

/** A world point in the SVG's user units, rounded to 0.1. */
export const project = (view: View, x: number, z: number): [number, number] => [round(x * view.scale + view.offsetX), round(z * view.scale + view.offsetY)];

/**
 * The scale and offset that fit `bounds` inside a `width` x `height` viewBox with `pad` of air all round: the side that
 * runs out first sets the uniform scale, and the other is centred. `bounds` needs a span on both axes.
 */
export function fitView(bounds: Bounds, width: number, height: number, pad: number): View {
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanZ);
  return {
    width,
    height,
    scale,
    offsetX: pad + (width - 2 * pad - spanX * scale) / 2 - bounds.minX * scale,
    offsetY: pad + (height - 2 * pad - spanZ * scale) / 2 - bounds.minZ * scale,
  };
}

/** Every road as one SVG `d`: its points as `M x y L x y ...`, each road a subpath of its own. */
export function roadsPath(roads: [number, number][][], view: View): string {
  return roads
    .filter((road) => road.length > 0)
    .map(([first, ...rest]) => {
      const start = project(view, first![0], first![1]);
      return `M ${start[0]} ${start[1]}${rest.map(([x, z]) => ` L ${project(view, x, z).join(' ')}`).join('')}`;
    })
    .join(' ');
}

/**
 * `points` as one chain, each step the nearest point left, starting from the southernmost (the largest z, ties going to
 * the point given first). The necklace is a string of lamps along the bay, not a list in any order; this walks it.
 */
export function orderChain(points: [number, number][]): [number, number][] {
  const left = new Set(points.keys());
  let at = 0;
  for (let i = 1; i < points.length; i++) if (points[i]![1] > points[at]![1]) at = i;
  const chain: [number, number][] = [];
  while (left.size) {
    left.delete(at);
    chain.push(points[at]!);
    let best = -1;
    let bestDistance = Infinity;
    for (const i of left) {
      // Squared distances order the same way and skip the square roots.
      const distance = (points[i]![0] - points[at]![0]) ** 2 + (points[i]![1] - points[at]![1]) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    if (best < 0) break;
    at = best;
  }
  return chain;
}

/** How many of `total` are lit at `progress` (0 to 1): the share so far, rounded down, and all of them at 1. */
export function litCount(total: number, progress: number): number {
  // `progress > 0` rather than a clamp, so a missing or NaN progress lights nothing.
  const share = progress > 0 ? Math.min(progress, 1) : 0;
  return share >= 1 ? total : Math.floor(total * share);
}

/** The percents the loading screen speaks: a screen reader hears the share at these five, not at all hundred. */
export const MILESTONES = [0, 25, 50, 75, 100] as const;

/**
 * The milestone `progress` (0 to 1) has reached: the share rounded down to the nearest of MILESTONES. The visual
 * percent steps every point (`litCount(100, progress)`); this is what the live status says, so it changes four times.
 */
export function milestone(progress: number): number {
  const percent = litCount(100, progress);
  return MILESTONES.filter((step) => step <= percent).at(-1) ?? 0;
}

/** The Queen's Necklace's kind 0 lamps as [x, z], in the order they run along the bay (format.ts's `kind`). */
export function necklaceOf(area: Pick<Area, 'lamps'>): [number, number][] {
  const points: [number, number][] = [];
  for (let index = 0; index < area.lamps.length / LAMPS; index++) {
    const lamp = lampAt(area, index);
    if (lamp.kind === 0) points.push([lamp.x, lamp.z]);
  }
  return orderChain(points);
}
