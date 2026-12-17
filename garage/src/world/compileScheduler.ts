// The drive's compile scheduler (plan M3 L2, fixed in L2b): one owner for every shader link and every texture upload,
// spread over frames so the loading screen keeps painting while the GPU process works. It is driven by the browser's own
// requestAnimationFrame (the runek <World> is paused while the world loads) and it compiles against the final scene —
// the real lights, the environment map, the car, the traffic — so no program is linked twice with different keys.
//
// With KHR_parallel_shader_compile up to `limit` distinct programs may be outstanding at once: each link runs off the
// main thread and the scheduler polls (through three's compileAsync) before admitting more. That restores the driver's
// parallel compile without ever handing it the whole scene in one frame. Textures are still one per frame, even while
// links are outstanding: `renderer.initTexture` uploads a whole KTX2 mip chain synchronously, and the car's are the long
// task the plan names. Without the extension three links synchronously inside `compile`, so it takes one program per
// frame, which is the smallest step that can still paint.
//
// A failed link or upload is not a finished one: the scheduler stops, starts nothing more, and reports the error to the
// world's failure path (there is no way back to a usable renderer), rather than counting it and letting the gate resolve.
//
// The scheduler owns no scene knowledge: a source says what is still outstanding (`next`) and whether everything is
// mounted (`complete`). That keeps it testable on a fake renderer, and lets CompileWorld hand it the live scene and its
// textures as they arrive.

import type { Camera, Material, Object3D, Scene, Texture, WebGLRenderer } from 'three';

/** One thing to compile (a representative object for a program) or upload (a texture). */
export type CompileWork =
  | { kind: 'program'; key: string; family: string; object: Object3D; material?: Material }
  | { kind: 'texture'; key: string; family: string; texture: Texture };

/** What the scheduler needs of the renderer (three's WebGLRenderer, or a fake in tests). */
export type CompileHost = {
  getContext(): { isContextLost(): boolean };
  compile(object: Object3D, camera: Camera, scene: Scene): void;
  compileAsync(object: Object3D, camera: Camera, scene: Scene): Promise<unknown>;
  initTexture(texture: Texture): void;
  extensions: { has?(name: string): boolean; get?(name: string): unknown };
};

export type CompileHooks = {
  /** The first work appeared: how much the graphics stage waits for (it can grow as the car mounts). */
  onStart?(total: number): void;
  /** One program (family) finished, `done` of `total`, after `ms` of production link/first use. */
  onProgram?(work: CompileWork & { kind: 'program' }, done: number, total: number, ms: number): void;
  /** One texture finished, `done` of `total`. */
  onTexture?(work: CompileWork & { kind: 'texture' }, done: number, total: number): void;
  /** A link or upload failed: nothing more starts, and `onFinish` is never called. */
  onError?(error: unknown): void;
  /** Everything the source knows is done, and the source is complete. */
  onFinish?(): void;
};

export type CompileSchedulerOptions = {
  renderer: CompileHost;
  camera: Camera;
  scene: Scene;
  /** Whether KHR_parallel_shader_compile is present: several programs outstanding, or one program a frame. */
  parallel: boolean;
  /** How many distinct programs may be outstanding at once (bounded parallelism). One without the extension. */
  limit?: number;
  /** Everything still outstanding, as the scene is now; keys dedupe it. */
  next(): CompileWork[];
  /** Whether every source has mounted (the area and the car are in): when true, the scheduler drains and finishes. */
  complete(): boolean;
  /** After a program links, the real program key(s) it made, so variants dedupe on the key three actually used. */
  resolve?(work: CompileWork & { kind: 'program' }): readonly string[];
  hooks?: CompileHooks;
  /** `requestAnimationFrame` / `cancelAnimationFrame` (a fake in tests). */
  raf?(callback: FrameRequestCallback): number;
  cancelRaf?(handle: number): void;
  /** Runs a synchronous compile step; used by CompileWorld to keep a stand-in spotlight in the scene (one light count). */
  aroundCompile?<T>(run: () => T): T;
  /** The clock the production link time is measured with (a fake in tests). */
  clock?(): number;
};

export type CompileScheduler = {
  /** Starts on the next frame. */
  start(): void;
  /** Stops, and ignores a compile already under way (the world closed): no callback after this. */
  stop(): void;
  state(): { done: number; total: number; started: boolean; finished: boolean; failed: boolean; outstanding: number };
};

/** Is KHR_parallel_shader_compile there? three reports it through the renderer's extensions. */
export function hasParallelCompile(renderer: Pick<WebGLRenderer, 'extensions'> | CompileHost): boolean {
  const extensions = renderer.extensions;
  if (typeof extensions.has === 'function') return extensions.has('KHR_parallel_shader_compile');
  return extensions.get?.('KHR_parallel_shader_compile') != null;
}

/** The scheduler: see the module comment. `next` may return the same key on several frames; it is compiled once. */
export function createCompileScheduler(options: CompileSchedulerOptions): CompileScheduler {
  const raf = options.raf ?? ((callback: FrameRequestCallback) => requestAnimationFrame(callback));
  const cancelRaf = options.cancelRaf ?? ((handle: number) => cancelAnimationFrame(handle));
  const around = options.aroundCompile ?? (<T>(run: () => T): T => run());
  const hooks = options.hooks ?? {};
  const limit = options.parallel ? Math.max(1, Math.floor(options.limit ?? 1)) : 1;
  // The keys handed to the renderer, under whatever name the source gave them (a material's uuid before it links, its
  // program key after): each is submitted once, and the program's real key joins them when it resolves (C1 fix 6).
  const submitted = new Set<string>();
  // The program keys that have linked already: a later variant of one is not another step of the bar.
  const linked = new Set<string>();
  let handle: number | null = null;
  let stopped = false;
  let started = false;
  let finished = false;
  let failed = false;
  let done = 0;
  let total = 0;
  // Link calls started and not yet resolved: the ones the KHR poll is waiting on.
  let outstanding = 0;
  const startedAt = new Map<string, number>();
  const clock = options.clock ?? (() => performance.now());

  const state = () => ({ done, total, started, finished, failed, outstanding });

  const finish = (): void => {
    if (finished) return;
    finished = true;
    stopped = true;
    if (handle !== null) {
      cancelRaf(handle);
      handle = null;
    }
    // A world with nothing to compile still reports its graphics stage once, so the bar can hand over to Ready.
    if (!started) {
      started = true;
      hooks.onStart?.(0);
    }
    hooks.onFinish?.();
  };

  /** A failure is final for this world: stop, tell the world, never finish. */
  const fail = (error: unknown): void => {
    if (finished || failed) return;
    failed = true;
    finished = true;
    stopped = true;
    if (handle !== null) {
      cancelRaf(handle);
      handle = null;
    }
    hooks.onError?.(error);
  };

  const schedule = (): void => {
    if (!stopped && !finished && handle === null) handle = raf(() => void tick());
  };

  const succeed = (work: CompileWork): void => {
    if (stopped) return;
    if (work.kind === 'program') outstanding = Math.max(0, outstanding - 1);
    // Dedupe on the program key three actually made: two materials that share a program count once, and a later
    // variant of a key already linked is not another step of the bar.
    const keys = work.kind === 'program' ? (options.resolve?.(work) ?? []) : [];
    let duplicate = false;
    for (const key of keys) {
      if (linked.has(key)) duplicate = true;
      linked.add(key);
      // Its real key is a submitted program too: what the source reports next must not hand it over again.
      submitted.add(key);
    }
    if (duplicate) {
      // It was not a program of its own: take the step back off the bar, never below what has finished.
      total = Math.max(done, total - 1);
    } else {
      done += 1;
      if (work.kind === 'program') {
        const at = clock();
        hooks.onProgram?.(work, done, total, Math.max(0, at - (startedAt.get(work.key) ?? at)));
      } else hooks.onTexture?.(work, done, total);
    }
    schedule();
  };

  const launch = (work: CompileWork): void => {
    submitted.add(work.key);
    if (work.kind === 'program') {
      outstanding += 1;
      startedAt.set(work.key, clock());
    }
    let result: Promise<unknown>;
    try {
      // The synchronous part happens inside `around` (the stand-in light is only in the scene for it); compileAsync's
      // link then runs on the driver and resolves when KHR says it is complete.
      result = around(() => {
        if (work.kind === 'texture') return Promise.resolve(options.renderer.initTexture(work.texture));
        if (options.parallel) return options.renderer.compileAsync(work.object, options.camera, options.scene);
        // No KHR: three links synchronously, so compile (not compileAsync, which would poll a completion that never comes).
        options.renderer.compile(work.object, options.camera, options.scene);
        return Promise.resolve();
      });
    } catch (error) {
      fail(error);
      return;
    }
    // three assigns the representative's `currentProgram` inside the synchronous part of compile/compileAsync, while the
    // link it is waiting on is still outstanding. The key the source reports from the next frame on is therefore already
    // known here: record it now, or a later frame with parallel capacity hands the same program over again (C1 fix 6).
    if (work.kind === 'program') for (const key of options.resolve?.(work) ?? []) submitted.add(key);
    Promise.resolve(result).then(
      () => succeed(work),
      (error: unknown) => fail(error),
    );
  };

  const tick = (): void => {
    handle = null;
    if (stopped || finished) return;
    if (options.renderer.getContext().isContextLost()) {
      finish();
      return;
    }
    // Dedupe what the source reports now, keeping the source's order (nearest family first, as it hands them over).
    const unique: CompileWork[] = [];
    const here = new Set<string>();
    for (const work of options.next()) {
      if (submitted.has(work.key) || here.has(work.key)) continue;
      here.add(work.key);
      unique.push(work);
    }
    if (unique.length > 0) {
      // The total only grows: a family that mounts later is another program the bar waits for, never a step backwards.
      total = Math.max(total, done + unique.length);
      if (!started) {
        started = true;
        hooks.onStart?.(total);
      }
    }
    // Up to k distinct programs outstanding at once; one a frame when the extension is missing. Textures are always one
    // a frame, and may share a frame with the links' poll — and a texture is never held back by the program room (LD1):
    // the loop used to stop at the first program it had no room for, so an upload queued behind one waited for a later
    // frame, though the upload itself costs one call and never adds to the outstanding links.
    let launchedPrograms = 0;
    let launchedTexture = false;
    const room = limit - outstanding;
    for (const work of unique) {
      if (work.kind === 'program') {
        if (launchedPrograms >= room) continue;
        launch(work);
        launchedPrograms += 1;
        if (failed) return;
      } else if (!launchedTexture) {
        launch(work);
        launchedTexture = true;
        if (failed) return;
      }
    }
    if (launchedPrograms === 0 && !launchedTexture && outstanding === 0 && options.complete()) {
      finish();
      return;
    }
    schedule();
  };

  return {
    start: schedule,
    stop(): void {
      stopped = true;
      if (handle !== null) {
        cancelRaf(handle);
        handle = null;
      }
    },
    state,
  };
}
