// The answer at the click (plan M3 L1): one line and a bar at the foot of the screen saying what the drive is waiting
// for ("Waterfront 3 of 7 tiles") and how far it has come. It is in the garage's own chunk, outside the drive world's
// lazy boundary and outside the loading screen's, so it is on screen a frame after Drive out — the door starting and the
// button pressing are the rest of the answer. The loading screen covers it (z-index 18 over 16) once the door is up.

import { useGarage } from '../state/store';

export function LoadTicker() {
  const progress = useGarage((state) => state.loadProgress);
  const percent = Math.floor(progress.fraction * 100);
  return (
    <div className="load-ticker" role="status" aria-live="polite">
      <p className="load-ticker-said">
        {progress.label}
        <span className="load-ticker-share" aria-hidden="true"> · {percent}%</span>
      </p>
      <span className="load-ticker-bar" aria-hidden="true">
        <span style={{ width: `${percent}%` }} />
      </span>
    </div>
  );
}
