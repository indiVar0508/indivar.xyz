import { describe, expect, it } from 'vitest';
import { BUDGETS, splitChunks, type ViteManifest } from './budget.ts';

const manifest: ViteManifest = {
  'index.html': { file: 'index.js', isEntry: true, imports: ['a.js'], css: ['index.css'] },
  'a.js': { file: 'a.js', dynamicImports: ['world.js'] },
  'world.js': { file: 'world.js', imports: ['rapier.js'] },
  'rapier.js': { file: 'rapier.js' },
};

describe('splitChunks', () => {
  it('puts the entry and its static imports in the garage, the rest in the drive', () => {
    expect(splitChunks(manifest)).toEqual({
      garage: ['index.js', 'a.js'],
      drive: ['world.js', 'rapier.js'],
    });
  });

  it('keeps a chunk the garage imports statically in the garage even if the drive also imports it', () => {
    const shared: ViteManifest = {
      ...manifest,
      'world.js': { file: 'world.js', imports: ['a.js', 'rapier.js'] },
    };
    expect(splitChunks(shared).garage).toContain('a.js');
    expect(splitChunks(shared).drive).toEqual(['world.js', 'rapier.js']);
  });

  it('counts a JavaScript file outside the entry graph, like the KTX2 transcoder, as garage', () => {
    const loose = splitChunks({ ...manifest, 'basis_transcoder.js': { file: 'basis_transcoder.js' } });
    expect(loose.garage).toContain('basis_transcoder.js');
  });

  it('ignores files that are not JavaScript', () => {
    const all = splitChunks({ ...manifest, 'logo.png': { file: 'logo.png' } });
    expect([...all.garage, ...all.drive]).not.toContain('logo.png');
  });
});

describe('BUDGETS', () => {
  it('gives the garage 450 KB and the drive 2048 KB', () => {
    expect(BUDGETS).toEqual({ garage: 450, drive: 2048 });
  });
});
