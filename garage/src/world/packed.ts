// A world file may be gzipped (LD1): the bake writes each tile's GLB and the coast's field that way, because the host
// serves those uncompressed (a GLB's model/gltf-binary, the field's application/octet-stream, are not in the preview
// host's compress list), and they are the two big types. area.json and the `.col`/`.tet` files are left as they are: the
// host gzips them on the wire, so gzipping them here would only make the page inflate them twice. The loader inflates
// whatever is gzipped and passes the rest through — the same rule for every file.
//
// A file's first two bytes say whether it is gzipped (gzip's magic), so an unpacked file is read as it always was: the
// loader has one path, and a stale file (a browser's cache, an older checkout) or a host that compresses the GLB too
// never needs a matching code change. The same rule is in tools/world/packed.ts for Node.

/** Gzip's magic: a member starts with 0x1f 0x8b. */
export function isPacked(bytes: Uint8Array | ArrayBuffer): boolean {
  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return body.length > 2 && body[0] === 0x1f && body[1] === 0x8b
}

/** The file's own bytes: inflated if it is gzipped, unchanged if it is not. `name` is only for the error. */
export async function inflate(bytes: ArrayBuffer, name: string): Promise<ArrayBuffer> {
  if (!isPacked(bytes)) return bytes
  if (typeof DecompressionStream !== 'function') throw new Error(`${name}: gzipped, and this browser has no DecompressionStream`)
  // One pass through the browser's own inflater (the same zlib every download uses), off the main thread: a 700 KB GLB
  // takes 2–5 ms.
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}

/** A gzipped JSON file's text. */
export const inflateText = async (bytes: ArrayBuffer, name: string): Promise<string> => new TextDecoder().decode(await inflate(bytes, name))
