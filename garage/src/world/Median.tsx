// The planted median (spec 2026-12-14 §5, "The road"; M3 PE1 gives it its shrubs, its bougainvillea and its trees). The bake
// finds the strip between the carriageways and writes its pieces into area.json (MEDIAN numbers each: x, z, yaw, kind,
// width, length; tools/world/median.ts), and this draws them as instanced low-poly meshes — kerb blocks, shrubs of
// overlapping lobes, bougainvillea as a green shrub under magenta flower lobes, and palms and ashokas — so the whole median is
// no shader program of its own: the material is the traffic's own instanced MeshLambertMaterial with per-instance colour.
//
// The pieces are bucketed by 512 m block of the grid, as the lamp posts are (components/StreetLights.tsx), each bucket its own
// instanced mesh with the bounding sphere of its own pieces, and frustum culling kept on: a median a kilometre behind the car
// is not tens of thousands of triangles of frustum work.
//
// The foliage is not boxes and not green rocks (RD1 fix 9, PE1): every cluster is three overlapping icosahedral lobes whose
// vertices are shaded from a dark base to a light top (medianLook.ts's FOLIAGE, medianShapes.ts's shrubGeometry), so a bed of
// them reads as bushes with a broken, uneven top. Three greens carry the bed, and about one cluster in nine is a
// bougainvillea: the same green mass, with four magenta-pink flower lobes on its top and out over one side.

import { Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Sphere, Vector3, type BufferGeometry } from 'three';
import { useLayoutEffect, useMemo } from 'react';
import { useCutoff } from './Cutoffs';
import { MEDIAN, medianAt, TILE } from './format';
import { awayAt, boundsAt, boundsOf, frameView, haze, type Bounds } from './haze';
import { patchInstancedLambert } from './instancedLambert';
import { BOUGAINVILLEA, FOLIAGE, colourOf, flowerColour, hash, kerbPaint, treeColours } from './medianLook';
import { ashokaGeometry, flowerGeometry, kerbGeometry, palmGeometry, shrubGeometry } from './medianShapes';

/** A block of the grid the pieces are bucketed by: two tiles a side, as the lamps' posts are (a draw call a block). */
const BLOCK = TILE * 2;
const blockOf = (x: number, z: number): string => `${Math.floor(x / BLOCK)}_${Math.floor(z / BLOCK)}`;
/**
 * What a piece is drawn as: a kerb block, the bed's foliage, a bougainvillea's flower lobes, or a tree. A bougainvillea is the
 * bed's own green shrub with its flowers over it (two instances, the green one in the foliage bucket beside the clusters), so
 * its green mass costs no draw and no geometry of its own.
 */
type Drawn = 'kerb' | 'foliage' | 'flower' | 'palm' | 'ashoka';
/** Which kinds are which drawn part (the bake's kinds, in MEDIAN_KINDS order: kerb, cluster, shrub, bougainvillea, palm, ashoka). */
const DRAWN: readonly Drawn[] = ['kerb', 'foliage', 'foliage', 'foliage', 'palm', 'ashoka'];
/** A kerb block's painted height (m): the block is a box a metre long, the paint over its two sides and its top. */
const KERB_HEIGHT = 0.18;
/** A tree's own height (m) as its geometry is built: the instance's scale is the baked height over this. */
const TREE_BUILT = { palm: 4.9, ashoka: 4.4 } as const;
/** How far a shrub's base is sunk into the bed (m): its lobes' own rim would otherwise be a flat line on the bed, and the
 *  bed's own top is not quite level. Within the ±2 cm a base is held to (PE1fix 4). */
export const SHRUB_SINK = 0.015;

/**
 * How a shrub's own lobes sit on the bed (PE1fix 4). The geometry is built one unit tall with its base on y = 0
 * (medianShapes.ts's shrubGeometry), so an instance's vertical scale is the shrub's height in metres and its origin is the
 * ground. The review found every base 21-68 cm over the bed: the origin was placed at half the height, which is where a
 * geometry centred on itself would go — this one is not. The flowers ride on the same instance (they are in the same unit
 * space, above the crown), so they take the same place, with no extra lift of their own.
 */
export function shrubPlacement(piece: { x: number; z: number; kind: number; width: number; length: number }, index: number, flowers = false): { width: number; height: number; length: number; y: number } {
  const seed = piece.x * 0.37 + piece.z * 0.61 + index * 0.017;
  const tall = piece.kind === 2 ? FOLIAGE.shrub : 1;
  const height = (FOLIAGE.height[0] + (FOLIAGE.height[1] - FOLIAGE.height[0]) * hash(seed * 5.9)) * tall;
  const squash = 0.9 + 0.2 * hash(seed * 7.3);
  return { width: piece.width * (flowers ? 1.04 : 1), height: height * squash, length: piece.length * (flowers ? 1.04 : 1), y: -SHRUB_SINK };
}

/** The planted median of the area's pieces (`area.json`'s `median`, MEDIAN numbers each), or nothing if it has none. */
export function Median({ pieces }: { pieces: number[] }) {
  const count = Math.floor(pieces.length / MEDIAN);
  const parts = useMemo(() => {
    // The traffic's own material settings, so the median links no program of its own: instanced, vertex-coloured (its
    // geometries carry a white `color` attribute, which the per-instance colour then multiplies).
    const material = patchInstancedLambert(new MeshLambertMaterial({ vertexColors: true }));
    const white = (geometry: BufferGeometry): BufferGeometry => {
      const count = geometry.attributes.position.count;
      geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
      return geometry;
    };
    const geometry: Record<Drawn, BufferGeometry> = {
      kerb: white(kerbGeometry()),
      foliage: shrubGeometry(),
      flower: flowerGeometry(),
      palm: palmGeometry(),
      ashoka: ashokaGeometry(),
    };
    // The pieces, by block and by what they are drawn as. A bougainvillea is two buckets: its green mass and its flowers.
    const buckets = new Map<string, { drawn: Drawn; indices: number[]; flowers: boolean }>();
    const add = (key: string, drawn: Drawn, index: number, flowers = false) => {
      const bucket = buckets.get(key) ?? { drawn, indices: [], flowers };
      bucket.indices.push(index);
      buckets.set(key, bucket);
    };
    for (let i = 0; i < count; i++) {
      const piece = medianAt({ median: pieces }, i);
      const drawn = DRAWN[piece.kind] ?? 'foliage';
      const block = blockOf(piece.x, piece.z);
      add(`${block}:${drawn}`, drawn, i);
      // A bougainvillea's flowers ride on its green mass: the same instance's place and size, drawn a second time.
      if (piece.kind === 3) add(`${block}:flower`, 'flower', i, true);
    }
    const meshes = [...buckets].map(([key, { drawn, indices, flowers }]) => {
      const mesh = new InstancedMesh(geometry[drawn], material, indices.length);
      mesh.name = `median-${key.replace(':', '-')}`;
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(indices.length * 3), 3);
      // The bucket's own bounds, so the renderer culls it (RD1 fix 4): a block is seen or not, not every cluster in it.
      let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const index of indices) {
        const piece = medianAt({ median: pieces }, index);
        minX = Math.min(minX, piece.x - piece.length);
        maxX = Math.max(maxX, piece.x + piece.length);
        minZ = Math.min(minZ, piece.z - piece.length);
        maxZ = Math.max(maxZ, piece.z + piece.length);
      }
      // The tallest a bucket's pieces stand: a tree's own height, or a shrub's.
      const top = drawn === 'palm' || drawn === 'ashoka' ? FOLIAGE.tree[1] : FOLIAGE.height[1] * FOLIAGE.shrub;
      const centre = new Vector3((minX + maxX) / 2, top / 2, (minZ + maxZ) / 2);
      mesh.boundingSphere = new Sphere(centre, Math.max(4, Math.hypot(maxX - minX, top, maxZ - minZ) / 2 + 2));
      const matrix = new Matrix4();
      const scale = new Vector3();
      indices.forEach((index, n) => {
        const piece = medianAt({ median: pieces }, index);
        if (drawn === 'kerb') {
          // Alternating blocks along the strip: a metre each, black and dusty yellow, read from the bake's own station, so
          // both edges of a station are the same colour and a dropped block cannot flip the ones after it (medianLook.ts).
          const colour = kerbPaint(piece.station);
          scale.set(piece.width, KERB_HEIGHT, piece.length);
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, KERB_HEIGHT / 2, piece.z);
          mesh.instanceColor!.setXYZ(n, new Color(colour).r, new Color(colour).g, new Color(colour).b);
        } else if (drawn === 'palm' || drawn === 'ashoka') {
          // A tree: its own height (4.6-7.4 m) over the height its geometry is built at, a slight width jitter, and its
          // own bark and crown, which the geometry carries: the instance's colour is only a light or dark shade of them.
          const tree = treeColours(piece, index);
          const size = tree.height / TREE_BUILT[drawn];
          scale.set(size * (0.9 + 0.2 * hash(piece.x * 1.7 + piece.z * 2.3)), size, size * (0.9 + 0.2 * hash(piece.x * 2.9 + piece.z * 1.3)));
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, 0.04, piece.z);
          const shade = 0.88 + 0.24 * hash(piece.x * 3.3 + piece.z * 4.1);
          mesh.instanceColor!.setXYZ(n, shade, shade, shade);
        } else {
          // A shrub: three overlapping lobes, its own height and squash, its base on the bed (shrubPlacement). A shrub piece
          // (kind 2) is a size up; a bougainvillea (kind 3) is the same mass in the bougainvillea's own greens, with its
          // five flower lobes over it.
          const place = shrubPlacement(piece, index, flowers);
          scale.set(place.width, place.height, place.length);
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, place.y, piece.z);
          const colour = flowers ? flowerColour(piece, index) : colourOf(piece, index);
          mesh.instanceColor!.setXYZ(n, colour.r, colour.g, colour.b);
        }
        mesh.setMatrixAt(n, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      return { mesh, bounds: boundsOf(mesh), hidden: false };
    });
    return { material, geometries: [...new Set(Object.values(geometry))], pieces: meshes };
  }, [pieces, count]);

  // The bed's own distance cutoff, as the tiles', the stone's and the lamps' (haze.ts): past the preset's detail range — 450 m
  // at night, the fog's 80% by day — a shrub is a pixel and a kerb block is less, and the night's 3.5 km view would otherwise
  // draw every median in the city. The band's hysteresis is per block, so a camera rocking at the range cannot pop.
  useCutoff((camera) => {
    const view = frameView(camera);
    for (const piece of parts.pieces) {
      const away = awayAt(boundsAt(piece.bounds, haze, view), piece.hidden);
      piece.hidden = away;
      piece.mesh.visible = !away;
    }
  });

  useLayoutEffect(
    () => () => {
      for (const { mesh } of parts.pieces) mesh.dispose();
      for (const geometry of parts.geometries) geometry.dispose();
      parts.material.dispose();
    },
    [parts],
  );

  if (!count) return null;
  return (
    <group name="median">
      {parts.pieces.map(({ mesh }, index) => (
        <primitive key={index} object={mesh} />
      ))}
    </group>
  );
}
