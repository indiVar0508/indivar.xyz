// The drive world's Traffic setting (M2 T2): how many vehicles each choice asks for, and what a phone is allowed.
import type { Quality } from '../../state/quality';

export type TrafficSetting = 'off' | 'low' | 'medium' | 'high';

export const DEFAULT_TRAFFIC: TrafficSetting = 'low';

const TARGETS: Record<TrafficSetting, number> = {
  off: 0,
  low: 15,
  medium: 40,
  high: 80,
};
const NAMES: [TrafficSetting, string][] = [
  ['off', 'Off'],
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
];

/** The vehicles to ask the sim for. The garage's low tier (phones) caps at Medium (R44). */
export function trafficTarget(setting: TrafficSetting, quality: Quality): number {
  return Math.min(TARGETS[setting], quality === 'low' ? TARGETS.medium : TARGETS.high);
}

/** The choices the Settings panel offers on a quality tier: no High on a phone. */
export function trafficOptions(quality: Quality): [TrafficSetting, string][] {
  return quality === 'low' ? NAMES.filter(([key]) => key !== 'high') : NAMES;
}

/** A setting named in a page address (`?traffic=off`), which tests use to open the world with it; null if there is none. */
export function trafficFromQuery(search: string): TrafficSetting | null {
  const value = new URLSearchParams(search).get('traffic');
  return NAMES.some(([key]) => key === value) ? (value as TrafficSetting) : null;
}
