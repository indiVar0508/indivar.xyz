// G1 fix 8: the preset's ambient tint reaches the ambient light instead of being dropped on the floor.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

it('passes the preset’s ambient colour through to the ambient light', () => {
  expect(source('./LightRig.tsx')).toContain('<ambientLight color={ambientColor}');
  expect(source('../DriveWorld.tsx')).toContain('ambientColor={preset.ambient.color}');
});
