// What CompileWorld hands the scheduler (plan M3 L2, fixed in L2b). three compiles an object's children recursively and
// keys programs by the material/geometry/light state, so the work must be childless representatives (the hood's primer
// children are not another program), deduped by three's real cache key, with the textures inside shader uniforms queued
// too — not just the direct material maps.
import { describe, expect, it } from 'vitest';
import { BufferGeometry, Group, Mesh, MeshStandardMaterial, ShaderMaterial, Texture, type Camera, type Material, type Object3D, type Scene, type WebGLRenderer } from 'three';
import { createCompileScheduler, type CompileHost } from './compileScheduler';
import { keysOf, programKeysOf, sceneWork } from './CompileWorld';
import { listPrograms, recordFirstUse, recordGateEnd, recordLink, resetInventory } from './programInventory';

type Fake = { gl: WebGLRenderer; programs: Map<Material, string> };

/** A renderer stub: three's properties hold the material's current program key once the test says it is linked. */
function fakeRenderer(keys: Map<Material, string>): Fake {
  return {
    programs: keys,
    gl: {
      properties: {
        get: (material: Material) => ({ currentProgram: keys.has(material) ? { cacheKey: keys.get(material) } : undefined }),
      },
    } as unknown as WebGLRenderer,
  };
}

describe("the drive world's compile work", () => {
  it('compiles childless representatives, deduped by the real program key', () => {
    const a = new MeshStandardMaterial({ name: 'blinn10-paint' });
    const b = new MeshStandardMaterial({ name: 'blinn8-paint' });
    const scene = new Group();
    const parent = new Mesh(new BufferGeometry(), a);
    parent.add(new Mesh(new BufferGeometry(), new MeshStandardMaterial({ name: 'primer' })));
    scene.add(parent);
    scene.add(new Mesh(new BufferGeometry(), b));
    // Both paint panels link the same program: one work item, keyed by three's key, and it has no children.
    const { gl } = fakeRenderer(new Map<Material, string>());
    const work = sceneWork(gl, scene, new Map());
    const programs = work.filter((item) => item.kind === 'program');
    // Three materials: the two paint panels and the primer child (its own material, compiled on its own, never as a
    // recursive extra of the hood's paint compile). Every representative is childless.
    expect(programs).toHaveLength(3);
    expect(programs.every((item) => item.object.children.length === 0)).toBe(true);
    expect(programs.map((item) => (item.kind === 'program' ? item.material?.name : ''))).toEqual(['blinn10-paint', 'primer', 'blinn8-paint']);

    const linked = new Map<Material, string>([
      [a, 'same-key'],
      [b, 'same-key'],
    ]);
    const after = fakeRenderer(linked);
    const deduped = sceneWork(after.gl, scene, new Map()).filter((item) => item.kind === 'program');
    // The two panels are one program (three's key); the primer is still its own (it has a different side and no map).
    expect(deduped).toHaveLength(2);
    expect(deduped.map((item) => item.key)).toContain('program:same-key');
  });

  it('gives the sea face’s patched surfaces a compile entry of their own, behind the loading screen', () => {
    // The promenade and the wall are standard materials whose source is patched (src/world/surface.ts): grouping them with
    // the plain world:standard program dropped their link from the schedule, so the patch linked on first sight of the
    // promenade — late in the drive.
    const plain = new MeshStandardMaterial({ name: 'road' });
    const patched = new MeshStandardMaterial({ name: 'promenade' });
    patched.userData.surfacePatched = true;
    const wall = new MeshStandardMaterial({ name: 'wall' });
    wall.userData.surfacePatched = true;
    const scene = new Group();
    scene.add(new Mesh(new BufferGeometry(), plain));
    scene.add(new Mesh(new BufferGeometry(), patched));
    scene.add(new Mesh(new BufferGeometry(), wall));
    const { gl } = fakeRenderer(new Map<Material, string>());
    const programs = sceneWork(gl, scene, new Map()).filter((item) => item.kind === 'program');
    // Two entries, not one: the plain world program and the patched one (which the promenade and the wall share).
    expect(programs.map((item) => item.key)).toEqual(['program:world:standard', 'program:world:surface']);
    expect(programs.map((item) => item.family)).toEqual(['world:standard', 'world:surface']);
    const surface = programs.find((item) => item.key === 'program:world:surface');
    expect((surface as { material?: Material }).material).toBe(patched);
  });

  it('queues textures inside shader uniforms, not only direct material maps', () => {
    const map = new Texture();
    map.name = 'direct';
    const uniform = new Texture();
    uniform.name = 'uniform';
    const standard = new MeshStandardMaterial({ name: 'trim', map });
    const shader = new ShaderMaterial({ uniforms: { tint: { value: uniform } } });
    const scene = new Group();
    scene.add(new Mesh(new BufferGeometry(), standard));
    scene.add(new Mesh(new BufferGeometry(), shader));
    const { gl } = fakeRenderer(new Map());
    const textures = sceneWork(gl, scene, new Map())
      .filter((item) => item.kind === 'texture')
      .map((item) => (item.kind === 'texture' ? item.texture.name : ''));
    expect(textures).toContain('direct');
    expect(textures).toContain('uniform');
  });
});

/** Frames the test drives by hand: the scheduler asks for the next one itself. */
function frames() {
  let queued: FrameRequestCallback | null = null;
  return {
    raf: (callback: FrameRequestCallback): number => ((queued = callback), 1),
    cancelRaf: (): void => {
      queued = null;
    },
    frame(): boolean {
      const callback = queued;
      queued = null;
      callback?.(0);
      return callback !== null;
    },
  };
}

describe('the compile queue (C1 fix 6)', () => {
  it('submits each program once: a linked material does not re-enter the queue under its real key', async () => {
    const paint = new MeshStandardMaterial({ name: 'paint' });
    const trim = new MeshStandardMaterial({ name: 'trim' });
    const scene = new Group();
    scene.add(new Mesh(new BufferGeometry(), paint));
    scene.add(new Mesh(new BufferGeometry(), trim));
    // three's own program key per material, set by the renderer as it links it: two distinct programs.
    const programs = new Map<Material, string>();
    const compiled: string[] = [];
    const link = (object: Object3D): void => {
      const material = (object as Mesh).material as Material;
      programs.set(material, `cache-${material.name}`);
      compiled.push(material.name);
    };
    const gl = {
      properties: { get: (material: Material) => ({ currentProgram: programs.has(material) ? { cacheKey: programs.get(material) } : undefined }) },
      getContext: () => ({ isContextLost: () => false }),
      compile: link,
      compileAsync: (object: Object3D) => (link(object), Promise.resolve(undefined)),
      initTexture: () => undefined,
      extensions: { has: () => false },
    } as unknown as WebGLRenderer & CompileHost;
    const representatives = new Map<Material, Object3D>();
    const steps: string[] = [];
    const frames_ = frames();
    let finished = false;
    const scheduler = createCompileScheduler({
      renderer: gl,
      camera: {} as Camera,
      scene: scene as unknown as Scene,
      parallel: false,
      next: () => sceneWork(gl, scene, representatives),
      complete: () => true,
      resolve: (work) => programKeysOf(gl, work.material),
      raf: frames_.raf,
      cancelRaf: frames_.cancelRaf,
      hooks: {
        onProgram: (work) => steps.push(work.key),
        onFinish: () => {
          finished = true;
        },
      },
    });
    scheduler.start();
    for (let n = 0; n < 12 && !finished; n++) {
      if (!frames_.frame()) break;
      await Promise.resolve();
      await Promise.resolve();
    }
    // Each material compiled once, not twice: without the shared `program:` namespace its resolved key was a new one and
    // the queue took it back.
    expect(compiled.sort()).toEqual(['paint', 'trim']);
    // The two programs are scheduled, resolved and deduped under one namespace.
    expect(steps).toHaveLength(2);
    expect(
      sceneWork(gl, scene, new Map())
        .filter((work) => work.kind === 'program')
        .map((work) => work.key)
        .sort(),
    ).toEqual(['program:cache-paint', 'program:cache-trim']);
    // The queue's namespace (what it schedules and dedupes by) beside three's raw key (what the inventory records).
    expect(programKeysOf(gl, paint)).toEqual(['program:cache-paint']);
    expect(keysOf(gl, paint)).toEqual(['cache-paint']);
    expect(finished).toBe(true);
  });
});

describe('the compile queue and a program still linking (C1 fix 6, round 2)', () => {
  it('does not submit a program again under its cache key while its link is outstanding', async () => {
    const paint = new MeshStandardMaterial({ name: 'paint' });
    const trim = new MeshStandardMaterial({ name: 'trim' });
    const scene = new Group();
    scene.add(new Mesh(new BufferGeometry(), paint));
    scene.add(new Mesh(new BufferGeometry(), trim));
    // three's compileAsync runs compile() synchronously and only then waits for the driver: the material's program (and
    // its cache key) is there on the next frame, while the link is still outstanding.
    const programs = new Map<Material, string>();
    const compiled: string[] = [];
    const waiting: (() => void)[] = [];
    const link = (object: Object3D): void => {
      const material = (object as Mesh).material as Material;
      programs.set(material, `cache-${material.name}`);
      compiled.push(material.name);
    };
    const gl = {
      properties: { get: (material: Material) => ({ currentProgram: programs.has(material) ? { cacheKey: programs.get(material) } : undefined }) },
      getContext: () => ({ isContextLost: () => false }),
      compile: link,
      compileAsync: (object: Object3D) => (link(object), new Promise<void>((resolve) => waiting.push(resolve))),
      initTexture: () => undefined,
      extensions: { has: () => true },
    } as unknown as WebGLRenderer & CompileHost;
    const representatives = new Map<Material, Object3D>();
    const frames_ = frames();
    let finished = false;
    const scheduler = createCompileScheduler({
      renderer: gl,
      camera: {} as Camera,
      scene: scene as unknown as Scene,
      parallel: true,
      // Room for more programs than there are: a later frame can still submit one.
      limit: 3,
      next: () => sceneWork(gl, scene, representatives),
      complete: () => true,
      resolve: (work) => keysOf(gl, work.material).map((key) => `program:${key}`),
      raf: frames_.raf,
      cancelRaf: frames_.cancelRaf,
      hooks: {
        onFinish: () => {
          finished = true;
        },
      },
    });
    scheduler.start();
    // Several frames with both links still outstanding: neither representative is handed over a second time.
    for (let n = 0; n < 4; n++) {
      expect(frames_.frame()).toBe(true);
      await Promise.resolve();
    }
    expect(compiled.sort()).toEqual(['paint', 'trim']);
    expect(scheduler.state().total).toBe(2);
    for (const resolve of waiting.slice()) resolve();
    for (let n = 0; n < 8 && !finished; n++) {
      await Promise.resolve();
      await Promise.resolve();
      frames_.frame();
    }
    expect(compiled.sort()).toEqual(['paint', 'trim']);
    expect(finished).toBe(true);
  });
});

describe('the program inventory and the scheduler (C1 fix 6, round 2)', () => {
  it('records a link under three’s own key, so a link and its resident program are one row', () => {
    const paint = new MeshStandardMaterial({ name: 'paint' });
    const cacheKey = 'cache-paint';
    const gl = {
      properties: { get: (material: Material) => (material === paint ? { currentProgram: { cacheKey } } : {}) },
      info: { programs: [{ cacheKey }] },
    } as unknown as WebGLRenderer;
    // The queue's namespace is its own; what the inventory records is three's raw key, the one `gl.info.programs` holds.
    expect(keysOf(gl, paint)).toEqual([cacheKey]);
    resetInventory();
    for (const key of keysOf(gl, paint)) recordLink({ key, family: 'f', material: 'paint', type: 'MeshStandardMaterial', ms: 12, at: 100 });
    recordGateEnd(200);
    recordFirstUse(gl, 240);
    const rows = listPrograms(gl);
    // One row, not two: the recorded link is the resident program, and its first use is the link's own.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: cacheKey, linkMs: 12, at: 100, firstUseAt: 240 });
  });
});
