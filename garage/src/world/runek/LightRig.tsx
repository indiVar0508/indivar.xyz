import { useSun, type Vec3 } from '@runek/core'
import { Color } from 'three'

export interface LightRigProps {
  /** Accepted for the component contract; this component has no seeded variation yet. */
  seed?: number
  sunPosition?: Vec3
  sunColor?: string
  sunIntensity?: number
  ambient?: number
  /** The ambient light's colour (the preset's tint): the fill that keeps shadowed faces from going flat black. */
  ambientColor?: string
  /** The hemisphere light's intensity; by default it follows the world's time of day. */
  hemisphere?: number
  skyColor?: string
  groundColor?: string
  shadows?: boolean
  /** Half-extent of the shadow camera frustum, in units. */
  shadowRange?: number
  /** Local: the night light's source. At night the directional light comes from `direction` (a unit vector toward the
   *  moon) with the moon's tint, at `0.06 + 0.4 * light` (light, 0 to 1, by the moon's phase and height), where it would
   *  otherwise come from the sun's below-the-horizon position at 0.08. */
  moon?: { direction: Vec3; light: number }
}

// Sun tint across the day: warm at the horizon, near-white at noon, cool moonlight at night.
const NOON = new Color('#fff4e0')
const HORIZON = new Color('#ff9a55')
const MOON = new Color('#9fb2e6')

function sunTint(day: boolean, elevation: number): string {
  if (!day) return `#${MOON.getHexString()}`
  return `#${HORIZON.clone().lerp(NOON, elevation).getHexString()}`
}

/**
 * A drop-in sun + sky/ground fill rig. Pair with `<World lights={false}>`. With no
 * explicit sun props it tracks the world's time-of-day: the sun's position, tint,
 * and intensity follow `<World time>` / `timezone` (golden hour, blue hour, dim
 * moonlight). Any prop you set wins over the time-derived value.
 */
export function LightRig({
  sunPosition,
  sunColor,
  sunIntensity,
  ambient,
  ambientColor,
  hemisphere,
  skyColor = '#bcd4ff',
  groundColor = '#4a4030',
  shadows = true,
  shadowRange = 30,
  moon,
}: LightRigProps) {
  const sun = useSun()
  const e = sun.elevation

  const byMoon = moon && !sun.day
  const position = sunPosition ?? (byMoon ? (moon.direction.map((c) => c * 100) as Vec3) : sun.position)
  const color = sunColor ?? sunTint(sun.day, e)
  const intensity = sunIntensity ?? (sun.day ? 0.3 + 1.4 * e : byMoon ? 0.06 + 0.4 * moon.light : 0.08)
  const amb = ambient ?? (sun.day ? 0.18 + 0.22 * e : 0.07)
  const hemiIntensity = hemisphere ?? (sun.day ? 0.25 + 0.45 * e : 0.105)

  return (
    <>
      <hemisphereLight color={skyColor} groundColor={groundColor} intensity={hemiIntensity} />
      <ambientLight color={ambientColor} intensity={amb} />
      <directionalLight
        position={position}
        color={color}
        intensity={intensity}
        castShadow={shadows}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={1}
        shadow-camera-far={120}
        shadow-camera-left={-shadowRange}
        shadow-camera-right={shadowRange}
        shadow-camera-top={shadowRange}
        shadow-camera-bottom={-shadowRange}
      />
    </>
  )
}

// Mounted wherever the viewer is when a world streams.
LightRig.stream = false
