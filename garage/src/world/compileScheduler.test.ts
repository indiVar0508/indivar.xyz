// The compile scheduler's own arithmetic (plan M3 L2, fixed in L2b), on a fake renderer: which thing goes next, how
// many links go in a frame, the two link paths, cancellation, never compiling the same key twice, and — the critical
// fix — that a rejected link or a synchronous throw stops the scheduler and reports it instead of being counted as
// success. The real renderer and the scene are exercised by the e2e specs; these tests are about the order and the
// frame boundaries.
import { describe, expect, it, vi } from 'vitest';
import type { Camera, Object3D, Scene, Texture } from 'three';
import { createCompileScheduler, hasParallelCompile, type CompileHost, type CompileWork } from './compileScheduler';

type Deferred = { promise: Promise<unknown>; resolve: () => void; reject: (error: unknown) => void };

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<unknown>((done, fail) => {
    resolve = () => done(undefined);
    reject = fail;
  });
  return { promise, resolve, reject };
}

function fakeRenderer(parallel = true) {
  const calls: string[] = [];
  const textures: string[] = [];
  const pending: Deferred[] = [];
  const host: CompileHost = {
    getContext: () => ({ isContextLost: () => false }),
    compile: (object) => {
      calls.push(object.name);
    },
    compileAsync: (object) => {
      calls.push(object.name);
      const next = deferred();
      pending.push(next);
      return next.promise;
    },
    initTexture: (texture) => {
      textures.push((texture as Texture & { name?: string }).name ?? 'texture');
    },
    extensions: { has: () => parallel },
  };
  return { host, calls, textures, pending };
}

function fakeFrames() {
  let queued: FrameRequestCallback | null = null;
  const raf = (callback: FrameRequestCallback): number => {
    queued = callback;
    return 1;
  };
  const cancelRaf = (): void => {
    queued = null;
  };
  return {
    raf,
    cancelRaf,
    /** Runs the frame the scheduler asked for (and returns whether there was one). */
    frame(): boolean {
      const callback = queued;
      queued = null;
      callback?.(0);
      return callback !== null;
    },
    get waiting(): boolean {
      return queued !== null;
    },
  };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

const object = (name: string): Object3D => ({ name }) as Object3D;
const camera = {} as Camera;
const scene = {} as Scene;
const program = (key: string, family: string): CompileWork => ({ kind: 'program', key, family, object: object(key) });
const texture = (key: string): CompileWork => ({ kind: 'texture', key, family: 'textures', texture: { name: key } as Texture });

function build(work: () => CompileWork[], parallel: boolean, complete = () => true, limit?: number) {
  const renderer = fakeRenderer(parallel);
  const frames = fakeFrames();
  const finished = vi.fn();
  const failed = vi.fn();
  const programs: string[] = [];
  const uploads: string[] = [];
  const scheduler = createCompileScheduler({
    renderer: renderer.host,
    camera,
    scene,
    parallel,
    limit,
    next: work,
    complete,
    raf: frames.raf,
    cancelRaf: frames.cancelRaf,
    hooks: {
      onProgram: (item) => programs.push(item.key),
      onTexture: (item) => uploads.push(item.key),
      onFinish: finished,
      onError: failed,
    },
  });
  return { scheduler, renderer, frames, programs, uploads, finished, failed };
}

describe('the compile scheduler', () => {
  it('without KHR links one program a frame, in the order the source gives them', async () => {
    let complete = false;
    const queue = [program('a', 'world'), program('b', 'car'), program('c', 'car')];
    const { scheduler, renderer, frames, programs } = build(() => queue, false, () => complete);
    scheduler.start();
    expect(frames.frame()).toBe(true);
    await flush();
    expect(renderer.calls).toEqual(['a']);
    expect(programs).toEqual(['a']);
    frames.frame();
    await flush();
    expect(renderer.calls).toEqual(['a', 'b']);
    frames.frame();
    await flush();
    expect(renderer.calls).toEqual(['a', 'b', 'c']);
    complete = true;
    frames.frame();
    expect(programs).toEqual(['a', 'b', 'c']);
    expect(renderer.pending).toEqual([]);
  });

  it('with KHR keeps up to `limit` distinct programs outstanding, then waits before admitting more', async () => {
    const { scheduler, renderer, frames, programs, finished } = build(() => [program('car-1', 'car'), program('car-2', 'car'), program('car-3', 'car')], true, () => true, 2);
    scheduler.start();
    frames.frame();
    // Two links are outstanding at once (the driver's parallel compile), the third waits.
    expect(renderer.calls).toEqual(['car-1', 'car-2']);
    expect(programs).toEqual([]);
    frames.frame();
    expect(renderer.calls).toEqual(['car-1', 'car-2']); // room 0: nothing new while both link
    renderer.pending[0]!.resolve();
    await flush();
    expect(programs).toEqual(['car-1']);
    frames.frame();
    expect(renderer.calls).toEqual(['car-1', 'car-2', 'car-3']);
    renderer.pending[1]!.resolve();
    renderer.pending[2]!.resolve();
    await flush();
    await flush();
    frames.frame();
    expect(programs).toEqual(['car-1', 'car-2', 'car-3']);
    expect(finished).toHaveBeenCalledTimes(1);
  });

  it('uploads one texture a frame, even with KHR and while links are outstanding', async () => {
    const { scheduler, renderer, frames, uploads } = build(() => [program('p', 'car'), texture('t1'), texture('t2')], true, () => true, 4);
    scheduler.start();
    frames.frame();
    expect(renderer.calls).toEqual(['p']);
    expect(renderer.textures).toEqual(['t1']);
    await flush();
    frames.frame();
    await flush();
    expect(renderer.textures).toEqual(['t1', 't2']);
    expect(uploads).toEqual(['t1', 't2']);
  });

  it('uploads a texture queued behind programs that have no room, in that same frame (LD1)', async () => {
    // One link at a time (limit 1): the first frame fills the one slot with `p`, and `q` is reported next in the source.
    // A texture queued after both used to be skipped with them (`break`), waiting for a frame of its own; it is not a
    // link and never waits on the program room.
    const { scheduler, renderer, frames, uploads } = build(() => [program('p', 'car'), program('q', 'world'), texture('t1')], true, () => true, 1);
    scheduler.start();
    frames.frame();
    expect(renderer.calls).toEqual(['p']);
    expect(renderer.textures).toEqual(['t1']);
    // `p` is still outstanding: nothing more links, and the upload still went.
    frames.frame();
    expect(renderer.calls).toEqual(['p']);
    expect(renderer.textures).toEqual(['t1']);
    // And the slot is still the links' own: once `p` finishes, `q` links on the next frame as it always did.
    renderer.pending[0]!.resolve();
    await flush();
    expect(uploads).toEqual(['t1']);
    for (let i = 0; i < 3 && renderer.calls.length < 2; i++) {
      frames.frame();
      await flush();
    }
    expect(renderer.calls).toEqual(['p', 'q']);
  });

  it('never compiles the same key twice, however often the source reports it', async () => {
    let round = 0;
    const { scheduler, renderer, frames } = build(() => (round++ < 4 ? [program('a', 'world'), program('a', 'world'), program('b', 'world')] : []), false);
    scheduler.start();
    for (let i = 0; i < 4; i++) {
      frames.frame();
      await flush();
    }
    expect(renderer.calls).toEqual(['a', 'b']);
  });

  it('counts two materials that three gives the same program key as one program', async () => {
    const renderer = fakeRenderer(true);
    const frames = fakeFrames();
    const programs: string[] = [];
    const scheduler = createCompileScheduler({
      renderer: renderer.host,
      camera,
      scene,
      parallel: true,
      limit: 4,
      next: () => [program('pending:one', 'paint'), program('pending:two', 'paint')],
      complete: () => true,
      // Both link to the same real key: three's cache made one program.
      resolve: () => ['paint-key'],
      raf: frames.raf,
      cancelRaf: frames.cancelRaf,
      hooks: { onProgram: (work) => programs.push(work.key) },
    });
    scheduler.start();
    frames.frame();
    renderer.pending.forEach((link) => link.resolve());
    await flush();
    await flush();
    expect(renderer.calls).toEqual(['pending:one', 'pending:two']);
    expect(programs).toEqual(['pending:one']);
    expect(scheduler.state().done).toBe(1);
  });

  it('cancels on unmount: a link under way reports nothing and nothing else starts', async () => {
    const { scheduler, renderer, frames, programs, finished } = build(() => [program('a', 'car'), program('b', 'car')], true);
    scheduler.start();
    frames.frame();
    expect(renderer.calls).toEqual(['a']);
    scheduler.stop();
    renderer.pending.forEach((link) => link.resolve());
    await flush();
    expect(programs).toEqual([]);
    expect(finished).not.toHaveBeenCalled();
    expect(frames.frame()).toBe(false);
  });

  it('does not finish until the source says everything has mounted, and then reports a growing total', async () => {
    let complete = false;
    let extra = false;
    const starts: number[] = [];
    const done: [string, number, number][] = [];
    const renderer = fakeRenderer(false);
    const frames = fakeFrames();
    const scheduler = createCompileScheduler({
      renderer: renderer.host,
      camera,
      scene,
      parallel: false,
      next: () => (extra ? [program('a', 'world'), program('b', 'car')] : [program('a', 'world')]),
      complete: () => complete,
      raf: frames.raf,
      cancelRaf: frames.cancelRaf,
      hooks: {
        onStart: (total) => starts.push(total),
        onProgram: (work, at, total) => done.push([work.key, at, total]),
        onFinish: () => done.push(['finish', 0, 0]),
      },
    });
    scheduler.start();
    frames.frame();
    await flush();
    expect(starts).toEqual([1]);
    expect(done).toEqual([['a', 1, 1]]);
    // Nothing left, but the car is not mounted yet: the scheduler idles rather than finishing.
    frames.frame();
    await flush();
    expect(done).toEqual([['a', 1, 1]]);
    extra = true;
    frames.frame();
    expect(starts).toEqual([1]);
    expect(scheduler.state().total).toBe(2);
    frames.frame();
    await flush();
    expect(done).toEqual([
      ['a', 1, 1],
      ['b', 2, 2],
    ]);
    complete = true;
    frames.frame();
    await flush();
    expect(done.at(-1)).toEqual(['finish', 0, 0]);
    expect(scheduler.state().finished).toBe(true);
  });

  it('reads KHR_parallel_shader_compile from the renderer, through either extensions API', () => {
    expect(hasParallelCompile({ extensions: { has: () => true } } as unknown as CompileHost)).toBe(true);
    expect(hasParallelCompile({ extensions: { get: () => null } } as unknown as CompileHost)).toBe(false);
    expect(hasParallelCompile({ extensions: { get: () => ({}) } } as unknown as CompileHost)).toBe(true);
  });

  it('reports a rejected link: stops, never finishes, and starts nothing more', async () => {
    const { scheduler, renderer, frames, programs, finished, failed } = build(() => [program('a', 'car'), program('b', 'car')], true);
    scheduler.start();
    frames.frame();
    expect(renderer.calls).toEqual(['a']);
    renderer.pending[0]!.reject(new Error('link failed'));
    await flush();
    expect(failed).toHaveBeenCalledTimes(1);
    expect((failed.mock.calls[0]![0] as Error).message).toBe('link failed');
    expect(finished).not.toHaveBeenCalled();
    expect(programs).toEqual([]);
    expect(scheduler.state().failed).toBe(true);
    // The world has closed as far as the scheduler is concerned: no further frame starts another link.
    expect(frames.frame()).toBe(false);
    expect(renderer.calls).toEqual(['a']);
  });

  it('reports a synchronous compile throw and does not stay busy forever', async () => {
    const renderer = fakeRenderer(false);
    const frames = fakeFrames();
    const failed = vi.fn();
    const finished = vi.fn();
    (renderer.host as unknown as { compile: () => void }).compile = () => {
      throw new Error('upload failed');
    };
    const scheduler = createCompileScheduler({
      renderer: renderer.host,
      camera,
      scene,
      parallel: false,
      next: () => [program('a', 'car')],
      complete: () => true,
      raf: frames.raf,
      cancelRaf: frames.cancelRaf,
      hooks: { onError: failed, onFinish: finished },
    });
    scheduler.start();
    frames.frame();
    expect(failed).toHaveBeenCalledTimes(1);
    expect((failed.mock.calls[0]![0] as Error).message).toBe('upload failed');
    expect(finished).not.toHaveBeenCalled();
    expect(scheduler.state()).toMatchObject({ finished: true, failed: true });
    expect(frames.frame()).toBe(false);
  });

  it('reports a synchronous texture upload throw, and recovers on the next world', async () => {
    const renderer = fakeRenderer(true);
    const frames = fakeFrames();
    const failed = vi.fn();
    (renderer.host as unknown as { initTexture: () => void }).initTexture = () => {
      throw new Error('texImage2D failed');
    };
    const first = createCompileScheduler({
      renderer: renderer.host,
      camera,
      scene,
      parallel: true,
      next: () => [texture('t')],
      complete: () => true,
      raf: frames.raf,
      cancelRaf: frames.cancelRaf,
      hooks: { onError: failed },
    });
    first.start();
    frames.frame();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(first.state().failed).toBe(true);
    // The next world gets a fresh scheduler over a healthy renderer and compiles normally: a failed world does not
    // poison the one after it (the gate is per world, and nothing is module state).
    const healthy = fakeRenderer(true);
    const second = createCompileScheduler({
      renderer: healthy.host,
      camera,
      scene,
      parallel: true,
      next: () => [program('b', 'car')],
      complete: () => true,
      raf: frames.raf,
      cancelRaf: frames.cancelRaf,
    });
    second.start();
    frames.frame();
    expect(healthy.calls).toEqual(['b']);
    healthy.pending[0]!.resolve();
    await flush();
    frames.frame();
    expect(second.state().finished).toBe(true);
  });
});
