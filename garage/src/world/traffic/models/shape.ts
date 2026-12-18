// The geometry kit the traffic's models are built with (TR1fix): a body is a loft of longitudinal stations, each a
// mirrored cross-section with a sill, a flank, a waist, a shoulder chamfer and (for a cabin or a bus) a narrower roof.
// Flat normals throughout, so the shoulder and the bevel are hard edges; triangles are wound outwards from the station's
// own cross-section normal. Nothing here is copied from a real vehicle.
import { BufferAttribute, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];
/** A side-profile point: (z, y), z forward. */
export type P2 = [number, number];

export const WHITE = '#ffffff';
/** Dark glass with the sky's tint in it, and the sky's lighter grey for the top of a windscreen. */
export const GLASS = '#1d2b38';
export const GLASS_HI = '#7893a4';
export const GLASS_LO = '#243441';
export const RUBBER = '#0b0c0d';
export const HUB = '#a3a9b0';
export const TRIM = '#23262a';
export const HEAD = '#f6f1d9';
export const TAIL = '#ab1018';
export const AMBER = '#e08a10';
export const PLATE_W = '#efeee8';
export const PLATE_Y = '#e6bd1b';

/** Append a triangle, wound so its own normal agrees with `outward`. */
export function tri(out: number[], a: V3, b: V3, c: V3, outward: V3): void {
  const n: V3 = [
    (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
    (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
  ];
  if (n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0) out.push(...a, ...c, ...b);
  else out.push(...a, ...b, ...c);
}

/** Ear clipping: the triangle indices of a simple 2D polygon, in the order given, either winding. */
export function earClip(poly: P2[]): number[] {
  const n = poly.length;
  const out: number[] = [];
  if (n < 3) return out;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area >= 0;
  const left = Array.from({ length: n }, (_, i) => i);
  const cross = (a: number, b: number, c: number): number => {
    const [ax, ay] = poly[a]!;
    const [bx, by] = poly[b]!;
    const [cx, cy] = poly[c]!;
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  };
  const inside = (a: number, b: number, c: number, p: number): boolean => {
    const [ax, ay] = poly[a]!;
    const [bx, by] = poly[b]!;
    const [cx, cy] = poly[c]!;
    const [px, py] = poly[p]!;
    const d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const d2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
    const d3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  for (let guard = 0; guard < n * n && left.length > 3; guard++) {
    let clipped = false;
    for (let k = 0; k < left.length; k++) {
      const [a, b, c] = [left[(k + left.length - 1) % left.length]!, left[k]!, left[(k + 1) % left.length]!];
      if (cross(a, b, c) === 0) {
        left.splice(k, 1);
        clipped = true;
        break;
      }
      if ((cross(a, b, c) > 0) !== ccw) continue;
      let ear = true;
      for (const p of left) if (p !== a && p !== b && p !== c && inside(a, b, c, p)) ear = false;
      if (!ear) continue;
      out.push(a, b, c);
      left.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (left.length === 3) out.push(left[0]!, left[1]!, left[2]!);
  return out;
}

/** A station colour: one colour, or a low-to-high grading (the kaali-peeli's glass) over a height span. */
export type Paint = string | { low: string; high: string; from: number; to: number };

/**
 * A longitudinal station of a body: where it is (z), its bottom and top edges (y0, yT), its waist half-width and the
 * height of its widest point (yW). `roof` narrows the top to that fraction of the waist (10-15% for a cabin or a bus's
 * roof); without it the section stops at the waist's top chamfer (a lower body).
 */
export type Station = { z: number; y0: number; yT: number; half: number; yW: number; roof?: number; sill?: number };

/** A station's closed cross-section, mirrored: floor centre, sill, flank, waist, shoulder chamfer, [bevel, roof], top. */
function ring(s: Station): P2[] {
  const { half } = s;
  const sill = (s.sill ?? 0.62) * half;
  const right: P2[] = [
    [0, s.y0],
    [sill, s.y0],
    [half, s.y0 + (s.yW - s.y0) * 0.45],
    [half, s.yW],
    [half * 0.96, s.yW + 0.055],
  ];
  if (s.roof !== undefined) {
    right.push([half * s.roof, s.yT - 0.035], [half * s.roof, s.yT]);
  } else {
    right.push([half * 0.96, s.yT]);
  }
  right.push([0, s.yT]);
  // Up the right side and back down the left: a loop that is anticlockwise seen from +z, so the outward normal of an
  // edge (a -> b) is (b.y - a.y, a.x - b.x).
  const out: P2[] = [];
  for (const p of right) out.push(p);
  for (let i = right.length - 2; i >= 1; i--) out.push([-right[i]![0], right[i]![1]]);
  return out;
}

/** The vertex-colour attribute for a list of positions, from a station's paint. */
function coloured(g: BufferGeometry, paint: Paint, yFrom: number, yTo: number): BufferGeometry {
  const position = g.getAttribute('position');
  const count = position.count;
  const colours = new Float32Array(count * 3);
  const low = new Color(typeof paint === 'string' ? paint : paint.low);
  const high = new Color(typeof paint === 'string' ? paint : paint.high);
  for (let i = 0; i < count; i++) {
    if (typeof paint === 'string') colours.set([low.r, low.g, low.b], i * 3);
    else {
      const k = Math.max(0, Math.min(1, (position.getY(i) - yFrom) / Math.max(1e-6, yTo - yFrom)));
      colours[i * 3] = low.r + (high.r - low.r) * k;
      colours[i * 3 + 1] = low.g + (high.g - low.g) * k;
      colours[i * 3 + 2] = low.b + (high.b - low.b) * k;
    }
  }
  g.setAttribute('color', new BufferAttribute(colours, 3));
  // The instance's colour multiplies only the vertices that are pure white: glass, plates, lamps and bumpers are baked and
  // must not be tinted by a private car's paint (instancedLambert.ts reads this). The flag is `unpaint` — 1 where the
  // instance colour must NOT be applied — so a geometry without the attribute (the stone, the tanks, the median) reads 0
  // and takes the full instance colour.
  const flags = new Float32Array(count);
  for (let i = 0; i < count; i++) flags[i] = colours[i * 3]! > 0.999 && colours[i * 3 + 1]! > 0.999 && colours[i * 3 + 2]! > 0.999 ? 0 : 1;
  g.setAttribute('unpaint', new BufferAttribute(flags, 1));
  return g;
}

/**
 * A body from its stations, front to back: each pair of neighbouring sections is joined by a quad a ring edge, and the
 * two ends are capped. The stations may differ in width and height along the length, which is where the shape across the
 * width comes from: the roof is narrower than the waist, the sills are inset, and the arches lift the bottom edge.
 */
export function loft(stations: Station[], paint: Paint): BufferGeometry {
  const rings = stations.map(ring);
  const positions: number[] = [];
  const n = rings[0]!.length;
  for (let k = 0; k + 1 < rings.length; k++) {
    const [a, b] = [rings[k]!, rings[k + 1]!];
    const [za, zb] = [stations[k]!.z, stations[k + 1]!.z];
    for (let j = 0; j < n; j++) {
      const j2 = (j + 1) % n;
      const [ax, ay] = a[j]!;
      const [bx, by] = a[j2]!;
      // The section edge's outward normal, which decides the winding of both triangles of this quad.
      const outward: V3 = [by - ay, ax - bx, 0];
      const p: V3[] = [
        [ax, ay, za],
        [bx, by, za],
        [b[j2]![0], b[j2]![1], zb],
        [b[j]![0], b[j]![1], zb],
      ];
      tri(positions, p[0]!, p[1]!, p[2]!, outward);
      tri(positions, p[0]!, p[2]!, p[3]!, outward);
    }
  }
  // The caps: the front section faces +z, the rear -z.
  const cap = (section: P2[], z: number, outward: V3): void => {
    const flat = section.map(([x, y]): P2 => [x, y]);
    const tris = earClip(flat);
    for (let k = 0; k < tris.length; k += 3) {
      tri(positions, [section[tris[k]!]![0], section[tris[k]!]![1], z], [section[tris[k + 1]!]![0], section[tris[k + 1]!]![1], z], [section[tris[k + 2]!]![0], section[tris[k + 2]!]![1], z], outward);
    }
  };
  cap(rings[0]!, stations[0]!.z, [0, 0, 1]);
  cap(rings[rings.length - 1]!, stations[stations.length - 1]!.z, [0, 0, -1]);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  const ys = stations.map((s) => s.y0);
  const yt = stations.map((s) => s.yT);
  return coloured(g, paint, Math.min(...ys), Math.max(...yt));
}

/** A solid from a side profile (z, y) extruded across x, each point `half` m from the centre: the cheap far shapes. */
export function profile(points: P2[], half: number | number[], colour: string): BufferGeometry {
  const n = points.length;
  const width = (i: number): number => (Array.isArray(half) ? half[i]! : half);
  const left = points.map(([z, y], i): V3 => [-width(i), y, z]);
  const right = points.map(([z, y], i): V3 => [width(i), y, z]);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area >= 0;
  const position: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [az, ay] = points[i]!;
    const [bz, by] = points[j]!;
    const outward: V3 = ccw ? [0, -(bz - az), by - ay] : [0, bz - az, -(by - ay)];
    tri(position, left[i]!, left[j]!, right[j]!, outward);
    tri(position, left[i]!, right[j]!, right[i]!, outward);
  }
  const tris = earClip(points);
  for (let k = 0; k < tris.length; k += 3) {
    tri(position, left[tris[k]!]!, left[tris[k + 1]!]!, left[tris[k + 2]!]!, [-1, 0, 0]);
    tri(position, right[tris[k]!]!, right[tris[k + 1]!]!, right[tris[k + 2]!]!, [1, 0, 0]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.computeVertexNormals();
  return coloured(g, colour, 0, 1);
}

/** One convex solid from its triangles (flat-shaded, wound outwards), painted one colour. */
export function solid(points: V3[], faces: number[][], colour: string): BufferGeometry {
  const centre = points.reduce((a, p) => [a[0] + p[0] / points.length, a[1] + p[1] / points.length, a[2] + p[2] / points.length] as V3, [0, 0, 0] as V3);
  const position: number[] = [];
  for (const face of faces) {
    for (let k = 1; k + 1 < face.length; k++) {
      const [a, b, c] = [points[face[0]!]!, points[face[k]!]!, points[face[k + 1]!]!];
      const mid: V3 = [(a[0] + b[0] + c[0]) / 3 - centre[0], (a[1] + b[1] + c[1]) / 3 - centre[1], (a[2] + b[2] + c[2]) / 3 - centre[2]];
      tri(position, a, b, c, mid);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(position, 3));
  g.computeVertexNormals();
  return coloured(g, colour, 0, 1);
}

/** An axis-aligned box: width across x, from y0 to y1, length along z, at (x, z). */
export const box = (w: number, y0: number, y1: number, l: number, colour: string, x = 0, z = 0): BufferGeometry =>
  solid(
    [
      [x - w / 2, y0, z - l / 2],
      [x + w / 2, y0, z - l / 2],
      [x + w / 2, y0, z + l / 2],
      [x - w / 2, y0, z + l / 2],
      [x - w / 2, y1, z - l / 2],
      [x + w / 2, y1, z - l / 2],
      [x + w / 2, y1, z + l / 2],
      [x - w / 2, y1, z + l / 2],
    ],
    [
      [0, 1, 2, 3],
      [4, 5, 6, 7],
      [0, 1, 5, 4],
      [1, 2, 6, 5],
      [2, 3, 7, 6],
      [3, 0, 4, 7],
    ],
    colour,
  );

/** A cylinder across x (a wheel or a liner) at (x, z), its centre `centreY` above the ground. */
export function cylinder(x: number, z: number, radius: number, width: number, segs: number, colour: string, centreY = radius): BufferGeometry {
  const g = new CylinderGeometry(radius, radius, width, segs, 1).rotateZ(Math.PI / 2).translate(x, centreY, z).toNonIndexed();
  g.deleteAttribute('uv');
  return coloured(g, colour, 0, 1);
}

/** The centre height at which a `segs`-sided cylinder's lowest vertex is on the ground: a wheel sits *on* the road. */
const grounded = (radius: number, segs: number): number => {
  const step = (2 * Math.PI) / segs;
  let low = 0;
  for (let i = 0; i < segs; i++) low = Math.min(low, Math.sin(i * step));
  return -radius * low;
};

/**
 * A wheel at (x, z): a dark tyre with a lighter hub in its faces. The hub is centred on the tyre's own radius (passed
 * explicitly: the old default put the hub's centre at half the tyre's radius, on the road) and the whole wheel is lifted
 * so the flat of its polygon touches y = 0, not its centre.
 */
export function wheel(x: number, z: number, radius: number, width: number, segs = 10): BufferGeometry {
  const centreY = grounded(radius, segs);
  return merge([cylinder(x, z, radius, width, segs, RUBBER, centreY), cylinder(x, z, radius * 0.52, width * 1.04, segs, HUB, centreY)]);
}

/** A far wheel: one dark cylinder, no hub (it is a few pixels wide past the far line). */
export function farWheel(x: number, z: number, radius: number, width: number, segs = 4): BufferGeometry {
  return cylinder(x, z, radius, width, segs, RUBBER, grounded(radius, segs));
}

/** A dark arch liner behind a wheel, so the arch reads as a hole with the wheel in it: at least as wide as the tyre. */
export function liner(x: number, z: number, radius: number, width: number): BufferGeometry {
  const r = radius * 1.02;
  return cylinder(x, z, r, width, 6, '#0a0b0c', grounded(r, 6));
}

/** Merge parts into one geometry, and mark its paintable vertices (pure white takes the instance's paint). */
export function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
  merged.computeBoundingBox();
  for (const p of parts) p.dispose();
  return merged;
}

/** The stations of a body with its wheel arches cut into the floor: `segs` samples over each arch, front to back. */
export function withArches(stations: Station[], arches: { z: number; r: number; y0: number }[], segs = 6): Station[] {
  const all: Station[] = [...stations];
  const at = (z: number): Station => {
    // The body's own section at this z, interpolated from the nearest stations either side.
    const sorted = [...stations].sort((a, b) => a.z - b.z);
    let lo = sorted[0]!;
    let hi = sorted[sorted.length - 1]!;
    for (let i = 0; i + 1 < sorted.length; i++) if (sorted[i]!.z <= z && z <= sorted[i + 1]!.z) [lo, hi] = [sorted[i]!, sorted[i + 1]!];
    const k = hi.z === lo.z ? 0 : (z - lo.z) / (hi.z - lo.z);
    const mix = (a: number, b: number): number => a + (b - a) * k;
    return { z, y0: lo.y0, yT: mix(lo.yT, hi.yT), half: mix(lo.half, hi.half), yW: mix(lo.yW, hi.yW), roof: lo.roof ?? hi.roof, sill: lo.sill ?? hi.sill };
  };
  for (const arch of arches) {
    for (let s = 0; s <= segs; s++) {
      const a = (Math.PI * s) / segs;
      const z = arch.z + Math.cos(a) * arch.r;
      // A sample that lands on a body station is that station: two sections at one z would make zero-area quads.
      if (all.some((q) => Math.abs(q.z - z) < 1e-3)) continue;
      const station = at(z);
      station.y0 = arch.y0 + Math.sin(a) * arch.r;
      all.push(station);
    }
  }
  return all.sort((a, b) => b.z - a.z);
}
