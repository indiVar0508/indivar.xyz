// The haze's cutoffs, in one place in the frame (M3 G2 fix round). See `runCutoffs` in haze.ts.
import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { registerCutoff, runCutoffs, type Cutoff } from './haze';

/** Registers `cutoff` (the latest closure each frame) with the pass `CutoffPass` runs, for as long as the caller is mounted. */
export function useCutoff(cutoff: Cutoff): void {
  const latest = useRef(cutoff);
  latest.current = cutoff;
  useEffect(() => registerCutoff((camera, dt) => latest.current(camera, dt)), []);
}

/**
 * Runs every cutoff once a frame, mounted AFTER the chase camera (and before the QA recorder), at the default priority: R3F
 * orders `useFrame`s by priority, then by subscription, and a positive priority would take the rendering over.
 */
export function CutoffPass() {
  useFrame(({ camera }, dt) => runCutoffs(camera, dt));
  return null;
}
