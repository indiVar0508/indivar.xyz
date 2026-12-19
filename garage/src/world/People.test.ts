// The crowd as the drive draws it (M3 PE1fix for the placement, S2 for the skinned figures): the bucket bounds culling reads,
// the route a walker follows, the LOD switch, the fade thinning, and the per-frame path. No renderer: `buildCrowd` and
// `updateCrowd` are the functions the world mounts, called here against the committed area.json and the committed clips.
import { readFileSync } from 'node:fs'
import { Box3, Matrix4, Sphere, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { PERSON, STREET } from './format'
import { PEOPLE_FADE, buildCrowd, crowdScratch, fadeAt, promenadeLine, routeAt, updateCrowd, turn, LOD_NEAR, variantOf, clipOf } from './People'
import { crowdMeshes } from './runek/people/crowd'
import { readClips } from './runek/people/clips'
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
const bin = readFileSync(new URL('../../public/world/people-clips.bin', import.meta.url))
const set = readClips(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength))
const promenade = promenadeLine(area.seaface.kerb)
const crowd = buildCrowd(area.people, area.street, promenade, set)
const movers = crowd.movers
const viewAt = (at: [number, number, number]): View => ({ at: new Vector3(...at), forward: new Vector3(-1, 0, 0), abs: new Vector3(1, 0, 0) })
const corners = (box: Box3): Vector3[] => {
  const list: Vector3[] = []
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) list.push(new Vector3(x, y, z))
  return list
}

describe('the crowd’s material', () => {
  it('carries the clip bone texture to the GPU: without it every bone reads as zero and each figure collapses to a point', () => {
    const material = crowd.materials[0] as unknown as { uniforms: { uBoneTex: { value: { image: { data: Float32Array; width: number; height: number } } | null } } }
    const texture = material.uniforms.uBoneTex.value
    expect(texture, 'the bone texture is bound').not.toBeNull()
    expect(crowd.uniforms.uBoneTex.value).toBe(texture)
    expect(texture!.image.width).toBe(set.width)
    expect(texture!.image.height).toBe(set.height)
    expect(texture!.image.data).toBe(set.texture)
  })
})

describe('the crowd’s groups', () => {
  const meshesOf = (piece: (typeof crowd.pieces)[number]) => piece.groups.flatMap((group) => [group.nearMesh, group.farMesh])

  it('is grouped by block and variant, with the movers of a block its own', () => {
    expect(crowd.pieces.length).toBeGreaterThan(2)
    const owned = new Set(crowd.pieces.flatMap((piece) => piece.movers))
    expect(owned.size, 'every walker and jogger belongs to a block').toBe(movers.length)
    for (const piece of crowd.pieces) for (const group of piece.groups) expect(group.persons.length, group.key).toBeGreaterThan(0)
    const persons = crowd.pieces.flatMap((piece) => piece.groups.flatMap((group) => group.persons))
    expect(persons.length, 'every baked person is in a group').toBe(area.people.length / PERSON)
    console.log(`crowd: ${crowd.pieces.length} blocks, ${crowd.pieces.flatMap(meshesOf).length} meshes, ${movers.length} movers, ${persons.length} people`)
  })

  it('holds every person inside the bounding sphere of both meshes of its group', () => {
    const matrix = new Matrix4()
    for (const piece of crowd.pieces) {
      for (const group of piece.groups) {
        for (const mesh of [group.nearMesh, group.farMesh]) {
          const sphere = mesh.boundingSphere
          expect(sphere, `${mesh.name} has a sphere`).toBeTruthy()
          expect(sphere!.radius, `${mesh.name} is not the empty sphere`).toBeGreaterThan(0)
          const box = new Box3()
          mesh.geometry.computeBoundingBox()
          for (const person of group.persons) {
            matrix.fromArray(person.matrix)
            box.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix)
            for (const corner of corners(box)) expect(corner.distanceTo(sphere!.center), `${mesh.name} rank ${person.rank}`).toBeLessThanOrEqual(sphere!.radius * (1 + 1e-6))
          }
        }
      }
    }
    const far = crowd.pieces.map((piece) => piece.groups[0]!.farMesh.boundingSphere!).filter((sphere) => sphere.center.length() > 50)
    expect(far.length, 'the spheres are where their figures are').toBeGreaterThan(0)
  })

  it('holds every mover’s whole route inside the sphere of each mesh it draws through', () => {
    const point = new Vector3()
    for (const piece of crowd.pieces) {
      for (const mover of piece.movers) {
        for (let station = mover.low; station <= mover.high; station += 0.5) {
          const at = routeAt(crowd.frame, station, mover.lateral)
          for (const mesh of [mover.person.group.nearMesh, mover.person.group.farMesh]) {
            for (const y of [mover.y, mover.y + 1.9]) {
              point.set(at.x, y, at.z)
              expect(mesh.boundingSphere!.containsPoint(point), `${mesh.name} at ${station.toFixed(1)} m`).toBe(true)
            }
          }
        }
      }
    }
  })

  it('draws each person once, in the near mesh within LOD_NEAR of the camera and the far mesh beyond it: a switch per person, not per block', () => {
    const piece = crowd.pieces.find((one) => one.groups.some((group) => group.persons.length >= 2))!
    const group = piece.groups.find((one) => one.persons.length >= 2)!
    // Stand 6 m from the first person: it is near, and anyone at least LOD_NEAR + 20 m from there is far, in the same block.
    const first = group.persons[0]!
    updateCrowd(crowd, viewAt([first.x + 6, first.y + 1, first.z]), true, 0)
    const total = (g: typeof group) => g.nearMesh.count + g.farMesh.count
    for (const one of piece.groups) {
      const drawn = Math.max(1, Math.round(one.persons.length * fadeAt(0)))
      expect(total(one), `${one.key} draws every person once`).toBe(drawn)
    }
    const slotOfFirst = Array.from(group.nearSlots).indexOf(0)
    expect(slotOfFirst, 'the person 6 m away is in the near mesh').toBeGreaterThanOrEqual(0)
    expect(slotOfFirst).toBeLessThan(group.nearMesh.count)
    expect(group.nearMesh.visible).toBe(true)
    // One crowd, two LODs at once: somewhere in the world there are people on each side of the line, and a block's meshes both draw.
    let mixed = 0
    for (const one of crowd.pieces) for (const g of one.groups) if (g.nearMesh.count > 0 && g.farMesh.count > 0) mixed++
    updateCrowd(crowd, viewAt([first.x, first.y + 1, first.z]), true, 0)
    let nearTotal = 0, farTotal = 0
    for (const one of crowd.pieces) for (const g of one.groups) { nearTotal += g.nearMesh.count; farTotal += g.farMesh.count }
    expect(nearTotal, 'near and far drawn totals match the counters').toBe(crowd.drawn.near)
    expect(farTotal).toBe(crowd.drawn.far)
    expect(nearTotal, 'a few people near').toBeGreaterThan(0)
    expect(farTotal, 'many people far').toBeGreaterThan(nearTotal)
    console.log(`LOD per person: ${nearTotal} near, ${farTotal} far from one place; ${mixed} groups drew both at the first`)
    updateCrowd(crowd, viewAt([first.x + PEOPLE_FADE[1] + 400, first.y + 1, first.z]), true, 0)
    for (const one of piece.groups) expect(one.nearMesh.count + one.farMesh.count, 'past the fade band').toBe(0)
  })

  it('moves a person between meshes without a flicker at the line: the hold keeps it near a little longer', () => {
    const group = crowd.pieces.flatMap((piece) => piece.groups).find((one) => one.persons.length >= 1)!
    const person = group.persons[0]!
    const place = (d: number) => updateCrowd(crowd, viewAt([person.x + d, person.y + 1, person.z]), true, 0)
    place(LOD_NEAR - 1)
    expect(person.near).toBe(true)
    place(LOD_NEAR + 1)
    expect(person.near, 'held just past the line').toBe(true)
    place(LOD_NEAR + 6)
    expect(person.near).toBe(false)
    place(LOD_NEAR + 1)
    expect(person.near, 'and not near again until it is inside the line').toBe(false)
  })

  it('lays a soft contact blob under every standing and walking figure it draws, none under a sitter', () => {
    const view = viewAt([crowd.pieces[0]!.bounds.centre.x, 3, crowd.pieces[0]!.bounds.centre.z])
    updateCrowd(crowd, view, true, 0)
    expect(crowd.blobs.count).toBeGreaterThan(0)
    expect(crowd.blobs.name).toBe('people-blobs')
    const seated = crowd.pieces.flatMap((piece) => piece.groups.flatMap((group) => group.persons)).filter((person) => person.seated).length
    expect(seated, 'there are sitters').toBeGreaterThan(50)
    expect(crowd.blobs.count).toBeLessThanOrEqual(crowd.blobs.instanceMatrix.count - seated)
  })
})

describe('a mover’s route', () => {
  it('is continuous: no step over 15 cm between samples 10 cm apart, at any bend', () => {
    let worst = 0
    let worstTurn = 0
    const out = { x: 0, z: 0, yaw: 0 }
    for (const mover of movers) {
      let last: [number, number, number] | null = null
      for (let station = mover.low; station <= mover.high; station += 0.1) {
        routeAt(crowd.frame, station, mover.lateral, out)
        if (last) {
          const step = Math.hypot(out.x - last[0], out.z - last[1])
          if (step > worst) worst = step
          let turn = Math.abs(out.yaw - last[2]) % (Math.PI * 2)
          if (turn > Math.PI) turn = Math.PI * 2 - turn
          worstTurn = Math.max(worstTurn, turn)
        }
        last = [out.x, out.z, out.yaw]
      }
    }
    console.log(`route: worst step ${worst.toFixed(3)} m, worst turn ${worstTurn.toFixed(3)} rad per 10 cm`)
    expect(worst, 'the largest step between samples 10 cm apart').toBeLessThan(0.15)
    expect(worstTurn, 'the largest turn between samples 10 cm apart').toBeLessThan(0.1)
  })

  it('never comes within a metre of the kerb, so no sample is on a carriageway', () => {
    const lateralOf = (x: number, z: number): number => {
      let best = { lateral: 0, d: Infinity }
      for (let i = 0; i + 1 < promenade.points.length; i++) {
        const length = promenade.stations[i + 1]! - promenade.stations[i]!
        if (length <= 0) continue
        const [a, b] = [promenade.points[i]!, promenade.points[i + 1]!]
        const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
        const t = Math.min(length, Math.max(0, (x - a[0]) * dx + (z - a[1]) * dz))
        const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t))
        if (d < best.d) best = { lateral: (x - (a[0] + dx * t)) * -dz + (z - (a[1] + dz * t)) * dx, d }
      }
      return best.lateral
    }
    let samples = 0
    let within = 0
    let nearest = Infinity
    const at = { x: 0, z: 0, yaw: 0 }
    for (const mover of movers) {
      for (let station = mover.low; station <= mover.high; station += 0.1) {
        routeAt(crowd.frame, station, mover.lateral, at)
        samples++
        const lateral = lateralOf(at.x, at.z)
        nearest = Math.min(nearest, lateral)
        if (lateral < 1) within++
      }
    }
    console.log(`routes: ${samples} samples, ${within} within a metre of the kerb, nearest ${nearest.toFixed(2)} m`)
    expect(within).toBe(0)
    expect(nearest).toBeGreaterThan(1)
  })

  it('eases round at a block’s end instead of flipping the heading in one frame', () => {
    const piece = crowd.pieces.find((one) => one.movers.length > 0)!
    const mover = piece.movers[0]!
    // Put it at its land end walking seaward, then step a frame: its facing must move by a fraction of a radian, not π.
    mover.station = mover.high
    mover.speed = 1
    updateCrowd(crowd, viewAt([mover.station, mover.y + 3, 0]), true, 0.016)
    const before = mover.facing
    updateCrowd(crowd, viewAt([mover.station, mover.y + 3, 0]), true, 0.016)
    const step = Math.abs(turn(before, mover.facing, 1) - before)
    console.log(`turnaround: the facing moved ${step.toFixed(3)} rad in a frame`)
    expect(step).toBeLessThan(0.4)
    expect(step, 'not a half-turn in one frame').toBeLessThan(Math.PI / 2)
  })
})

describe('the far distance is a fade, not a switch', () => {
  it('thins a block out smoothly, with no jump a frame could see', () => {
    expect(fadeAt(0)).toBe(1)
    expect(fadeAt(PEOPLE_FADE[0])).toBe(1)
    expect(fadeAt(PEOPLE_FADE[1])).toBe(0)
    let worstCount = 0
    let last = fadeAt(PEOPLE_FADE[1] + 10)
    for (let d = PEOPLE_FADE[1] + 10; d >= 0; d -= 0.5) {
      const now = fadeAt(d)
      expect(now).toBeGreaterThanOrEqual(last - 1e-9)
      worstCount = Math.max(worstCount, Math.abs(Math.round(12 * now) - Math.round(12 * last)))
      last = now
    }
    console.log(`fade ${PEOPLE_FADE[0]}-${PEOPLE_FADE[1]} m: worst count step ${worstCount}`)
    expect(worstCount).toBeLessThanOrEqual(1)
  })

  it('rewrites the matrix of a mover that is drawn but far away', () => {
    const piece = crowd.pieces.find((one) => one.movers.length > 0)!
    const mover = piece.movers[0]!
    const at = routeAt(crowd.frame, mover.station, mover.lateral)
    const view = viewAt([at.x + 90, mover.y + 3, at.z])
    updateCrowd(crowd, view, true, 0.016)
    const person = mover.person
    expect(person.near, 'it is far').toBe(false)
    const before = Float32Array.from(person.matrix)
    updateCrowd(crowd, view, true, 0.5)
    expect(Array.from(person.matrix), 'the far walker moved').not.toEqual(Array.from(before))
  })
})

describe('a frame of the crowd', () => {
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
      meshes: crowdMeshes(crowd),
      boxes: crowd.pieces.map((piece) => piece.bounds.box),
    }
    const view = viewAt([0, 3, 0])
    const result = updateCrowd(crowd, view, true, 0.016)
    expect(result, 'the frame returns no result object').toBeUndefined()
    for (let frame = 0; frame < 100; frame++) updateCrowd(crowd, view, frame % 2 === 0, 0.016)
    expect(crowdScratch.matrix).toBe(fixed.matrix)
    expect(crowdScratch.route).toBe(fixed.route)
    expect(crowd.pieces).toBe(fixed.pieces)
    expect(crowd.movers).toBe(fixed.movers)
    expect(crowd.frame).toBe(fixed.frame)
    for (const [index, mesh] of fixed.meshes.entries()) expect(crowdMeshes(crowd)[index]).toBe(mesh)
    for (const [index, piece] of crowd.pieces.entries()) expect(piece.bounds.box).toBe(fixed.boxes[index])
    const out = { x: 0, z: 0, yaw: 0 }
    expect(routeAt(crowd.frame, 100, 3, out)).toBe(out)
  })
})

describe('the committed rows', () => {
  it('has people and furniture in every bucket, on the strides format.ts reads', () => {
    expect(area.people.length % PERSON).toBe(0)
    expect(area.street.length % STREET).toBe(0)
    expect(crowd.pieces.every((piece) => piece.groups.length > 0)).toBe(true)
    const spheres = crowdMeshes(crowd).filter((mesh) => mesh !== crowd.blobs).map((mesh) => mesh.boundingSphere!)
    expect(Math.min(...spheres.map((sphere) => sphere.radius))).toBeGreaterThan(0.3)
    expect(new Sphere().radius).toBe(-1)
    for (const sphere of spheres) expect(sphere.radius).toBeGreaterThan(0)
  })

  it('gives every person a variant and a clip the file holds, weighted by their pose', () => {
    const seen = new Set<string>()
    let moving = 0
    for (let i = 0; i + PERSON <= area.people.length; i += PERSON) {
      const row = area.people.slice(i, i + PERSON)
      const person = { x: row[0]!, z: row[1]!, station: row[10]!, height: row[5]!, pose: row[4]! }
      const variant = variantOf(person)
      const clip = clipOf(variant, person.pose, 0.5)
      seen.add(variant)
      expect(set.clips.some((one) => one.name === clip.name), clip.name).toBe(true)
      if (person.pose >= 2) moving++
    }
    expect(seen.size, 'every variant is in the crowd').toBe(6)
    expect(moving, 'walkers and joggers').toBeGreaterThan(80)
  })
})
