// G1 fix 9: FastShaders' setting has to be in place before the environment's first PMREM bake compiles its programs.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('mounts FastShaders before the first environment bake', () => {
  const source = readFileSync(new URL('./DriveWorld.tsx', import.meta.url), 'utf8');
  expect(source.indexOf('<FastShaders />')).toBeGreaterThan(-1);
  expect(source.indexOf('<FastShaders />')).toBeLessThan(source.indexOf('<SkyEnvironment'));
});
