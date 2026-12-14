// The baked area (spec 2026-11-28 §5.2, §9): area.json, then every tile's render GLB and collision, all at once (M1:
// the whole area is 8.1 MB, under §9's 15 MB, so nothing streams yet). The collision goes into the drive world's
// physics as Rapier fixed trimeshes, one per tile for the ground and kerbs and one for the walls, so <Area> must sit
// inside <DrivePhysics>.

import { RigidBody, TrimeshCollider } from '@react-three/rapier';
import { use, useEffect } from 'react';
import type { Material, Mesh, Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { cached } from './cached';
import { decodeCollision, tileName, trimesh, type Area as AreaFile, type Trimesh } from './format';
import { watchArea } from './qa';

const ROOT = `${import.meta.env.BASE_URL}world/mumbai/`;

/** A tile, ready to draw and to collide with: its meshes, and its ground with kerbs, and walls, each a trimesh or null. */
export type Tile = { name: string; scene: Object3D; surface: Trimesh | null; walls: Trimesh | null };
export type LoadedArea = { area: AreaFile; tiles: Tile[] };

/** How many of the area's files have come in, of how many: area.json, then each tile's GLB and collision. */
export const areaFiles = { done: 0, total: 1 };

const counted = <T,>(file: Promise<T>): Promise<T> =>
  file.then((value) => {
    areaFiles.done++;
    return value;
  });

async function fetched(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

/** Every tile's meshes drawn with the first tile's material of their name (road, building, …): eight in all. */
function shareMaterials(scenes: Object3D[]): void {
  const shared = new Map<string, Material>();
  for (const scene of scenes) {
    scene.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      const material = mesh.material as Material;
      const first = shared.get(material.name);
      if (!first) shared.set(material.name, material);
      else if (first !== material) {
        material.dispose();
        mesh.material = first;
      }
    });
  }
}

async function load(): Promise<LoadedArea> {
  Object.assign(areaFiles, { done: 0, total: 1 });
  const area: AreaFile = await counted(fetched(`${ROOT}area.json`).then((response) => response.json()));
  areaFiles.total += 2 * area.tiles.length;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const tiles = await Promise.all(
    area.tiles.map(async ({ i, j }): Promise<Tile> => {
      const name = tileName(i, j);
      const [gltf, bytes] = await Promise.all([counted(loader.loadAsync(`${ROOT}tiles/${name}.glb`)), counted(fetched(`${ROOT}tiles/${name}.col`).then((response) => response.arrayBuffer()))]);
      const { ground, kerbs, walls } = decodeCollision(bytes, `${name}.col`);
      return { name, scene: gltf.scene, surface: trimesh(ground, kerbs), walls: trimesh(walls) };
    }),
  );
  shareMaterials(tiles.map((tile) => tile.scene));
  watchArea(tiles.map((tile) => tile.scene));
  return { area, tiles };
}

/** The area and its tiles, loaded once a page and kept for the next drive; a failed load is kept until the next world opens (`retry`). */
export const area = cached(load);

/** The loaded area. Suspends while it loads. */
export const useArea = (): LoadedArea => use(area.get());

/**
 * Disposes the tiles' geometries and materials: it frees what a renderer made of them (buffers, programs) and drops the
 * 'dispose' listeners by which three's renderer holds on to each part it uploaded, which would otherwise keep every
 * closed world's renderer alive through the cached area. The geometry's arrays stay, for the next renderer to upload.
 */
function releaseTiles(tiles: Tile[]): void {
  const materials = new Set<Material>();
  for (const { scene } of tiles) {
    scene.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      materials.add(mesh.material as Material);
    });
  }
  for (const material of materials) material.dispose();
}

/**
 * The whole area, drawn and solid. Suspends while it loads; must sit inside <DrivePhysics>. React Three Fiber never
 * disposes a <primitive>, so the area lets its renderer go itself when it unmounts.
 */
export function Area() {
  const { tiles } = useArea();
  useEffect(() => () => releaseTiles(tiles), [tiles]);
  return tiles.map(({ name, scene, surface, walls }) => (
    <group key={name}>
      <primitive object={scene} />
      <RigidBody type="fixed" colliders={false}>
        {surface && <TrimeshCollider args={surface} />}
        {walls && <TrimeshCollider args={walls} />}
      </RigidBody>
    </group>
  ));
}
