// The world's compile owner (plan M3 L2, fixed in L2b). It replaced the early compile and WorldReady's own: one
// scheduler starts as soon as the canvas exists and compiles up to `compileK()` distinct programs at once (one a frame
// without KHR), then uploads one texture a frame, and only then lets WorldReady draw. The World is paused throughout,
// so these are the browser's frames and the loading screen's: the GPU process and the main thread are never handed all
// the work at once.
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import {
  BufferGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Line,
  LineSegments,
  Matrix4,
  Mesh,
  Points,
  Sprite,
  SpotLight,
  type SpriteMaterial,
  type Material,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { mark } from './driveMarks';
import { compileProgram, textureUploaded } from './loadMarks';
import { createCompileScheduler, hasParallelCompile, type CompileWork } from './compileScheduler';
import type { CompileGate } from './compileGate';
import { WORLD_MESHES } from './manifest';
import { recordGateEnd, recordLink, resetInventory } from './programInventory';
import { surfacePatched } from './surface';
import { compileK } from '../qa';

/** Which family a material compiles with: the world's tile materials share one, everything else is its own so a family
 *  is never more than one program (the car's many materials must not link all at once). */
function familyOf(material: Material): string {
  if (material.name === 'building') return 'world:windows';
  if (surfacePatched(material)) return 'world:surface';
  if ((WORLD_MESHES as readonly string[]).includes(material.name)) return 'world:standard';
  return `${material.type}:${material.name || material.uuid}`;
}

type Program = { cacheKey?: string };

/** The real program a material draws with now, if it has one: its key is three's own cache key, not a material uuid. */
function programOf(gl: WebGLRenderer, material: Material): Program | undefined {
  const properties = (gl as unknown as { properties: { get(material: Material): { currentProgram?: Program } } }).properties;
  return properties.get(material).currentProgram;
}

/** A program key in the scheduler's one namespace: what it is scheduled under and what it resolves to are the same
 *  string, so a submitted program cannot come back on a later frame as a new one (C1 fix 6). */
const programKey = (cacheKey: string): string => (cacheKey.startsWith('program:') ? cacheKey : `program:${cacheKey}`);

/** A material's compile key: its actual program key once linked, its uuid while unknown (the scheduler dedupes later). */
function keyOf(gl: WebGLRenderer, material: Material): string {
  const cacheKey = programOf(gl, material)?.cacheKey;
  return cacheKey ? programKey(cacheKey) : programKey(material.uuid);
}

/**
 * The real program keys a just-linked material made: three's own cache keys, in the shape `gl.info.programs` and the
 * inventory have them, so a recorded link and the resident program are one row (C1 fix 6). The scheduler puts them in
 * its own namespace with `programKeysOf`, so a submitted program cannot come back as a new one.
 */
export function keysOf(gl: WebGLRenderer, material: Material | undefined): string[] {
  if (!material) return [];
  const cacheKey = programOf(gl, material)?.cacheKey;
  return cacheKey ? [cacheKey] : [];
}

/** The scheduler's view of `keysOf`: the same program keys in its one `program:` namespace. */
export const programKeysOf = (gl: WebGLRenderer, material: Material | undefined): string[] => keysOf(gl, material).map(programKey);

export type Drawable = Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isLineSegments?: boolean; isSprite?: boolean; isInstancedMesh?: boolean; geometry?: BufferGeometry; material?: Material | Material[] };

/** A childless representative of a drawable: same geometry (or none), same drawable type and instancing, same material.
 *  three compiles children recursively, and the hood's primer children are not another program; compiling only the
 *  drawable itself stops the overcount at the source. */
export function representative(drawable: Drawable, material: Material): Object3D {
  const geometry = drawable.geometry ?? new BufferGeometry();
  if (drawable.isInstancedMesh) {
    const source = drawable as InstancedMesh;
    const instance = new InstancedMesh(geometry, material, 1);
    instance.setMatrixAt(0, new Matrix4());
    instance.instanceMatrix.needsUpdate = true;
    // An instancedColor (traffic's per-vehicle colours) is a program key of its own: a representative without it compiles
    // a different program than the first draw uses, and that link lands after the scheduler is done (L3 fix 7).
    if (source.instanceColor) instance.instanceColor = new InstancedBufferAttribute(new Float32Array(source.instanceColor.itemSize), source.instanceColor.itemSize);
    return instance;
  }
  if (drawable.isPoints) return new Points(geometry, material);
  if (drawable.isSprite) return new Sprite(material as SpriteMaterial);
  if (drawable.isLineSegments) return new LineSegments(geometry, material);
  if (drawable.isLine) return new Line(geometry, material);
  return new Mesh(geometry, material);
}

/** A texture a material or a shader uniform refers to, if the value is one. */
function textureOf(value: unknown): Texture | null {
  if (!value || typeof value !== 'object') return null;
  const texture = value as Texture;
  return texture.isTexture ? texture : null;
}

/** Every texture a material refers to: its own maps and the textures inside a shader's uniforms (nested, not just
 *  `map`/`normalMap`). three also looks up its DFG LUT on first use, which is not an upload; the e2e upload count and
 *  this queue together are what proves nothing large is left for the first draw. */
function texturesOf(material: Material): Texture[] {
  const found: Texture[] = [];
  const add = (value: unknown): void => {
    const texture = textureOf(value);
    if (texture) found.push(texture);
  };
  for (const value of Object.values(material) as unknown[]) add(value);
  const uniforms = (material as Material & { uniforms?: Record<string, { value?: unknown }> }).uniforms;
  if (uniforms) {
    for (const uniform of Object.values(uniforms)) {
      add(uniform?.value);
      if (Array.isArray(uniform?.value)) for (const item of uniform.value) add(item);
    }
  }
  return found;
}

/** Every program and texture currently in the scene, deduped by the real program key: the world's tile materials to the
 *  two world programs, any other material by three's cache key, and textures by their own identity. */
export function sceneWork(gl: WebGLRenderer, scene: Object3D, representatives: Map<Material, Object3D>): CompileWork[] {
  const seen = new Set<string>();
  const work: CompileWork[] = [];
  const materials = new Map<Material, Object3D>();
  scene.traverse((object) => {
    // Points and lines draw too (drei's stars are a Points): their materials are programs like any other.
    const drawable = object as Drawable;
    if (!(drawable.isMesh || drawable.isPoints || drawable.isLine || drawable.isSprite) || !drawable.material) return;
    for (const material of Array.isArray(drawable.material) ? drawable.material : [drawable.material]) if (!materials.has(material)) materials.set(material, object);
  });
  for (const [material, object] of materials) {
    // The key the scheduler will see: three's own program key once the material has linked, its uuid before that — except
    // for the world's meshes, whose key is their family, and the sea face's patched surfaces, which have one of their own.
    const world = (WORLD_MESHES as readonly string[]).includes(material.name);
    const patched = surfacePatched(material);
    const key = patched ? 'program:world:surface' : world && material.name !== 'building' ? 'program:world:standard' : world ? 'program:world:windows' : keyOf(gl, material);
    if (seen.has(key)) continue;
    seen.add(key);
    let rep = representatives.get(material);
    if (!rep) {
      rep = representative(object as Drawable, material);
      representatives.set(material, rep);
    }
    // The world's tile materials share their programs (`Area.tsx`), so one representative is enough even if their keys
    // differ for a frame; otherwise three's own key is what dedupes. The sea face's patched surfaces (promenade, wall)
    // are standard materials whose SOURCE is not: they get a key of their own, so the plain standard program and the
    // patched one are two compile entries and the patch links behind the loading screen, not on first sight of the
    // promenade.
    work.push({ kind: 'program', key, family: familyOf(material), object: rep, material });
  }
  for (const material of materials.keys()) {
    for (const texture of texturesOf(material)) {
      const key = `texture:${texture.uuid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      work.push({ kind: 'texture', key, family: `texture:${texture.uuid}`, texture });
    }
  }
  return work;
}

/** One spot light in the scene while a program links: the car's headlight changes every lit material's key, and the
 *  car may not have mounted yet. The stand-in makes the count final (one) either way; it is removed as soon as the
 *  synchronous part of the compile is done, so the world never draws with it. */
function withOneSpot<T>(scene: Object3D, run: () => T): T {
  let spot = false;
  scene.traverse((object) => {
    if ((object as SpotLight).isSpotLight) spot = true;
  });
  const stand = spot ? null : new SpotLight();
  if (stand) scene.add(stand);
  try {
    return run();
  } finally {
    if (stand) scene.remove(stand);
  }
}

/**
 * Mounted in the world's own canvas, outside the physics' Suspense so it runs while the area and the car still load.
 * It hands the scheduler the live scene each frame; WorldReady tells the gate that everything has mounted, and waits.
 */
export function CompileWorld({ gate }: { gate: CompileGate }) {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);

  useEffect(() => {
    resetInventory();
    const representatives = new Map<Material, Object3D>();
    const scheduler = createCompileScheduler({
      renderer: gl,
      camera,
      scene,
      parallel: hasParallelCompile(gl),
      limit: compileK(),
      next: () => sceneWork(gl, scene, representatives),
      complete: () => gate.isComplete(),
      resolve: (work) => programKeysOf(gl, work.material),
      aroundCompile: (run) => withOneSpot(scene, run),
      hooks: {
        onStart: (total) => {
          // L1: the graphics stage's total is the work the scheduler knows it has (it can grow as the car mounts).
          compileProgram(0, total);
        },
        onProgram: (work, done, total, ms) => {
          compileProgram(done, total);
          mark(`compile:${done}`);
          // The inventory keys its rows by three's own cache key (the one `gl.info.programs` holds), never by the queue's
          // namespaced one: otherwise every recorded program is a second row beside the resident one (C1 fix 6).
          for (const key of keysOf(gl, work.material)) {
            recordLink({
              key,
              family: work.family,
              material: work.material?.name || work.material?.uuid || work.key,
              type: work.material?.type ?? 'program',
              ms,
              at: performance.now(),
            });
          }
        },
        onTexture: (work, done, total) => {
          textureUploaded(done, total);
          void work;
        },
        onError: (error) => gate.fail(error),
        onFinish: () => {
          recordGateEnd(performance.now());
          gate.finish();
        },
      },
    });
    // The real lights (runek's pool, the streetlights' emitters) mount in this same commit, after this effect. Compile
    // nothing until the pool is in the scene: a lit material compiled without it is a program key with the wrong light
    // count, and the first draw would link the right one, blocking the frame the gate is meant to protect. There is no
    // frame-count escape: a world that never gets its pool never compiles, and its gate never publishes readiness.
    let cancelled = false;
    const startWhenLit = (): void => {
      if (cancelled) return;
      if (scene.getObjectByName('runek:lights')) scheduler.start();
      else requestAnimationFrame(startWhenLit);
    };
    startWhenLit();
    return () => {
      cancelled = true;
      scheduler.stop();
      representatives.clear();
    };
  }, [gl, scene, camera, gate]);
  return null;
}
