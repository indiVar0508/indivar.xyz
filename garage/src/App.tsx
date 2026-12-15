import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { CAMERA_FOV } from './car/shots';
import { DRIVE, QA } from './qa';
import { DOOR_SECONDS } from './scene/departure';
// QA-only (`?qa`): the garage renderer's counts and the per-context link trace, loaded only on QA pages so neither
// counts against the garage chunk's budget.
const GarageQa = QA ? lazy(() => import('./scene/GarageQa').then((module) => ({ default: module.GarageQa }))) : null;
import { Scene } from './scene/Scene';
import type { Quality } from './state/quality';
import { useGarage } from './state/store';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { FastShaders, ReleaseDfgLut } from './dfgLut';
import { Hud } from './ui/Hud';
import { cancelIdlePrefetch, scheduleIdlePrefetch } from './ui/idlePrefetch';
import { LoadTicker } from './ui/LoadTicker';
import { Loader } from './ui/Loader';
import { RadioDock } from './ui/RadioDock';
import { mark } from './world/driveMarks';

// The drive world and its physics load only from here, in their own chunk. React keeps a failed load's error, so after
// one the next Drive out starts a new one.
const loadWorld = () => import('./world').then((world) => ({ default: world.DriveWorld }));
let DriveWorld = lazy(loadWorld);
// The loading screen over the open door: the world chunk's, loaded the same way, so the garage's stays small.
const loadLoading = () => import('./world').then((world) => ({ default: world.WorldLoading }));
let WorldLoading = lazy(loadLoading);

/** How long the picture takes to fade to black, and back (ms): as `.curtain` in hud.css. */
const FADE_MS = 400;

/** `?qa&drive`'s Garage button: the page again, without `drive`. */
function leaveQaWorld() {
  const url = new URL(location.href);
  url.searchParams.delete('drive');
  location.assign(url);
}

/** `?qa&drive`: the drive world on its own, which tests can take away and bring back (`window.garageDrive`). */
function QaDriveWorld({ quality }: { quality: Quality }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    Object.assign(window, { garageDrive: { mount: () => setShown(true), unmount: () => setShown(false) } });
  }, []);
  return shown ? <DriveWorld quality={quality} onExit={leaveQaWorld} /> : null;
}

/**
 * The loading screen over the open door. It reads the store's progress itself, so that App, the garage's canvas and the
 * world are not re-rendered on every tick of it (EngineDock does the same for the Drive out button).
 */
function LoadingScreen({ onCancel }: { onCancel: () => void }) {
  const progress = useGarage((state) => state.loadProgress);
  const coveredTop = useGarage((state) => state.coveredTop);
  return (
    <Suspense fallback={null}>
      <WorldLoading progress={progress} coveredTop={coveredTop} onCancel={onCancel} />
    </Suspense>
  );
}

/**
 * Calls `onDrawn` once the canvas has drawn a frame after `when` changes: the garage's first, and the first after the
 * way back (L3: the garage's canvas is kept, stopped and hidden, and drawn again when the garage returns).
 */
function Drawn({ onDrawn, when }: { onDrawn: () => void; when: string }) {
  const first = useRef(true);
  const queued = useRef<number | null>(null);
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    first.current = true;
    return () => {
      // The world closed, or the garage's canvas was replaced under the curtain: a frame queued for a canvas that is
      // gone must not lift the curtain.
      if (queued.current !== null) {
        cancelAnimationFrame(queued.current);
        queued.current = null;
      }
    };
  }, [when]);
  useFrame(() => {
    if (!first.current) return;
    // A lost context still runs R3F's frame subscribers before three renders: that frame is not a drawn one (Codex 1).
    if (gl.getContext().isContextLost()) return;
    first.current = false;
    queued.current = requestAnimationFrame(() => {
      queued.current = null;
      if (!gl.getContext().isContextLost()) onDrawn();
    });
  });
  return null;
}

function worldFailed(error: unknown) {
  // Both lazies load the one chunk: a failure in either is made good for the next Drive out by loading it again.
  DriveWorld = lazy(loadWorld);
  WorldLoading = lazy(loadLoading);
  console.error('The drive world failed to open:', error);
  useGarage.getState().backToGarage('Couldn’t load Mumbai. Check your connection and try again.');
}

/**
 * The garage, and Drive out (spec 2026-11-28 §4): one canvas at a time, and the radio playing on across both. Drive out raises the door while the world
 * loads, hidden, behind the garage; once the door is up and the world has drawn, the picture fades to black, the
 * garage's canvas and HUD go, and the world fades in. Garage fades back the same way. A world that fails to open
 * leaves the garage as it was, with a short message in the dock.
 */
export function App() {
  const quality = useGarage((state) => state.quality);
  const ready = useGarage((state) => state.ready);
  const mode = useGarage((state) => state.mode);
  const leftAt = useGarage((state) => state.leftAt);
  const reducedMotion = useGarage((state) => state.reducedMotion);
  // Each the Drive out (its leftAt) it happened for: the door is up; the world has drawn.
  const [doorUp, setDoorUp] = useState(-1);
  const [drawn, setDrawn] = useState(-1);
  const [arrived, setArrived] = useState(false);
  // L3: the Drive out whose world has been put in under the black curtain, a frame or two before the reveal. The frame
  // that lifts the curtain must not also be the frame that first paints the whole window of the city.
  const [covered, setCovered] = useState(-1);
  const [dark, setDark] = useState(false);
  // The Drive out (its leftAt) the loading screen showed for.
  const [loadingAt, setLoadingAt] = useState(-1);
  // L3 fix: the garage's canvas context, if lost at any point (restored or not), is replaced under the black curtain on
  // the way back, so the garage can never come back to a context three will not draw on. The key is the canvas's own.
  const [garageKey, setGarageKey] = useState(0);
  const garageStage = useRef<HTMLDivElement>(null);
  const garageKeyRef = useRef(garageKey);
  garageKeyRef.current = garageKey;
  // The latch is state, not a ref read once: a context lost *during* the return fade (after the trip's way back has
  // already begun) must still be recovered, and only a render can react to it (C1 fix 2).
  const [garageLost, setGarageLost] = useState(false);

  // A lost garage context is latched even if the browser restores it: three rebuilds its GL internals and reloads
  // textures, and R3F would still hand Drawn a frame. The latch is spent below, where a fresh canvas is made under the
  // curtain (Codex 1). The generation is the canvas's: the loss our own replacement causes is not latched.
  useEffect(() => {
    const stage = garageStage.current;
    if (!stage) return;
    const generation = garageKey;
    const lost = () => {
      if (garageKeyRef.current !== generation) return;
      setGarageLost(true);
    };
    stage.addEventListener('webglcontextlost', lost, true);
    return () => stage.removeEventListener('webglcontextlost', lost, true);
  }, [garageKey]);

  // L3: the garage is ready and nothing has been touched: about 2 s later the drive's chunk, the map and the near
  // tiles start loading, through the same prefetch a hover over Drive out starts, unless the connection is metered or
  // slow. Leaving the garage stops a prefetch still waiting for its idle slot; one that has run is not undone.
  useEffect(() => {
    if (!ready || mode !== 'garage') return;
    scheduleIdlePrefetch();
    return cancelIdlePrefetch;
  }, [ready, mode]);

  useEffect(() => {
    if (mode !== 'drive') return;
    const timer = setTimeout(() => setDoorUp(leftAt), reducedMotion ? 0 : leftAt + DOOR_SECONDS * 1000 - performance.now());
    return () => clearTimeout(timer);
  }, [mode, leftAt, reducedMotion]);

  // L1: the world's mount is heavy work — Rapier's world, the car's rig, the near set's stand-ins, the traffic worker —
  // and on the click's own commit it would hold the first frame, so the button and the door would not be seen pressed
  // until it was done. It waits for the paint after the click instead: the click's frame is the garage's, with the door
  // starting and the loading ticker in it. The door's timer and the overlay are App's, so nothing else waits for this.
  const [mountWorld, setMountWorld] = useState(false);
  useEffect(() => {
    if (mode !== 'drive') {
      setMountWorld(false);
      return;
    }
    let inner = 0;
    const frame = requestAnimationFrame(() => {
      // A task of its own, after that frame's paint: React's own work then cannot be in the same task as the click.
      inner = window.setTimeout(() => setMountWorld(true), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(inner);
    };
  }, [mode]);

  const out = mode === 'drive' && !arrived && doorUp === leftAt && drawn === leftAt;
  // The door is up and the world has not drawn yet: the city is still coming in behind it. Latched while rendering, so
  // the screen appears in the same frame as the open door.
  const waiting = mode === 'drive' && doorUp === leftAt && drawn !== leftAt;
  if (waiting && loadingAt !== leftAt) setLoadingAt(leftAt);
  // Once it has shown for this Drive out it stays, under the darkening curtain, until `arrived` takes it away with the
  // picture already black: unmounting it as the world draws would show the garage darkening for the curtain's fade. A
  // world that had already drawn when the door came up never shows it (`waiting` never was, for this leftAt).
  const loading = mode === 'drive' && !arrived && loadingAt === leftAt;
  useEffect(() => {
    if (!out) return;
    // L1's marks: the garage's canvas starts to go as the curtain comes down, and the drive is revealed once it has.
    mark('teardown:start');
    setDark(true);
    const timer = setTimeout(() => setCovered(leftAt), FADE_MS);
    // Arrived (or failed on the way): the curtain lifts.
    return () => {
      clearTimeout(timer);
      setDark(false);
    };
  }, [out, leftAt]);

  // L3: the world, in under the curtain and painted once, then the reveal. Two frames: the first paints the world, the
  // second lifts the curtain over a picture that is already there.
  useEffect(() => {
    if (mode !== 'drive' || covered !== leftAt) return;
    let inner = 0;
    const frame = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setArrived(true));
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(inner);
    };
  }, [mode, covered, leftAt]);

  // L1: the drive revealed (the loading screen gone, the HUD up), and the garage's canvas released a frame later.
  useEffect(() => {
    if (mode !== 'drive' || !arrived) return;
    mark('reveal');
    const frame = requestAnimationFrame(() => mark('teardown:end'));
    return () => cancelAnimationFrame(frame);
  }, [mode, arrived]);

  const back = mode === 'garage' && arrived;
  useEffect(() => {
    if (!back) return;
    setDark(true);
    const timer = setTimeout(() => setArrived(false), FADE_MS);
    return () => clearTimeout(timer);
  }, [back]);

  // The garage may not come back to a lost context: whenever the garage is the page's world — still driving behind the
  // curtain, fading back, or standing there alone — and its context has been lost, the canvas is replaced and its latch
  // spent, while nothing shows. Keying on `mode` rather than the return fade's `back` is what recovers a loss after
  // `setArrived(false)` and before the garage's first frame, and one on a cancelled or failed load (C1 fix 2, round 2).
  useEffect(() => {
    if (mode !== 'garage' || !garageLost) return;
    setGarageLost(false);
    setGarageKey((key) => key + 1);
  }, [mode, garageLost]);

  // The radio is mounted here once, outside both canvases' trees, so it plays on through Drive out and back: its
  // YouTube iframe is never moved in the page (that would reload it), only placed by CSS for the garage or the world.
  if (DRIVE) {
    return (
      <>
        <Suspense fallback={null}>
          <QaDriveWorld quality={quality} />
        </Suspense>
        <RadioDock />
      </>
    );
  }
  const { backToGarage, setLoadProgress } = useGarage.getState();
  return (
    <>
      {((mode === 'drive' && mountWorld) || arrived) && (
        <ErrorBoundary onError={worldFailed}>
          <Suspense fallback={null}>
            <DriveWorld quality={quality} waiting={!arrived && covered !== leftAt} arrived={arrived} onReady={() => setDrawn(leftAt)} onProgress={setLoadProgress} onExit={backToGarage} />
          </Suspense>
        </ErrorBoundary>
      )}
      {/* L3: the garage's canvas is kept, not released. Unmounting it is what calls R3F's forceContextLoss, and doing that
          at the reveal can stall the frame that draws the world; the context stays here, hidden and not drawing, and the
          way back reuses it. It is one context a page, not one a trip. */}
      <div ref={garageStage} className="stage" style={arrived ? { visibility: 'hidden' } : undefined} aria-hidden={arrived || undefined}>
        <Canvas
          key={garageKey}
          flat
          shadows
          frameloop={out || arrived ? 'never' : 'always'}
          dpr={quality === 'high' ? [1, 2] : [1, 1.5]}
          gl={{ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: QA }}
          camera={{ position: [5.4, 1.55, 5.2], fov: CAMERA_FOV, near: 0.05, far: 60 }}
        >
          <FastShaders />
          <Suspense fallback={null}>
            <Scene />
            <Drawn when={mode} onDrawn={() => setDark(false)} />
            {GarageQa && (
              <Suspense fallback={null}>
                <GarageQa />
              </Suspense>
            )}
            <ReleaseDfgLut />
          </Suspense>
        </Canvas>
      </div>
      {!arrived && <Hud />}
      <Loader />
      {/* The answer at the click, a frame after it: what the drive waits for, outside the world chunk's boundary (L1). */}
      {mode === 'drive' && !arrived && <LoadTicker />}
      {/* In its own boundary: the loading screen is the world chunk too, and a failure there must go back to the garage, not the page. */}
      {loading && (
        <ErrorBoundary onError={worldFailed}>
          <LoadingScreen onCancel={() => backToGarage()} />
        </ErrorBoundary>
      )}
      <RadioDock />
      <div className={dark ? 'curtain is-dark' : 'curtain'} aria-hidden="true" />
    </>
  );
}
