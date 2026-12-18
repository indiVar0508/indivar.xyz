// The crowd as the drive draws it (M3 PE1fix): the bucket bounds that culling reads, the route a walker follows, how a block
// thins out with distance, and what a frame of the crowd allocates. No renderer: `buildCrowd` and `updateCrowd` are the
// functions the world mounts, called here against the committed area.json.
import { readFileSync } from 'node:fs'
import { Box3, Matrix4, Sphere, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { PERSON, STREET } from './format'
import { PEOPLE_FADE, buildCrowd, crowdScratch, fadeAt, promenadeLine, routeAt, updateCrowd } from './People'
import type { View } from './haze'

const area = JSON.parse(readFileSync(new URL('../../public/world/mumbai/area.json', import.meta.url), 'utf8')) as {
  version: number
  spawn: { position: [number, number, number] }
  seaface: { kerb: [number, number][] }
  people: number[]
  street: number[]
  roads: [number, number][][]
  roadInfo: number[]
}

const promenade = promenadeLine(area.seaface.kerb)
const crowd = buildCrowd(area.people, area.street, promenade)
const movers = crowd.movers
/** A camera looking along -x from a point: what the cutoffs read. */
const viewAt = (at: [number, number, number]): View => {
  const view = { at: new Vector3(...at), forward: new Vector3(-1, 0, 0), abs: new Vector3(1, 0, 0) }
  return view
}
const corners = (box: Box3): Vector3[] => {
  const list: Vector3[] = []
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) list.push(new Vector3(x, y, z))
  return list
}

describe('the crowd’s buckets', () => {
  it('is bucketed by station, with the movers of a block its own', () => {
    expect(crowd.pieces.length).toBeGreaterThan(2)
    const owned = new Set(crowd.pieces.flatMap((piece) => piece.movers))
    expect(owned.size, 'every walker and jogger belongs to a block').toBe(movers.length)
    // Every bucket draws something in the full crowd, and its three parts agree on the count (a figure never loses its
    // shirt and keeps its trousers).
    for (const piece of crowd.pieces) {
      for (const bucket of piece.buckets) expect(bucket.total, bucket.mesh.name).toBeGreaterThan(0)
    }
    console.log(`crowd: ${crowd.pieces.length} blocks, ${crowd.pieces.flatMap((piece) => piece.buckets).length} meshes, ${movers.length} movers, ${area.people.length / PERSON} people`)
  })

  // PE1fix 1, the blocker: `computeBoundingSphere` while `count` is 0 leaves a sphere centred at the world's origin with a
  // negative radius, padded to 1 or 7 m — so looking away from the origin culled every person and bench in a block.
  it('holds every instance of a bucket inside its own bounding sphere', () => {
    const matrix = new Matrix4()
    for (const piece of crowd.pieces) {
      for (const { mesh } of piece.buckets) {
        const sphere = mesh.boundingSphere
        expect(sphere, `${mesh.name} has a sphere`).toBeTruthy()
        expect(sphere!.radius, `${mesh.name} is not the empty sphere`).toBeGreaterThan(0)
        // The whole instance buffer, not the drawn count: a level of detail still holds the same figures.
        expect(mesh.instanceMatrix.count).toBeGreaterThan(0)
        const box = new Box3()
        mesh.geometry.computeBoundingBox()
        for (let i = 0; i < mesh.instanceMatrix.count; i++) {
          mesh.getMatrixAt(i, matrix)
          box.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix)
          for (const corner of corners(box)) expect(corner.distanceTo(sphere!.center), `${mesh.name} instance ${i}`).toBeLessThanOrEqual(sphere!.radius * (1 + 1e-6))
        }
      }
    }
    // And not the origin: a block up the promenade is nowhere near it.
    const far = crowd.pieces.map((piece) => piece.buckets[0]!.mesh.boundingSphere!).filter((sphere) => sphere.center.length() > 50)
    expect(far.length, 'the spheres are where their figures are').toBeGreaterThan(0)
  })

  // PE1fix 1 (second half) and 3: a walker's matrix is rewritten along its route, so a bucket whose sphere held only the
  // bake's positions lost the walkers at their block's ends.
  it('holds every mover’s whole route inside the sphere of each mesh it draws through', () => {
    const point = new Vector3()
    for (const piece of crowd.pieces) {
      for (const mover of piece.movers) {
        for (let station = mover.low; station <= mover.high; station += 0.5) {
          const at = routeAt(crowd.frame, station, mover.lateral)
          for (const mesh of mover.meshes) {
            // The figure is 2 m tall and half a metre wide: both ends of it, at the top and the bottom.
            for (const y of [mover.y, mover.y + 1.9]) {
              point.set(at.x, y, at.z)
              expect(mesh.boundingSphere!.containsPoint(point), `${mesh.name} at ${station.toFixed(1)} m`).toBe(true)
            }
          }
        }
      }
    }
  })
})

describe('a mover’s route', () => {
  // PE1fix 2: the route used the normal of the segment a walker was in, which jumps by the bend's own angle — 5.29 m at one
  // bend of the committed kerb line, straight across the promenade and onto the carriageway.
  it('is continuous: no step over 15 cm between samples 10 cm apart, at any bend', () => {
    let worst = 0
    let where = ''
    let worstTurn = 0
    const out = { x: 0, z: 0, yaw: 0 }
    for (const mover of movers) {
      let last: [number, number, number] | null = null
      for (let station = mover.low; station <= mover.high; station += 0.1) {
        routeAt(crowd.frame, station, mover.lateral, out)
        if (last) {
          const step = Math.hypot(out.x - last[0], out.z - last[1])
          if (step > worst) {
            worst = step
            where = `mover at lateral ${mover.lateral} m, station ${station.toFixed(1)}`
          }
          let turn = Math.abs(out.yaw - last[2]) % (Math.PI * 2)
          if (turn > Math.PI) turn = Math.PI * 2 - turn
          worstTurn = Math.max(worstTurn, turn)
        }
        last = [out.x, out.z, out.yaw]
      }
    }
    console.log(`route: worst step ${worst.toFixed(3)} m (${where}), worst turn ${worstTurn.toFixed(3)} rad per 10 cm`)
    expect(worst, 'the largest step between samples 10 cm apart').toBeLessThan(0.15)
    expect(worstTurn, 'the largest turn between samples 10 cm apart').toBeLessThan(0.1)
  })

  // PE1fix 2 (second half): the offset took the segment's normal, so at a bend a walker at 5-7 m stepped across to the
  // inside of the corner — 86 samples of the 102 routes stood on a road polygon, all within the promenade's first 0.9 m
  // (the review's own measure). The sea face's carriageway begins at the kerb line, so the bar there is the review's own:
  // every sample stays a metre seaward of it.
  it('never comes within a metre of the kerb, so no sample is on a carriageway', () => {
    // The lateral, signed the sea face's way (positive seaward), against the line's own segments.
    const lateralOf = (x: number, z: number): number => {
      let best = { lateral: 0, d: Infinity }
      for (let i = 0; i + 1 < promenade.points.length; i++) {
        const length = promenade.stations[i + 1]! - promenade.stations[i]!
        if (length <= 0) continue
        const [a, b] = [promenade.points[i]!, promenade.points[i + 1]!]
        const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
        const t = Math.min(length, Math.max(0, (x - a[0]) * dx + (z - a[1]) * dz))
        const [qx, qz] = [a[0] + dx * t, a[1] + dz * t]
        const d = Math.hypot(x - qx, z - qz)
        if (d < best.d) best = { lateral: (x - qx) * -dz + (z - qz) * dx, d }
      }
      return best.lateral
    }
    let samples = 0
    let within = 0
    let nearest = Infinity
    let road = 0
    const at = { x: 0, z: 0, yaw: 0 }
    for (const mover of movers) {
      for (let station = mover.low; station <= mover.high; station += 0.1) {
        routeAt(crowd.frame, station, mover.lateral, at)
        samples++
        const lateral = lateralOf(at.x, at.z)
        nearest = Math.min(nearest, lateral)
        if (lateral < 1) within++
        // Landward of the kerb is the carriageway itself.
        if (lateral < 0) road++
      }
    }
    console.log(`routes: ${samples} samples, ${within} within a metre of the kerb, ${road} beyond it, nearest ${nearest.toFixed(2)} m`)
    expect(within, 'route samples within a metre of the kerb (the carriageway side)').toBe(0)
    expect(road, 'route samples on the carriageway').toBe(0)
    expect(nearest, 'the nearest a walker comes to the kerb (m)').toBeGreaterThan(1)
  })
})

describe('the far distance is a fade, not a switch', () => {
  // PE1fix 3: whole blocks went from 0 to full count at 150 m, where golden-hour fog is only 2.3% opaque, so a block of
  // figures appeared and disappeared in clear air.
  it('thins a block out smoothly, with no jump a frame could see', () => {
    expect(fadeAt(0)).toBe(1)
    expect(fadeAt(PEOPLE_FADE[0])).toBe(1)
    expect(fadeAt(PEOPLE_FADE[1])).toBe(0)
    expect(fadeAt(PEOPLE_FADE[1] + 50)).toBe(0)
    // A camera at 28 m/s closes 0.47 m a frame: the share may not move more than that a frame, and the count of a bucket
    // (the busiest in the file: 12 figures) by no more than one.
    let worstShare = 0
    let worstCount = 0
    let last = fadeAt(PEOPLE_FADE[1] + 10)
    for (let d = PEOPLE_FADE[1] + 10; d >= 0; d -= 0.5) {
      const now = fadeAt(d)
      expect(now).toBeGreaterThanOrEqual(last - 1e-9)
      worstShare = Math.max(worstShare, now - last)
      worstCount = Math.max(worstCount, Math.abs(Math.round(12 * now) - Math.round(12 * last)))
      last = now
    }
    console.log(`fade ${PEOPLE_FADE[0]}-${PEOPLE_FADE[1]} m: worst share step ${worstShare.toFixed(4)} per 0.5 m, worst count step ${worstCount}`)
    expect(worstCount).toBeLessThanOrEqual(1)
  })

  it('draws a block that is inside the band, and none of one past it', () => {
    const piece = crowd.pieces.find((one) => one.movers.length > 0)!
    const mover = piece.movers[0]!
    const at = routeAt(crowd.frame, mover.station, mover.lateral)
    const near = viewAt([at.x + 40, mover.y + 3, at.z])
    updateCrowd(crowd, near, true, 0)
    const drawn = piece.buckets.reduce((most, bucket) => Math.max(most, bucket.mesh.count), 0)
    expect(drawn, 'a block 40 m away draws its figures').toBeGreaterThan(0)
    const past = viewAt([at.x + PEOPLE_FADE[1] + 120, mover.y + 3, at.z])
    updateCrowd(crowd, past, true, 0)
    expect(piece.buckets.every((bucket) => bucket.mesh.count === 0), 'a block far past the band draws nothing').toBe(true)
  })

  // PE1fix 3 (second half): matrices were rewritten only within 80 m, so a walker passed 80 m frozen and snapped back
  // into place when the camera returned.
  it('rewrites the matrix of a mover that is drawn but far away', () => {
    const piece = crowd.pieces.find((one) => one.movers.length > 0)!
    const mover = piece.movers[0]!
    const at = routeAt(crowd.frame, mover.station, mover.lateral)
    // A camera 90 m to the side: past the 80 m the old code stopped at, and inside the fade band so the figure is drawn.
    const view = viewAt([at.x + 90, mover.y + 3, at.z])
    updateCrowd(crowd, view, true, 0.016)
    expect(mover.meshes[0]!.count, 'the mover is drawn').toBeGreaterThan(mover.index)
    expect(Math.hypot(at.x - view.at.x, at.z - view.at.z), 'and it is past the old 80 m').toBeGreaterThan(80)
    const before = new Matrix4()
    mover.meshes[0]!.getMatrixAt(mover.index, before)
    updateCrowd(crowd, view, true, 0.5)
    const after = new Matrix4()
    mover.meshes[0]!.getMatrixAt(mover.index, after)
    expect(after.equals(before), 'the far walker moved').toBe(false)
  })
})

describe('a moving figure', () => {
  // PE1fix look 5: a walker's stride is by the ground it has covered, not the clock, and the two halves of it alternate —
  // opposing legs, with the arms opposing them — so a walker passing the car is not gliding with its feet still.
  it('puts a walker on the other foot every stride, by the distance it has walked', () => {
    const piece = crowd.pieces.find((one) => one.movers.some((mover) => mover.pose === 2))!
    const mover = piece.movers.find((one) => one.pose === 2)!
    const at = routeAt(crowd.frame, mover.station, mover.lateral)
    const view = viewAt([at.x + 20, mover.y + 3, at.z])
    updateCrowd(crowd, view, true, 0)
    const scaleOf = (mesh: (typeof mover.legs)[0]): number => {
      const m = new Matrix4()
      mesh.getMatrixAt(mover.index, m)
      const e = m.elements
      return Math.hypot(e[0]!, e[1]!, e[2]!)
    }
    const drawn = (): number[] => [0, 1].filter((step) => scaleOf(mover.legs[step]!) > 0.1)
    const steps: number[] = []
    for (let frame = 0; frame < 40; frame++) {
      updateCrowd(crowd, view, true, 0.1)
      const on = drawn()
      expect(on.length, 'exactly one leg build is drawn').toBe(1)
      steps.push(on[0]!)
      // The build it is not on is collapsed to a point, never left standing at its bake position.
      expect(scaleOf(mover.legs[on[0] === 0 ? 1 : 0]!)).toBeLessThan(0.001)
    }
    const flips = steps.slice(1).filter((step, i) => step !== steps[i]).length
    console.log(`stride: ${flips} changes of foot over ${(mover.walked).toFixed(1)} m walked at a ${mover.stride} m stride`)
    expect(new Set(steps).size, 'both feet are drawn').toBe(2)
    // The foot changes once every stride the ground has covered (allow one either way: the frames straddle the boundary).
    const expected = Math.floor(4 / mover.stride) - 1
    expect(Math.abs(flips - expected)).toBeLessThanOrEqual(2)
  })

  // PE1fix look 5 (head direction): a standing figure's facing is nudged by its own place, so the row at the wall is a row
  // of people rather than of mannequins. Every nudge is small, and most figures are off the bake's exact facing.
  it('turns a standing figure a little off the bake’s facing, by its own place', () => {
    const baked: number[] = []
    for (let i = 0; i + PERSON <= area.people.length; i += PERSON) if (area.people[i + 4] === 1) baked.push(area.people[i + 3]!)
    const m = new Matrix4()
    let drawn = 0
    let off = 0
    let worst = 0
    for (const piece of crowd.pieces) {
      for (const bucket of piece.buckets) {
        if (bucket.pose !== 1) continue
        for (let i = 0; i < bucket.mesh.instanceMatrix.count; i++) {
          bucket.mesh.getMatrixAt(i, m)
          // A figure is built facing -z, so `forward(yaw) = (-sin yaw, -cos yaw)`: the local -z column is that forward, and
          // the instance's turn is read back from it.
          const yaw = Math.atan2(m.elements[8]!, m.elements[10]!)
          let nearest = Infinity
          for (const one of baked) {
            let d = Math.abs(yaw - one) % (Math.PI * 2)
            if (d > Math.PI) d = Math.PI * 2 - d
            nearest = Math.min(nearest, d)
          }
          worst = Math.max(worst, nearest)
          drawn++
          if (nearest > 0.01) off++
        }
      }
    }
    console.log(`standers: ${off} of ${drawn} off the bake’s facing, the furthest by ${(worst * 180 / Math.PI).toFixed(1)}°`)
    expect(drawn).toBeGreaterThan(10)
    expect(off / drawn, 'most are not on the bake’s facing').toBeGreaterThan(0.6)
    expect(worst, 'and none is turned more than the nudge allows').toBeLessThan(0.19)
  })

  it('leans a mover forward about its feet, and leaves a figure that stands upright', () => {
    const piece = crowd.pieces.find((one) => one.movers.length > 0)!
    const mover = piece.movers[0]!
    const at = routeAt(crowd.frame, mover.station, mover.lateral)
    updateCrowd(crowd, viewAt([at.x + 20, mover.y + 3, at.z]), true, 0.016)
    const m = new Matrix4()
    mover.meshes[0]!.getMatrixAt(mover.index, m)
    // The figure's own up axis, which a yaw alone leaves vertical: a lean tips it.
    const tilt = Math.hypot(m.elements[4]!, m.elements[6]!)
    console.log(`lean: a mover’s up axis tips ${(Math.asin(Math.min(1, tilt)) * (180 / Math.PI)).toFixed(1)}°`)
    expect(tilt, 'a walker or a jogger leans').toBeGreaterThan(0.02)
    // A figure that stands is upright: its own yaw turns it, and nothing tips it.
    const stander = piece.buckets.find((bucket) => bucket.pose === 1 || bucket.pose === 0)
    if (stander) {
      stander.mesh.getMatrixAt(0, m)
      expect(Math.hypot(m.elements[4]!, m.elements[6]!)).toBeLessThan(1e-9)
    }
  })
})

describe('a frame of the crowd', () => {
  // PE1fix 6: the per-frame path allocated temporary arrays and a result object per sampled mover. It now writes into the
  // module's scratch, so the objects it uses are the same ones on every frame — which is what this holds it to.
  it('allocates nothing of its own: the same scratch, the same pieces, a hundred frames running', () => {
    const fixed = {
      matrix: crowdScratch.matrix,
      position: crowdScratch.position,
      rotation: crowdScratch.rotation,
      scale: crowdScratch.scale,
      route: crowdScratch.route,
      pieces: crowd.pieces,
      movers: crowd.movers,
      frame: crowd.frame,
      meshes: crowd.pieces.flatMap((piece) => piece.buckets.map((bucket) => bucket.mesh)),
      boxes: crowd.pieces.map((piece) => piece.bounds.box),
    }
    const view = viewAt([0, 3, 0])
    const result = updateCrowd(crowd, view, true, 0.016)
    expect(result, 'the frame returns no result object').toBeUndefined()
    for (let frame = 0; frame < 100; frame++) updateCrowd(crowd, view, frame % 2 === 0, 0.016)
    expect(crowdScratch.matrix).toBe(fixed.matrix)
    expect(crowdScratch.position).toBe(fixed.position)
    expect(crowdScratch.rotation).toBe(fixed.rotation)
    expect(crowdScratch.scale).toBe(fixed.scale)
    expect(crowdScratch.route).toBe(fixed.route)
    expect(crowd.pieces).toBe(fixed.pieces)
    expect(crowd.movers).toBe(fixed.movers)
    expect(crowd.frame).toBe(fixed.frame)
    for (const [index, mesh] of crowd.pieces.flatMap((piece) => piece.buckets.map((bucket) => bucket.mesh)).entries()) expect(mesh).toBe(fixed.meshes[index])
    for (const [index, piece] of crowd.pieces.entries()) expect(piece.bounds.box).toBe(fixed.boxes[index])
    // The route point the frame samples is a module constant, and writing it in place is what keeps the path allocation-free.
    const out = { x: 0, z: 0, yaw: 0 }
    expect(routeAt(crowd.frame, 100, 3, out)).toBe(out)
  })
})

describe('the committed rows', () => {
  it('has people and furniture in every bucket it draws, on the strides format.ts reads', () => {
    expect(area.people.length % PERSON).toBe(0)
    expect(area.street.length % STREET).toBe(0)
    expect(crowd.pieces.every((piece) => piece.buckets.length > 0)).toBe(true)
    // A sphere is a real sphere, not a point padded by a couple of metres.
    const radii = crowd.pieces.flatMap((piece) => piece.buckets.map((bucket) => bucket.mesh.boundingSphere!.radius))
    expect(Math.min(...radii)).toBeGreaterThan(0.3)
    // The empty sphere three makes for a mesh with no instances: centred on the origin, radius -1. No bucket may keep it.
    expect(new Sphere().radius).toBe(-1)
    for (const sphere of crowd.pieces.flatMap((piece) => piece.buckets.map((bucket) => bucket.mesh.boundingSphere!))) expect(sphere.radius).toBeGreaterThan(0)
  })
})
