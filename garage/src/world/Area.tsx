// The baked area (spec 2026-11-28 §5.2, §9): area.json, then the tiles' render GLBs and collisions. The world is ready
// with the tiles near the spawn (plan M2 L1); the rest stream in after that, nearest the car first (streaming.ts).
// The collision goes into the drive world's physics as Rapier fixed trimeshes, one per tile for the ground and kerbs
// and one for the walls, so <Area> must sit inside <DrivePhysics>.

import { RigidBody, TrimeshCollider, useRapier, type RapierRigidBody } from '@react-three/rapier';
import { useFrame, useThree } from '@react-three/fiber';
import { use, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { Material, Mesh, MeshStandardMaterial, Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { cached } from './cached';
import { LAMP_GROUPS } from './groups';
import { bucketLamps, StreetLights, type LampState } from './components/StreetLights';
import { night, type NightTier } from './night';
import { lightWindows } from './windows';
import { AREA_VERSION, LAMPS, checkAreaVersion, decodeCollision, TILE, tileName, trimesh, type Area as AreaFile, type Trimesh } from './format';
import { decodeLand, standIn } from './land';
import { loadEvent } from './loadMarks';
import { areaQa, noFailed, noQueue, watchTile } from './qa';
import { ahead, createAttacher, createCounter, createStreamer, nearSet, timeoutSignal } from './streaming';

const ROOT = `${import.meta.env.BASE_URL}world/mumbai/`;

/** A tile, ready to draw and to collide with: its meshes, and its ground with kerbs, and walls, each a trimesh or null. */
export type Tile = { name: string; scene: Object3D; surface: Trimesh | null; walls: Trimesh | null };
/** The area, and the tiles that make the world ready (those within `NEAR_RADIUS` of the spawn). */
export type LoadedArea = { area: AreaFile; near: Tile[] };

/** The tiles within this many metres of the spawn are loaded before the world is ready. */
export const NEAR_RADIUS = 300;

/** How many of the files the world is ready for have come in, of how many: area.json, then each near tile. */
const counter = createCounter();
export const areaFiles = counter.state;

// Every file load has its own AbortController, and the world aborts what is unfinished as it closes (`abortLoads`).
// What has loaded is kept for the next drive: a tile's decoded meshes and collision, area.json. A load that fails or is
// aborted is forgotten, so the next try fetches it afresh. A load started before the world (prefetch) is shared by it.
const pending = new Set<AbortController>();

function tracked<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  pending.add(controller);
  return run(controller.signal).finally(() => pending.delete(controller));
}

/** Aborts every load still under way: the world is closing. Nothing after it is attached. */
export function abortLoads(): void {
  for (const controller of pending) controller.abort();
  pending.clear();
}

/** A file download gives up after this long (its body included), and goes the way of any failed one: retried, then reported. */
const FETCH_TIMEOUT_MS = 15_000;

async function fetched(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal: timeoutSignal(signal, FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

const shared = new Map<string, Material>();

/** A tile's meshes drawn with the first tile's material of their name (road, building, …): eight in all. */
function shareMaterials(scene: Object3D): void {
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as Material;
    const first = shared.get(material.name);
    if (!first) {
      shared.set(material.name, material);
      if (material.name === 'building') lightWindows(material);
      // The baked asphalt (0x303035) reads almost black in daylight (display luminance 9): a mid-dark grey.
      if (material.name === 'road') (material as MeshStandardMaterial).color.setHex(0x5c5c62);
    } else if (first !== material) {
      material.dispose();
      mesh.material = first;
    }
  });
}

// Meshopt's decoding runs in two workers, off the main thread (GLTFLoader decodes through decodeGltfBufferAsync).
MeshoptDecoder.useWorkers(2);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const decoded = new Map<string, Tile>();
const tileLoads = new Map<string, Promise<Tile>>();

/** A tile fetched and decoded: once, then the same promise (a failed one is forgotten). */
function loadTile(name: string): Promise<Tile> {
  let load = tileLoads.get(name);
  if (!load) {
    load = tracked(async (signal) => {
      const [glb, bytes] = await Promise.all([fetched(`${ROOT}tiles/${name}.glb`, signal).then((r) => r.arrayBuffer()), fetched(`${ROOT}tiles/${name}.col`, signal).then((r) => r.arrayBuffer())]);
      const gltf = await loader.parseAsync(glb, `${ROOT}tiles/`);
      const { ground, kerbs, walls } = decodeCollision(bytes, `${name}.col`);
      return { name, scene: gltf.scene, surface: trimesh(ground, kerbs), walls: trimesh(walls) };
    }).then(
      (tile) => {
        shareMaterials(tile.scene);
        watchTile(tile.scene);
        decoded.set(name, tile);
        return tile;
      },
      (error: unknown) => {
        tileLoads.delete(name);
        throw error;
      },
    );
    tileLoads.set(name, load);
  }
  return load;
}

let areaJson: Promise<AreaFile> | null = null;
function loadAreaJson(): Promise<AreaFile> {
  areaJson ??= tracked(async (signal) => {
    const file = (await (await fetched(`${ROOT}area.json?v=${AREA_VERSION}`, signal)).json()) as AreaFile;
    checkAreaVersion(file);
    return file;
  }).catch((error: unknown) => {
    areaJson = null;
    throw error;
  });
  return areaJson;
}

const tileSpot = ({ i, j }: { i: number; j: number }) => ({ key: tileName(i, j), x: (i + 0.5) * TILE, z: (j + 0.5) * TILE });
const nearTiles = (file: AreaFile) => nearSet(file.tiles, [file.spawn.position[0], file.spawn.position[2]], NEAR_RADIUS, TILE);

/** The tile the car starts on, once it has loaded: what the world compiles shaders from before the rest has arrived. */
export async function spawnTile(): Promise<Tile> {
  const file = await loadAreaJson();
  const [{ i, j }] = nearSet(file.tiles, [file.spawn.position[0], file.spawn.position[2]], 0, TILE);
  return loadTile(tileName(i!, j!));
}

/** area.json and the tiles near the spawn. */
async function load(): Promise<LoadedArea> {
  const token = counter.begin();
  const area = await counter.count(token, loadAreaJson());
  const near = nearTiles(area);
  // The loading bar's waterfront stage: the map is in, and these are the tiles it now waits for (L1).
  loadEvent({ kind: 'map', tiles: near.length });
  areaFiles.total += near.length;
  let arrived = 0;
  const tiles = await Promise.all(
    near.map(async ({ i, j }) => {
      const name = tileName(i, j);
      const tile = await counter.count(token, loadTile(name));
      loadEvent({ kind: 'tile', done: ++arrived, total: near.length, tile: name });
      return tile;
    }),
  );
  areaQa.near = near.map(({ i, j }) => tileName(i, j));
  areaQa.total = area.tiles.length;
  areaQa.loaded = () => decoded.size;
  return { area, near: tiles };
}

/** The area and its near tiles, loaded once a page and kept for the next drive; a failed load is kept until the next world opens (`retry`). */
export const area = cached(load);

/** Starts loading the area (area.json and the near tiles), as a Drive out about to be pressed: the world's own load shares it. */
export function prefetchArea(): void {
  area.get().catch(() => undefined);
}

/** The loaded area. Suspends while it loads. */
export const useArea = (): LoadedArea => use(area.get());

/**
 * area.json alone, from the same shared promise the world's own load counts and caches: the loading screen draws its map
 * from it. Null until it has arrived (or if it failed, which the world reports); nothing suspends, so the door stays.
 */
export function useAreaFile(): AreaFile | null {
  const [file, setFile] = useState<AreaFile | null>(null);
  useEffect(() => {
    let mounted = true;
    loadAreaJson().then(
      (loaded) => mounted && setFile(loaded),
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, []);
  return file;
}

// Streamed tiles that failed for good, for the notice.
let failures = 0;
const listeners = new Set<() => void>();
const setFailures = (count: number) => {
  failures = count;
  for (const listener of listeners) listener();
};
/** A world opening starts with nothing failed. */
export const resetStreamFailures = () => setFailures(0);
/** How many streamed tiles have failed for good, for a notice that part of the city didn't load. */
export const useStreamFailures = (): number =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => failures,
  );

/**
 * Disposes the tiles' geometries and materials: it frees what a renderer made of them (buffers, programs) and drops the
 * 'dispose' listeners by which three's renderer holds on to each part it uploaded, which would otherwise keep every
 * closed world's renderer alive through the cached area. The geometry's arrays stay, for the next renderer to upload.
 * Every decoded tile is released, attached or not: a tile compiled but never attached has been through the renderer too.
 */
function releaseTiles(tiles: Iterable<Tile>): void {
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

/** Where the car is and how fast it moves, [x, z, vx, vz]: the world writes it each frame; streaming goes nearest where it is heading first. */
export type Focus = RefObject<[number, number, number, number] | null>;

/** The materials whose meshes a far tile stops drawing: the road's own detail, and roofs, which at a distance, in fog or in
 *  the dark, are the ground's colour. What stays is the ground (it hides the sea under the city), the buildings and the sea wall. */
const FAR_DETAIL = new Set(['road', 'marking', 'pavement', 'barrier', 'roof']);
/** How far (m, from the nearest edge of the tile) a tile still draws that detail: by night the city is seen across the bay;
 *  by day the fog (180 m) has swallowed anything farther than this. Hundreds of draw calls a frame depend on it. By night it is 450 m,
 *  not the 900 it first was, also for depth precision: with the camera's near 0.25 and far 5000 the depth steps are 0.05 m at 450 m
 *  and 0.19 m at 900 m, and the road, its markings and the pavement are almost coplanar. */
const DETAIL_RANGE = { day: 350, night: 450 };

/** A lamp post's collider: a thin box (half-extents, m), as tall as the car is high and then some. */
const POST_HALF = [0.15, 0.75, 0.15] as const;

/**
 * The floor and walls that stand in for the tiles that have not come (land.ts): colliders on one fixed body, each tile's
 * made when it is first pending and removed when it attaches. Made with Rapier directly: a few thousand of them as React
 * components would cost the world's start seconds.
 */
type Collider = ReturnType<ReturnType<typeof useRapier>['world']['createCollider']>;

function StandIns({ parts, pending }: { parts: Map<string, ReturnType<typeof standIn>>; pending: string[] }) {
  const { world, rapier } = useRapier();
  const made = useRef<{ body: RapierRigidBody; byTile: Map<string, Collider[]> } | null>(null);
  useEffect(() => {
    const body = world.createRigidBody(rapier.RigidBodyDesc.fixed());
    const state = { body, byTile: new Map<string, Collider[]>() };
    made.current = state;
    return () => {
      made.current = null;
      if (world.getRigidBody(body.handle)) world.removeRigidBody(body);
    };
  }, [world, rapier]);
  useEffect(() => {
    const state = made.current;
    if (!state) return;
    const keep = new Set(pending);
    for (const [name, colliders] of state.byTile) {
      if (keep.has(name)) continue;
      for (const collider of colliders) world.removeCollider(collider, false);
      state.byTile.delete(name);
    }
    for (const name of pending) {
      if (state.byTile.has(name)) continue;
      const { floor, walls } = parts.get(name)!;
      state.byTile.set(
        name,
        [...floor, ...walls].map(({ position: [x, y, z], half }) => world.createCollider(rapier.ColliderDesc.cuboid(half[0], half[1], half[2]).setTranslation(x, y, z), state.body)),
      );
    }
  }, [world, rapier, parts, pending]);
  return null;
}

function TileView({ tile: { name, scene, surface, walls }, lamps }: { tile: Tile; lamps: number[] | undefined }) {
  // One fixed cuboid for each lamp post in the tile, made with the tile's own colliders and removed with it: made here and not
  // as JSX, since a tile has tens of them.
  const { world, rapier } = useRapier();
  useEffect(() => {
    if (!lamps) return;
    const made: ReturnType<typeof world.createCollider>[] = [];
    for (let k = 0; k < lamps.length; k += LAMPS) {
      made.push(world.createCollider(rapier.ColliderDesc.cuboid(...POST_HALF).setTranslation(lamps[k]!, POST_HALF[1], lamps[k + 1]!).setCollisionGroups(LAMP_GROUPS)));
    }
    return () => {
      for (const collider of made) if (world.getCollider(collider.handle)) world.removeCollider(collider, false);
    };
  }, [world, rapier, lamps]);
  const detail = useMemo(() => {
    const meshes: Mesh[] = [];
    scene.traverse((object) => {
      const mesh = object as Mesh;
      if (mesh.isMesh && FAR_DETAIL.has((mesh.material as Material).name)) meshes.push(mesh);
    });
    return meshes;
  }, [scene]);
  const [centre] = useState(() => {
    const [i, j] = name.split('_').map(Number);
    return { x: (i! + 0.5) * TILE, z: (j! + 0.5) * TILE };
  });
  const hidden = useRef(false);
  useFrame(({ camera }) => {
    const [dx, dz] = [Math.max(0, Math.abs(camera.position.x - centre.x) - TILE / 2), Math.max(0, Math.abs(camera.position.z - centre.z) - TILE / 2)];
    const far = Math.hypot(dx, dz) > (night.value > 0.5 ? DETAIL_RANGE.night : DETAIL_RANGE.day);
    if (far === hidden.current) return;
    hidden.current = far;
    for (const mesh of detail) mesh.visible = !far;
  });
  return (
    <group>
      <primitive object={scene} />
      <RigidBody type="fixed" colliders={false}>
        {surface && <TrimeshCollider args={surface} />}
        {walls && <TrimeshCollider args={walls} />}
      </RigidBody>
    </group>
  );
}

/**
 * The area: the tiles near the spawn at once, and, once `streaming`, the rest as they arrive, nearest `focus` first, one
 * a frame (its shaders compiled before it joins the scene). A floor over the land of tiles not yet in, with low walls
 * along its coast, catches a car that outruns the streaming; walls and buildings come with their tiles. Suspends while the near tiles load; must sit
 * inside <DrivePhysics>; with `lights`, each tile brings its streetlights. React Three Fiber never disposes a <primitive>, so the area lets its renderer go itself when
 * it unmounts, and aborts what is still loading.
 */
export function Area({ streaming, focus, lights }: { streaming: boolean; focus: Focus; lights?: { state: LampState; tier: NightTier } }) {
  const { area: file, near } = useArea();
  const { gl, scene, camera } = useThree();
  const [streamed, setStreamed] = useState<Tile[]>([]);
  const [attacher, setAttacher] = useState<ReturnType<typeof createAttacher<Tile>> | null>(null);

  useEffect(() => {
    areaQa.attached = near.length;
    return () => releaseTiles(decoded.values());
  }, [near]);

  useEffect(() => {
    if (!streaming) return;
    const rest = file.tiles.filter((tile) => !near.some(({ name }) => name === tileName(tile.i, tile.j))).map(tileSpot);
    const streamer = createStreamer<Tile>({
      tiles: rest,
      load: loadTile,
      at: () => {
        const car = focus.current;
        return car ? ahead([car[0], car[1]], [car[2], car[3]]) : [file.spawn.position[0], file.spawn.position[2]];
      },
      active: () => !document.hidden,
      onFailed: (key, error) => {
        console.error(`Streaming tile ${key} failed:`, error);
        setFailures(failures + 1);
      },
    });
    const attach = createAttacher<Tile>(
      streamer,
      (tile) => gl.compileAsync(tile.scene, camera, scene).then(() => undefined),
      (_, tile) => {
        setStreamed((now) => [...now, tile]);
        areaQa.attached++;
      },
    );
    areaQa.failed = () => streamer.state().failed;
    areaQa.queue = () => {
      const { queued, inFlight, ready } = streamer.state();
      return { queued: queued.length, inFlight: inFlight.length, ready: ready.length };
    };
    const shown = () => streamer.resume();
    document.addEventListener('visibilitychange', shown);
    setAttacher(attach);
    streamer.start();
    return () => {
      document.removeEventListener('visibilitychange', shown);
      attach.stop();
      streamer.abort();
      abortLoads();
      // These hooks outlive the world, and their closures hold the streamer, the renderer and the scene.
      areaQa.failed = noFailed;
      areaQa.queue = noQueue;
    };
  }, [streaming, file, near, gl, scene, camera, focus]);

  useFrame(() => attacher?.frame());

  // A floor over the land of each far tile, and low walls where that land meets water, until its own colliders come: from
  // the same state as the streamed tiles, so one commit swaps the one for the other. A tile that failed keeps them. Open
  // sea (no tile) and water have none, so the car can't drive out over a floor the real tile would take away.
  const stand = useMemo(() => {
    const masks = new Map(file.tiles.map(({ i, j, land }) => [tileName(i, j), decodeLand(land)]));
    return new Map(file.tiles.map(({ i, j }) => [tileName(i, j), standIn(masks, i, j, TILE)]));
  }, [file]);
  const attached = new Set([...near, ...streamed].map(({ name }) => name));
  const pendingKey = file.tiles.filter(({ i, j }) => !attached.has(tileName(i, j))).map(({ i, j }) => tileName(i, j)).join(' ');
  const pendingNames = useMemo(() => (pendingKey ? pendingKey.split(' ') : []), [pendingKey]);
  // Each tile's lamps, x, z, yaw, kind, for its colliders.
  const posts = useMemo(() => {
    const byTile = new Map<string, number[]>();
    for (const [name, indices] of bucketLamps(file.lamps)) byTile.set(name, indices.flatMap((index) => file.lamps.slice(index * LAMPS, index * LAMPS + LAMPS)));
    return byTile;
  }, [file]);
  const names = useMemo(() => [...near, ...streamed].map(({ name }) => name), [near, streamed]);
  return (
    <>
      {lights && <StreetLights lamps={file.lamps} tiles={names} tier={lights.tier} state={lights.state} />}
      <StandIns parts={stand} pending={pendingNames} />
      {near.map((tile) => (
        <TileView key={tile.name} tile={tile} lamps={posts.get(tile.name)} />
      ))}
      {streamed.map((tile) => (
        <TileView key={tile.name} tile={tile} lamps={posts.get(tile.name)} />
      ))}
    </>
  );
}
