// The loading screen's wiring (L2), in the world chunk beside the world it waits for: while the garage's door is up and
// the world has not drawn, App shows this. It draws from the area.json the world itself fetches (nothing at all until it
// arrives, so the open door stays), names the drive's own time of day, and offers the controls the player actually has.
import { useEffect, useMemo, useState } from 'react';
import { useAreaFile } from '../Area';
import { driveTime } from '../DriveWorld';
import type { LoadProgress } from '../loadProgress';
import { Loading, type LoadingProps } from './Loading';
import { necklaceOf } from './loadingMap';
import { timeLabel } from './loadingTime';

/** What the player is driving with, as the HUD picks its hint: a pad if one reports, else a coarse pointer's touch
 *  controls (TouchControls.tsx), else the keyboard. Read once, when the screen appears. */
function inputInUse(): LoadingProps['input'] {
  if (typeof navigator.getGamepads === 'function' && navigator.getGamepads().some((pad) => pad !== null)) return 'gamepad';
  if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) return 'touch';
  return 'keyboard';
}

/** A number that goes up every minute while `on`: Live's clock moves as it does in the world. */
function useMinute(on: boolean): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((now) => now + 1), 60_000);
    return () => clearInterval(timer);
  }, [on]);
  return tick;
}

export type WorldLoadingProps = {
  /** How far the world has come, stage by stage (loadProgress.ts, through store.ts's `loadProgress`). */
  progress: LoadProgress;
  /** Pixels the phone's radio dock covers at the top (store.ts's `coveredTop`). */
  coveredTop?: number;
  /** Cancel: the same path as the dock's button and Esc (store.ts's `backToGarage`). */
  onCancel: () => void;
};

/**
 * Marine Drive coming in while the door is up. Drawn from the area the world is loading — its roads, bounds, spawn and
 * the Queen's Necklace's lamps — and from the drive's remembered time of day; the store's progress and what the player
 * is driving with fill the rest. Renders nothing until area.json has arrived.
 */
export function WorldLoading({ progress, coveredTop = 0, onCancel }: WorldLoadingProps) {
  const file = useAreaFile();
  const [input] = useState(inputInUse);
  const time = driveTime();
  const tick = useMinute(time === 'live');
  // The real area has 2 563 roads and 130 necklace lamps: the map is worked out when the area arrives, not each minute.
  const map = useMemo(
    () => file && { roads: file.roads, necklace: necklaceOf(file), bounds: file.bounds, start: [file.spawn.position[0], file.spawn.position[2]] as [number, number] },
    [file],
  );
  const label = useMemo(() => timeLabel(time), [time, tick]);
  return map ? <Loading {...map} progress={progress} time={label} input={input} coveredTop={coveredTop} onCancel={onCancel} /> : null;
}
