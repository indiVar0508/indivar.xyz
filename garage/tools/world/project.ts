// Local tangent plane over the bake area: x east, y up, z = -north, origin at the area's centre.
// Geodetic -> ECEF on WGS84 -> east/north/up at the centre. A simpler equirectangular scaling with the
// centre's radii of curvature is off by ~0.25 m at the area's north and south edges (the parallels'
// length changes with latitude), which breaks the 0.1 m budget; the exact tangent plane does not.

export interface Area {
  south: number
  north: number
  west: number
  east: number
}

export interface Projection {
  toLocal(lat: number, lon: number): [x: number, z: number]
  toLatLon(x: number, z: number): [lat: number, lon: number]
}

export const AREA: Area = { south: 18.921, north: 18.958, west: 72.81, east: 72.833 }

const WGS84_A = 6378137
const WGS84_E2 = 0.00669437999014
const RAD = Math.PI / 180

function toEcef(lat: number, lon: number): [number, number, number] {
  const sin = Math.sin(lat * RAD)
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sin * sin)
  const cos = Math.cos(lat * RAD)
  return [n * cos * Math.cos(lon * RAD), n * cos * Math.sin(lon * RAD), n * (1 - WGS84_E2) * sin]
}

export function projection(area: Area): Projection {
  const lat0 = (area.south + area.north) / 2
  const lon0 = (area.west + area.east) / 2
  const [sl, cl] = [Math.sin(lat0 * RAD), Math.cos(lat0 * RAD)]
  const [so, co] = [Math.sin(lon0 * RAD), Math.cos(lon0 * RAD)]
  const origin = toEcef(lat0, lon0)
  // Unit vectors of the tangent frame at the centre, in ECEF.
  const east = [-so, co, 0]
  const north = [-sl * co, -sl * so, cl]
  const up = [cl * co, cl * so, sl]
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

  return {
    toLocal(lat, lon) {
      const e = toEcef(lat, lon)
      const d = [e[0] - origin[0], e[1] - origin[1], e[2] - origin[2]]
      return [dot(d, east), -dot(d, north)]
    },
    toLatLon(x, z) {
      // A point on the plane (up = 0); its geodetic latitude and longitude follow from ECEF by fixed-point iteration.
      const px = origin[0] + east[0] * x - north[0] * z
      const py = origin[1] + east[1] * x - north[1] * z
      const pz = origin[2] + east[2] * x - north[2] * z
      const lon = Math.atan2(py, px)
      const p = Math.hypot(px, py)
      let lat = Math.atan2(pz, p * (1 - WGS84_E2))
      for (let i = 0; i < 6; i++) {
        const sin = Math.sin(lat)
        const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sin * sin)
        lat = Math.atan2(pz + WGS84_E2 * n * sin, p)
      }
      return [lat / RAD, lon / RAD]
    },
  }
}

// Where a local point is, for the bake's errors: its latitude and longitude, then its local metres.
export function placeOf(proj: Projection): (p: [x: number, z: number]) => string {
  return ([x, z]) => {
    const [lat, lon] = proj.toLatLon(x, z)
    return `${lat.toFixed(6)}, ${lon.toFixed(6)} (x ${x.toFixed(1)}, z ${z.toFixed(1)})`
  }
}
