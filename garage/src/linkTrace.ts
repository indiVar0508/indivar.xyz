// The shader links, per context (L3 fix, Codex 5). The compile scheduler records the links it starts, but a program the
// scheduler never saw (a material first drawn after the gate, say an instanced-colour variant) links on that draw and
// shows up in no scheduler record. With `?qa`, this wraps `WebGL2RenderingContext.prototype.linkProgram` once: every
// link is kept with the context it happened on (garage or drive) and the page time, and joined later with three's
// program cache key, whose first field is the shader/material type. Off QA it does nothing and keeps nothing.
//
// The wrapper is on the prototype, not on each context, and holds the contexts and renderers only weakly: a closed
// world's renderer must be collectable with its context (leak.spec counts the contexts).

import type { WebGLRenderer } from 'three';
import { QA } from './qa';

/** One link the context actually made. */
export type LinkRecord = {
  /** Which canvas's context: `garage` or `drive`. */
  context: 'garage' | 'drive';
  /** Page clock (ms). */
  at: number;
  /** three's cache key for the program, once its `info.programs` entry exists. */
  key: string | null;
  /** The key's first field: the shader/material type (`standard`, `physical`, `depth`, `distanceRGBA`, …). */
  type: string | null;
};

type Raw = { context: 'garage' | 'drive'; at: number; key: string | null };

// Only strings: the trace must not keep a closed world's renderer or GL program alive.
const records: Raw[] = [];
const labels = new WeakMap<object, 'garage' | 'drive'>();
const owners = new WeakMap<object, WeakRef<WebGLRenderer>>();
let installed = false;

/** A program's cache key once three has added it to the renderer's info. */
function keyOf(renderer: WebGLRenderer, program: WebGLProgram): string | null {
  const programs = (renderer.info.programs ?? []) as { program?: WebGLProgram; cacheKey?: string }[];
  return programs.find((one) => one.program === program)?.cacheKey ?? null;
}

function view(raw: Raw): LinkRecord {
  return { context: raw.context, at: Math.round(raw.at * 10) / 10, key: raw.key, type: raw.key ? (raw.key.split(',')[0] ?? null) : null };
}

/** One wrapper for the page; a context's label and renderer are registered by `traceLinks`. */
function install(): void {
  if (installed || typeof WebGL2RenderingContext === 'undefined') return;
  installed = true;
  const proto = WebGL2RenderingContext.prototype as unknown as { linkProgram(program: WebGLProgram): void };
  const original = proto.linkProgram;
  proto.linkProgram = function (this: WebGL2RenderingContext, program: WebGLProgram): void {
    const at = performance.now();
    original.call(this, program);
    const context = labels.get(this);
    if (!context) return;
    const raw: Raw = { context, at, key: null };
    records.push(raw);
    // three's WebGLPrograms pushes the program into info.programs just after the constructor links it; resolve then,
    // and keep only the string (the microtask's closure is gone with it).
    const owner = owners.get(this);
    queueMicrotask(() => {
      const live = owner?.deref();
      raw.key = live ? keyOf(live, program) : null;
    });
  };
}

/** Registers one renderer's context; call once per canvas (the garage's and the drive's). */
export function traceLinks(renderer: WebGLRenderer, context: 'garage' | 'drive'): void {
  if (!QA) return;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (!gl) return;
  labels.set(gl, context);
  owners.set(gl, new WeakRef(renderer));
  install();
  Object.assign(window, {
    garageLinks: {
      /** Every link in page order, with its context and program type. */
      list: (): LinkRecord[] => records.map(view),
      /** Links after the scheduler said it was done (the gate's end), in page order. */
      late: (gateEndAt: number | null): LinkRecord[] => (gateEndAt === null ? [] : records.filter((raw) => raw.at > gateEndAt).map(view)),
      clear: (): void => {
        records.length = 0;
      },
    },
  });
}
