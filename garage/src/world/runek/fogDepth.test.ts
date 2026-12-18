// The sea's own fog (M3 G2): three's fog is mixed with the depth along the camera's view axis, so the ocean, which
// computes its own fog, must measure the same depth — radial distance puts the sea's haze further out than the land's.
import { describe, expect, it } from 'vitest';
import { FOG_DEPTH_GLSL } from './fogDepth';

describe('the ocean’s fog distance (G2)', () => {
  it('is three’s own: the view-space depth of the fragment', () => {
    expect(FOG_DEPTH_GLSL).toContain('viewMatrix * vec4(vWorldPos, 1.0)');
    // The view's axis is -z, so the depth is the negated view-space z.
    expect(FOG_DEPTH_GLSL).toMatch(/float fogDepth = -\(/);
  });

  it('is not the distance to the camera', () => {
    expect(FOG_DEPTH_GLSL).not.toContain('distance(');
    expect(FOG_DEPTH_GLSL).not.toContain('cameraPosition');
  });
});
