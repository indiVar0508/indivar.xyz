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

import { BoxGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Sphere, Vector3, type BufferGeometry } from 'three';
import { useLayoutEffect, useMemo } from 'react';
import { MEDIAN, medianAt, TILE } from './format';
import { BOUGAINVILLEA, FOLIAGE, KERB_PAINT, colourOf, flowerColour, hash, treeColours } from './medianLook';
import { ashokaGeometry, flowerGeometry, palmGeometry, shrubGeometry } from './medianShapes';

/** A block of the grid the pieces are bucketed by: two tiles a side, as the lamps' posts are (a draw call a block). */
const BLOCK = TILE * 2;
const blockOf = (x: number, z: number): string => `${Math.floor(x / BLOCK)}_${Math.floor(z / BLOCK)}`;
/** What a piece is drawn as: a kerb block, the bed's foliage, a bougainvillea's green mass and its flowers, or a tree. */
type Drawn = 'kerb' | 'foliage' | 'bough' | 'flower' | 'palm' | 'ashoka';
/** Which kinds are which drawn part (the bake's kinds, in MEDIAN_KINDS order: kerb, cluster, shrub, bougainvillea, palm, ashoka). */
const DRAWN: readonly Drawn[] = ['kerb', 'foliage', 'foliage', 'bough', 'palm', 'ashoka'];
/** A tree's own height (m) as its geometry is built: the instance's scale is the baked height over this. */
const TREE_BUILT = { palm: 4.9, ashoka: 4.4 } as const;

/** The planted median of the area's pieces (`area.json`'s `median`, MEDIAN numbers each), or nothing if it has none. */
export function Median({ pieces }: { pieces: number[] }) {
  const count = Math.floor(pieces.length / MEDIAN);
  const parts = useMemo(() => {
    // The traffic's own material settings, so the median links no program of its own: instanced, vertex-coloured (its
    // geometries carry a white `color` attribute, which the per-instance colour then multiplies).
    const material = new MeshLambertMaterial({ vertexColors: true });
    const white = (geometry: BufferGeometry): BufferGeometry => {
      const count = geometry.attributes.position.count;
      geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
      return geometry;
    };
    const box = white(new BoxGeometry(1, 1, 1));
    const geometry: Record<Drawn, BufferGeometry> = {
      kerb: box,
      foliage: shrubGeometry(),
      bough: shrubGeometry(),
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
      if (drawn === 'bough') add(`${block}:flower`, 'flower', i, true);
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
          // Alternating blocks along the strip: a metre each, black and dusty yellow. The block's own place decides,
          // so both edges of a station are the same colour.
          const colour = Math.round((piece.x + piece.z) / 1.02) % 2 === 0 ? KERB_PAINT.yellow : KERB_PAINT.black;
          scale.set(piece.width, 0.18, piece.length);
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, 0.09, piece.z);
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
          // A shrub: three overlapping lobes, its own height and squash, sunk a few centimetres into the bed so the tops are
          // uneven and no flat rim shows. A shrub piece (kind 2) is a size up; a bougainvillea (kind 3) is the same mass with
          // its flowers over it.
          const seed = piece.x * 0.37 + piece.z * 0.61 + index * 0.017;
          const tall = piece.kind === 2 ? FOLIAGE.shrub : 1;
          const height = (FOLIAGE.height[0] + (FOLIAGE.height[1] - FOLIAGE.height[0]) * hash(seed * 5.9)) * tall;
          const squash = 0.9 + 0.2 * hash(seed * 7.3);
          const lift = flowers ? height * 0.03 : 0;
          scale.set(piece.width * (flowers ? 1.04 : 1), height * squash, piece.length * (flowers ? 1.04 : 1));
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, (height * squash) / 2 - 0.06 + lift, piece.z);
          const colour = flowers ? flowerColour(piece, index) : drawn === 'bough' ? colourOf({ ...piece, kind: 3 }, index) : colourOf(piece, index);
          mesh.instanceColor!.setXYZ(n, colour.r, colour.g, colour.b);
        }
        mesh.setMatrixAt(n, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      return mesh;
    });
    return { material, geometries: Object.values(geometry), meshes };
  }, [pieces, count]);

  useLayoutEffect(
    () => () => {
      for (const mesh of parts.meshes) mesh.dispose();
      for (const geometry of parts.geometries) geometry.dispose();
      parts.material.dispose();
    },
    [parts],
  );

  if (!count) return null;
  return (
    <group>
      {parts.meshes.map((mesh, index) => (
        <primitive key={index} object={mesh} />
      ))}
    </group>
  );
}
