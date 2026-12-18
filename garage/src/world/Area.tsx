// The baked area (spec 2026-11-28 §5.2, §9): area.json, then the tiles' render GLBs and collisions. The world is ready
// with the tiles near the spawn (plan M2 L1); the rest stream in after that, nearest the car first (streaming.ts).
// The collision goes into the drive world's physics as Rapier fixed trimeshes, one per tile for the ground and kerbs
// and one for the walls, so <Area> must sit inside <DrivePhysics>.

import { RigidBody, TrimeshCollider, useRapier, type RapierRigidBody } from '@react-three/rapier';
import { useFrame, useThree } from '@react-three/fiber';
import { use, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { Color, CylinderGeometry, Float32BufferAttribute, InstancedMesh, MeshLambertMaterial, Object3D, type Material, type Mesh, type MeshStandardMaterial } from 'three';
import { patchInstancedLambert } from './instancedLambert';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { useCutoff } from './Cutoffs';
import { LAMP_GROUPS } from './groups';
import { awayAt, boundsAt, boundsOf, fogTierFor, frameView, haze, readyReach, type Bounds } from './haze';
import { CAMERA_NEAR, openingTiles, startCamera } from './startView';
import { coarse } from './ChaseCamera';
import { started } from './startQa';
import { bucketLamps, StreetLights, type LampState } from './components/StreetLights';
import type { NightTier } from './night';
import { surfaceOf, SURFACE_KIND, CONCRETE, MARKING, type SurfaceKind } from './surfaceMaterial';
import { Median } from './Median';
import { People, promenadeLine, releasePeopleModels } from './People';
import { lightWindows } from './windows';
import { AREA_VERSION, LAMPS, TANKS, checkAreaVersion, decodeCollision, TILE, tileName, trimesh, type Area as AreaFile, type Trimesh } from './format';
import { pinWorldView, setWorldViewKey, type WorldView } from './worldView';
import { inflate, inflateText } from './packed';
import { startPageEngine } from './pageEngine';
import { decodeLand, standIn } from './land';
import { loadEvent } from './loadMarks';
import { areaQa, noFailed, noQueue, watchTile } from './qa';
import { ahead, createAttacher, createCounter, createStreamer, nearSet, timeoutSignal } from './streaming';
import { tileTetrapods, type Tetrapod } from './tetrapod';
import { patchSurface } from './surface';
import { applyShoreField, releaseShoreField } from './shoreTexture';
import { SHORE_FILE, type Point2, type ShoreField } from './shoreField';
import { decodeOrBuild, pageShore, type ShoreReady } from './shoreLoad';
import { releaseStoneModels, Tetrapods } from './Tetrapods';
import type { FogTier } from './sky/presets';

const ROOT = `${import.meta.env.BASE_URL}world/mumbai/`;

/** A tile, ready to draw and to collide with: its meshes, its ground with kerbs and its walls (each a trimesh or null),
 *  and its tetrapods (empty if the tile has no revetment). */
export type Tile = { name: string; scene: Object3D; surface: Trimesh | null; walls: Trimesh | null; tetrapods: Tetrapod[] };
/** The area, the tiles that make the world ready (those within `NEAR_RADIUS` of the spawn), the view they were chosen
 *  for, and the coast's field (already decoded or built: LD1fix awaits it with the tiles, before the reveal). */
export type LoadedArea = { area: AreaFile; near: Tile[]; view: string; shore: ShoreField | null };

/** The tiles within this many metres of the spawn are loaded before the world is ready. */
export const NEAR_RADIUS = 300;

/**
 * The tier a prefetch assumes (the area can load before any world exists): a coarse pointer or a short screen is the
 * phone's shorter fog, as the garage's own first guess has it. The world replaces it with the tier it was given.
 */
const guessedTier = (): FogTier => (typeof window === 'undefined' || typeof matchMedia !== 'function' ? 'desktop' : matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 700 ? 'phone' : 'desktop');

/**
 * The tier the ready set's distance is taken from: the world sets it from its own quality and pointer before the area
 * loads (G2 fix 2). Until it does (a prefetch, which starts before there is a world), the device's own guess stands, so a
 * phone's ready set is never the desktop's longer one.
 */
let readyTier: FogTier = guessedTier();

/** The fog tier the ready set is sized for (the world's own, once it has opened). */
export const setReadyTier = (tier: FogTier): void => {
  readyTier = tier;
};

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

/** Which of the street's surfaces a tile material is (surfaceMaterial.ts): the road is concrete, the markings paint, and
 *  the pavements' and the promenade's kerbs are painted black and yellow. Everything else keeps its colour. */
const SURFACE: Partial<Record<string, SurfaceKind>> = { road: SURFACE_KIND.concrete, marking: SURFACE_KIND.marking, pavement: SURFACE_KIND.kerb, promenade: SURFACE_KIND.kerb };

/**
 * A tile's meshes drawn with the first tile's material of their name (road, building, …): eight in all. The street's
 * surfaces take the road's patch (surfaceMaterial.ts); the sea face's two dressed surfaces, the promenade's paving and the
 * sitting wall, then take theirs on top of it (surface.ts), one shared program for the two.
 */
function shareMaterials(scene: Object3D): void {
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as Material;
    const first = shared.get(material.name);
    if (!first) {
      shared.set(material.name, material);
      if (material.name === 'building') lightWindows(material);
      // The street's own surfaces (surfaceMaterial.ts): concrete, worn markings, and the black-and-yellow kerbs. Every
      // tile material takes the same patch, so the world still links one program for all of them: the kind is a uniform.
      // The building keeps its own window patch (windows.ts), which is the world's other program.
      if (material.name !== 'building') surfaceOf(material, SURFACE[material.name] ?? SURFACE_KIND.none);
      // The carriageway is concrete (0x8d8b86), not the baked asphalt stand-in: it fills half of every frame.
      if (material.name === 'road') (material as MeshStandardMaterial).color.setHex(CONCRETE);
      if (material.name === 'marking') (material as MeshStandardMaterial).color.setHex(MARKING);
      // The sea face's paving and wall (surface.ts), after the street's patch: the paving is drawn first and the
      // promenade's kerb paint over it.
      if (material.name === 'promenade') patchSurface(material, 'paving');
      if (material.name === 'wall') patchSurface(material, 'wall');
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

/** A tile fetched and decoded: once, then the same promise (a failed one is forgotten). `stones` is area.json's count of
 *  the tile's tetrapods: only a tile that has some requests its `.tet` (105 tiles were asked for one, and 10 have one), and
 *  the file must hold exactly that many units (tileTetrapods). A failed stone fetch fails the tile, so the normal retry
 *  brings it back: it is never cached as "no stone". */
// The area's version rides on every URL, so a browser holding an older tile never mixes formats with newer code.
function loadTile(name: string, stones: number): Promise<Tile> {
  let load = tileLoads.get(name);
  if (!load) {
    load = tracked(async (signal) => {
      // Each file is served gzipped (src/world/packed.ts): inflated here, so the parser sees the bake's own bytes.
      const [glb, bytes, tet] = await Promise.all([
        fetched(`${ROOT}tiles/${name}.glb?v=${AREA_VERSION}`, signal).then((r) => r.arrayBuffer()).then((body) => inflate(body, `${name}.glb`)),
        fetched(`${ROOT}tiles/${name}.col?v=${AREA_VERSION}`, signal).then((r) => r.arrayBuffer()).then((body) => inflate(body, `${name}.col`)),
        // The preview server answers an unknown path with the page itself, so the content type, not the status, says
        // whether this is the stone file: a page where a TDP1 was asked for is a failed load like any other.
        stones === 0
          ? new ArrayBuffer(0)
          : fetched(`${ROOT}tiles/${name}.tet?v=${AREA_VERSION}`, signal).then((r) => {
              if ((r.headers.get('content-type') ?? '').includes('html')) throw new Error(`${ROOT}tiles/${name}.tet: the server answered with a page, not stone`);
              return r.arrayBuffer().then((body) => inflate(body, `${name}.tet`));
            }),
      ]);
      const gltf = await loader.parseAsync(glb, `${ROOT}tiles/`);
      const { ground, kerbs, walls } = decodeCollision(bytes, `${name}.col`);
      return { name, scene: gltf.scene, surface: trimesh(ground, kerbs), walls: trimesh(walls), tetrapods: tileTetrapods(tet, `${name}.tet`, stones) };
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
/**
 * The coast's distance field as it is served (`shore.bin`, tools/bake-world.ts), kept for the page once fetched: the
 * field is a property of the area, and computing it on the main thread was 1.5–2.2 s of every trip (LD1, review item
 * 1). LD1fix (review A1): its bytes are validated, a failure is retried twice with backoff, and the field is AWAITED
 * beside the near tiles before the reveal — a slow download used to leave foam and the near-shore tint missing for
 * visible frames, and a failed one cached null, so every later trip rebuilt the field on the main thread.
 */
let shoreLoad: Promise<ShoreReady> | null = null;
function startShore(signal: AbortSignal): Promise<ShoreReady> {
  return pageShore(
    () => fetched(`${ROOT}${SHORE_FILE}?v=${AREA_VERSION}`, signal).then((r) => r.arrayBuffer()).then((body) => inflate(body, SHORE_FILE)),
    { aborted: () => signal.aborted },
  );
}
function loadAreaJson(): Promise<AreaFile> {
  areaJson ??= tracked(async (signal) => {
    // Started now so it overlaps the area's own fetch and parse, and awaited with the near tiles below.
    shoreLoad ??= startShore(signal);
    const response = await fetched(`${ROOT}area.json?v=${AREA_VERSION}`, signal);
    const file = JSON.parse(await inflateText(await response.arrayBuffer(), 'area.json')) as AreaFile;
    checkAreaVersion(file);
    // S2's QA-only start override, applied here so everything below follows the candidate: the near and ready sets and the
    // start camera (above), the car's spawn (DriveWorld) and the traffic, which seeds around the car. Without `?start=`
    // this is the file itself, so production and the tests are unchanged.
    return started(file);
  }).catch((error: unknown) => {
    areaJson = null;
    throw error;
  });
  return areaJson;
}

const tileSpot = ({ i, j }: { i: number; j: number }) => ({ key: tileName(i, j), x: (i + 0.5) * TILE, z: (j + 0.5) * TILE });
const nearTiles = (file: AreaFile) => nearSet(file.tiles, [file.spawn.position[0], file.spawn.position[2]], NEAR_RADIUS, TILE);

/** The canvas's aspect (the world's stage is the window), for the start camera's frustum; 16:9 before there is a window. */
const aspectOf = (): number => (typeof window === 'undefined' ? 16 / 9 : window.innerWidth / Math.max(1, window.innerHeight));

/**
 * The tiles that make the world ready (G2 fix 2): those near the spawn, which the car's own collision and the stand-ins
 * behind it need, and every tile the START camera sees out to the haze's hiding distance (`readyReach`), so nothing in
 * the opening view is still streaming in when the world is revealed. Not a hand-picked list: S2 moves the start, and it
 * follows area.json's spawn and heading.
 */
function readyTiles(file: AreaFile, aspect: number, tier: FogTier): AreaFile['tiles'] {
  const near = nearTiles(file);
  const seen = new Set(near.map(({ i, j }) => tileName(i, j)));
  const reach = readyReach(tier);
  // The camera that will actually draw the start: a phone held upright is further back and higher (C1 fix 10).
  const opening = openingTiles(file.tiles, startCamera(file.spawn, aspect, CAMERA_NEAR, coarse), reach);
  return [...near, ...opening.filter(({ i, j }) => !seen.has(tileName(i, j)))];
}

/** The tile the car starts on, once it has loaded: what the world compiles shaders from before the rest has arrived. */
export async function spawnTile(): Promise<Tile> {
  const file = await loadAreaJson();
  const [{ i, j, tetrapods }] = nearSet(file.tiles, [file.spawn.position[0], file.spawn.position[2]], 0, TILE);
  return loadTile(tileName(i!, j!), tetrapods);
}

/** area.json, and the tiles ready for this view: the aspect and fog tier of the moment the world opens. */
let newest = 0;
async function load(aspect: number, view: string, tier: FogTier): Promise<LoadedArea> {
  // The page's p60 engine starts with the area (LD1, checkpoint 1's package B): its wasm loads and instantiates while the
  // tiles come in, instead of behind them with the car's rig. It is the same cached load the car awaits.
  void startPageEngine();
  const generation = ++newest;
  const token = counter.begin();
  const area = await counter.count(token, loadAreaJson());
  const near = readyTiles(area, aspect, tier);
  // The loading bar's waterfront stage: the map is in, and these are the tiles it now waits for (L1).
  loadEvent({ kind: 'map', tiles: near.length, view });
  areaFiles.total += near.length;
  let arrived = 0;
  // The coast's field arrives with the near tiles (LD1fix, review A1): both are awaited before the reveal, so the first
  // visible frame already has foam and the near-shore tint. `shore` resolves rather than rejecting (a failure falls back
  // to building the field once).
  const [tiles, shore] = await Promise.all([
    Promise.all(
      near.map(async ({ i, j, tetrapods }) => {
        const name = tileName(i, j);
        const tile = await counter.count(token, loadTile(name, tetrapods));
        loadEvent({ kind: 'tile', done: ++arrived, total: near.length, tile: name, view });
        return tile;
      }),
    ),
    (shoreLoad ??= startShore(new AbortController().signal)),
  ]);
  const shoreField = decodeOrBuild(shore.bytes, area.seaface.revetment as Point2[], area.seaface.kerb as Point2[]);
  // Only the newest view describes the world: a prefetch started from an old aspect (a phone turned landscape before
  // the click) may finish after the world's own recomputation, and must not put its portrait set back on the hooks.
  if (generation === newest) {
    areaQa.readyView = { aspect, reach: readyReach(tier) };
    areaQa.near = near.map(({ i, j }) => tileName(i, j));
    areaQa.total = area.tiles.length;
    areaQa.loaded = () => decoded.size;
  }
  return { area, near: tiles, view, shore: shoreField };
}

type ReadyLoad = { promise: Promise<LoadedArea>; loaded: boolean };

/**
 * The ready sets, one per view the world has opened on. A finished prefetch keeps the set it computed for the tier and
 * aspect of its moment; the world asks again on mount, from the real canvas and its own tier, and the tile promises it
 * shares with the prefetch (`tileLoads`, `areaJson`) make the overlap cost nothing. A failed view is kept until the
 * next world opening (`retry`), so the error boundary sees the same rejection.
 */
const readyViews = new Map<string, ReadyLoad>();
const viewKey = (aspect: number, tier: FogTier): string => `${tier}:${aspect.toFixed(4)}`;

function readyArea(aspect: number, view: string, tier: FogTier): Promise<LoadedArea> {
  let entry = readyViews.get(view);
  if (!entry) {
    const found: ReadyLoad = { promise: load(aspect, view, tier), loaded: false };
    entry = found;
    readyViews.set(view, found);
    found.promise.then(
      () => {
        found.loaded = true;
      },
      // A failed view stays cached, as the old single load did: React's `use` must keep seeing the same rejection (a
      // fresh promise each render would suspend again and hide the failure from the world's error boundary). The next
      // world opening forgets it (`retry`).
      () => undefined,
    );
  }
  return entry.promise;
}

/** The area's ready sets, kept for the next drive; a failed load is forgotten so the next world opening retries it. */
export const area = {
  get: readyArea,
  retry(): void {
    for (const [key, entry] of readyViews) if (!entry.loaded) readyViews.delete(key);
  },
};

/** Starts loading the area for the view a Drive out is about to be pressed in: the world's own load shares it. */
export function prefetchArea(): void {
  const aspect = aspectOf();
  readyArea(aspect, viewKey(aspect, readyTier), readyTier).catch(() => undefined);
}

/**
 * The loaded area for this canvas's view. Suspends while it loads.
 *
 * The view is pinned the first time the world renders: the opening set is chosen once, from the canvas it opened on and
 * the world's tier, and a rotation or a resize later does not choose it again. A live aspect change used to replace
 * `near` while `streamed` stayed, so tiles already attached were joined by a second set of colliders and lamps (and the
 * tiles of the old set that were only in `near` went away) — C1 fix 1.
 */
/**
 * The view one world opened on, pinned once for the whole world: the opening set, the loading bar's waterfront and the
 * area's own load all read the same pair, whichever world component asks first. The pin comes from the CANVAS R3F has
 * measured (see worldView.ts), and stays null until then, so the loading bar never counts a view the world did not open
 * on — a rotation between mount and measurement used to freeze the window's aspect instead (C1 fix 1, round 2).
 */
const usePinnedView = (): WorldView => {
  const size = useThree((state) => state.size);
  // R3F measures the canvas before it renders the canvas's children (Canvas configures its root with the container's
  // size first), so this is the canvas's own aspect; the window's is only a stand-in for a canvas nothing has measured.
  return pinWorldView(size.width > 0 && size.height > 0 ? size.width / size.height : aspectOf());
};

export const useArea = (): LoadedArea => {
  const { aspect, view } = usePinnedView();
  return use(readyArea(aspect, view, readyTier));
};

// The pin's own names come from here (`tier:aspect`) and the world's tier, which this module holds.
setWorldViewKey((aspect) => viewKey(aspect, readyTier));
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

/** A rooftop tank's size: about 1.2 m across and 1.3 m tall (the black plastic ones on Marine Drive's roofs). */
const TANK = { radius: 0.6, height: 1.3, lift: 0.02 } as const;

/**
 * Every tile's tanks, instanced: one geometry and one material for the whole world. The material is the traffic's own
 * instanced `MeshLambertMaterial` (vertex colours, instance colour), so the tanks add no shader program; the white vertex
 * colours are what that program expects, and each instance's own colour is its weathered black.
 */
const tankGeometry = new CylinderGeometry(TANK.radius, TANK.radius, TANK.height, 10, 1);
tankGeometry.setAttribute('color', new Float32BufferAttribute(new Float32Array(tankGeometry.attributes.position.count * 3).fill(1), 3));
// The world's one instanced-Lambert program (instancedLambert.ts): the tanks have no `unpaint` attribute, so they read 0
// and take their instance colour whole, as they always did.
const tankMaterial = patchInstancedLambert(new MeshLambertMaterial({ vertexColors: true }));
const TANK_BLACK = new Color(0x1d1d1f);
const TANK_GREY = new Color(0x55524c);

/**
 * One tile's rooftop tanks, from area.json's `tanks` (x, z, roof, tone, i, j each): a few instances, placed once. The
 * InstancedMesh stands at its tanks' centre (the instances are relative to it) and has its own bounds — the instances',
 * not the one cylinder's — so culling, the haze's bounds and the detail cutoff see it where it is, at its roof's height.
 * The tanks of a tile are the ones whose roof triangles are in it (the bake stores that), so a tank never streams in
 * before the roof under it.
 */
function tankMesh(tanks: number[] | undefined): InstancedMesh | null {
  const count = tanks ? Math.floor(tanks.length / TANKS) : 0;
  if (!tanks || !count) return null;
  const mean = (part: number): number => {
    let sum = 0;
    for (let i = part; i < tanks.length; i += TANKS) sum += tanks[i]!;
    return sum / count;
  };
  const [cx, cy, cz] = [mean(0), mean(2), mean(1)]; // x, roof, z
  const instanced = new InstancedMesh(tankGeometry, tankMaterial, count);
  instanced.position.set(cx, cy, cz);
  const place = new Object3D();
  const color = new Color();
  for (let k = 0; k < count; k++) {
    const at = k * TANKS;
    place.position.set(tanks[at]! - cx, tanks[at + 2]! + TANK.lift + TANK.height / 2 - cy, tanks[at + 1]! - cz);
    place.updateMatrix();
    instanced.setMatrixAt(k, place.matrix);
    instanced.setColorAt(k, color.copy(TANK_BLACK).lerp(TANK_GREY, tanks[at + 3]!));
  }
  instanced.instanceMatrix.needsUpdate = true;
  if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
  // The instances' own bounds, not the geometry's: the tile's tanks are culled where they stand.
  instanced.computeBoundingBox();
  instanced.computeBoundingSphere();
  return instanced;
}

function TileView({ tile: { name, scene, surface, walls, tetrapods }, lamps, tanks }: { tile: Tile; lamps: number[] | undefined; tanks: number[] | undefined }) {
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
  const roof = useMemo(() => tankMesh(tanks), [tanks]);
  // The primitive is not disposed by R3F: release this tile's tank instances, never the shared geometry or material.
  useEffect(() => () => roof?.dispose(), [roof]);
  const detail = useMemo(() => {
    const meshes: { mesh: Mesh; bounds: Bounds }[] = [];
    scene.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh || !FAR_DETAIL.has((mesh.material as Material).name)) return;
      // Once, at attach: a tile never moves, so each frame's cutoff is arithmetic on the box (G2 fixes 4 and 6).
      meshes.push({ mesh, bounds: boundsOf(mesh) });
    });
    // The tanks go at the roof cutoff too, with their own instances' bounds: they stand on roofs that stop being drawn.
    if (roof) meshes.push({ mesh: roof, bounds: boundsOf(roof) });
    return meshes;
  }, [scene, roof]);
  const hidden = useRef(new Map<Mesh, boolean>());
  useCutoff((camera) => {
    // The policy is the target preset's (G2 fix 1), and the measure is its own: the fog's depth along the view axis by
    // day (three's `vFogDepth`), the distance to the mesh at night. The frame's camera is read by `frameView` whichever
    // cutoff asks first; each mesh's box is cached, so nothing here updates a matrix per mesh (G2 fix 6).
    const view = frameView(camera);
    for (const { mesh, bounds } of detail) {
      // The whole mesh goes at the cutoff: the per-mesh detail dither was removed (C1 fix C round 2), because a uniform
      // shared by every tile cannot be set per mesh, and it cost a second variant of every tile material.
      const away = awayAt(boundsAt(bounds, haze, view), hidden.current.get(mesh) ?? false);
      if (hidden.current.get(mesh) === away) continue;
      hidden.current.set(mesh, away);
      mesh.visible = !away;
    }
  });
  return (
    <group>
      <primitive object={scene} />
      {roof && <primitive object={roof} />}
      {tetrapods.length > 0 && <Tetrapods units={tetrapods} name={name} />}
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
  const loaded = useArea();
  const { area: file, near, view, shore } = loaded;
  const { gl, scene, camera } = useThree();
  const [streamed, setStreamed] = useState<Tile[]>([]);
  const [attacher, setAttacher] = useState<ReturnType<typeof createAttacher<Tile>> | null>(null);

  // The loading bar counts this view's files, and only this view's: named here, from the canvas and tier the world opened
  // on, so a prefetch in the other aspect cannot complete this drive's waterfront count (C1 fix 4).
  useEffect(() => loadEvent({ kind: 'view', view }), [view]);

  useEffect(() => {
    areaQa.attached = near.length;
    return () => releaseTiles(decoded.values());
  }, [near]);

  // The coast's distance field — the foam's, the near-shore water's and the paving's road-side strip — is baked from the
  // area's two lines when they arrive (src/world/shoreTexture.ts): one texture, one fetch a fragment. LD1fix: it was
  // awaited with the near tiles (load), so it is ready for the first visible frame; the data lives for the page.
  useEffect(() => {
    applyShoreField(shore);
    return () => releaseShoreField();
  }, [shore]);

  // The parts every tile shares and the page keeps — the tanks' model and material, the stone's models and material, and the
  // promenade's figures and their material — are no tile's: freed when the area closes, or three's 'dispose' listeners on them
  // keep every closed world's renderer, and its WebGL context, alive (leak.spec). Their arrays stay, for the next world to
  // upload.
  useEffect(
    () => () => {
      tankGeometry.dispose();
      tankMaterial.dispose();
      releaseStoneModels();
      releasePeopleModels();
    },
    [],
  );

  useEffect(() => {
    if (!streaming) return;
    const rest = file.tiles.filter((tile) => !near.some(({ name }) => name === tileName(tile.i, tile.j))).map(tileSpot);
    // A streamed tile's own count says whether it has stone at all: the `.tet` is fetched for those ten, not for 105.
    const stones = new Map(file.tiles.map(({ i, j, tetrapods }) => [tileName(i, j), tetrapods]));
    const streamer = createStreamer<Tile>({
      tiles: rest,
      load: (key) => loadTile(key, stones.get(key) ?? 0),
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
    // L2: the tile's materials are the shared world materials CompileWorld already compiled, so attaching compiles
    // nothing new (and there is one compile owner: no compileAsync per tile here).
    const attach = createAttacher<Tile>(
      streamer,
      async () => undefined,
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
  // Each tile's rooftop tanks, x, z, roof, tone, i, j each, from the area's list by the tile its roof is in: a tank
  // belongs to the tile whose roof triangles carry it, not to the tile its own centre happens to fall in.
  const rooftop = useMemo(() => {
    const byTile = new Map<string, number[]>();
    for (let k = 0; k + TANKS <= file.tanks.length; k += TANKS) {
      const name = tileName(file.tanks[k + 4]!, file.tanks[k + 5]!);
      byTile.set(name, [...(byTile.get(name) ?? []), ...file.tanks.slice(k, k + TANKS)]);
    }
    return byTile;
  }, [file]);
  const names = useMemo(() => [...near, ...streamed].map(({ name }) => name), [near, streamed]);
  // The promenade's people and furniture (PE1): placed by the bake along the sea face's kerb line, which the walkers read
  // back to say where they have walked to.
  const promenade = useMemo(() => promenadeLine(file.seaface.kerb), [file]);
  return (
    <>
      {lights && <StreetLights lamps={file.lamps} tiles={names} tier={lights.tier} state={lights.state} />}
      <StandIns parts={stand} pending={pendingNames} />
      {near.map((tile) => (
        <TileView key={tile.name} tile={tile} lamps={posts.get(tile.name)} tanks={rooftop.get(tile.name)} />
      ))}
      {streamed.map((tile) => (
        <TileView key={tile.name} tile={tile} lamps={posts.get(tile.name)} tanks={rooftop.get(tile.name)} />
      ))}
      {/* The planted median between the carriageways, as the bake placed it (MEDIAN numbers a piece). */}
      <Median pieces={file.median} />
      {/* The promenade's people, seated on the wall or walking it, and the benches and bins on its road side (PE1). */}
      <People people={file.people} street={file.street} promenade={promenade} />
    </>
  );
}
