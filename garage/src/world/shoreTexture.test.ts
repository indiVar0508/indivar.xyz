// The coast's field map lives for the page, outside any tile: three's renderer hangs a 'dispose' listener on it when it
// uploads it, so a map nobody disposes keeps every closed world's renderer, and its WebGL context, alive (leak.spec).
import { describe, expect, it, vi } from 'vitest'
import { releaseShoreField, setShoreField, shoreUniforms } from './shoreTexture'

describe('releaseShoreField', () => {
  it("frees the coast's field map when the world closes, and leaves the shaders reading no field", () => {
    setShoreField([[0, 0], [100, 0]], [[0, 20], [100, 20]])
    const map = shoreUniforms.uFieldMap.value
    expect(map).not.toBeNull()
    const freed = vi.fn()
    map!.addEventListener('dispose', freed)
    releaseShoreField()
    expect(freed).toHaveBeenCalledTimes(1)
    expect(shoreUniforms.uFieldMap.value).toBeNull()
    expect(shoreUniforms.uFieldReady.value).toBe(0)
  })
})
