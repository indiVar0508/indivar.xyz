// The drive world's settings (spec 2026-11-28 §4.5, §8): the time of day, the gearbox and the camera, opened by the
// HUD's button or Esc. Quality isn't here: it is the garage's tier, which the world is given.
import type { CameraMode } from '../ChaseCamera';

export type TimeOfDay = 'night' | 'day' | 'live';
export type Gearbox = 'automatic' | 'manual';
export type DriveSettings = { time: TimeOfDay; gearbox: Gearbox; camera: CameraMode };

/** The spec's defaults (§14): Night, the automatic box, the chase camera. */
export const DEFAULT_SETTINGS: DriveSettings = { time: 'night', gearbox: 'automatic', camera: 'chase' };

type Choice = { [K in keyof DriveSettings]: { key: K; label: string; options: [DriveSettings[K], string][] } }[keyof DriveSettings];

const CHOICES: Choice[] = [
  {
    key: 'time',
    label: 'Time of day',
    options: [
      ['night', 'Night'],
      ['day', 'Day'],
      ['live', 'Live Mumbai time'],
    ],
  },
  {
    key: 'gearbox',
    label: 'Gearbox',
    options: [
      ['automatic', 'Automatic'],
      ['manual', 'Manual'],
    ],
  },
  {
    key: 'camera',
    label: 'Camera',
    options: [
      ['chase', 'Chase'],
      ['bumper', 'Bumper'],
    ],
  },
];

export function Settings({ settings, onChange, onClose }: { settings: DriveSettings; onChange: (settings: DriveSettings) => void; onClose: () => void }) {
  return (
    <section className="panel drive-settings" aria-label="Settings">
      <div className="panel-head">
        <h2>Settings</h2>
        <button type="button" className="panel-close" aria-label="Close settings" onClick={onClose}>
          ×
        </button>
      </div>
      {CHOICES.map(({ key, label, options }) => (
        <fieldset key={key}>
          <legend>{label}</legend>
          <div className="panel-tabs">
            {options.map(([value, name]) => (
              <button key={value} type="button" aria-pressed={settings[key] === value} onClick={() => onChange({ ...settings, [key]: value })}>
                {name}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      <p className="panel-hint">Manual: E and Q, or a gamepad’s bumpers, change gear. Live follows the time in Mumbai now.</p>
    </section>
  );
}
