// The planted median (spec 2026-12-14 §5, "The road"; M3 PE1 gives it its shrubs, its bougainvillea and its trees; M4 S4 gives
// it real fronds, wind and natural colours). The bake finds the strip between the carriageways and writes its pieces into
// area.json (MEDIAN numbers each: x, z, yaw, kind, width, length; tools/world/median.ts), and this draws them as instanced
// meshes: kerb blocks, shrubs with lobed leafy silhouettes, bougainvillea bracts, palms and ashokas.
//
// Two materials, two programs. The kerbs keep the world's shared instanced Lambert program (instancedLambert.ts), exactly as
// before. The plants share ONE program of their own (runek/plants/wind.ts, key `medianFoliage/wind`): the shared program's
// look is untouched, and every plant — four geometries, two LODs each — reads the same wind field from the same clock.
//
// LOD: the buckets are 512 m as the lamps' posts are (a median a kilometre behind the car is not tens of thousands of
// triangles of frustum work), and a bucket must not choose one LOD for all of its pieces: a 512 m bucket of shrubs is
// hundreds of thousands of triangles. Inside each bucket, each piece is drawn with the near geometry inside NEAR metres of
// the camera and the far one beyond, with 12 m of hysteresis per piece. Both meshes carry the same instance list; a piece
// that belongs to one gets a zero-scale matrix in the other. The split is recomputed when the camera has moved LOD_STEP
// metres, so a frame pays for it only every few dozen metres of driving.
//
// The shrub sink (SHRUB_SINK) and the bougainvillea's driver-facing bracts are unchanged from PE1: the pieces come from the
// bake, only their geometry and their colour changed.

import { useFrame } from '@react-three/fiber';
import { Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshLambertMaterial, Sphere, Vector3, type BufferGeometry } from 'three';
import { useWorld } from '@runek/core';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useCutoff } from './Cutoffs';
import { MEDIAN, medianAt, TILE } from './format';
import { awayAt, boundsAt, boundsOf, frameView, haze, type Bounds } from './haze';
import { patchInstancedLambert } from './instancedLambert';
import { BOUGAINVILLEA, FOLIAGE, colourOf, flowerColour, hash, kerbPaint, treeColours } from './medianLook';
import { ashokaGeometry, ASHOKA_BUILT } from './runek/plants/ashoka';
import { finish } from './runek/plants/geom';
import { palmGeometry, PALM_BUILT } from './runek/plants/palm';
import { flowerGeometry, shrubGeometry } from './runek/plants/shrub';
import { foliageWind, patchFoliageWind, windTime } from './runek/plants/wind';
import { kerbGeometry } from './medianShapes';

/** A block of the grid the pieces are bucketed by: two tiles a side, as the lamps' posts are (a draw call a block). */
const BLOCK = TILE * 2;
const blockOf = (x: number, z: number): string => `${Math.floor(x / BLOCK)}_${Math.floor(z / BLOCK)}`;
/**
 * What a piece is drawn as: a kerb block, a shrub's foliage, a bougainvillea's bracts, or a tree. A bougainvillea is the
 * bed's own green shrub with its bracts over it (two instances, the green one in the foliage bucket beside the clusters), so
 * its green mass costs no draw and no geometry of its own.
 */
type Drawn = 'kerb' | 'foliage' | 'flower' | 'palm' | 'ashoka';
/** Which kinds are which drawn part (the bake's kinds, in MEDIAN_KINDS order: kerb, cluster, shrub, bougainvillea, palm, ashoka). */
const DRAWN: readonly Drawn[] = ['kerb', 'foliage', 'foliage', 'foliage', 'palm', 'ashoka'];
/** A kerb block's painted height (m): the block is a box a metre long, the paint over its two sides and its top. */
const KERB_HEIGHT = 0.18;
/** How far a shrub's base is sunk into the bed (m): its lobes' own rim would otherwise be a flat line on the bed, and the
 *  bed's own top is not quite level. Within the ±2 cm a base is held to (PE1fix 4). */
export const SHRUB_SINK = 0.015;
/**
 * The near-detail range (m): inside this, a plant is drawn with the near geometry. A shrub costs 132 triangles near and 24
 * far, so this is what keeps a 512 m bucket's bed from being hundreds of thousands of triangles: only the few dozen metres
 * either side of the car are near.
 */
export const NEAR_RANGE = 70;
/** The hysteresis (m) a plant keeps its LOD by: 12 m either side of NEAR_RANGE, so a camera rocking at the boundary cannot
 *  make a shrub flicker between two geometries. */
export const NEAR_HYSTERESIS = 12;
/** How far the camera must move before the LOD split is recomputed (m): a frame pays for the split only every few dozen
 *  metres of driving, and a parked car pays once. */
export const LOD_STEP = 12;
/** A zero-scale matrix: the instance list of the LOD that does not own a piece. */
const ZERO = new Matrix4().makeScale(0, 0, 0);

/**
 * How a shrub's own lobes sit on the bed (PE1fix 4). The geometry is built one unit tall with its base on y = 0
 * (runek/plants/shrub.ts), so an instance's vertical scale is the shrub's height in metres and its origin is the ground.
 */
export function shrubPlacement(piece: { x: number; z: number; kind: number; width: number; length: number }, index: number, flowers = false): { width: number; height: number; length: number; y: number } {
  const seed = piece.x * 0.37 + piece.z * 0.61 + index * 0.017;
  const tall = piece.kind === 2 ? FOLIAGE.shrub : 1;
  const height = (FOLIAGE.height[0] + (FOLIAGE.height[1] - FOLIAGE.height[0]) * hash(seed * 5.9)) * tall;
  const squash = 0.9 + 0.2 * hash(seed * 7.3);
  return { width: piece.width * (flowers ? 1.04 : 1), height: height * squash, length: piece.length * (flowers ? 1.04 : 1), y: -SHRUB_SINK };
}

/** One bucket's drawing of one part: its instance list, the two LOD meshes (kerbs only have the one), and which piece is
 *  in which LOD. */
interface Part {
  drawn: Drawn;
  places: { x: number; z: number; matrix: Matrix4; colour: [number, number, number] }[];
  near?: InstancedMesh;
  far: InstancedMesh;
  isNear: Uint8Array;
  bounds: Bounds;
  hidden: boolean;
}

/** The planted median of the area's pieces (`area.json`'s `median`, MEDIAN numbers each), or nothing if it has none. */
export function Median({ pieces }: { pieces: number[] }) {
  const count = Math.floor(pieces.length / MEDIAN);
  const world = useWorld();
  // The world clock, or the wall clock for a hand-rolled provider that leaves it out (runek's `now` is optional).
  const now = world.now ?? (() => Date.now());
  const lodAt = useRef({ x: Infinity, z: Infinity });

  const parts = useMemo(() => {
    // The kerbs' material is the world's shared instanced Lambert (no new program). The plants get the planting wind
    // program: its own fixed cache key, so the traffic, stone, tanks and people keep theirs.
    const kerbMaterial = patchInstancedLambert(new MeshLambertMaterial({ vertexColors: true }));
    const plantMaterial = patchFoliageWind(new MeshLambertMaterial({ vertexColors: true }));
    // The kerb geometry carries a white `color` attribute like every other user of the shared Lambert program: the paint
    // is the instance's colour (the vertex colour multiplies it). A geometry missing its normals or colours would link a
    // variant of its own — that is how the plants' first build ended up with two instanced-Lambert programs (their kerb
    // mesh was made from an undefined geometry key and got a bare BufferGeometry).
    const white = (geometry: BufferGeometry): BufferGeometry => {
      const count = geometry.attributes.position.count;
      geometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
      return geometry;
    };
    const geometry: Record<string, BufferGeometry> = {
      kerb: white(kerbGeometry()),
      'foliage-near': finish(shrubGeometry('near')),
      'foliage-far': finish(shrubGeometry('far')),
      'flower-near': finish(flowerGeometry('near')),
      'flower-far': finish(flowerGeometry('far')),
      'palm-near': finish(palmGeometry('near')),
      'palm-far': finish(palmGeometry('far')),
      'ashoka-near': finish(ashokaGeometry('near')),
      'ashoka-far': finish(ashokaGeometry('far')),
    };
    // The pieces, by block and by what they are drawn as. A bougainvillea is two buckets: its green mass and its bracts.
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
      if (piece.kind === 3) add(`${block}:flower`, 'flower', i, true);
    }
    const drawnParts: Part[] = [];
    for (const [key, { drawn, indices, flowers }] of buckets) {
      const material = drawn === 'kerb' ? kerbMaterial : plantMaterial;
      const make = (lod: 'near' | 'far'): InstancedMesh => {
        // The kerbs keep their one geometry and one LOD; the plants' keys are `${drawn}-${lod}` (foliage-near, palm-far…).
        const mesh = new InstancedMesh(geometry[drawn === 'kerb' ? 'kerb' : `${drawn}-${lod}`]!, material, indices.length);
        mesh.name = `median-${key.replace(':', '-')}-${lod}`;
        mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(indices.length * 3), 3);
        return mesh;
      };
      const far = make('far');
      const near = drawn === 'kerb' ? undefined : make('near');
      const places = indices.map((index, n) => {
        const piece = medianAt({ median: pieces }, index);
        const matrix = new Matrix4();
        const scale = new Vector3();
        const colour = new Color();
        if (drawn === 'kerb') {
          // Alternating blocks along the strip: a metre each, black and dusty yellow, read from the bake's own station, so
          // both edges of a station are the same colour and a dropped block cannot flip the ones after it (medianLook.ts).
          scale.set(piece.width, KERB_HEIGHT, piece.length);
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, KERB_HEIGHT / 2, piece.z);
          colour.set(kerbPaint(piece.station));
        } else if (drawn === 'palm' || drawn === 'ashoka') {
          // A tree: its own height over the height its geometry is built at, a slight width jitter, and its own bark and
          // crown, which the geometry carries: the instance's colour is only a light or dark shade of them.
          const tree = treeColours(piece, index);
          const size = tree.height / (drawn === 'palm' ? PALM_BUILT : ASHOKA_BUILT);
          scale.set(size * (0.9 + 0.2 * hash(piece.x * 1.7 + piece.z * 2.3)), size, size * (0.9 + 0.2 * hash(piece.x * 2.9 + piece.z * 1.3)));
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, 0.04, piece.z);
          const shade = 0.88 + 0.24 * hash(piece.x * 3.3 + piece.z * 4.1);
          colour.setRGB(shade, shade, shade);
        } else {
          // A shrub: lobed, leafy, its own height and squash, its base on the bed. A shrub piece (kind 2) is a size up; a
          // bougainvillea (kind 3) is the same mass in the bougainvillea's own greens, with its bracts over it.
          const place = shrubPlacement(piece, index, flowers);
          scale.set(place.width, place.height, place.length);
          matrix.makeRotationY(piece.yaw).scale(scale).setPosition(piece.x, place.y, piece.z);
          colour.copy(flowers ? flowerColour(piece, index) : colourOf(piece, index));
        }
        far.instanceColor!.setXYZ(n, colour.r, colour.g, colour.b);
        if (near) near.instanceColor!.setXYZ(n, colour.r, colour.g, colour.b);
        far.setMatrixAt(n, matrix);
        return { x: piece.x, z: piece.z, matrix, colour: [colour.r, colour.g, colour.b] as [number, number, number] };
      });
      // The bucket's own bounds, so the renderer culls it (RD1 fix 4): a block is seen or not, not every cluster in it.
      let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const index of indices) {
        const piece = medianAt({ median: pieces }, index);
        minX = Math.min(minX, piece.x - piece.length);
        maxX = Math.max(maxX, piece.x + piece.length);
        minZ = Math.min(minZ, piece.z - piece.length);
        maxZ = Math.max(maxZ, piece.z + piece.length);
      }
      // The tallest a bucket's pieces stand: a tree's own height, or a shrub's. The sphere is grown past that for the
      // wind's lean (runek/plants/wind.ts caps a plant's reach at WIND_REACH × WIND_HEIGHT_CAP), so a gust cannot push a
      // crown outside the sphere the renderer culls by.
      const top = drawn === 'palm' || drawn === 'ashoka' ? FOLIAGE.tree[1] : FOLIAGE.height[1] * FOLIAGE.shrub;
      const centre = new Vector3((minX + maxX) / 2, top / 2, (minZ + maxZ) / 2);
      const sphere = new Sphere(centre, Math.max(4, Math.hypot(maxX - minX, top, maxZ - minZ) / 2 + 2));
      for (const mesh of near ? [near, far] : [far]) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor!.needsUpdate = true;
        mesh.boundingSphere = sphere;
      }
      // The bucket's box is taken with the far mesh carrying every instance: once the split starts, its instance buffer is
      // compacted to the far pieces only (and `.count` with it), which is not a box any more.
      const bounds = boundsOf(far);
      drawnParts.push({ drawn, places, near, far, isNear: new Uint8Array(indices.length), bounds, hidden: false });
    }
    return { kerbMaterial, plantMaterial, geometries: [...new Set(Object.values(geometry))], parts: drawnParts };
  }, [pieces, count]);

  /**
   * Puts each plant in the LOD its distance from the camera earns, with hysteresis, and compacts each mesh's instance
   * buffer to the pieces it owns (`.count` too). A zero-scaled instance would still be submitted — three counts its
   * triangles and the GPU runs its vertex shader — so a 512 m bucket's 2,528 shrubs must not be in the near mesh at all.
   */
  const splitLod = (x: number, z: number) => {
    for (const part of parts.parts) {
      if (!part.near) continue;
      let nearCount = 0;
      let farCount = 0;
      for (let i = 0; i < part.places.length; i++) {
        const place = part.places[i]!;
        const was = part.isNear[i] === 1;
        const limit = was ? NEAR_RANGE + NEAR_HYSTERESIS : NEAR_RANGE;
        const want = (place.x - x) ** 2 + (place.z - z) ** 2 < limit * limit;
        part.isNear[i] = want ? 1 : 0;
        const mesh = want ? part.near : part.far;
        const n = want ? nearCount++ : farCount++;
        mesh.setMatrixAt(n, place.matrix);
        mesh.instanceColor!.setXYZ(n, place.colour[0], place.colour[1], place.colour[2]);
      }
      part.near.count = nearCount;
      part.far.count = farCount;
      part.near.instanceMatrix.needsUpdate = true;
      part.near.instanceColor!.needsUpdate = true;
      part.far.instanceMatrix.needsUpdate = true;
      part.far.instanceColor!.needsUpdate = true;
    }
  };

  // The bed's own distance cutoff, as the tiles', the stone's and the lamps' (haze.ts): past the preset's detail range — 450 m
  // at night, the fog's 80% by day — a shrub is a pixel and a kerb block is less, and the night's 3.5 km view would otherwise
  // draw every median in the city. The band's hysteresis is per block, so a camera rocking at the range cannot pop.
  useCutoff((camera) => {
    const view = frameView(camera);
    // The near/far split follows the car in steps, not every frame (LOD_STEP metres).
    if (Math.hypot(camera.position.x - lodAt.current.x, camera.position.z - lodAt.current.z) > LOD_STEP) {
      lodAt.current = { x: camera.position.x, z: camera.position.z };
      splitLod(camera.position.x, camera.position.z);
    }
    for (const part of parts.parts) {
      const away = awayAt(boundsAt(part.bounds, haze, view), part.hidden);
      part.hidden = away;
      part.near && (part.near.visible = !away);
      part.far.visible = !away;
    }
  });

  // One clock for every plant's wind: the world's own, wrapped to the field's period so the shared uniform stays bounded.
  useFrame(() => {
    foliageWind.uWindTime.value = windTime(now());
  });

  useLayoutEffect(
    () => () => {
      for (const { near, far } of parts.parts) {
        if (near) near.dispose();
        far.dispose();
      }
      for (const geometry of parts.geometries) geometry.dispose();
      parts.kerbMaterial.dispose();
      parts.plantMaterial.dispose();
    },
    [parts],
  );

  if (!count) return null;
  return (
    <group name="median">
      {parts.parts.map(({ near, far }, index) => (
        <primitive key={index} object={near ?? far} />
      ))}
      {parts.parts.map(({ near, far }, index) => (near ? <primitive key={`f${index}`} object={far} /> : null))}
    </group>
  );
}
