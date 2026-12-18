// The shader-program inventory (plan M3 L2, fixed in L2b). The first version measured programs by removing a material's
// properties from three's cache and re-linking an empty probe: that left the cache's reference bookkeeping behind, and
// the probe had no normals, flat shading or instancing, so the keys (and the timings) it reported were not the ones the
// world uses. This version instruments the REAL initial links instead: the scheduler records each program's actual
// cacheKey (three's own), its source material(s), and how long its production link (or first use) took, then joins that
// with `renderer.info.programs` so released programs are still counted.
//
// With `?qa`, `window.garagePrograms.list()` returns one row per distinct program key, sorted by production link time.
// Off QA it mounts nothing and records nothing (the scheduler still calls the recorders, which are cheap no-ops).
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import type { WebGLRenderer } from 'three';
import { QA } from '../qa';
import { traceLinks } from '../linkTrace';

/** One distinct program: its real cache key, the material family and source material(s), and its production timing. */
export type ProgramRow = {
  key: string;
  family: string;
  /** The first source material's name. */
  material: string;
  type: string;
  /** Every source material that links this program (two materials can share one). */
  materials: string[];
  /** Production link/first-use time (ms), or null for a program released before it was seen. */
  linkMs: number | null;
  /** When the link finished (ms, page clock). */
  at: number | null;
  /** When the program was first seen by a draw (ms, page clock), or null. */
  firstUseAt: number | null;
};

const records = new Map<string, ProgramRow>();
let gateEndAt: number | null = null;
let firstUseAt: number | null = null;

/** A new world: its programs are its own, and the gate has not ended yet. */
export function resetInventory(): void {
  records.clear();
  gateEndAt = null;
  firstUseAt = null;
}

/** A production link finished: one row per real program key it made. */
export function recordLink(entry: { key: string; family: string; material: string; type: string; ms: number; at: number }): void {
  if (!entry.key) return;
  const existing = records.get(entry.key);
  if (existing) {
    if (!existing.materials.includes(entry.material)) existing.materials.push(entry.material);
    existing.linkMs = existing.linkMs === null ? entry.ms : Math.max(existing.linkMs, entry.ms);
    return;
  }
  records.set(entry.key, {
    key: entry.key,
    family: entry.family,
    material: entry.material,
    type: entry.type,
    materials: [entry.material],
    linkMs: Math.round(entry.ms * 10) / 10,
    at: Math.round(entry.at * 10) / 10,
    firstUseAt: null,
  });
}

/** The compile gate drained: programs are compiled, and the next draw is their production first use. */
export function recordGateEnd(at: number): void {
  gateEndAt = at;
}

/** The first draw after the gate: every program the renderer holds is first used now. */
export function recordFirstUse(gl: WebGLRenderer, at: number): void {
  firstUseAt = at;
  const programs = (gl.info.programs ?? []) as { cacheKey?: string }[];
  const keys = new Set(programs.map((program) => program.cacheKey).filter((key): key is string => Boolean(key)));
  for (const [key, row] of records) {
    if (keys.has(key)) row.firstUseAt = Math.round(at * 10) / 10;
  }
}

/** Every distinct program the renderer holds now, joined with what the scheduler recorded about it. */
export function listPrograms(gl: WebGLRenderer): ProgramRow[] {
  const rows = new Map(records);
  for (const program of (gl.info.programs ?? []) as { cacheKey?: string }[]) {
    const key = program.cacheKey;
    if (!key || rows.has(key)) continue;
    rows.set(key, {
      key,
      family: key.split(',')[0] ?? key,
      material: '(released)',
      type: 'program',
      materials: ['(released)'],
      linkMs: null,
      at: null,
      firstUseAt: firstUseAt === null ? null : Math.round(firstUseAt * 10) / 10,
    });
  }
  return [...rows.values()].sort((a, b) => (b.linkMs ?? -1) - (a.linkMs ?? -1));
}

type Qa = { list: () => ProgramRow[]; links: () => ProgramRow[]; count: () => number; gateEndAt: () => number | null; firstUseAt: () => number | null };

/** With `?qa`, puts the inventory on `window.garagePrograms`; otherwise renders nothing and records the first use only. */
export function ProgramInventory() {
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    if (!QA) return;
    traceLinks(gl, 'drive');
    const qa: Qa = {
      list: () => listPrograms(gl),
      links: () => [...records.values()].filter((row) => row.linkMs !== null),
      count: () => listPrograms(gl).length,
      gateEndAt: () => gateEndAt,
      firstUseAt: () => firstUseAt,
    };
    Object.assign(window, { garagePrograms: qa });
    return () => {
      delete (window as { garagePrograms?: Qa }).garagePrograms;
    };
  }, [gl]);
  useFrame(() => {
    if (!QA || gateEndAt === null || firstUseAt !== null) return;
    recordFirstUse(gl, performance.now());
  });
  return null;
}
