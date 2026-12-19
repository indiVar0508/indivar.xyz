// The promenade's people, drawn (M3 PE1 for the placement; S2 for the figures). The bake places them (tools/world/people.ts)
// and writes them into area.json at PERSON numbers each; this loads the clip library beside area.json and hands both to the
// skinned, instanced crowd in runek/people/crowd.ts and the runek Pedestrians component.
//
// Everything M3's People.tsx did with the crowd is still here, in crowd.ts: block buckets, haze-range visibility, PEOPLE_FADE
// thinning, route-following with eased turnarounds, the movers' matrices and the furniture. The old three-part flat figures
// (peopleFigure.ts's person builders) are gone; its furniture and the sitter's ankle the bake's tests read stay.
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useCutoff } from './Cutoffs'
import { frameView } from './haze'
import { night } from './night'
import { buildCrowd, crowdScratch, updateCrowd, releaseCrowd, turn, fadeAt, lineAt, promenadeFrame, promenadeLine, routeAt, routeScratch, stationAlong, PEOPLE_BLOCK, PEOPLE_FADE, ROUTE_INSET, DAY_SHARE, MOVING, FURNITURE_TINT, LOD_NEAR, variantOf, clipOf, type Crowd, type Mover, type Piece, type PromenadeLine } from './runek/people/crowd'
import { readClips, type ClipSet } from './runek/people/clips'
import { Pedestrians } from './runek/Pedestrians'

export { buildCrowd, crowdScratch, updateCrowd, releaseCrowd, turn, fadeAt, lineAt, promenadeFrame, promenadeLine, routeAt, routeScratch, stationAlong, PEOPLE_BLOCK, PEOPLE_FADE, ROUTE_INSET, DAY_SHARE, MOVING, FURNITURE_TINT, LOD_NEAR, variantOf, clipOf }
export type { Crowd, Mover, Piece, PromenadeLine }

/** The clip library, served beside area.json. The 110.9 KB file is fetched as the world mounts; the compile owner uploads its
 *  bone texture before the reveal. */
const CLIPS_URL = `${import.meta.env.BASE_URL}world/people-clips.bin`

/** The crowd's one shared model set: a world that closes releases it, and the next uploads the same arrays again. */
let current: Crowd | null = null

/** Frees the crowd's geometries and materials when the area closes (Area.tsx), as the old figure models were freed. */
export function releasePeopleModels(): void {
  if (current) releaseCrowd(current)
  current = null
}

/** The promenade's people and furniture, from area.json's two flat arrays and the sea face's kerb line. */
export function People({ people, street, promenade }: { people: number[]; street: number[]; promenade: PromenadeLine }) {
  const [set, setSet] = useState<ClipSet | null>(null)
  useEffect(() => {
    let live = true
    const controller = new AbortController()
    fetch(CLIPS_URL, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`${CLIPS_URL}: HTTP ${response.status}`)
        return response.arrayBuffer()
      })
      .then((buffer) => live && setSet(readClips(buffer)))
      .catch((error) => {
        if (live && (error as Error).name !== 'AbortError') console.error('people-clips.bin:', error)
      })
    return () => {
      live = false
      controller.abort()
    }
  }, [])
  const built = useMemo(() => (set ? buildCrowd(people, street, promenade, set) : null), [people, street, promenade, set])
  current = built

  useCutoff((camera, dt) => {
    if (built) updateCrowd(built, frameView(camera), night.value > 0.3, dt)
  })

  useLayoutEffect(() => (built ? () => releaseCrowd(built) : undefined), [built])

  if (!built) return null
  return <Pedestrians crowd={built} seed={20261217} />
}
