// A world file may be gzipped: the bake writes every file PLAIN now (LD1fix — GitHub Pages gzips every type it serves on
// the wire, so a gzipped file on disk would only add a page-side inflate), but an older checkout, a browser cache, or a
// host that leaves a type raw may still hand this loader a gzip member. The loader inflates whatever is gzipped and passes
// the rest through — the same rule for every file.
//
// A file's first two bytes say whether it is gzipped (gzip's magic), so an unpacked file is read as it always was: the
// loader has one path, and a stale file never needs a matching code change. The same rule is in tools/world/packed.ts for
// Node.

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
