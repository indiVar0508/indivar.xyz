// The world's files travel gzipped (LD1): `area.json`, each tile's GLB, its `.col` collision and its `.tet` stone are
// written with gzip by tools/bake-world.ts and inflated here before they are parsed. The bytes the parser sees are the
// bake's own, so nothing about the picture, the collision or the numbers changes — the opening set is 3.2 MB on the
// wire, 1.34 MB served.
//
// A file's first two bytes say whether it is gzipped (gzip's magic), so an unpacked file is read as it always was: the
// loader has one path, and a stale file (a browser's cache, an older checkout) never needs a matching code change. The
// same rule is in tools/world/packed.ts for Node.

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
