// The no-pop recorder (M3 G2 fix 3): what the haze did on every RENDERED frame, not on a poll. The old test sampled the
// page every 100 ms and compared depths it could not attribute to a frame, so a mesh that flipped between two samples was
// measured where it had moved on (the sample accepted a reveal from 510 m to 341 m), and a change made by another camera
// could not be told apart. This walks the scene in the frame the cutoffs ran (its useFrame is mounted after them, so the
// visibility it reads is the frame's), measures each change's depth from THAT frame's camera, and keeps the frame's draw
// calls and triangles too. Additions to the scene and instance-count changes are recorded as well: a tile that streams in
// is not a fog flip, but its first visible depth is exactly what the reveal must not show inside the haze.
//
// `?qa` only: without it the module is never mounted and the recorder does nothing.
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { Frustum, Matrix4, Vector3, type Camera, type InstancedMesh, type Material, type Mesh, type Object3D, type Scene, type WebGLRenderer } from 'three';
import { QA } from '../qa';
import { boundsDistance, boundsDepth, boundsOf, frameView, type Bounds, type View } from './haze';

/** One mesh whose visibility changed in a frame: the depth (the fog's own measure) and distance of its nearest point, as
 *  that frame's camera saw it, whether it was in the frame's frustum, and the fog that frame mixed. */
export type HazeFlip = { what: string; was: boolean; now: boolean; depth: number; distance: number; inframe: boolean; near: number; far: number; step: number; slack: number };

/** A mesh that entered the scene in a frame (a streamed tile): where it first became visible, and from which camera. */
export type HazeAdded = { what: string; visible: boolean; depth: number; distance: number; inframe: boolean; near: number; far: number; step: number; slack: number };

/**
 * An instanced draw whose instance count changed (a tile's lamps arriving, a pool or glow growing, a crowd's block thinning
 * out): from, then to, and where the camera was when it happened, measured as a visibility change is (PE1fix 3). A count
 * that jumped by dozens at 150 m was a pop of its own, and the recorder used to keep it apart from the flips the spec reads.
 */
export type HazeInstances = { what: string; from: number; to: number; depth: number; distance: number; inframe: boolean; near: number; far: number; step: number; slack: number };

export type HazeWatchReport = {
  /** Rendered frames recorded. */
  frames: number;
  maxCalls: number;
  maxTriangles: number;
  /** The largest rise in draw calls from one frame to the next: a policy change that spikes shows here. */
  maxJump: number;
  /** The eight largest rises in draw calls, with the frame each happened on and the calls on either side. */
  jumps: { frame: number; from: number; to: number }[];
  /** How far the camera travelled while recording (m, its own path): the drive's own motion. */
  moved: number;
  near: number;
  far: number;
  flipCount: number;
  addedCount: number;
  instanceCount: number;
  /** True if more changes happened than the cap below: the arrays are the first `CAP` of them. */
  truncated: boolean;
  flips: HazeFlip[];
  added: HazeAdded[];
  instances: HazeInstances[];
};

/** What is kept, per list: a test reads a summary, not the whole drive. */
const CAP = 4000;

/** A frame that drew at least this many calls. Below it, `gl.info.render` is not a frame of the world at all: the
 *  environment map's bake (a PMREM, a dome and one call a face) renders between frames as a preset turns over, and its
 *  own count is what the next `useFrame` reads. The world's frames are always in the hundreds; a bake's are one. */
const REAL_FRAME = 20;

type Item = { what: string; visible: boolean; bounds: Bounds; instances: number | undefined };

const report: HazeWatchReport = { frames: 0, maxCalls: 0, maxTriangles: 0, maxJump: 0, jumps: [], moved: 0, near: 0, far: 0, flipCount: 0, addedCount: 0, instanceCount: 0, truncated: false, flips: [], added: [], instances: [] };
const items = new Map<string, Item>();
const counts = new Map<string, InstanceChange>();
let running = false;
let baseline = true;
let lastCalls = 0;
let lastAt: Vector3 | null = null;
let step = 0;

type InstanceChange = { what: string; from: number; to: number };

const materialName = (mesh: Mesh): string => {
  const material = mesh.material as Material | Material[] | undefined;
  const named = Array.isArray(material) ? material.map((one) => one.name).join('|') : (material?.name ?? '');
  return mesh.name || named || 'mesh';
};

/** The instanced count of a mesh, if it is drawn instanced: an InstancedMesh's, or an instanced geometry's instanceCount. */
function instanceCountOf(object: Object3D): number | undefined {
  const instanced = object as InstancedMesh;
  if (instanced.isInstancedMesh) return instanced.count;
  const geometry = (object as Mesh).geometry as { isInstancedBufferGeometry?: boolean; instanceCount?: number } | undefined;
  return geometry?.isInstancedBufferGeometry ? geometry.instanceCount : undefined;
}

/** Starts recording a fresh report: the scene's meshes as they are now are the baseline, not additions. */
export function startHazeWatch(): void {
  running = true;
  baseline = true;
  items.clear();
  counts.clear();
  lastAt = null;
  lastCalls = 0;
  Object.assign(report, { frames: 0, maxCalls: 0, maxTriangles: 0, maxJump: 0, jumps: [], moved: 0, near: 0, far: 0, flipCount: 0, addedCount: 0, instanceCount: 0, truncated: false, flips: [], added: [], instances: [] });
}

/** Stops recording; what is there stays readable. */
export function stopHazeWatch(): void {
  running = false;
}

/** What has been recorded since `startHazeWatch`. */
export const readHazeWatch = (): HazeWatchReport => report;

const fog = { near: 0, far: 0 };
const position = new Vector3();
/** The camera as the frame before measured it: what a change's own slack is bounded by. */
const previous = { at: new Vector3(), forward: new Vector3() };
const deltaForward = new Vector3();
const radius = new Vector3();

/**
 * How far (m) a mesh's measured depth can have changed since the frame before: the depth is `(centre − at)·forward` minus
 * the half-extents projected onto the axis, so it moves by at most the camera's own step, plus how far the box is from the
 * camera (its centre and its half-diagonal) times how far the view axis swung. A change between two frames happened
 * somewhere in between, and this is the only place it could have been.
 */
function slackOf(bounds: Bounds, view: View, step: number): number {
  return step + (deltaForward.copy(previous.forward).sub(view.forward).length()) * (radius.copy(bounds.centre).sub(view.at).length() + bounds.half.length());
}

/** One frame: the draw's cost, then every mesh's visibility and instanced count against the frame before. */
function watch(scene: Scene, camera: Camera, gl: WebGLRenderer, frustum: Frustum, matrix: Matrix4): void {
  const draw = gl.info.render;
  report.frames++;
  report.maxCalls = Math.max(report.maxCalls, draw.calls);
  report.maxTriangles = Math.max(report.maxTriangles, draw.triangles);
  if (lastCalls >= REAL_FRAME) {
    const jump = draw.calls - lastCalls;
    if (jump > 0) {
      report.jumps.push({ frame: report.frames, from: lastCalls, to: draw.calls });
      report.jumps.sort((a, b) => b.to - b.from - (a.to - a.from));
      if (report.jumps.length > 8) report.jumps.length = 8;
    }
    report.maxJump = Math.max(report.maxJump, jump);
  }
  lastCalls = draw.calls;
  // The camera's own path: the drive moved this far (the chase camera follows the car, so it is the car's travel). This
  // frame's step is the only slack a threshold crossing can have: it happened between the two frames' cameras.
  camera.getWorldPosition(position);
  step = lastAt ? position.distanceTo(lastAt) : 0;
  report.moved += step;
  (lastAt ??= new Vector3()).copy(position);
  // This frame's frustum, from the camera the cutoffs measured against (the area refreshed it before this ran).
  frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  // A linear fog carries near/far (runek attaches one); an exponential one carries a density, and the world never asks for
  // one: the record says 0–0 rather than pretend.
  const fogged = scene.fog as { near?: number; far?: number } | null;
  if (fogged && typeof fogged.near === 'number' && typeof fogged.far === 'number') {
    fog.near = fogged.near;
    fog.far = fogged.far;
    report.near = fogged.near;
    report.far = fogged.far;
  }
  const view = frameView(camera);
  walk(scene, true, frustum, view);
  previous.at.copy(view.at);
  previous.forward.copy(view.forward);
  baseline = false;
}

function walk(object: Object3D, shown: boolean, frustum: Frustum, view: View): void {
  const visible = shown && object.visible;
  const mesh = object as Mesh;
  if (mesh.isMesh) visit(mesh, visible, frustum, view);
  const instances = instanceCountOf(object);
  if (instances !== undefined) {
    const before = counts.get(object.uuid);
    if (!before) counts.set(object.uuid, { what: materialName(mesh), from: instances, to: instances });
    else if (before.to !== instances) {
      // The change's own depth, from this frame's camera: a count that appears where the haze could still show it is a pop.
      const bounds = items.get(object.uuid)?.bounds ?? boundsOf(mesh);
      if (report.instances.length < CAP) {
        report.instances.push({ what: before.what, from: before.to, to: instances, depth: boundsDepth(bounds, view), distance: boundsDistance(bounds, view), inframe: frustum.intersectsBox(bounds.box), near: fog.near, far: fog.far, step, slack: slackOf(bounds, view, step) });
      } else report.truncated = true;
      report.instanceCount++;
      before.to = instances;
    }
  }
  for (const child of object.children) walk(child, visible, frustum, view);
}

function visit(mesh: Mesh, visible: boolean, frustum: Frustum, view: View): void {
  const what = materialName(mesh);
  let item = items.get(mesh.uuid);
  if (!item) {
    // A new mesh: its box is taken now, once (a tile's geometry never moves), and it is an addition unless it was in the
    // baseline the recording started from.
    const bounds = boundsOf(mesh);
    item = { what, visible, bounds, instances: undefined };
    items.set(mesh.uuid, item);
    if (baseline) return;
    const depth = boundsDepth(item.bounds, view);
    const inframe = frustum.intersectsBox(item.bounds.box);
    report.addedCount++;
    if (report.added.length < CAP) report.added.push({ what, visible, depth, distance: boundsDistance(item.bounds, view), inframe, near: fog.near, far: fog.far, step, slack: slackOf(item.bounds, view, step) });
    else report.truncated = true;
    return;
  }
  if (item.visible === visible) return;
  const was = item.visible;
  item.visible = visible;
  // The depth at which it moved, from THIS frame's camera: its first-visible depth if it has just shown, its last-visible
  // one if it has just gone. Never the depth it had when it was hidden, which is what the old sampler measured.
  const depth = boundsDepth(item.bounds, view);
  const inframe = frustum.intersectsBox(item.bounds.box);
  report.flipCount++;
  if (report.flips.length < CAP) report.flips.push({ what, was, now: visible, depth, distance: boundsDistance(item.bounds, view), inframe, near: fog.near, far: fog.far, step, slack: slackOf(item.bounds, view, step) });
  else report.truncated = true;
}

/** Mounted with the world, after everything whose cutoffs it watches (a useFrame's order is its mount order). */
export function HazeWatch() {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const frustum = useMemo(() => new Frustum(), []);
  const matrix = useMemo(() => new Matrix4(), []);
  useEffect(() => {
    if (!QA) return;
    Object.assign(window, { garageHaze: { start: startHazeWatch, stop: stopHazeWatch, read: readHazeWatch } });
    return () => {
      delete (window as { garageHaze?: unknown }).garageHaze;
    };
  }, []);
  useFrame(() => {
    if (!QA || !running) return;
    watch(scene, camera, gl, frustum, matrix);
  });
  return null;
}
