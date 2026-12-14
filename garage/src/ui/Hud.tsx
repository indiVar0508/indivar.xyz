import { useEffect } from 'react';
import { useGarage } from '../state/store';
import { isHoodOpen } from '../state/view';
import { EngineDock } from './EngineDock';
import { InfoPanel } from './InfoPanel';
import { SoundControls } from './SoundControls';
import { breadcrumbFor } from './topicFor';

export function Hud() {
  const view = useGarage((state) => state.view);
  const ready = useGarage((state) => state.ready);
  const dispatch = useGarage((state) => state.dispatch);
  const inside = useGarage((state) => state.inside);
  const xray = useGarage((state) => state.xray);
  // Driving out, the hood rests: the camera is on the door, and the car rolls away with it.
  const leaving = useGarage((state) => state.mode === 'drive');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Driving out, Esc cancels it (as the Drive out button does until the world opens); otherwise it steps back.
      const { mode, backToGarage, dispatch } = useGarage.getState();
      if (mode === 'drive') backToGarage();
      else dispatch({ type: 'back' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!ready) return null;
  const hoodOpen = isHoodOpen(view);
  const crumbs = breadcrumbFor(view, inside, xray);
  return (
    <>
      <nav className="crumbs" aria-label="Location">
        <ol>
          {crumbs.map((crumb, i) => (
            <li key={crumb} aria-current={i === crumbs.length - 1 ? 'location' : undefined}>{crumb}</li>
          ))}
        </ol>
      </nav>
      <div className="hud-actions">
        <button type="button" className="hud-button" disabled={leaving} onClick={() => dispatch(hoodOpen ? { type: 'close-hood' } : { type: 'select-car', id: 'hood' })}>
          {hoodOpen ? 'Close the hood' : 'Open the hood'}
        </button>
        <SoundControls />
        <EngineDock />
      </div>
      <p className="hint">Drag to orbit · Pick a marker · Esc to go back</p>
      <InfoPanel />
    </>
  );
}
