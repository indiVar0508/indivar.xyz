import { describe, expect, it } from 'vitest';
import { createGate } from './gate';

describe('the traffic gate on the world being ready', () => {
  it('is open when no traffic has been asked for', () => {
    expect(createGate(3000).ready(0)).toBe(true);
  });
  it('holds from begin until the first snapshot', () => {
    const gate = createGate(3000);
    gate.begin(100);
    expect(gate.ready(200)).toBe(false);
    gate.release();
    expect(gate.ready(200)).toBe(true);
  });
  it('lets go after its cap, so a slow worker never blocks the drive', () => {
    const gate = createGate(3000);
    gate.begin(100);
    expect(gate.ready(3099)).toBe(false);
    expect(gate.ready(3100)).toBe(true);
  });
  it('a second begin does not restart the cap', () => {
    const gate = createGate(3000);
    gate.begin(0);
    gate.begin(2500);
    expect(gate.ready(3000)).toBe(true);
  });
});
