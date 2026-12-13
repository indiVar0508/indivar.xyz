// The moon over Marine Drive (M2 §N2): where it is, how much of it is lit and which way its lit limb faces, from
// the date alone, plus the sun the illumination is measured against. This is Vladimir Agafonkin's SunCalc
// algorithm after Meeus's Astronomical Algorithms: low precision, about 0.1° to 0.5°, plenty for a disc in the
// sky. Pure: no imports, no state, no clock of its own.
//
// The angles are the navigator's: azimuth is measured from north and grows clockwise (east = π/2, south = π,
// west = 3π/2); altitude is above the horizon. The world's axes are format.ts's: x east, y up, z south.
//
// Meeus's formulae below work in days from J2000 (2000-01-01 12:00 UTC) and in radians, with the Earth's
// obliquity fixed at 23.4397°: the ecliptic longitude and latitude of a body are turned into a right ascension and
// declination about the celestial equator, the local sidereal time gives the body's hour angle, and the hour
// angle with the observer's latitude and the body's declination give its altitude and azimuth.

/** Degrees to radians. */
const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
/** The Julian dates of the Unix epoch and of J2000, which `toDays` counts from. */
const J1970 = 2440588;
const J2000 = 2451545;
/** The Earth's obliquity: 23.4397°. */
const OBLIQUITY = RAD * 23.4397;
/** The Sun's distance from the Earth (km), as the illumination's phase angle needs it. */
const SUN_DISTANCE = 149_598_000;
/** India Standard Time is UTC+5:30, and India has no daylight saving. */
const IST_OFFSET_MS = 5.5 * 3_600_000;

/** Marine Drive, Mumbai: the area the drive world is baked from. */
export const MUMBAI = { lat: 18.9395, lon: 72.8215 };

/** Days from J2000 to `date`. */
const toDays = (date: Date): number => date.getTime() / DAY_MS - 0.5 + J1970 - J2000;

/** The right ascension of the ecliptic point at longitude `l` and latitude `b` (rad). */
const rightAscension = (l: number, b: number): number =>
    Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l));

/** The declination of the ecliptic point at longitude `l` and latitude `b` (rad). */
const declination = (l: number, b: number): number =>
    Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l));

/** The local sidereal time (rad) at `d` days from J2000, `lw` being the west longitude in radians. */
const siderealTime = (d: number, lw: number): number => RAD * (280.16 + 360.9856235 * d) - lw;

/** Azimuth (rad) from south toward the west, from the body's hour angle `H`, the observer's latitude and the body's declination. */
const azimuthFromSouth = (H: number, phi: number, dec: number): number =>
    Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));

/** Altitude (rad) above the horizon, from the body's hour angle `H`, the observer's latitude and its declination. */
const altitudeOf = (H: number, phi: number, dec: number): number =>
    Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));

/**
 * Altitude (rad) corrected for atmospheric refraction (Meeus §16, formula 16.4). Refraction bends a body up by
 * about 0.57° at the horizon and nothing at the zenith, and it has no meaning below the horizon, where the
 * altitude is returned as it is.
 */
const refracted = (h: number): number =>
    h < 0 ? h : h + 0.0002967 / Math.tan(h + 0.00312536 / (h + 0.08901179));

/** The Sun's mean anomaly (rad) at `d` days from J2000. */
const solarMeanAnomaly = (d: number): number => RAD * (357.5291 + 0.98560028 * d);

/** The Sun's ecliptic longitude (rad): its mean anomaly plus the equation of the centre, the perihelion, and 180°. */
function eclipticLongitude(M: number): number {
    const centre = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
    const perihelion = RAD * 102.9372;
    return M + centre + perihelion + Math.PI;
}

/** The Sun's geocentric equatorial coordinates at `d` days from J2000. */
function sunCoords(d: number): { ra: number; dec: number } {
    const L = eclipticLongitude(solarMeanAnomaly(d));
    return { ra: rightAscension(L, 0), dec: declination(L, 0) };
}

/**
 * The Moon's geocentric equatorial coordinates at `d` days from J2000, from the low-precision lunar theory: its
 * mean longitude, mean anomaly and argument of latitude, perturbed by a single term each in the anomaly (the
 * orbit's eccentricity, ±6.289° of longitude) and in the latitude (the orbit's tilt, ±5.128°), and its distance
 * from the anomaly's cosine (385 001 km mean, 20 905 km variation).
 */
function moonCoords(d: number): { ra: number; dec: number; dist: number } {
    const L = RAD * (218.316 + 13.176396 * d), // ecliptic longitude
        M = RAD * (134.963 + 13.064993 * d), // mean anomaly
        F = RAD * (93.272 + 13.22935 * d), // argument of latitude
        l = L + RAD * 6.289 * Math.sin(M), // ecliptic longitude, corrected
        b = RAD * 5.128 * Math.sin(F), // ecliptic latitude
        dist = 385001 - 20905 * Math.cos(M); // km
    return { ra: rightAscension(l, b), dec: declination(l, b), dist };
}

/** `value` folded into [0, 2π). */
const turn = (value: number): number => ((value % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
/** `value` folded into [0, 1), for the phase's share of a cycle. */
const cycle = (value: number): number => ((value % 1) + 1) % 1;

/** Where the sun is, as seen from (`lat`, `lon`): its azimuth (from north, clockwise) and altitude (rad). */
export function sunPosition(date: Date, lat: number, lon: number): { azimuth: number; altitude: number } {
    const lw = RAD * -lon,
        phi = RAD * lat,
        d = toDays(date),
        sun = sunCoords(d),
        H = siderealTime(d, lw) - sun.ra;
    return {
        azimuth: turn(azimuthFromSouth(H, phi, sun.dec) + Math.PI),
        altitude: refracted(altitudeOf(H, phi, sun.dec)),
    };
}

/**
 * Where the moon is, as seen from (`lat`, `lon`): its azimuth (from north, clockwise) and altitude (rad above the
 * horizon, with refraction), and its distance (km).
 */
export function moonPosition(date: Date, lat: number, lon: number): { azimuth: number; altitude: number; distance: number } {
    const lw = RAD * -lon,
        phi = RAD * lat,
        d = toDays(date),
        moon = moonCoords(d),
        H = siderealTime(d, lw) - moon.ra;
    return {
        azimuth: turn(azimuthFromSouth(H, phi, moon.dec) + Math.PI),
        altitude: refracted(altitudeOf(H, phi, moon.dec)),
        distance: moon.dist,
    };
}

/**
 * How much of the moon is lit, and its phase. The fraction is (1 + cos i) / 2 where `i` is the phase angle at the
 * moon between the Sun and the Earth; `phase` runs 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter, the
 * sign of `angle` saying whether it is waxing; `angle` is the midpoint angle of the lit limb, measured about the
 * disc's centre as SunCalc defines it.
 */
export function moonIllumination(date: Date): { fraction: number; phase: number; angle: number } {
    const d = toDays(date),
        sun = sunCoords(d),
        moon = moonCoords(d),
        // The Sun–moon elongation as seen from the Earth: the angle between the two directions.
        phi = Math.acos(
            Math.sin(sun.dec) * Math.sin(moon.dec) + Math.cos(sun.dec) * Math.cos(moon.dec) * Math.cos(sun.ra - moon.ra),
        ),
        // The phase angle at the moon, and the limb's midpoint angle.
        inc = Math.atan2(SUN_DISTANCE * Math.sin(phi), moon.dist - SUN_DISTANCE * Math.cos(phi)),
        angle = Math.atan2(
            Math.cos(sun.dec) * Math.sin(sun.ra - moon.ra),
            Math.sin(sun.dec) * Math.cos(moon.dec) - Math.cos(sun.dec) * Math.sin(moon.dec) * Math.cos(sun.ra - moon.ra),
        );
    return {
        fraction: (1 + Math.cos(inc)) / 2,
        phase: cycle(0.5 + 0.5 * inc * (angle < 0 ? -1 : 1) / Math.PI),
        angle,
    };
}

/** A unit vector toward (`azimuth`, `altitude`), in the world's axes: x east, y up, z south; north is -z. */
export function skyDirection(azimuth: number, altitude: number): [number, number, number] {
    const ground = Math.cos(altitude);
    return [ground * Math.sin(azimuth), Math.sin(altitude), -ground * Math.cos(azimuth)];
}

/** The moment an IST wall clock shows: `istDate('2025-01-13', '21:00')` is 15:30 UTC that day. */
export function istDate(dateIst: string, hhmm: string): Date {
    const [year, month, day] = dateIst.split('-').map(Number);
    const [hour, minute] = hhmm.split(':').map(Number);
    return new Date(Date.UTC(year, month - 1, day, hour, minute) - IST_OFFSET_MS);
}
