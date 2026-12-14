// Rapier collision groups: a 32-bit number, memberships in the high 16 bits and the groups it meets in the low 16. Two colliders
// meet when each is in a group the other asks for. Everything made without groups is in all of them and meets all.
const [LAMP, TRAFFIC] = [0x0002, 0x0004];
const groups = (memberships: number, filter: number): number => ((memberships << 16) | filter) >>> 0;

export const ALL_GROUPS = groups(0xffff, 0xffff);
/** Lamp posts: met by the car and the ground, not by traffic (a taxi the car shoves into one would be pinned there, and the car with it). */
export const LAMP_GROUPS = groups(LAMP, 0xffff & ~TRAFFIC);
/** Traffic bodies: meet everything but lamp posts. */
export const TRAFFIC_GROUPS = groups(TRAFFIC, 0xffff & ~LAMP);

/** Whether two colliders with these groups meet (Rapier's rule). */
export function interacts(a: number, b: number): boolean {
  return ((a >>> 16) & (b & 0xffff)) !== 0 && ((b >>> 16) & (a & 0xffff)) !== 0;
}
