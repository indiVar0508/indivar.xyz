import { describe, expect, it } from 'vitest';
import { ALL_GROUPS, LAMP_GROUPS, TRAFFIC_GROUPS, interacts } from './groups';

describe('which colliders touch which', () => {
  it('lets the car (and the ground, in the default group) meet lamp posts and traffic', () => {
    expect(interacts(ALL_GROUPS, LAMP_GROUPS)).toBe(true);
    expect(interacts(ALL_GROUPS, TRAFFIC_GROUPS)).toBe(true);
  });

  it('lets traffic pass a lamp post, in either order: a taxi shoved into one is not pinned there with the car behind it', () => {
    expect(interacts(TRAFFIC_GROUPS, LAMP_GROUPS)).toBe(false);
    expect(interacts(LAMP_GROUPS, TRAFFIC_GROUPS)).toBe(false);
  });

  it('keeps traffic meeting traffic', () => {
    expect(interacts(TRAFFIC_GROUPS, TRAFFIC_GROUPS)).toBe(true);
  });
});
