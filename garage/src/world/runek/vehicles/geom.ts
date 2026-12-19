// The geometry kit the procedural vehicles are built with (S3, runek contribution). It is a pure kit: the same arguments
// give the same vertices on every machine, it reads no app state, and its only randomness is `rng(seed)` passed in by a
// design. Every part carries vertex colours and two unsigned-byte-ish float flags the traffic's body shader reads:
// `unpaint` (1 where the instance's paint must NOT tint the vertex) and `glass` (1 where the glass term applies).
//
// Shapes are flat-shaded lofts and lathes: a body is a list of longitudinal stations, each a mirrored cross-section with
// an inset sill, a flank, a waist, a rounded shoulder and (for a cabin or a bus) a narrower roof; wheels are lathed from
// a sidewall-bulge profile. Nothing here is copied from a real vehicle: the designs built on it (taxi.ts, bus.ts, car.ts)
// are our own, and the technique — surface-laid detail, a lathed tyre and rim, mullions per window bay — is the one
// described in motion's MIT/Apache-2.0 mesh kits (`packages/scene/src/kits/sedan.ts`,
// `packages/mesh-gen/src/architectural.ts`), reimplemented here for our own lofts and budget.
import { BufferAttribute, BufferGeometry, Color, CylinderGeometry } from 'three';

export type V3 = [number, number, number];
/** A side-profile point: (z, y), z forward. */
export type P2 = [number, number];

/** What a part is, for the shader and the instance paint: paint takes the instance colour, glass gets the reflection
 *  term, solid is baked (plates, lamps, trim, tyres). */
export type Role = 'paint' | 'glass' | 'solid';

/** Append a triangle, wound so its own normal agrees with `outward`. */
export function tri(out: number[], a: V3, b: V3, c: V3, outward: V3): void {
  const n: V3 = [
    (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
    (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
  ];
  // A triangle with no area (two vertices on top of each other: an arch sample landing on a station, a lathe's pole)
  // draws nothing and shades as a seam. It is dropped here, so every geometry the kit builds is free of them.
  if (Math.hypot(n[0], n[1], n[2]) < 1e-12) return;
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

/** A station colour: one colour, or a low-to-high grading over a height span. */
export type Paint = string | { low: string; high: string; from: number; to: number };

/**
 * A longitudinal station of a body: where it is (z), its bottom and top edges (y0, yT), its waist half-width and the
 * height of its widest point (yW). `roof` narrows the top to that fraction of the waist (10-15% for a cabin or a bus's
 * roof); `shoulder` is how many segments round the waist-to-roof chamfer (1 is a single bevel, 3 catches light); `sill` is
 * the floor's inset as a fraction of the half-width.
 */
export type Station = { z: number; y0: number; yT: number; half: number; yW: number; roof?: number; sill?: number; shoulder?: number };

/** A station's closed cross-section, mirrored: floor centre, sill, flank, waist, a rounded shoulder, [roof], top. */
function ring(s: Station): P2[] {
  const { half } = s;
  const sill = (s.sill ?? 0.62) * half;
  const right: P2[] = [
    [0, s.y0],
    [sill, s.y0],
    [half * 0.985, s.y0 + (s.yW - s.y0) * 0.22],
    [half, s.y0 + (s.yW - s.y0) * 0.45],
    [half, s.yW],
  ];
  const top = s.roof !== undefined ? s.yT - 0.035 : s.yT;
  const xTop = half * (s.roof ?? 0.96);
  // A rounded shoulder: a quarter ellipse from the waist to the roof's edge (or to the body's top when there is no roof).
  const steps = Math.max(1, s.shoulder ?? 2);
  for (let k = 1; k <= steps; k++) {
    const a = (Math.PI / 2) * (k / steps);
    right.push([half - (half - xTop) * Math.sin(a), s.yW + (top - s.yW) * (1 - Math.cos(a))]);
  }
  if (s.roof !== undefined) right.push([xTop, s.yT]);
  right.push([0, s.yT]);
  const out: P2[] = [];
  for (const p of right) out.push(p);
  for (let i = right.length - 2; i >= 1; i--) out.push([-right[i]![0], right[i]![1]]);
  return out;
}

/** The vertex-colour and role attributes for a list of positions, from a station's paint. */
function coloured(g: BufferGeometry, paint: Paint, yFrom: number, yTo: number, role?: Role): BufferGeometry {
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
  // `unpaint`: 1 where the instance's colour must not be applied. A painted part is 0; a glass or solid part is baked. With
  // no role the old rule stands (pure white takes the paint), so the far models need no changes.
  const flags = new Float32Array(count);
  const glass = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const white = colours[i * 3]! > 0.999 && colours[i * 3 + 1]! > 0.999 && colours[i * 3 + 2]! > 0.999;
    flags[i] = role === 'paint' ? 0 : role === 'solid' || role === 'glass' ? 1 : white ? 0 : 1;
    glass[i] = role === 'glass' ? 1 : 0;
  }
  g.setAttribute('unpaint', new BufferAttribute(flags, 1));
  g.setAttribute('glass', new BufferAttribute(glass, 1));
  return g;
}

/**
 * Mark every vertex of `g` as glass (it takes the reflection term and never the instance paint). Used by a design that
 * builds a glazed patch from a plain primitive rather than through `loft`.
 */
export function asGlass(g: BufferGeometry): BufferGeometry {
  const count = g.getAttribute('position').count;
  g.setAttribute('glass', new BufferAttribute(new Float32Array(count).fill(1), 1));
  g.setAttribute('unpaint', new BufferAttribute(new Float32Array(count).fill(1), 1));
  return g;
}

/**
 * A body from its stations, front to back: each pair of neighbouring sections is joined by a quad an edge, and the two
 * ends are capped. The stations may differ in width and height along the length, which is where the shape across the width
 * comes from: the roof is narrower than the waist, the sills are inset, and the arches lift the bottom edge.
 */
export function loft(stations: Station[], paint: Paint, role?: Role): BufferGeometry {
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
    const tris = earClip(section);
    for (let k = 0; k < tris.length; k += 3) {
      tri(
        positions,
        [section[tris[k]!]![0], section[tris[k]!]![1], z],
        [section[tris[k + 1]!]![0], section[tris[k + 1]!]![1], z],
        [section[tris[k + 2]!]![0], section[tris[k + 2]!]![1], z],
        outward,
      );
    }
  };
  cap(rings[0]!, stations[0]!.z, [0, 0, 1]);
  cap(rings[rings.length - 1]!, stations[stations.length - 1]!.z, [0, 0, -1]);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.computeVertexNormals();
  const ys = stations.map((s) => s.y0);
  const yt = stations.map((s) => s.yT);
  return coloured(g, paint, Math.min(...ys), Math.max(...yt), role);
}

/** A solid from a side profile (z, y) extruded across x, each point `half` m from the centre: the cheap far shapes. */
export function profile(points: P2[], half: number | number[], colour: string, role?: Role): BufferGeometry {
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
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.computeVertexNormals();
  return coloured(g, colour, 0, 1, role);
}

/** A thin slab at x: a (z, y) polygon extruded `thickness` across x, at the height span `span` for a grading. */
export function slab(x: number, points: P2[], thickness: number, paint: Paint, role: Role, span?: [number, number]): BufferGeometry {
  const h = thickness / 2;
  const n = points.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area >= 0;
  const [left, right] = [points.map(([z, y]): V3 => [x - h, y, z]), points.map(([z, y]): V3 => [x + h, y, z])];
  const position: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [az, ay] = points[i]!;
    const [bz, by] = points[j]!;
    const outward: V3 = ccw ? [0, -(bz - az), by - ay] : [0, bz - az, -(by - ay)];
    tri(position, left[i]!, left[j]!, right[j]!, outward);
    tri(position, left[i]!, right[j]!, right[i]!, outward);
  }
  for (const k of earClip(points).reduce<number[][]>((rows, _, i, all) => (i % 3 === 0 ? [...rows, all.slice(i, i + 3)] : rows), [])) {
    tri(position, left[k[0]!]!, left[k[1]!]!, left[k[2]!]!, [-1, 0, 0]);
    tri(position, right[k[0]!]!, right[k[1]!]!, right[k[2]!]!, [1, 0, 0]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.computeVertexNormals();
  const ys = points.map((p) => p[1]);
  return coloured(g, paint, span?.[0] ?? Math.min(...ys), span?.[1] ?? Math.max(...ys), role);
}

/** One convex solid from its triangles (flat-shaded, wound outwards), painted one colour. */
export function solid(points: V3[], faces: number[][], colour: string, role?: Role): BufferGeometry {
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
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.computeVertexNormals();
  return coloured(g, colour, 0, 1, role);
}

const BOX_FACES = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
];

/** An axis-aligned box: width across x, from y0 to y1, length along z, at (x, z). */
export const box = (w: number, y0: number, y1: number, l: number, colour: string, x = 0, z = 0, role?: Role): BufferGeometry =>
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
    BOX_FACES,
    colour,
    role,
  );

/**
 * A box with its vertical edges chamfered, which is what makes a bumper, a lamp housing or a roof sign catch a highlight
 * on its corner rather than end in a razor edge. `chamfer` is how much is cut off each corner in plan.
 */
export function bevelBox(w: number, y0: number, y1: number, l: number, chamfer: number, colour: string, x = 0, z = 0, role?: Role): BufferGeometry {
  const [hw, hl, c] = [w / 2, l / 2, Math.min(chamfer, w / 3, l / 3)];
  if (c < 1e-4) return box(w, y0, y1, l, colour, x, z, role);
  const plan: P2[] = [
    [-hw + c, -hl],
    [hw - c, -hl],
    [hw, -hl + c],
    [hw, hl - c],
    [hw - c, hl],
    [-hw + c, hl],
    [-hw, hl - c],
    [-hw, -hl + c],
  ];
  const points: V3[] = [...plan.map(([px, pz]): V3 => [x + px, y0, z + pz]), ...plan.map(([px, pz]): V3 => [x + px, y1, z + pz])];
  const n = plan.length;
  const faces: number[][] = [[...Array.from({ length: n }, (_, i) => i)], [...Array.from({ length: n }, (_, i) => n + i)]];
  for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, n + ((i + 1) % n), n + i]);
  return solid(points, faces, colour, role);
}

/** A cylinder across x (a wheel or a liner) at (x, z), its centre `centreY` above the ground. */
export function cylinder(x: number, z: number, radius: number, width: number, segs: number, colour: string, centreY = radius, role?: Role): BufferGeometry {
  const g = new CylinderGeometry(radius, radius, width, segs, 1).rotateZ(Math.PI / 2).translate(x, centreY, z).toNonIndexed();
  g.deleteAttribute('uv');
  return coloured(g, colour, 0, 1, role);
}

/**
 * A surface of revolution about the x axis from a side profile of (x, r) pairs, `segs` around. A profile point at r = 0
 * is a pole, so the ring there collapses to one vertex and the quad beside it becomes a triangle (no degenerate faces).
 * This is the lathe the tyres, rims, hub caps and brake discs are turned on.
 */
export function latheX(profilePoints: P2[], segs: number, colour: string, role?: Role): BufferGeometry {
  const position: number[] = [];
  const step = (2 * Math.PI) / segs;
  const at = (i: number, k: number): V3 => {
    const [px, pr] = profilePoints[i]!;
    const a = k * step;
    return [px, Math.cos(a) * pr, Math.sin(a) * pr];
  };
  for (let i = 0; i + 1 < profilePoints.length; i++) {
    const [x0, r0] = profilePoints[i]!;
    const [x1, r1] = profilePoints[i + 1]!;
    // The profile runs from the -x face over the top to the +x face (clockwise, with r up and x right): its outward normal
    // is the tangent turned a quarter, (-dr, dx) in (axial, radial), then turned about x by the ring's angle. (S3 had the
    // sign the other way, so every lathe faced inward and the wheels drew as their own back faces.)
    const [dx, dr] = [x1 - x0, r1 - r0];
    for (let k = 0; k < segs; k++) {
      const a = (k + 0.5) * step;
      const [cos, sin] = [Math.cos(a), Math.sin(a)];
      // Outward: (radial * dr, axial * dx) turned back into y/z by the ring angle.
      const outward: V3 = [-dr, dx * cos, dx * sin];
      const p00 = at(i, k);
      const p01 = at(i, (k + 1) % segs);
      const p11 = at(i + 1, (k + 1) % segs);
      const p10 = at(i + 1, k);
      if (r0 > 1e-6 && r1 > 1e-6) {
        tri(position, p00, p01, p11, outward);
        tri(position, p00, p11, p10, outward);
      } else if (r1 <= 1e-6) tri(position, p00, p01, p10, outward);
      else tri(position, p00, p10, p11, outward);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.computeVertexNormals();
  return coloured(g, colour, 0, 1, role);
}

/** Merge parts into one geometry (all of them carry the same attributes, so the merge keeps them). */
export function merge(parts: BufferGeometry[]): BufferGeometry {
  const list = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const merged = new BufferGeometry();
  for (const name of ['position', 'normal', 'color', 'unpaint', 'glass']) {
    const arrays: Float32Array[] = [];
    let total = 0;
    for (const p of list) {
      const a = p.getAttribute(name);
      if (!a) throw new Error(`merge: a part has no ${name}`);
      arrays.push(a.array as Float32Array);
      total += a.count * a.itemSize;
    }
    const out = new Float32Array(total);
    let at = 0;
    for (const a of arrays) {
      out.set(a, at);
      at += a.length;
    }
    merged.setAttribute(name, new BufferAttribute(out, list[0]!.getAttribute(name).itemSize));
  }
  // `mergeGeometries` would be the obvious tool, but it wants identical attribute sets and a non-indexed copy of every
  // part anyway; this keeps the merge to one allocation an attribute.
  for (const p of parts) p.dispose();
  merged.computeBoundingBox();
  return merged;
}

/** A ribbon of quads along a polyline of (x, y, z) centres, `width` across its length: a door shut line, a seal. */
export function ribbon(points: V3[], width: number, normal: V3, colour: string, role?: Role): BufferGeometry {
  const position: number[] = [];
  const [nx, ny, nz] = normal;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    // The width runs along the surface, across the ribbon's own direction and the normal.
    const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(dx, dy, dz) || 1;
    const cross: V3 = [(dy * nz - dz * ny) / len, (dz * nx - dx * nz) / len, (dx * ny - dy * nx) / len];
    const h = width / 2;
    const p = (q: V3, k: number): V3 => [q[0] + cross[0] * h * k + nx * 0.002, q[1] + cross[1] * h * k + ny * 0.002, q[2] + cross[2] * h * k + nz * 0.002];
    tri(position, p(a, 1), p(b, 1), p(b, -1), normal);
    tri(position, p(a, 1), p(b, -1), p(a, -1), normal);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.computeVertexNormals();
  return coloured(g, colour, 0, 1, role);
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
    return { z, y0: lo.y0, yT: mix(lo.yT, hi.yT), half: mix(lo.half, hi.half), yW: mix(lo.yW, hi.yW), roof: lo.roof ?? hi.roof, sill: lo.sill ?? hi.sill, shoulder: lo.shoulder ?? hi.shoulder };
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

/**
 * The stations of a body with a wheel arch cut into the floor for each wheel: a circle round the wheel's centre (`z`, `cy`)
 * at `r` (the tyre's radius plus a clearance), its upper half sampled `segs` times, with the arch's two walls dropping to
 * the sill `y0` either side. An arch is a step in the floor line, not a hole punched in a flank, so it holds for every
 * body the loft builds (a hatchback's, a bus's, the taxi's).
 */
export function archStations(stations: Station[], arches: { z: number; cy: number; r: number }[], segs = 10): Station[] {
  const sorted = [...stations].sort((a, b) => a.z - b.z);
  const at = (z: number): Station => {
    // The body's own section at this z, interpolated from the nearest stations either side.
    let lo = sorted[0]!;
    let hi = sorted[sorted.length - 1]!;
    for (let i = 0; i + 1 < sorted.length; i++) if (sorted[i]!.z <= z && z <= sorted[i + 1]!.z) [lo, hi] = [sorted[i]!, sorted[i + 1]!];
    const k = hi.z === lo.z ? 0 : (z - lo.z) / (hi.z - lo.z);
    const mix = (a: number, b: number): number => a + (b - a) * k;
    return { z, y0: lo.y0, yT: mix(lo.yT, hi.yT), half: mix(lo.half, hi.half), yW: mix(lo.yW, hi.yW), roof: lo.roof ?? hi.roof, sill: lo.sill ?? hi.sill, shoulder: lo.shoulder ?? hi.shoulder };
  };
  const all: Station[] = [...stations];
  const free = (z: number): boolean => !all.some((q) => Math.abs(q.z - z) < 1e-3);
  for (const arch of arches) {
    // The walls: a station just outside the arch at the sill and one just inside at the arch's springing.
    for (const side of [1, -1]) {
      const wall = arch.z + side * arch.r;
      const outer = wall + side * 0.004;
      if (free(outer)) all.push(at(outer));
      const springing = arch.z + side * (arch.r - 0.004);
      if (free(springing)) {
        const station = at(springing);
        station.y0 = Math.max(station.y0, arch.cy + 0.02);
        all.push(station);
      }
    }
    for (let k = 1; k < segs; k++) {
      const a = (Math.PI * k) / segs;
      const z = arch.z + Math.cos(a) * (arch.r - 0.004);
      if (!free(z)) continue;
      const station = at(z);
      station.y0 = Math.max(station.y0, arch.cy + Math.sin(a) * arch.r);
      all.push(station);
    }
  }
  return all.sort((a, b) => b.z - a.z);
}

/**
 * The wheel well behind a wheel (S3b): the upper half of a tube round the axle with the inside of its wall facing the tyre,
 * and a back wall at the body's side of it, all in a dark colour. It closes the arch, so a wheel sits in a dark pocket (the
 * floor above it is a surface facing down, which the camera never sees from the side), and it stays inside the body: no
 * disc proud of the flank, which is what the old six-sided liner was.
 */
export function wheelWell(x0: number, x1: number, z: number, cy: number, radius: number, colour: string, segs = 14): BufferGeometry {
  const position: number[] = [];
  const [lo, hi] = [Math.min(x0, x1), Math.max(x0, x1)];
  const open = Math.sign(x1 - x0) || 1;
  const pt = (x: number, a: number): V3 => [x, cy + Math.sin(a) * radius, z + Math.cos(a) * radius];
  for (let k = 0; k < segs; k++) {
    const [a0, a1] = [(Math.PI * k) / segs, (Math.PI * (k + 1)) / segs];
    const mid = (a0 + a1) / 2;
    // Facing the axle: from the wall toward the centre.
    const inward: V3 = [0, -Math.sin(mid), -Math.cos(mid)];
    tri(position, pt(lo, a0), pt(hi, a0), pt(hi, a1), inward);
    tri(position, pt(lo, a0), pt(hi, a1), pt(lo, a1), inward);
    // The back wall at x0: a fan from the axle to the arc, facing the open side.
    tri(position, [x0, cy, z], pt(x0, a0), pt(x0, a1), [open, 0, 0]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.computeVertexNormals();
  return coloured(g, colour, 0, 1, 'solid');
}
