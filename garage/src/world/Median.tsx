// The planted median (spec 2026-12-14 §5, "The road"): a low kerbed strip with a clipped hedge and small shrubs between
// the sea-side and land-side carriageways. The bake finds the strip and writes its pieces into area.json (MEDIAN numbers
// each: x, z, yaw, kind, width, length; tools/world/median.ts), and this draws them as four instanced low-poly meshes —
// kerb blocks, the hedge, its lighter tops and its shrubs — so the whole median is four draw calls and no shader program
// of its own: the material is the traffic's own instanced MeshLambertMaterial with per-instance colour.
//
// The hedge is dark green with lighter tops: the top pieces are a second, pale-green instance laid over the hedge's crest.
// Its colours vary a little per piece from their own hash, so a kilometre of it is not one flat green.

import { BoxGeometry, Color, Float32BufferAttribute, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Vector3, type BufferGeometry } from 'three';
import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { MEDIAN, MEDIAN_KINDS, medianAt } from './format';

/** Each kind's size and colour: [width scale, height, length scale] is the piece's box, and where it stands. */
const LOOK: Record<(typeof MEDIAN_KINDS)[number], { geometry: 'box' | 'shrub'; size: [number, number, number]; y: number; colour: number }> = {
  // The kerb blocks run along both edges of the strip, 0.18 m high.
  kerb: { geometry: 'box', size: [1, 0.18, 1], y: 0.09, colour: 0x8f8d85 },
  // The clipped hedge: 0.8 m tall, a little above its bed.
  hedge: { geometry: 'box', size: [1, 0.8, 1], y: 0.44, colour: 0x33502e },
  // Its tops, a shade lighter and a touch narrower than the hedge, so the crest catches the light.
  hedgeTop: { geometry: 'box', size: [1, 0.06, 1], y: 0.86, colour: 0x4c6f38 },
  // A small shrub every other block, a low-poly ball standing on the hedge's crest.
  shrub: { geometry: 'shrub', size: [1, 0.42, 1], y: 1.0, colour: 0x527d3a },
};

/** A piece's own shade: its hash moves the colour up or down a little, so no two metres are the same green. */
function shade(colour: number, seed: number): [number, number, number] {
  const base = new Color(colour);
  const h = (n: number) => {
    const v = Math.sin(n * 12.9898) * 43758.5453;
    return v - Math.floor(v);
  };
  const k = 0.86 + 0.28 * h(seed);
  // A hint of yellow-green on some pieces, as cut hedges have.
  const tint = h(seed * 7.31) * 0.05;
  return [base.r * k + tint * 0.6, base.g * k + tint, base.b * k * 0.9];
}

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
    const shrub = white(new IcosahedronGeometry(0.5, 0));
    const byKind = MEDIAN_KINDS.map((kind) => {
      const look = LOOK[kind];
      const indices: number[] = [];
      for (let i = 0; i < count; i++) if (medianAt({ median: pieces }, i).kind === MEDIAN_KINDS.indexOf(kind)) indices.push(i);
      const geometry: BufferGeometry = look.geometry === 'box' ? box : shrub;
      const mesh = new InstancedMesh(geometry, material, Math.max(1, indices.length));
      mesh.count = indices.length;
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(Math.max(3, indices.length * 3)), 3);
      mesh.frustumCulled = false;
      return { look, indices, mesh };
    });
    return { material, box, shrub, byKind };
  }, [pieces, count]);

  useLayoutEffect(() => {
    const matrix = new Matrix4();
    const scale = new Vector3();
    for (const { look, indices, mesh } of parts.byKind) {
      indices.forEach((index, n) => {
        const piece = medianAt({ median: pieces }, index);
        const [sw, sh, sl] = look.size;
        scale.set(piece.width * sw, sh, piece.length * sl);
        matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, look.y, piece.z);
        mesh.setMatrixAt(n, matrix);
        mesh.instanceColor!.setXYZ(n, ...shade(look.colour, index + 1));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  }, [parts, pieces]);

  useLayoutEffect(
    () => () => {
      for (const { mesh } of parts.byKind) mesh.dispose();
      parts.box.dispose();
      parts.shrub.dispose();
      parts.material.dispose();
    },
    [parts],
  );

  if (!count) return null;
  return (
    <group>
      {parts.byKind.map(({ mesh, look }, kind) =>
        mesh.count > 0 ? <primitive key={MEDIAN_KINDS[kind]} object={mesh} /> : null,
      )}
    </group>
  );
}
