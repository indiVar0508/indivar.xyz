// The loading screen (L2): the garage door is up but Mumbai is not in yet, so the wait gets a map of the drive instead
// of an open door — the bay's roads and the Queen's Necklace lighting up lamp by lamp as the city comes in. The wiring
// (App.tsx) fades it in once the door is up and out when the world is ready; this is the picture and the Cancel path.
import { Fragment, useMemo, type CSSProperties } from 'react';
import type { LoadProgress } from '../loadProgress';
import { fitView, litCount, milestone, project, roadsPath } from './loadingMap';
import './loading.css';

/**
 * The map's SVG user units along its longer side. The viewBox takes the area's own shape (`view`), so the CSS box the
 * layout gives the map is filled: `preserveAspectRatio` letterboxes the side that has room to spare, never the drawn map.
 */
const VIEW = 1000;
/** Air between the area's edge and the viewBox's, in user units: 3.6% of the longer side, enough for a lamp's glow. */
const PAD = 36;
/** The start ring's radius, in user units: about 1% of the map's longer side, so it reads as a marker, not a lamp. */
const START_RADIUS = 10;

export type LoadingProps = {
  /** The area's roads, [x, z] in metres each. */
  roads: [number, number][][];
  /** The Queen's Necklace's kind 0 lamps, [x, z], in the order they run along the bay. */
  necklace: [number, number][];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Where the car starts, area.spawn's [x, z]: the ring shows where the drive begins. */
  start: [number, number];
  /** How far the city has come, stage by stage (loadProgress.ts): the bar, the lamps and the words all read from it. */
  progress: LoadProgress;
  /** The drive's time of day, as the HUD writes it ("21:00 · Night"). */
  time: string;
  /** What the player is driving with, so the tip names the controls they actually have. */
  input: 'keyboard' | 'touch' | 'gamepad';
  /**
   * Pixels at the top of the screen the phone's radio dock covers — store.ts's `coveredTop`, the same number RadioDock
   * measures and EngineDock puts on `--covered-top`; 0 on a wide screen, where the dock is at the bottom left and the
   * text keeps clear of it instead. The map is laid out below it, so no part of it hides under the dock.
   */
  coveredTop?: number;
  onCancel: () => void;
};

/**
 * One tip per input, in the bindings the world reads: input.ts's keys (W S A D, Space, C) and pad (right trigger,
 * left trigger, left stick, A, the bumpers), and TouchControls.tsx's slider, Gas and Brake pedals and handbrake. Each
 * binding is a list entry so it can be kept on one line: a key and what it does never split across two.
 */
const TIPS: Record<LoadingProps['input'], readonly string[]> = {
  keyboard: ['W S drive', 'A D steer', 'Space handbrake', 'C camera'],
  touch: ['Slider steers', 'Gas and Brake under the right thumb', 'Handbrake above the brake'],
  gamepad: ['Right trigger gas', 'Left trigger brake', 'Left stick steers', 'A handbrake', 'Bumpers shift'],
};

export function Loading({ roads, necklace, bounds, start, progress, time, input, coveredTop = 0, onCancel }: LoadingProps) {
  // Keyed on the numbers, not the object, so a caller's fresh bounds literal still leaves the view alone.
  const view = useMemo(() => {
    const spanX = bounds.maxX - bounds.minX;
    const spanZ = bounds.maxZ - bounds.minZ;
    const span = Math.max(spanX, spanZ);
    const scale = span > 0 ? (VIEW - 2 * PAD) / span : 1;
    return fitView(bounds, spanX * scale + 2 * PAD, spanZ * scale + 2 * PAD, PAD);
  }, [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ]);
  // The real area has 2 563 roads: the path is rebuilt when the area changes, not as the progress steps.
  const path = useMemo(() => roadsPath(roads, view), [roads, view]);
  const lit = litCount(necklace.length, progress.fraction);
  const [startX, startY] = project(view, start[0], start[1]);
  return (
    <section
      className="loading"
      aria-label="Marine Drive is loading"
      // The phone layout reserves the dock's strip above the map; 0 leaves the wide layout alone.
      style={{ '--loading-top': `${coveredTop}px` } as CSSProperties}
    >
      <svg className="loading-map" viewBox={`0 0 ${view.width} ${view.height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <defs>
          {/* The sodium glow, kept as a halo round the bulb rather than a blur of it. */}
          <filter id="loading-glow" x="-200%" y="-200%" width="500%" height="500%">
            <feGaussianBlur stdDeviation="3" result="glow" />
            <feMerge>
              <feMergeNode in="glow" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g className="loading-drawing">
          <path className="loading-roads" d={path} fill="none" vectorEffect="non-scaling-stroke" />
          {necklace.map(([x, z], index) => {
            const [cx, cy] = project(view, x, z);
            return index < lit ? (
              <circle key={index} className="loading-dot is-lit" cx={cx} cy={cy} r={2.8} filter="url(#loading-glow)" />
            ) : (
              <circle key={index} className="loading-dot" cx={cx} cy={cy} r={2.8} />
            );
          })}
          {/* Where the drive begins: a ring in the lamps' own sodium, breathing while the city comes in. */}
          <circle className="loading-start" cx={startX} cy={startY} r={START_RADIUS} aria-hidden="true" />
        </g>
      </svg>
      <div className="loading-copy">
        <h2 className="loading-title">Marine Drive</h2>
        <p className="loading-where">Mumbai · 18.94° N, 72.82° E</p>
        <p className="loading-time">{time}</p>
        <p className="loading-tip">
          {TIPS[input].map((binding, index) => (
            // The separator sits outside the span: a line may break at it, never inside a binding.
            <Fragment key={binding}>
              {index > 0 ? ' · ' : null}
              <span className="loading-binding">{binding}</span>
            </Fragment>
          ))}
        </p>
        {/* What is being waited for, stage by stage, and the share of it: "Waterfront 3 of 7 tiles · 38%". The share
            steps every point (floored like the lit dots, so it never runs ahead of the lights); a screen reader hears the
            same words at the milestones only, four changes instead of a hundred. */}
        <p className="loading-progress" aria-hidden="true">
          {`${progress.label} · ${litCount(100, progress.fraction)}%`}
        </p>
        <p className="loading-said" role="status" aria-live="polite">
          {`${progress.label} · ${milestone(progress.fraction)}%`}
        </p>
        <button type="button" className="hud-button loading-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}
