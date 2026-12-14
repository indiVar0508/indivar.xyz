import { Canvas, useFrame } from '@react-three/fiber';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { CAMERA_FOV } from './car/shots';
import { DRIVE, QA } from './qa';
import { DOOR_SECONDS } from './scene/departure';
import { Scene } from './scene/Scene';
import type { Quality } from './state/quality';
import { useGarage } from './state/store';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { FastShaders, ReleaseDfgLut } from './dfgLut';
import { Hud } from './ui/Hud';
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

/** Calls `onDrawn` once the canvas has drawn its first frame. */
function Drawn({ onDrawn }: { onDrawn: () => void }) {
  const first = useRef(true);
  useFrame(() => {
    if (!first.current) return;
    first.current = false;
    requestAnimationFrame(onDrawn);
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
  const mode = useGarage((state) => state.mode);
  const leftAt = useGarage((state) => state.leftAt);
  const reducedMotion = useGarage((state) => state.reducedMotion);
  // Each the Drive out (its leftAt) it happened for: the door is up; the world has drawn.
  const [doorUp, setDoorUp] = useState(-1);
  const [drawn, setDrawn] = useState(-1);
  const [arrived, setArrived] = useState(false);
  const [dark, setDark] = useState(false);
  // The Drive out (its leftAt) the loading screen showed for.
  const [loadingAt, setLoadingAt] = useState(-1);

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
    const timer = setTimeout(() => setArrived(true), FADE_MS);
    // Arrived (or failed on the way): the curtain lifts.
    return () => {
      clearTimeout(timer);
      setDark(false);
    };
  }, [out]);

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
    // The garage comes back under the curtain, which lifts once it has drawn.
    const timer = setTimeout(() => setArrived(false), FADE_MS);
    return () => clearTimeout(timer);
  }, [back]);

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
            <DriveWorld quality={quality} waiting={!arrived} onReady={() => setDrawn(leftAt)} onProgress={setLoadProgress} onExit={backToGarage} />
          </Suspense>
        </ErrorBoundary>
      )}
      {!arrived && (
        <>
          <div className="stage">
            <Canvas
              flat
              shadows
              dpr={quality === 'high' ? [1, 2] : [1, 1.5]}
              gl={{ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: QA }}
              camera={{ position: [5.4, 1.55, 5.2], fov: CAMERA_FOV, near: 0.05, far: 60 }}
            >
              <FastShaders />
              <Suspense fallback={null}>
                <Scene />
                <Drawn onDrawn={() => setDark(false)} />
                <ReleaseDfgLut />
              </Suspense>
            </Canvas>
          </div>
          <Hud />
        </>
      )}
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
