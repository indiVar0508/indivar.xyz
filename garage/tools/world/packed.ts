// The Node side of LD1's packing (src/world/packed.ts): the bake writes the world's files gzipped, and every tool and
// test that reads them back unpacks them here, by the same rule — gzip's magic in the first two bytes, else the file is
// read as it is. `bytes` in area.json and in tools/check-assets.ts are the SERVED (gzipped) sizes, which is what the
// budgets and the loading time are about.
import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'

/** A world file's own bytes: inflated if it is gzipped, unchanged if not. */
export function readPacked(path: string): Buffer {
  const bytes = readFileSync(path)
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes
}

/** The file's bytes as an ArrayBuffer (what the loaders and the decoders take). */
export function readPackedBuffer(path: string): ArrayBuffer {
  const bytes = readPacked(path)
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/** A gzipped JSON file (area.json). */
export function readPackedJson<T>(path: string): T {
  return JSON.parse(readPacked(path).toString('utf8'))
}

/** The served form of some bytes: what the bake writes. Level 9: the tiles are written once and read by every visitor. */
export const packed = (bytes: Uint8Array | Buffer | string): Buffer => gzipSync(bytes, { level: 9 })
