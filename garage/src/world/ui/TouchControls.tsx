// The phone's controls (spec 2026-11-28 §4, §10): a steering slider on the left with Reset above it, brake and
// throttle pedals on the right, a handbrake and a camera button. They write a TouchState (input.ts), which mergeInputs reads each physics
// step; nothing here re-renders while driving. Every finger is tracked by its pointer id, so steering and a pedal work
// together. The pedals are analogue: the further up the pedal the thumb is, the more of it. Targets are 56-76 px wide
// (WCAG 2.5.8 asks 24), and the top corners and bottom centre stay clear for the HUD.

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { touchDown, touchMove, touchUp, type TouchControl, type TouchState } from '../input';

/** True on a touch screen: a coarse pointer, or the first touch the page sees (not on a desktop with a mouse). */
function useTouchDevice(): boolean {
  const [touch, setTouch] = useState(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  useEffect(() => {
    const seen = () => setTouch(true);
    window.addEventListener('touchstart', seen, { once: true, passive: true });
    return () => window.removeEventListener('touchstart', seen);
  }, []);
  return touch;
}

type Place = (event: PointerEvent<HTMLElement>, rect: DOMRect) => number | null;

/** Where a thumb is on a pedal: 0 at its foot to 1 at its head, or null once it has slid off the pedal's sides or foot. */
const pedalAt: Place = ({ clientX, clientY }, r) =>
  clientX < r.left || clientX > r.right || clientY > r.bottom ? null : Math.min((r.bottom - clientY) / r.height, 1);
/** Where a thumb is on the slider: +1 at its left end, -1 at its right (steer +1 yaws the car left); it keeps the
 *  finger while it drags anywhere, so it clamps instead of letting go. */
const sliderAt: Place = ({ clientX }, r) => Math.max(-1, Math.min(1, -((clientX - r.left) / r.width) * 2 + 1));

function Control({ touch, control, place, className, label, children }: { touch: TouchState; control: TouchControl; place: Place; className: string; label: string; children?: React.ReactNode }) {
  const knob = useRef<HTMLSpanElement>(null);
  const show = (value: number) => knob.current?.style.setProperty('--v', String(value));
  const end = ({ pointerId }: PointerEvent) => {
    touchUp(touch, pointerId);
    show(0);
  };
  return (
    <div
      className={className}
      role="button"
      aria-label={label}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const value = place(event, event.currentTarget.getBoundingClientRect()) ?? 0;
        touchDown(touch, event.pointerId, control, value);
        show(value);
      }}
      onPointerMove={(event) => {
        if (!touch.pointers.has(event.pointerId)) return;
        const value = place(event, event.currentTarget.getBoundingClientRect());
        touchMove(touch, event.pointerId, value);
        show(value ?? 0);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onContextMenu={(event) => event.preventDefault()}
    >
      <span className="touch-knob" ref={knob} />
      {children}
    </div>
  );
}

const hold: Place = () => 1;

/** The controls, on touch devices only. `onCamera` is the camera button's one press; Reset asks for R's action. */
export function TouchControls({ touch, onCamera }: { touch: TouchState; onCamera: () => void }) {
  if (!useTouchDevice()) return null;
  return (
    <div className="touch" aria-label="Touch controls">
      <Control touch={touch} control="steer" place={sliderAt} className="touch-slider" label="Steer" />
      <button type="button" className="touch-camera" onClick={onCamera}>
        Camera
      </button>
      <button type="button" className="touch-button touch-reset" aria-label="Back on the road" onClick={() => touch.actions.push('reset')}>
        Reset
      </button>
      <Control touch={touch} control="handbrake" place={hold} className="touch-button touch-handbrake" label="Handbrake">
        Hand
        <br />
        brake
      </Control>
      <Control touch={touch} control="brake" place={pedalAt} className="touch-pedal touch-pedal-brake" label="Brake pedal">
        Brake
      </Control>
      <Control touch={touch} control="throttle" place={pedalAt} className="touch-pedal touch-pedal-throttle" label="Throttle pedal">
        Gas
      </Control>
    </div>
  );
}
