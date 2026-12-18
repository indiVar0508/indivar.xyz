// LD1's two new pieces of loading behaviour, on their own: the gzip the world's files are served with (src/world/packed.ts)
// and the p60 engine starting with the area's load instead of behind it (src/world/pageEngine.ts).
import { describe, expect, it } from 'vitest'
import { gzipSync } from 'node:zlib'
import type { P60Exports } from '../engine/p60'
import { engineBegun, startPageEngine } from './pageEngine'
import { inflate, inflateText, isPacked } from './packed'

/** A Node Buffer as an ArrayBuffer of just its own bytes. */
const body = (bytes: Buffer): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer

describe('the world’s files, served gzipped', () => {
  it('tells a gzipped file by its first two bytes, and hands a plain one back unchanged', async () => {
    const plain = new Uint8Array([1, 2, 3, 4])
    expect(isPacked(plain)).toBe(false)
    expect(isPacked(gzipSync(Buffer.from(plain)))).toBe(true)
    expect(new Uint8Array(await inflate(plain.buffer.slice(0) as ArrayBuffer, 'plain.glb'))).toEqual(plain)
  })

  it('inflates what the bake writes, back to the bake’s own bytes', async () => {
    const json = JSON.stringify({ version: 7, tiles: Array.from({ length: 50 }, (_, i) => i) })
    const packed = gzipSync(Buffer.from(json), { level: 9 })
    expect(packed.byteLength).toBeLessThan(json.length)
    expect(await inflateText(body(packed), 'area.json')).toBe(json)
  })

  it('says what is wrong when the browser cannot inflate', async () => {
    const saved = globalThis.DecompressionStream
    // A browser without DecompressionStream (Safari before 16.4): a clear error, not a parse of compressed bytes.
    delete (globalThis as { DecompressionStream?: unknown }).DecompressionStream
    try {
      await expect(inflate(body(gzipSync(Buffer.from('x'))), 'tile.glb')).rejects.toThrow(/no DecompressionStream/)
    } finally {
      globalThis.DecompressionStream = saved
    }
  })
})

describe('the page’s engine, started with the area', () => {
  it('marks the engine’s start once, as the area’s load asks for it', async () => {
    const was = performance.getEntriesByName('drive:engine-load', 'mark').length
    let asked = 0
    const load = () => {
      asked += 1
      return Promise.resolve({} as P60Exports)
    }
    // The area's load calls it on every world opening; the first call is the one that begins it and says so on the
    // timeline, which is what tells the compile's marks apart from the engine's (drive:engine-load before drive:compile:1).
    const first = startPageEngine(load)
    await first
    await startPageEngine(load)
    expect(asked).toBe(2)
    expect(engineBegun()).toBe(true)
    expect(performance.getEntriesByName('drive:engine-load', 'mark').length).toBe(was + 1)
  })

  it('hands the caller the engine’s own promise, failures included (the car reports them, as before)', async () => {
    const failing = () => Promise.reject(new Error('p60.wasm: HTTP 404'))
    await expect(startPageEngine(failing)).rejects.toThrow(/p60\.wasm/)
  })
})
