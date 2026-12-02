// The tachometer (hud.css .tach), shared by the garage's engine dock and the drive world's HUD (R36). It draws what
// its source holds, read every frame: the garage's is what the audio thread last reported (engineLive), the drive
// world's the page engine's drive_io. It imports nothing of the garage's state, so the world can share it.
import { useEffect, useRef } from 'react';

const TACH_MAX = 9000;

/** What the tach reads each frame: engine speed (rpm) and the turbo's boost (0 to 1). */
export type TachSource = { readonly rpm: number; readonly boost?: number };

/** Engine speed, and boost with `boost` (the game turbo kit), eased toward the source's values every frame. */
export function Tach({ source, boost = false }: { source: TachSource; boost?: boolean }) {
  const bar = useRef<HTMLSpanElement>(null);
  const pressure = useRef<HTMLSpanElement>(null);
  const digits = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let shown = source.rpm;
    let last = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      shown += (source.rpm - shown) * Math.min(1, (now - last) / 60);
      last = now;
      // A Suspense boundary that hides the tach while something loads takes its elements away until it shows again.
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, shown / TACH_MAX)})`;
      if (pressure.current) pressure.current.style.transform = `scaleX(${source.boost ?? 0})`;
      if (digits.current) digits.current.textContent = (Math.round(shown / 10) * 10).toLocaleString('en-US');
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [source]);
  return (
    <p className="tach">
      <span className="tach-reading"><span ref={digits}>0</span> rpm</span>
      <span className="tach-track" aria-hidden="true"><span ref={bar} className="tach-bar" /></span>
      {boost && <span className="tach-boost" aria-hidden="true"><span ref={pressure} /></span>}
    </p>
  );
}
