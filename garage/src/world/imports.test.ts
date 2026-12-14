// The drive world shares the garage's car model and engine code, but not its state or its components: what the world
// imports at run time from outside src/world, followed through relative imports (type-only ones carry no code).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const GARAGE = resolve(import.meta.dirname, '../..');
const IMPORT = /^(?:import|export)\s+(?!type\b)[^;]*?\s+from\s+'(\.[^']+)'/gm;

function reached(entry: string): string[] {
  const seen = new Set<string>();
  const stack = [resolve(GARAGE, entry)];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const base = resolve(dirname(file), spec!);
      const found = ['', '.ts', '.tsx', '/index.ts'].map((ext) => base + ext).find((path) => existsSync(path) && statSync(path).isFile());
      if (found) stack.push(found);
    }
  }
  return [...seen].map((file) => relative(GARAGE, file)).sort();
}

describe('the drive world', () => {
  it("loads the car through the shared hook, without the garage's car component or its state", () => {
    const files = reached('src/world/index.ts');
    expect(files).toContain('src/world/Car.tsx');
    expect(files).toContain('src/car/useCarRig.ts');
    // The tachometer (src/ui/Tach.tsx) is the one garage component the world shares: it draws what it is given.
    const garageOnly = (file: string) => file === 'src/car/Car.tsx' || file.startsWith('src/state/') || (file.startsWith('src/ui/') && file !== 'src/ui/Tach.tsx');
    expect(files.filter(garageOnly)).toEqual([]);
  });
});
