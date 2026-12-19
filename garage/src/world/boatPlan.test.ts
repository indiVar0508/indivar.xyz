// The bay's boats (M4 S7), planned from the real revetment line in area.json: every rule in boatPlan.ts's header, measured.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { boatRadius } from './runek/boats/cluster'
import { BOW_HEADING, inOpeningWedge, MAX_OFF, MIN_OFF, OPEN_RANGE, planBoats, waterFrom, type OpeningView } from './boatPlan'
import { signedDistanceToLine, type Point2 } from './shoreField'
import { startCamera } from './startView'

const area = JSON.parse(readFileSync(new URL('../../public/world/mumbai/area.json', import.meta.url), 'utf8')) as {
  spawn: { position: [number, number, number]; heading: number }
  seaface: { revetment: Point2[] }
  tile: number
  tiles: { i: number; j: number; land: string }[]
}
const line = area.seaface.revetment
// The opening camera: the chase rig at the spawn, on a desktop 16:9 screen.
const camera = startCamera(area.spawn, 16 / 9, 0.25)
const view: OpeningView = {
  x: camera.position[0],
  z: camera.position[2],
  yaw: Math.atan2(camera.lookAt[0] - camera.position[0], camera.lookAt[2] - camera.position[2]),
}

describe('the bay\'s boats', () => {
  const water = waterFrom(area)
  const boats = planBoats(line, { view, isWater: water })
  it('are the same on every machine, and there are 10 to 24 of them', () => {
    expect(planBoats(line, { view, isWater: water })).toEqual(boats)
    console.log('boats planned', boats.length, 'koli', boats.filter((b) => b.kind === 'koli').length, 'sail', boats.filter((b) => b.kind === 'sail').length)
    expect(boats.length).toBeGreaterThanOrEqual(10)
    expect(boats.length).toBeLessThanOrEqual(24)
    expect(boats.filter((b) => b.kind === 'sail').length).toBeGreaterThanOrEqual(2)
    expect(boats.filter((b) => b.kind === 'sail').length).toBeLessThanOrEqual(3)
  })
  it('lie on the sea side, 150 to 700 m off the revetment, never among the stones', () => {
    for (const b of boats) {
      const off = signedDistanceToLine(line, b.x, b.z)
      expect(off).toBeGreaterThanOrEqual(MIN_OFF)
      expect(off).toBeLessThanOrEqual(MAX_OFF)
    }
  })
  it('keep the opening view\'s wedge open water out to the opening range', () => {
    for (const b of boats) expect(inOpeningWedge(view, b.x, b.z), `${b.kind} at ${b.x.toFixed(0)}, ${b.z.toFixed(0)}`).toBe(false)
    expect(OPEN_RANGE).toBeGreaterThanOrEqual(400)
  })
  it('never overlap', () => {
    for (const [i, a] of boats.entries()) for (const b of boats.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(boatRadius(a.kind) * a.scale + boatRadius(b.kind) * b.scale)
  })
  it('lie head to the swell, within the scatter', () => {
    for (const b of boats) expect(Math.abs(Math.atan2(Math.sin(b.yaw - BOW_HEADING), Math.cos(b.yaw - BOW_HEADING)))).toBeLessThan(1)
  })
  it('stay off land the water check knows', () => {
    const fewer = planBoats(line, { view, isWater: (x) => x > 100 })
    for (const b of fewer) expect(b.x).toBeGreaterThan(100)
    expect(fewer.length).toBeLessThan(boats.length)
  })
  it('are all on water by the land masks, and the masks do tell land from water', () => {
    for (const b of boats) expect(water(b.x, b.z)).toBe(true)
    // The promenade is land; a point 100 m out beyond the revetment is not.
    expect(water(area.spawn.position[0], area.spawn.position[2])).toBe(false)
    expect(water(100, 446)).toBe(true)
  })
  it('spread along the whole road, so there are boats wherever the drive is', () => {
    const zs = boats.map((b) => b.z)
    expect(Math.min(...zs)).toBeLessThan(0)
    expect(Math.max(...zs)).toBeGreaterThan(700)
    // No stretch of 400 m of the road is without a boat within 700 m of it (the drive's own length is about 1.4 km).
    for (let z = -200; z < 900; z += 100) expect(boats.some((b) => Math.abs(b.z - z) < 400), `z ${z}`).toBe(true)
  })
})
