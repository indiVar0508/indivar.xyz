// The view a drive opened on (C1 fix 1, round 2): pinned from the canvas R3F has measured, once a world, and null until
// then. Round 1's pin was taken by the loading bar, outside the canvas, from the window's aspect before R3F had measured
// anything; a rotation in between froze the wrong opening set, and the bar counted a view the world never loaded.
import { describe, expect, it } from 'vitest';
import { pinWorldView, pinnedWorldView, setWorldViewKey, subscribeWorldView, unpinWorldView } from './worldView';

describe('the world’s pinned view (C1 fix 1, round 2)', () => {
  it('is null until a canvas is measured, then the first measurement wins', () => {
    setWorldViewKey((aspect) => `low:${aspect.toFixed(4)}`);
    unpinWorldView();
    // Nothing to count until a canvas has been measured: the bar has no view before the pin.
    expect(pinnedWorldView()).toBeNull();
    const heard: string[] = [];
    const stop = subscribeWorldView(() => heard.push(pinnedWorldView()?.view ?? 'none'));
    expect(pinWorldView(839 / 412)).toEqual({ aspect: 839 / 412, view: 'low:2.0364' });
    expect(heard).toEqual(['low:2.0364']);
    // A rotation after the pin does not replace the view: the same tiles, the same waterfront.
    expect(pinWorldView(412 / 839)).toEqual({ aspect: 839 / 412, view: 'low:2.0364' });
    expect(heard).toHaveLength(1);
    stop();
    unpinWorldView();
    expect(pinnedWorldView()).toBeNull();
    // A new world (the next drive) pins afresh.
    expect(pinWorldView(412 / 839).view).toBe('low:0.4911');
  });
});
