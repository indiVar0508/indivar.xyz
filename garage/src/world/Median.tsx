// The planted median (spec 2026-12-14 §5, "The road"): a low kerbed strip with a bed of overlapping foliage between the
// sea-side and land-side carriageways. The bake finds the strip and writes its pieces into area.json (MEDIAN numbers
// each: x, z, yaw, kind, width, length; tools/world/median.ts), and this draws them as instanced low-poly meshes — kerb
// blocks, and one squashed blob a foliage cluster — so the whole median is no shader program of its own: the material is
// the traffic's own instanced MeshLambertMaterial with per-instance colour.
//
// The pieces are bucketed by 512 m block of the grid, as the lamp posts are (components/StreetLights.tsx), each bucket its
// own instanced mesh with the bounding sphere of its own pieces, and frustum culling kept on (RD1 fix 4): a median a
// kilometre behind the car is not 38 000 triangles of frustum work.
//
// The foliage is not boxes (RD1 fix 9): every cluster is a squashed icosahedron, its height, colour and lean its own,
// from its place so it never changes between frames. Three greens carry the bed (#30452b, #455b32, #596b3b), each a little
// lighter or darker than its neighbours, and about one cluster in twelve is a muted bougainvillea magenta-pink.

import { BoxGeometry, Color, Float32BufferAttribute, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Sphere, Vector3, type BufferGeometry } from 'three';
import { useLayoutEffect, useMemo } from 'react';
import { MEDIAN, medianAt, TILE } from './format';
import { patchInstancedLambert } from './instancedLambert';
import { FOLIAGE, KERB_PAINT, colourOf, hash } from './medianLook';

/** A block of the grid the pieces are bucketed by: two tiles a side, as the lamps' posts are (a draw call a block). */
const BLOCK = TILE * 2;
const blockOf = (x: number, z: number): string => `${Math.floor(x / BLOCK)}_${Math.floor(z / BLOCK)}`;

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
    const box = white(new BoxGeometry(1, 1, 1));
    const blob = white(new IcosahedronGeometry(0.5, 0));
    // The pieces, by block and by geometry: the kerb blocks are boxes, the clusters and shrubs blobs.
    const buckets = new Map<string, number[]>();
    for (let i = 0; i < count; i++) {
      const piece = medianAt({ median: pieces }, i);
      const key = `${blockOf(piece.x, piece.z)}:${piece.kind === 0 ? 'kerb' : 'blob'}`;
      const bucket = buckets.get(key);
      if (bucket) bucket.push(i);
      else buckets.set(key, [i]);
    }
    const meshes = [...buckets].map(([key, indices]) => {
      const kerb = key.endsWith(':kerb');
      const mesh = new InstancedMesh(kerb ? box : blob, material, indices.length);
      mesh.name = `median-${key.replace(':', '-')}`;
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(indices.length * 3), 3);
      // The bucket's own bounds, so the renderer culls it (RD1 fix 4): a block is seen or not, not every cluster in it.
      let [minX, minZ, maxX, maxZ, top] = [Infinity, Infinity, -Infinity, -Infinity, 0];
      for (const index of indices) {
        const piece = medianAt({ median: pieces }, index);
        minX = Math.min(minX, piece.x - piece.length);
        maxX = Math.max(maxX, piece.x + piece.length);
        minZ = Math.min(minZ, piece.z - piece.length);
        maxZ = Math.max(maxZ, piece.z + piece.length);
        top = Math.max(top, FOLIAGE.height[1] * FOLIAGE.shrub);
      }
      const centre = new Vector3((minX + maxX) / 2, top / 2, (minZ + maxZ) / 2);
      mesh.boundingSphere = new Sphere(centre, Math.max(4, Math.hypot(maxX - minX, top, maxZ - minZ) / 2 + 2));
      const matrix = new Matrix4();
      const scale = new Vector3();
      indices.forEach((index, n) => {
        const piece = medianAt({ median: pieces }, index);
        if (kerb) {
          // Alternating blocks along the strip: a metre each, black and dusty yellow. The block's own place decides,
          // so both edges of a station are the same colour.
          const colour = Math.round((piece.x + piece.z) / 1.02) % 2 === 0 ? KERB_PAINT.yellow : KERB_PAINT.black;
          scale.set(piece.width, 0.18, piece.length);
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, 0.09, piece.z);
          mesh.instanceColor!.setXYZ(n, new Color(colour).r, new Color(colour).g, new Color(colour).b);
        } else {
          // A squashed blob: its own height and squash, sunk a few centimetres into the bed so the tops are uneven and no
          // flat rim shows. A shrub (kind 2) is a size up.
          const seed = piece.x * 0.37 + piece.z * 0.61 + index * 0.017;
          const height = (FOLIAGE.height[0] + (FOLIAGE.height[1] - FOLIAGE.height[0]) * hash(seed * 5.9)) * (piece.kind === 2 ? FOLIAGE.shrub : 1);
          const squash = 0.9 + 0.2 * hash(seed * 7.3);
          scale.set(piece.width, height * squash, piece.length);
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, (height * squash) / 2 - 0.06, piece.z);
          const colour = colourOf(piece, index);
          mesh.instanceColor!.setXYZ(n, colour.r, colour.g, colour.b);
        }
        mesh.setMatrixAt(n, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
      return mesh;
    });
    return { material, box, blob, meshes };
  }, [pieces, count]);

  useLayoutEffect(
    () => () => {
      for (const mesh of parts.meshes) mesh.dispose();
      parts.box.dispose();
      parts.blob.dispose();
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
