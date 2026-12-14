// The drive world's settings (spec 2026-11-28 §4.5, §8): the time of day, the gearbox, the driving assists and the
// camera, opened by the HUD's button or Esc. Quality isn't here: it is the garage's tier, which the world is given.
import type { Quality } from '../../state/quality';
import type { CameraMode } from '../ChaseCamera';
import { DEFAULT_TRAFFIC, trafficOptions, type TrafficSetting } from '../traffic/setting';

export type TimeOfDay = 'golden' | 'day' | 'night' | 'live';
export type Gearbox = 'automatic' | 'manual';
export type DriveSettings = { time: TimeOfDay; gearbox: Gearbox; assists: boolean; camera: CameraMode; traffic: TrafficSetting };

/** The defaults (M3 spec §3): golden hour, the automatic box, the assists on (they are what makes the car planted), the
 *  chase camera. Assists off is the raw car. */
export const DEFAULT_SETTINGS: DriveSettings = { time: 'golden', gearbox: 'automatic', assists: true, camera: 'chase', traffic: DEFAULT_TRAFFIC };

type Choice = { [K in keyof DriveSettings]: { key: K; label: string; options: [DriveSettings[K], string][] } }[keyof DriveSettings];

const CHOICES: Choice[] = [
  {
    key: 'time',
    label: 'Time of day',
    options: [
      ['golden', 'Golden hour'],
      ['day', 'Day'],
      ['night', 'Night'],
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
    key: 'assists',
    label: 'Assists',
    options: [
      [true, 'On'],
      [false, 'Off'],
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
  { key: 'traffic', label: 'Traffic', options: trafficOptions('high') },
];

export function Settings({ settings, onChange, onClose, quality = 'high' }: { settings: DriveSettings; onChange: (settings: DriveSettings) => void; onClose: () => void; quality?: Quality }) {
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
            {(key === 'traffic' ? trafficOptions(quality) : options).map(([value, name]) => (
              <button key={String(value)} type="button" aria-pressed={settings[key] === value} onClick={() => onChange({ ...settings, [key]: value })}>
                {name}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      <p className="panel-hint">Manual: E and Q, or a gamepad’s bumpers, change gear. Assists off gives the raw car, with no steering help. Live follows the real sun and moon over Mumbai now.</p>
    </section>
  );
}
