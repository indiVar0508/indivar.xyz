// The drive world's HUD (spec 2026-11-28 §4): the speed, the garage's tachometer and the gear, the buttons for the
// settings and the way back to the garage, and the keyboard's controls on a computer. It reads `dash`, which the
// world writes each frame from the page engine's drive_io, and redraws its numbers without re-rendering.
import { useEffect, useRef } from 'react';
import { gearLabel } from '../../drive/gears';
import { Tach } from '../../ui/Tach';

/** What the HUD shows: the speed over the ground (km/h), the engine's speed (rpm) and the gear (−1 R, 0 N, 1–6). */
export type Dash = { kmh: number; rpm: number; gear: number };

const gearName = (gear: number) => (gear < 0 ? 'Reverse' : gear === 0 ? 'Neutral' : `Gear ${gear}`);

export function Hud({ dash, settingsOpen, onSettings, onExit }: { dash: Dash; settingsOpen: boolean; onSettings: () => void; onExit: () => void }) {
  const speed = useRef<HTMLElement>(null);
  const gear = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let shown = { kmh: 0, gear: 0 };
    let frame = requestAnimationFrame(function draw() {
      const now = { kmh: Math.round(dash.kmh), gear: dash.gear };
      // Hidden by a Suspense boundary, the HUD has no elements to write to until it shows again.
      if (speed.current && gear.current) {
        if (now.kmh !== shown.kmh) speed.current.textContent = String(now.kmh);
        if (now.gear !== shown.gear) {
          gear.current.textContent = gearLabel(now.gear);
          gear.current.setAttribute('aria-label', gearName(now.gear));
        }
        shown = now;
      }
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [dash]);
  return (
    <>
      <section className="drive-dash" aria-label="Dashboard">
        <p className="drive-speed">
          <b ref={speed}>0</b> <small>km/h</small>
        </p>
        <p className="gear-readout">
          <span ref={gear} className="gear-now" aria-label={gearName(0)}>
            {gearLabel(0)}
          </span>
        </p>
        <Tach source={dash} />
      </section>
      <div className="drive-actions">
        <button type="button" className="hud-button" aria-label="Settings" aria-keyshortcuts="Escape" aria-expanded={settingsOpen} onClick={onSettings}>
          Settings <kbd>Esc</kbd>
        </button>
        <button type="button" className="hud-button" onClick={onExit}>
          Garage
        </button>
      </div>
      <p className="drive-hint">W S drive · A D steer · Space handbrake · E Q gears in manual · C camera · R back on the road · Esc settings</p>
    </>
  );
}
