import { describe, expect, it } from 'vitest';
import { DEFAULT_TRAFFIC, trafficFromQuery, trafficOptions, trafficTarget } from './setting';

describe('the Traffic setting', () => {
  it('is Low by default', () => {
    expect(DEFAULT_TRAFFIC).toBe('low');
  });
  it('targets 0, 15, 40 and 80 vehicles on a desktop', () => {
    expect(['off', 'low', 'medium', 'high'].map((s) => trafficTarget(s as 'off', 'high'))).toEqual([0, 15, 40, 80]);
  });
  it('caps a phone (the low quality tier) at Medium', () => {
    expect(['off', 'low', 'medium', 'high'].map((s) => trafficTarget(s as 'off', 'low'))).toEqual([0, 15, 40, 40]);
  });
  it('offers High only on the high tier', () => {
    expect(trafficOptions('high').map(([k]) => k)).toEqual(['off', 'low', 'medium', 'high']);
    expect(trafficOptions('low').map(([k]) => k)).toEqual(['off', 'low', 'medium']);
  });
  it('reads a setting from a QA page address, and ignores what it does not know', () => {
    expect(trafficFromQuery('?qa&drive&traffic=off')).toBe('off');
    expect(trafficFromQuery('?traffic=high')).toBe('high');
    expect(trafficFromQuery('?traffic=lots')).toBeNull();
    expect(trafficFromQuery('')).toBeNull();
  });
});
