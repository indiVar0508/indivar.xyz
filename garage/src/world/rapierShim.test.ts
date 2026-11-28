// The Vite alias swaps the Rapier compat build that @react-three/rapier asks for for `rapierShim.ts` (Rapier's normal
// build), which bypasses npm's resolution: nothing but these checks ties the two versions together.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const GARAGE = resolve(import.meta.dirname, '../..');
const manifest = (path: string) => JSON.parse(readFileSync(resolve(GARAGE, path, 'package.json'), 'utf8'));

describe('the Rapier shim', () => {
  it('runs the Rapier version @react-three/rapier was built against', () => {
    const wanted = manifest('node_modules/@react-three/rapier').dependencies['@dimforge/rapier3d-compat'];
    expect(manifest('node_modules/@dimforge/rapier3d').version).toBe(wanted);
  });

  it('pins @react-three/rapier and Rapier exactly, so an update cannot change one without the other', () => {
    const { dependencies } = manifest('.');
    expect(dependencies['@react-three/rapier']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(dependencies['@dimforge/rapier3d']).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
