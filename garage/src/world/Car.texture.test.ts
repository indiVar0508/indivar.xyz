// The drive car's texture copies (plan M3 L2, fixed in L2b). A twin may take a smaller base level, but it must never
// rewrite the garage's texture: three's Texture#clone shares the Source, and assigning `image` writes the Source's data,
// which left the garage's 2048² image dimensions disagreeing with its own 2048² mip chain. These tests pin that the
// garage texture's image, source and mip chain are untouched, that only maps larger than 1024² are halved, and that the
// two textures share only the mip byte arrays.
import { describe, expect, it } from 'vitest';
import { CompressedTexture, Texture } from 'three';
import { ownTexture } from './Car';

type Mip = { data: Uint8Array; width: number; height: number };

function compressed(base: number): { texture: CompressedTexture; mipmaps: Mip[] } {
  const mipmaps: Mip[] = [];
  for (let size = base; size >= 1; size >>= 1) mipmaps.push({ data: new Uint8Array(size), width: size, height: size });
  const texture = new CompressedTexture(mipmaps, base, base);
  texture.version = 2;
  return { texture, mipmaps };
}

describe("the drive car's own texture", () => {
  it('never changes the garage texture: same source, image and full mip chain', () => {
    const { texture, mipmaps } = compressed(2048);
    const sourceBefore = texture.source;
    const imageBefore = texture.image;
    const copy = ownTexture(texture) as CompressedTexture;
    // The garage's texture is exactly as it was: its own Source, its own image object, every mip level.
    expect(texture.source).toBe(sourceBefore);
    expect(texture.image).toBe(imageBefore);
    expect(texture.image.width).toBe(2048);
    expect(texture.image.height).toBe(2048);
    expect(texture.mipmaps).toHaveLength(12);
    expect(texture.mipmaps[0]!.data).toBe(mipmaps[0]!.data);
    // The drive's copy starts one level down, with a Source of its own so the dimensions can differ.
    expect(copy.image.width).toBe(1024);
    expect(copy.image.height).toBe(1024);
    expect(copy.source).not.toBe(sourceBefore);
    expect(copy.mipmaps).toHaveLength(11);
    expect(copy.mipmaps[0]!.data).toBe(mipmaps[1]!.data);
  });

  it('keeps every level of a map that already fits 1024², sharing only the source', () => {
    const { texture } = compressed(1024);
    const copy = ownTexture(texture) as CompressedTexture;
    expect(texture.image.width).toBe(1024);
    expect(copy.image.width).toBe(1024);
    expect(copy.mipmaps).toHaveLength(texture.mipmaps.length);
    expect(copy.mipmaps[0]!.data).toBe(texture.mipmaps[0]!.data);
    expect(copy.source).toBe(texture.source);
  });

  it('leaves an uncompressed texture alone', () => {
    const texture = new Texture();
    const copy = ownTexture(texture);
    expect(copy.source).toBe(texture.source);
    expect(copy.mipmaps).toEqual(texture.mipmaps);
  });
});
