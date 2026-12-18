// The area's roads as two typed arrays, which the page posts to the traffic worker (a structured clone of the nested arrays
// takes 15 ms; this takes about nothing, and the worker never asks the network for area.json again).
export type PackedRoads = { coords: Float64Array; starts: Uint32Array };

export function packRoads(roads: readonly (readonly [number, number][] | [number, number][])[]): PackedRoads {
  const starts = new Uint32Array(roads.length + 1);
  roads.forEach((road, i) => (starts[i + 1] = starts[i]! + road.length));
  const coords = new Float64Array(starts[roads.length]! * 2);
  roads.forEach((road, i) =>
    road.forEach(([x, z], k) => {
      coords[(starts[i]! + k) * 2] = x;
      coords[(starts[i]! + k) * 2 + 1] = z;
    }),
  );
  return { coords, starts };
}

export function unpackRoads({ coords, starts }: PackedRoads): [number, number][][] {
  return Array.from({ length: starts.length - 1 }, (_, i) =>
    Array.from({ length: starts[i + 1]! - starts[i]! }, (_, k): [number, number] => [coords[(starts[i]! + k) * 2]!, coords[(starts[i]! + k) * 2 + 1]!]),
  );
}
