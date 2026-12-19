// The traffic simulation (M2 T1): lanes full of drivers following the Intelligent Driver Model, giving way at
// junctions first come first served with a 4 s deadlock timeout, and a seeded population that spawns out of view
// around the player and despawns far behind. Lanes are joined by connector lanes, so a leader is looked for through
// the connectors, and vehicles merging into one lane see each other ordered by distance to the merge. One step is
// O(N) after a per-lane ordering.
import { forward, ROAD_CLASSES } from '../format';
import { CURVE_DECEL, pointAt, type Lane, type LaneGraph } from './lanes.ts';
import { mulberry32 } from './random.ts';
import { MODEL_SIZE, modelOf, SIZE } from './sizes.ts';

/** The kinds of traffic vehicle. */
export type VehicleKind = 'taxi' | 'bus' | 'car';

/** One simulated vehicle. Positions are metres, speed m/s, and yaw is in the forward() heading convention. */
export type Vehicle = {
  id: number;
  kind: VehicleKind;
  variant: number;
  lane: number;
  s: number;
  speed: number;
  length: number;
  width: number;
  x: number;
  z: number;
  yaw: number;
  braking: boolean;
  /** The indicator this vehicle would have on, derived from the turn its chosen route takes at the junction ahead:
   *  0 none, 1 left, 2 right. The page blinks it; the sim has no indicator state of its own to keep in step. */
  indicator: number;
  waiting: number;
};

/** The player's pose, as the traffic sees it. */
export type Player = { x: number; z: number; heading: number; speed: number };

/** How to populate the traffic. */
export type TrafficOptions = {
  seed: number;
  target: number;
  spawnMin?: number; // 150
  spawnMax?: number; // 450
  despawn?: number; // 600
  clearOfView?: number; // 300
  /** Seed the first population from `seedMin` (35 m) out, in view included, already moving, so the world opens with traffic around it. Top-ups still keep out of view. */
  seedInView?: boolean;
  seedMin?: number; // 35: oncoming traffic closes 10 m a second, and nothing is to be within 20 m when the world is ready
};

/** The running traffic. */
export interface Traffic {
  readonly vehicles: readonly Vehicle[];
  setTarget(count: number): void;
  /**
   * The vehicle's body was shoved off its lane by the player: seat the vehicle on the nearest lane going the body's way (heading, in
   * the forward() convention) with the body's speed along it, and let IDM go on from there. False (nothing changes) when the
   * vehicle is gone or no such lane is within reach.
   */
  adopt(id: number, body: { x: number; z: number; heading: number; speed: number }): boolean;
  step(dt: number, player: Player): void;
}

// IDM constants. A bus accelerates and follows more gently, and leaves a longer headway.
const B = 2.0;
const S0 = 2.5;
const CAR_A = 1.2;
const CAR_T = 1.4;
const BUS_A = 0.8;
const BUS_T = 1.8;
const LOOKAHEAD = 30;
/** The braking deceleration (m/s^2) the speed plan assumes for a limit ahead: gentler than IDM's own, so a vehicle
 *  slows into a bend instead of arriving at it at the last moment. */
const PLAN_DECEL = CURVE_DECEL;
/** The plan keeps a little in hand at the limit itself: IDM approaches a lowered v0 from above, and a bend taken a
 *  fraction over its curvature limit is exactly what the bend test forbids. */
const PLAN_MARGIN = 0.92;
const SPAWN_CLEARANCE = 25;
const NEXT_LEADER_RANGE = 80;
const JUNCTION_REQUEST = 12;
const JUNCTION_CLEAR = 8;
const JUNCTION_TIMEOUT = 4;
const PLAYER_AHEAD = 40;
const PLAYER_LATERAL = 2.0;
const UNSAFE_BRAKING = -0.5;
/** How far (m) before a junction the route's turn is shown as an indicator. */
export const INDICATE_AHEAD = 28;
/** The smallest turn (sin of the angle) that is worth an indicator: a lane that merely curves does not blink. */
export const INDICATE_TURN = 0.18;

/**
 * The indicator a vehicle would have on: the turn the lane it takes at the junction makes against the one it is on (its
 * headings, in the forward() convention), shown over the last INDICATE_AHEAD metres. 0 none, 1 left, 2 right; left is a
 * positive yaw (the drawn model's +x is its left). A connector that doubles back on the lane is not a turn to signal.
 */
export function indicatorOf(here: number, next: number, left: number): number {
  if (left >= INDICATE_AHEAD) return 0;
  const [hx, hz] = forward(here);
  const [tx, tz] = forward(next);
  // The cross product, in this convention: a positive yaw (a left turn) has hz * tx - hx * tz > 0.
  const turn = hz * tx - hx * tz;
  const dot = hx * tx + hz * tz;
  if (Math.abs(turn) < INDICATE_TURN || dot < -0.2) return 0;
  return turn > 0 ? 1 : 2;
}

/** The most a vehicle turns in one step: a real road can have a sharp vertex, but a car cannot snap round it. */
/** How far (m) from its body a shoved vehicle may be seated on a lane. */
const ADOPT_REACH = 12;
/** The farthest the adopted pose may land from the body (m): a lane the body is not near is not where it is going, and a
 *  vehicle seated far from a body that the car is still pushing would only run away from it. */
const ADOPT_SETTLE = 5;
/** Sweeps of the seeder's random lane picks, before a population is taken as full when the view cannot seat one more. */
const SEED_SWEEPS = 5;
/** The opening moment (TR1): how far (m) back down the next lane the seeded kaali-peeli starts. Far enough that the
 *  reveal's 20 m clearance holds for the first second and a half, close enough that it is alongside in about four. */
const OPENING_BACK = 55;
/** Its speed as a multiple of its lane's, so it still comes up alongside a player who pulls away at once. */
const OPENING_SPEED = 1.2;
/** How far (m) past the player it drops that advantage: from there it is an ordinary taxi in its lane's traffic. */
const OPENING_SETTLE = 4;
/** The pace it settles to, as a multiple of its lane's: the seeder starts its own vehicles at 0.7 and lets them pull
 *  away, so a kaali-peeli that has just overtaken eases off to that pace and is an ordinary taxi from then on. */
const OPENING_SETTLED = 0.7;
/** How far (m) the next lane's line runs from the player's: nearer than a lane is the player's own, farther is another road. */
const OPENING_LATERAL = { min: 2.4, max: 6 };
/** A lane counts as going the player's way within this much of its heading (cos of 15 degrees). */
const OPENING_SAME_WAY = Math.cos((15 * Math.PI) / 180);
const MAX_YAW_STEP = (22 * Math.PI) / 180;

/** A running traffic population on a lane graph. */
export function createTraffic(graph: LaneGraph, opts: TrafficOptions): Traffic {
  const lanes = graph.lanes;
  const junctions = graph.junctions;
  const junctionCount = junctions.length;
  const rng = mulberry32(opts.seed);
  const spawnMin = opts.spawnMin ?? 150;
  const spawnMax = opts.spawnMax ?? 450;
  const despawn = opts.despawn ?? 600;
  const clearOfView = opts.clearOfView ?? 300;
  const seedMin = opts.seedMin ?? 35;
  const viewCos = Math.cos((70 * Math.PI) / 180);

  let target = Math.max(0, Math.floor(opts.target));
  let vehicles: Vehicle[] = [];
  let nextId = 1;
  let firstStep = true;
  /** The opening kaali-peeli's id while it still drives faster than its lane, or -1 (it settles once it has passed). */
  let openingId = -1;

  // Per-vehicle state indexed by id; ids are assigned in order and never reused.
  const factor: number[] = [];
  const route: number[] = [];
  const requestSeq: number[] = [];
  const requestStamp: number[] = [];

  // Junction holding, indexed by junction id; `activeHolders` keeps the few live ones cheap to scan.
  const holderId = new Int32Array(junctionCount).fill(-1);
  const holderLane = new Int32Array(junctionCount);
  const holderTarget = new Int32Array(junctionCount).fill(-1);
  const activeHolders: number[] = [];
  const bestSeq = new Float64Array(junctionCount).fill(Infinity);
  const bestIdx = new Int32Array(junctionCount);
  let requestCounter = 0;
  let stamp = 0;
  let activeRequests: number[] = [];

  // The lanes feeding each lane (the inverse of `next`), for merges and spawn clearance.
  const feeders: number[][] = Array.from({ length: lanes.length }, () => []);
  for (let id = 0; id < lanes.length; id++) {
    for (const next of lanes[id].next) if (next >= 0) feeders[next].push(id);
  }

  /** Lane selection weights: length, with index 0 twice as likely; connectors are never a spawn point. */
  const weights = new Float64Array(lanes.length);
  let totalWeight = 0;
  for (let i = 0; i < lanes.length; i++) {
    weights[i] = lanes[i].connector ? 0 : lanes[i].length * (lanes[i].index === 0 ? 2 : 1);
    totalWeight += weights[i];
  }
  const cumulative = new Float64Array(lanes.length + 1);
  for (let i = 0; i < lanes.length; i++) cumulative[i + 1] = cumulative[i] + weights[i];

  const buckets: number[][] = Array.from({ length: lanes.length }, () => []);
  const used: number[] = [];

  // Reused per-step scratch, grown when the population grows.
  let leaderGap = new Float64Array(0);
  let leaderSpeed = new Float64Array(0);
  let accs = new Float64Array(0);
  let requestJunction = new Int32Array(0);
  let isRequesting = new Uint8Array(0);
  const at: number[] = []; // vehicle id -> index in `vehicles`

  /** The lane a route choice actually enters: a connector leads to its one target, a lane to itself. */
  function targetOf(id: number): number {
    const lane = lanes[id];
    return lane.connector ? (lane.next[0] ?? -1) : id;
  }

  /** A lane's choices without the ones that lead into a dead end, unless every choice is one. */
  function viable(laneId: number): number[] {
    const options = lanes[laneId].next;
    if (!options.length) return options;
    const good = options.filter((id) => {
      const target = targetOf(id);
      return target >= 0 && lanes[target].next.length > 0;
    });
    return good.length ? good : options;
  }

  function pickLane(): Lane | null {
    if (totalWeight <= 0) return null;
    const value = rng() * totalWeight;
    let low = 0;
    let high = lanes.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (cumulative[middle] <= value) low = middle;
      else high = middle - 1;
    }
    return lanes[low] ?? null;
  }

  /** A random next lane, preferring the same index on the chosen road (clamped to that road's lanes). */
  function chooseNext(laneId: number): number {
    const lane = lanes[laneId];
    const candidates = viable(laneId);
    if (!candidates.length) return -1;
    const pick = candidates[Math.min(candidates.length - 1, Math.floor(rng() * candidates.length))];
    const road = lanes[pick].road;
    let best = pick;
    let bestDelta = Infinity;
    for (const id of candidates) {
      const other = lanes[id];
      if (other.road !== road) continue;
      const delta = Math.abs(other.index - lane.index);
      if (delta < bestDelta) {
        best = id;
        bestDelta = delta;
      }
    }
    return best;
  }

  /** A next lane without using the random stream, for looking a short way down a vehicle's route. */
  function deterministicNext(laneId: number): number {
    const lane = lanes[laneId];
    const candidates = viable(laneId);
    if (!candidates.length) return -1;
    if (lane.connector) return candidates[0];
    let best = candidates[0];
    let bestDelta = Infinity;
    for (const id of candidates) {
      const other = lanes[id];
      if (other.road !== lane.road) continue;
      const delta = Math.abs(other.index - lane.index);
      if (delta < bestDelta) {
        best = id;
        bestDelta = delta;
      }
    }
    return best;
  }

  /** The first real lane a route reaches, following connectors; -1 if it never does. */
  function realTarget(laneId: number): number {
    let cur = laneId;
    for (let guard = 0; guard < 8 && cur >= 0; guard++) {
      if (!lanes[cur].connector) return cur;
      cur = lanes[cur].next[0] ?? -1;
    }
    return -1;
  }

  /** The lane's chosen next lane is valid for the lane it is on, or a fresh choice is made. */
  function ensureRoute(id: number, laneId: number): number {
    const current = route[id];
    const options = lanes[laneId].next;
    if (current === undefined || (current >= 0 ? !options.includes(current) : options.length > 0)) {
      const next = chooseNext(laneId);
      route[id] = next;
      return next;
    }
    return current;
  }

  /** True when no vehicle is within SPAWN_CLEARANCE of the point, including across connected lanes. */
  function spawnClear(laneId: number, s: number): boolean {
    for (const vehicle of vehicles) {
      if (vehicle.lane === laneId && Math.abs(vehicle.s - s) < SPAWN_CLEARANCE) return false;
    }
    // Back along the feeders: `back` is how far the spawn is from the current lane's start.
    let stack: { lane: number; back: number }[] = [{ lane: laneId, back: s }];
    let seen = new Set<number>([laneId]);
    while (stack.length) {
      const { lane: cur, back } = stack.pop()!;
      for (const f of feeders[cur]) {
        if (seen.has(f)) continue;
        seen.add(f);
        const feeder = lanes[f];
        // Feeder f ends where cur starts, so a vehicle on f at v is `back + (f.length - v)` behind the spawn.
        for (const vehicle of vehicles) {
          if (vehicle.lane !== f) continue;
          if (back + (feeder.length - vehicle.s) < SPAWN_CLEARANCE) return false;
        }
        const nextBack = back + feeder.length;
        if (nextBack < SPAWN_CLEARANCE) stack.push({ lane: f, back: nextBack });
      }
    }
    // Forward along the next lanes: `fwd` is how far the spawn is from the current lane's end.
    let forwardStack: { lane: number; fwd: number }[] = [{ lane: laneId, fwd: lanes[laneId].length - s }];
    seen = new Set<number>([laneId]);
    while (forwardStack.length) {
      const { lane: cur, fwd } = forwardStack.pop()!;
      for (const n of lanes[cur].next) {
        if (n < 0 || seen.has(n)) continue;
        seen.add(n);
        for (const vehicle of vehicles) {
          if (vehicle.lane !== n) continue;
          if (fwd + vehicle.s < SPAWN_CLEARANCE) return false;
        }
        const nextFwd = fwd + lanes[n].length;
        if (nextFwd < SPAWN_CLEARANCE) forwardStack.push({ lane: n, fwd: nextFwd });
      }
    }
    return true;
  }

  function spawn(player: Player, seeding = false, ahead = false): Vehicle | null {
    for (let attempt = 0; attempt < 200; attempt++) {
      const lane = pickLane();
      if (!lane) return null;
      const s = rng() * lane.length;
      // A seeded vehicle put in the end zone of a dead-end lane is dropped by this very step's own "gone" sweep (it is
      // out of view and at its lane's end), and the world opens a car short: pick somewhere else (C1 fix 8).
      if (seeding && lane.next.length === 0 && lane.length - s <= S0 + 1 + SIZE.bus.length / 2) continue;
      const point = pointAt(lane, s);
      const dx = point.x - player.x;
      const dz = point.z - player.z;
      const distance = Math.hypot(dx, dz);
      if (distance < (seeding ? seedMin : spawnMin) || distance > spawnMax) continue;
      // Out of view: behind the player (over 70° off their forward) or far enough away.
      const [fx, fz] = forward(player.heading);
      const facing = distance > 1e-6 ? (dx * fx + dz * fz) / distance : 1;
      if (ahead && (distance > 130 || facing < viewCos)) continue;
      if (!seeding && !(distance > clearOfView || facing < viewCos)) continue;
      if (!spawnClear(lane.id, s)) continue;

      const name = ROAD_CLASSES[lane.cls];
      const busLane = lane.index === 0 && (name === 'primary' || name === 'secondary' || name === 'link');
      let kind: VehicleKind;
      if (busLane && rng() < 0.1) kind = 'bus';
      else kind = rng() < 0.55 ? 'taxi' : 'car';
      const variant = Math.floor(rng() * 10);
      const id = nextId++;
      // The model this vehicle will be drawn with decides how much road it takes: the sim keeps the same gap the page's
      // collider does, so a double-decker is spaced as 10.07 m and a single-decker as 12.05 m (TR1fix, one size table).
      const size = MODEL_SIZE[modelOf(kind, variant, id)];
      const vehicle: Vehicle = {
        id,
        kind,
        variant,
        lane: lane.id,
        s,
        speed: seeding ? lane.speed * 0.7 : 0,
        length: size.length,
        width: size.width,
        x: point.x,
        z: point.z,
        yaw: point.yaw,
        braking: false,
        indicator: 0,
        waiting: 0,
      };
      factor[id] = 0.85 + rng() * 0.25;
      route[id] = chooseNext(lane.id);
      return vehicle;
    }
    return null;
  }

  /**
   * The opening moment: a kaali-peeli seeded in the next lane back down the road, closing on the player, so it comes up
   * alongside and passes in the first few seconds. It keeps to its own lane line (so it is never nearer than the two
   * lanes' centres allow), starts OPENING_BACK m behind (the reveal keeps its 20 m clearance), and drives faster than its
   * lane's traffic so it also catches a player who pulls away at once. Null when no lane beside the player goes its way
   * with room behind it.
   */
  function opening(player: Player): Vehicle | null {
    let best: { lane: Lane; s: number; lateral: number } | null = null;
    for (const lane of lanes) {
      if (lane.connector || lane.length < OPENING_BACK + 6) continue;
      const points = lane.points;
      for (let i = 0; i + 3 < points.length; i += 2) {
        const [ax, az, bx, bz] = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!];
        const [dx, dz] = [bx - ax, bz - az];
        const span = dx * dx + dz * dz;
        if (span < 1e-9) continue;
        const length = Math.sqrt(span);
        const [tx, tz] = [dx / length, dz / length];
        // The player has to be *beside* this stretch of the lane: its foot on the segment, not past either end.
        const along = (player.x - ax) * tx + (player.z - az) * tz;
        if (along < 0 || along > length) continue;
        // And a lane's width across it, measured across the lane's own line (its normal), not radially from the player:
        // radial distance read a lane's *end* near the player as an adjacent lane and seeded the opening taxi nearly in
        // the player's own lane (0.28 m across at the start; the review measured 0.70 m between the bodies).
        const lateral = Math.abs((player.x - ax) * tz - (player.z - az) * tx);
        if (lateral < OPENING_LATERAL.min || lateral > OPENING_LATERAL.max) continue;
        const s = lane.lengths[i / 2]! + along;
        if (s < OPENING_BACK + 2 || lane.length - s < 2) continue;
        if (best && lateral >= best.lateral) continue;
        const heading = pointAt(lane, s).yaw;
        if (Math.cos(heading - player.heading) < OPENING_SAME_WAY) continue;
        best = { lane, s, lateral };
      }
    }
    if (!best) return null;
    const back = best.s - OPENING_BACK;
    if (!spawnClear(best.lane.id, back)) return null;
    const at = pointAt(best.lane, back);
    const id = nextId++;
    // Its personal speed factor, not just its opening speed: the step re-derives every speed from the lane's, so a
    // faster first frame alone would last one step. At 1.2 it keeps closing on the player; once it is past (see step)
    // it drops to the lane's pace and is an ordinary taxi.
    factor[id] = OPENING_SPEED;
    openingId = id;
    route[id] = chooseNext(best.lane.id);
    return {
      id,
      kind: 'taxi',
      variant: Math.floor(rng() * 10),
      lane: best.lane.id,
      s: back,
      // Faster than the lane's traffic (but not absurdly), so it comes up alongside even if the player drives off at once.
      speed: Math.min(16, best.lane.speed * OPENING_SPEED),
      // Its own collider is sized from MODEL_SIZE when the page places it, and so is the spacing it keeps.
      length: MODEL_SIZE.taxi.length,
      width: MODEL_SIZE.taxi.width,
      x: at.x,
      z: at.z,
      yaw: at.yaw,
      braking: false,
      indicator: 0,
      waiting: 0,
    };
  }

  function dropIds(ids: Set<number>): void {
    if (!ids.size) return;
    vehicles = vehicles.filter((vehicle) => !ids.has(vehicle.id));
    for (const id of ids) {
      factor[id] = 0;
      route[id] = -1;
      requestSeq[id] = -1;
    }
  }

  const distanceTo = (vehicle: Vehicle, player: Player): number => Math.hypot(vehicle.x - player.x, vehicle.z - player.z);

  /**
   * The speed the vehicle may hold now, from the limits on the next LOOKAHEAD metres of its actual route (connectors
   * included): a limit `v` `d` m ahead allows `sqrt(v^2 + 2 * PLAN_DECEL * d)` here (with a margin at the limit
   * itself), so a vehicle brakes into a bend
   * over a braking distance. Applying the lowest limit of the whole lookahead at once (TR1's bug) made a car crawl the
   * last 30 m before a 2 m turning connector at the turn's own 0.4 m/s, and the queue that piled up behind it read as
   * gridlock once the buses were their real length.
   */
  function limitAhead(laneId: number, s: number, next: number): number {
    let best = Infinity;
    let reach = 0;
    let cur = laneId;
    let at = s;
    let hop = next;
    let guard = 0;
    while (reach < LOOKAHEAD && cur >= 0 && guard++ < 10) {
      const lane = lanes[cur];
      const lengths = lane.lengths;
      let k = 0;
      while (k + 1 < lengths.length && lengths[k + 1] < at - 1e-6) k++;
      for (; k < lengths.length; k++) {
        const distance = reach + Math.max(0, lengths[k]! - at);
        if (distance > LOOKAHEAD) break;
        const limit = lane.limit[k]! * PLAN_MARGIN;
        const allowed = Math.sqrt(limit * limit + 2 * PLAN_DECEL * distance);
        if (allowed < best) best = allowed;
      }
      const toEnd = lane.length - at;
      if (toEnd <= 1e-9) break;
      reach += toEnd;
      cur = hop;
      at = 0;
      if (cur < 0) break;
      hop = lanes[cur].connector ? (lanes[cur].next[0] ?? -1) : deterministicNext(cur);
    }
    return best;
  }

  function grow(count: number): void {
    if (leaderGap.length >= count) return;
    const size = Math.max(count, 16);
    leaderGap = new Float64Array(size);
    leaderSpeed = new Float64Array(size);
    accs = new Float64Array(size);
    requestJunction = new Int32Array(size);
    isRequesting = new Uint8Array(size);
  }

  /** True when the next lane's first (vehicle length + s0) metres hold a vehicle from a point entryS into it. */
  function entryBlocked(i: number, laneId: number, entryS: number): boolean {
    const vehicle = vehicles[i];
    const bucket = buckets[laneId];
    for (let k = 0; k < bucket.length; k++) {
      const other = vehicles[bucket[k]];
      if (other.s - other.length / 2 < entryS + vehicle.length + S0) return true;
    }
    return false;
  }

  function step(dt: number, player: Player): void {
    // Population: despawn the far ones, honour a lowered target (farthest first), then add.
    const gone = new Set<number>();
    for (const vehicle of vehicles) if (distanceTo(vehicle, player) > despawn) gone.add(vehicle.id);
    dropIds(gone);
    if (vehicles.length > target) {
      // Thin out of sight: only what is beyond 150 m or out of view (and never within 60 m); the rest drives on and goes the usual way.
      const [fx, fz] = forward(player.heading);
      const ranked = vehicles
        .map((vehicle) => {
          const d = distanceTo(vehicle, player);
          const facing = d > 1e-6 ? ((vehicle.x - player.x) * fx + (vehicle.z - player.z) * fz) / d : 1;
          return { id: vehicle.id, d, removable: d > 150 || (facing < viewCos && d > 60) };
        })
        .filter((entry) => entry.removable)
        .sort((a, b) => b.d - a.d || a.id - b.id);
      dropIds(new Set(ranked.slice(0, vehicles.length - target).map((entry) => entry.id)));
    }
    if (firstStep) {
      const seeding = opts.seedInView === true;
      // A quarter of a seeded population goes in view within 130 m, so the opening view has traffic in it.
      const ahead = seeding ? Math.ceil(target / 4) : 0;
      // The opening moment: the kaali-peeli that comes up the next lane and passes in the first seconds (TR1). It takes
      // one of the population's places, so the count and the top-ups are unchanged when it cannot be placed.
      if (seeding) {
        const taxi = opening(player);
        if (taxi) vehicles.push(taxi);
      }
      // A sweep of `spawn`'s random lane picks can come up empty (every one of them crowded, or off the view) without the
      // view being full: a few sweeps more, so the world opens with its whole population and never one short (C1 fix 8).
      let misses = 0;
      while (vehicles.length < target) {
        const vehicle = (vehicles.length < ahead && spawn(player, true, true)) || spawn(player, seeding);
        if (!vehicle) {
          if (++misses >= SEED_SWEEPS) break;
          continue;
        }
        vehicles.push(vehicle);
      }
      firstStep = false;
    } else if (vehicles.length < target) {
      const vehicle = spawn(player);
      if (vehicle) vehicles.push(vehicle);
    }

    const count = vehicles.length;
    if (!count) return;
    grow(count);

    // The opening kaali-peeli has come up alongside and passed: it settles into its lane's pace, so the traffic behind
    // it (and the player driving into it) sees an ordinary taxi, not one that runs away.
    if (openingId >= 0) {
      const escort = vehicles.find((vehicle) => vehicle.id === openingId);
      const [pfx, pfz] = forward(player.heading);
      const ahead = escort ? (escort.x - player.x) * pfx + (escort.z - player.z) * pfz : 0;
      if (!escort || ahead > OPENING_SETTLE) {
        if (escort) factor[openingId] = OPENING_SETTLED;
        openingId = -1;
      }
    }

    for (let i = 0; i < count; i++) ensureRoute(vehicles[i].id, vehicles[i].lane);

    // A per-lane ordering by s: the next vehicle in a bucket is the leader on that lane.
    for (const laneId of used) buckets[laneId].length = 0;
    used.length = 0;
    for (let i = 0; i < count; i++) {
      const bucket = buckets[vehicles[i].lane];
      if (!bucket) continue;
      if (bucket.length === 0) used.push(vehicles[i].lane);
      bucket.push(i);
    }
    for (const laneId of used) buckets[laneId].sort((a, b) => vehicles[a].s - vehicles[b].s);
    for (let i = 0; i < count; i++) at[vehicles[i].id] = i;

    // Junction requests, in vehicle order, first come first served. Connectors are inside a junction.
    stamp++;
    const requesters: number[] = [];
    const requestingIds: number[] = [];
    for (let i = 0; i < count; i++) {
      isRequesting[i] = 0;
      requestJunction[i] = -1;
      const vehicle = vehicles[i];
      const lane = lanes[vehicle.lane];
      if (lane.connector || lane.length <= 0 || lane.next.length === 0) continue;
      const reach = JUNCTION_REQUEST + (vehicle.speed * vehicle.speed) / (2 * B);
      if (lane.length - vehicle.s > reach) continue;
      if (junctions[lane.to].roadsIn < 2) continue;
      isRequesting[i] = 1;
      requestJunction[i] = lane.to;
      requesters.push(i);
      const id = vehicle.id;
      requestingIds.push(id);
      requestStamp[id] = stamp;
      if (requestSeq[id] === undefined || requestSeq[id] < 0) requestSeq[id] = requestCounter++;
    }
    // A vehicle that has stopped requesting loses its place in the queue.
    for (const id of activeRequests) if (requestStamp[id] !== stamp) requestSeq[id] = -1;
    activeRequests = requestingIds;

    // Release holders that are 8 m past the start of their target lane, or vanished. Measuring from the target's
    // start (rather than 8 m along one lane) clears short lanes and never releases a holder still on a connector.
    let kept = 0;
    for (let k = 0; k < activeHolders.length; k++) {
      const junctionId = activeHolders[k];
      const id = holderId[junctionId];
      const index = at[id];
      const vehicle = index === undefined ? undefined : vehicles[index];
      let cleared = true;
      if (vehicle !== undefined && vehicle.id === id) {
        const target = holderTarget[junctionId];
        if (target < 0) {
          cleared = true;
        } else {
          const start = pointAt(lanes[target], 0);
          const dx = vehicle.x - start.x;
          const dz = vehicle.z - start.z;
          cleared =
            !lanes[vehicle.lane].connector &&
            vehicle.lane !== holderLane[junctionId] &&
            dx * dx + dz * dz >= JUNCTION_CLEAR * JUNCTION_CLEAR;
        }
      }
      if (cleared) holderId[junctionId] = -1;
      else activeHolders[kept++] = junctionId;
    }
    activeHolders.length = kept;

    // Grant each unheld junction to its earliest requester.
    const touched: number[] = [];
    for (let r = 0; r < requesters.length; r++) {
      const i = requesters[r];
      const junctionId = requestJunction[i];
      if (holderId[junctionId] >= 0) continue;
      if (bestSeq[junctionId] === Infinity) touched.push(junctionId);
      const seq = requestSeq[vehicles[i].id];
      if (seq !== undefined && seq >= 0 && seq < bestSeq[junctionId]) {
        bestSeq[junctionId] = seq;
        bestIdx[junctionId] = i;
      }
    }
    for (const junctionId of touched) {
      if (holderId[junctionId] < 0) {
        const vehicle = vehicles[bestIdx[junctionId]];
        holderId[junctionId] = vehicle.id;
        holderLane[junctionId] = vehicle.lane;
        holderTarget[junctionId] = realTarget(route[vehicle.id] ?? -1);
        activeHolders.push(junctionId);
      }
      bestSeq[junctionId] = Infinity;
    }

    leaderGap.fill(Infinity, 0, count);

    // Leaders on the same lane.
    for (const laneId of used) {
      const bucket = buckets[laneId];
      for (let p = 0; p + 1 < bucket.length; p++) {
        const i = bucket[p];
        const leader = vehicles[bucket[p + 1]];
        leaderGap[i] = leader.s - vehicles[i].s - (vehicles[i].length + leader.length) / 2;
        leaderSpeed[i] = leader.speed;
      }
    }

    // With no one ahead on this lane: the nearest vehicle along the chosen route, through the connectors, up to
    // 80 m. Where a lane is shorter than a car, the next vehicle's body can still lie across the boundary on a
    // sibling lane, so the other lanes leaving each step of the route are checked too.
    for (let i = 0; i < count; i++) {
      const vehicle = vehicles[i];
      const next = route[vehicle.id] ?? -1;
      if (next < 0) continue;

      // The real lane the chosen route leads into (for the merge check), and how far the vehicle is from its start.
      let target = -1;
      let toTarget = lanes[vehicle.lane].length - vehicle.s;
      let scan = next;
      for (let guard = 0; guard < 8 && scan >= 0; guard++) {
        const lane = lanes[scan];
        if (!lane.connector) {
          target = scan;
          break;
        }
        toTarget += lane.length;
        scan = lane.next[0] ?? -1;
      }

      // Follow the chosen route; at every lane, also look at the other lanes leaving it for a vehicle whose body
      // still reaches across the boundary. That catches a short lane where the next car is in a sibling lane.
      let distance = lanes[vehicle.lane].length - vehicle.s;
      for (const sibling of lanes[vehicle.lane].next) {
        if (sibling < 0 || sibling === next) continue;
        const siblingBucket = buckets[sibling];
        for (let k = 0; k < siblingBucket.length; k++) {
          const other = vehicles[siblingBucket[k]];
          if (other.s - other.length / 2 >= vehicle.length + S0) break;
          const gap = distance + other.s - (vehicle.length + other.length) / 2;
          if (gap < leaderGap[i]) {
            leaderGap[i] = gap;
            leaderSpeed[i] = other.speed;
          }
        }
      }
      let cur = next;
      let guard = 0;
      while (cur >= 0 && guard++ < 8 && distance < NEXT_LEADER_RANGE) {
        const lane = lanes[cur];
        const bucket = buckets[cur];
        if (bucket.length) {
          const leader = vehicles[bucket[0]];
          const gap = distance + leader.s - (vehicle.length + leader.length) / 2;
          if (gap <= NEXT_LEADER_RANGE && gap < leaderGap[i]) {
            leaderGap[i] = gap;
            leaderSpeed[i] = leader.speed;
          }
          break;
        }
        const after = lane.connector ? (lane.next[0] ?? -1) : deterministicNext(cur);
        for (const sibling of lane.next) {
          if (sibling < 0 || sibling === after) continue;
          const siblingBucket = buckets[sibling];
          for (let k = 0; k < siblingBucket.length; k++) {
            const other = vehicles[siblingBucket[k]];
            if (other.s - other.length / 2 >= vehicle.length + S0) break;
            const gap = distance + lane.length + other.s - (vehicle.length + other.length) / 2;
            if (gap < leaderGap[i]) {
              leaderGap[i] = gap;
              leaderSpeed[i] = other.speed;
            }
          }
        }
        distance += lane.length;
        cur = after;
      }
      if (target < 0) continue;

      // Vehicles on any connector feeding the same target lane: the one nearer the merge leads. A vehicle already
      // inside the merge pocket but slightly behind us still blocks: its body reaches across the target's start,
      // and a 1 m target lane cannot hold a car, so entering would overlap it.
      for (const f of feeders[target]) {
        if (f === vehicle.lane) continue;
        const bucket = buckets[f];
        for (let k = 0; k < bucket.length; k++) {
          const other = vehicles[bucket[k]];
          const fromMerge = lanes[f].length - other.s;
          const halfSum = (vehicle.length + other.length) / 2;
          let gap: number;
          if (fromMerge < toTarget) {
            const centre = toTarget - fromMerge;
            if (centre > NEXT_LEADER_RANGE + halfSum) continue;
            gap = centre - halfSum;
          } else {
            if (fromMerge >= halfSum + S0) continue;
            gap = fromMerge - halfSum;
          }
          if (gap < leaderGap[i]) {
            leaderGap[i] = gap;
            leaderSpeed[i] = other.speed;
          }
        }
      }
    }

    // The player is a leader ahead, within the heading ray's width.
    for (let i = 0; i < count; i++) {
      const vehicle = vehicles[i];
      const [fx, fz] = forward(vehicle.yaw);
      const dx = player.x - vehicle.x;
      const dz = player.z - vehicle.z;
      const ahead = dx * fx + dz * fz;
      const lateral = Math.abs(dx * fz - dz * fx);
      if (ahead <= 0 || ahead > PLAYER_AHEAD || lateral > PLAYER_LATERAL) continue;
      const gap = ahead - (vehicle.length + 4.5) / 2;
      if (gap < leaderGap[i]) {
        const [pfx, pfz] = forward(player.heading);
        leaderGap[i] = gap;
        leaderSpeed[i] = player.speed * (pfx * fx + pfz * fz);
      }
    }

    // A non-holder requester treats its lane's trimmed end as a stop line until it has waited 4 s.
    for (let i = 0; i < count; i++) {
      if (!isRequesting[i] || vehicles[i].waiting >= JUNCTION_TIMEOUT) continue;
      const vehicle = vehicles[i];
      const junctionId = requestJunction[i];
      if (holderId[junctionId] === vehicle.id) continue;
      // Vehicles on the holder's lane queue normally behind it.
      const holderIndex = holderId[junctionId] >= 0 ? at[holderId[junctionId]] : undefined;
      if (holderIndex !== undefined && vehicles[holderIndex].lane === vehicle.lane) continue;
      const gap = lanes[vehicle.lane].length - vehicle.s - vehicle.length / 2;
      if (gap < leaderGap[i]) {
        leaderGap[i] = gap;
        leaderSpeed[i] = 0;
      }
    }

    // A dead end stops the vehicle at the lane's end; it is removed later, only when out of view.
    // An occupied next lane's first (vehicle length + s0) metres are a stopped leader at this lane's end.
    for (let i = 0; i < count; i++) {
      const vehicle = vehicles[i];
      const lane = lanes[vehicle.lane];
      if (lane.next.length === 0) {
        const gap = lane.length - vehicle.s - vehicle.length / 2;
        if (gap < leaderGap[i]) {
          leaderGap[i] = gap;
          leaderSpeed[i] = 0;
        }
        continue;
      }
      const next = route[vehicle.id] ?? -1;
      if (next < 0) continue;
      let occupied = false;
      const bucket = buckets[next];
      for (let k = 0; k < bucket.length; k++) {
        const other = vehicles[bucket[k]];
        if (other.s - other.length / 2 < vehicle.length + S0) {
          occupied = true;
          break;
        }
      }
      if (occupied) {
        const gap = lane.length - vehicle.s - vehicle.length / 2;
        if (gap < leaderGap[i]) {
          leaderGap[i] = gap;
          leaderSpeed[i] = 0;
        }
      }
    }

    for (let i = 0; i < count; i++) {
      const vehicle = vehicles[i];
      const lane = lanes[vehicle.lane];
      const next = route[vehicle.id] ?? -1;
      const personal = factor[vehicle.id] || 1;
      let v0 = Math.min(lane.speed * personal, limitAhead(vehicle.lane, vehicle.s, next));
      if (!(v0 > 0.1)) v0 = 0.1;

      const a = vehicle.kind === 'bus' ? BUS_A : CAR_A;
      const T = vehicle.kind === 'bus' ? BUS_T : CAR_T;
      const free = 1 - (vehicle.speed / v0) ** 4;
      let acc: number;
      const gap = leaderGap[i];
      if (gap !== Infinity) {
        const g = Math.max(0.1, gap);
        const sStar =
          S0 + vehicle.speed * T + (vehicle.speed * (vehicle.speed - leaderSpeed[i])) / (2 * Math.sqrt(a * B));
        acc = a * (free - (sStar / g) ** 2);
      } else {
        acc = a * free;
      }
      if (acc < -8) acc = -8;
      accs[i] = acc;

      // waiting counts the seconds a requester has been held; a holder or a free vehicle is not waiting.
      const junctionId = requestJunction[i];
      if (!isRequesting[i]) vehicle.waiting = 0;
      else if (holderId[junctionId] === vehicle.id) vehicle.waiting = 0;
      else if (vehicle.waiting < JUNCTION_TIMEOUT) vehicle.waiting = Math.min(JUNCTION_TIMEOUT, vehicle.waiting + dt);
    }

    // Move. The planned travel is clamped by the gap to the leader, so a follower can never overlap it, and a
    // vehicle only enters a lane whose first (length + s0) metres are free. A step's leftover crosses connectors.
    for (let i = 0; i < count; i++) {
      const vehicle = vehicles[i];
      const nextSpeed = Math.max(0, vehicle.speed + accs[i] * dt);
      let travel = nextSpeed * dt;
      if (leaderGap[i] !== Infinity) {
        const allowed = Math.max(0, leaderGap[i]);
        if (travel > allowed) travel = allowed;
      }
      let laneId = vehicle.lane;
      let s = vehicle.s;
      let moved = 0;
      let guard = 0;
      while (travel > 1e-9) {
        const room = lanes[laneId].length - s;
        if (travel <= room) {
          s += travel;
          moved += travel;
          travel = 0;
          break;
        }
        const next = route[vehicle.id] ?? -1;
        if (next < 0) {
          // Dead end: the vehicle stops at its end, its front on the end, and stays until out of view.
          s = lanes[laneId].length;
          moved += Math.max(0, room);
          travel = 0;
          break;
        }
        const entryS = travel - room;
        if (entryBlocked(i, next, entryS)) {
          s = lanes[laneId].length;
          moved += Math.max(0, room);
          travel = 0;
          break;
        }
        moved += Math.max(0, room);
        s = 0;
        laneId = next;
        travel = entryS;
        vehicle.waiting = 0;
        route[vehicle.id] = chooseNext(laneId);
        if (++guard > 8) {
          travel = 0;
          break;
        }
      }
      vehicle.lane = laneId;
      vehicle.s = s;
      vehicle.speed = dt > 0 ? Math.max(0, moved) / dt : 0;
      vehicle.braking = accs[i] < UNSAFE_BRAKING || moved + 1e-9 < nextSpeed * dt;
      const point = pointAt(lanes[laneId], s);
      vehicle.x = point.x;
      vehicle.z = point.z;
      // Follow pointAt's yaw, but at most MAX_YAW_STEP per step: a sharp road vertex must not spin the car.
      let dy = point.yaw - vehicle.yaw;
      dy = ((dy + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
      if (dy > MAX_YAW_STEP) dy = MAX_YAW_STEP;
      else if (dy < -MAX_YAW_STEP) dy = -MAX_YAW_STEP;
      vehicle.yaw = Math.atan2(Math.sin(vehicle.yaw + dy), Math.cos(vehicle.yaw + dy));
      // The indicator: how the lane the route picks next turns against the one the vehicle is on, shown over the last
      // stretch before the junction. It is a function of the route and the distance left, so nothing has to remember a
      // blinker state (and a vehicle re-routed at a junction changes its indicator with the route).
      const routing = route[vehicle.id] ?? -1;
      const ahead = routing >= 0 ? lanes[routing] : undefined;
      vehicle.indicator = ahead ? indicatorOf(point.yaw, pointAt(ahead, 0).yaw, lanes[laneId].length - s) : 0;
    }

    // A vehicle that has reached a dead end is removed once it is out of view, never while the player can see it.
    const [vf, vfz] = forward(player.heading);
    for (const vehicle of vehicles) {
      const lane = lanes[vehicle.lane];
      if (lane.next.length !== 0) continue;
      if (lane.length - vehicle.s - vehicle.length / 2 > S0 + 1) continue;
      const dx = vehicle.x - player.x;
      const dz = vehicle.z - player.z;
      const distance = Math.hypot(dx, dz);
      const facing = distance > 1e-6 ? (dx * vf + dz * vfz) / distance : 1;
      if (distance > clearOfView || facing < viewCos) gone.add(vehicle.id);
    }
    if (gone.size) dropIds(gone);
  }

  /**
   * The closest point on a lane going about `heading` to (x, z), within `reach` m: the lane and the arc length along it.
   * Connectors are not a lane a vehicle is put on by a choice (they join two lanes), so they are only looked at when a
   * shoved body has been carried into a junction, where nothing else goes its way (`connectors`).
   *
   * A candidate must be one the vehicle can actually be seated on: its own settle point has to be within ADOPT_SETTLE of
   * the body. That filter runs before the ranking, so an ordinary lane whose end lies 7 m behind a body carried into a
   * junction cannot win the search and then be refused, shutting out the connector that is right under it (C1 fix 7).
   */
  function nearestLane(x: number, z: number, heading: number, reach: number, current = -1, connectors = false): { lane: Lane; s: number } | null {
    const [fx, fz] = forward(heading);
    let best: { lane: Lane; s: number } | null = null;
    let bestD = reach;
    for (const lane of lanes) {
      if (Boolean(lane.connector) !== connectors) continue;
      const pts = lane.points;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const [ax, az, bx, bz] = [pts[i], pts[i + 1], pts[i + 2], pts[i + 3]];
        const [dx, dz] = [bx - ax, bz - az];
        const len = Math.hypot(dx, dz);
        const along = len < 1e-6 ? 0 : (dx * fx + dz * fz) / len;
        if (along < 0.7) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (len * len)));
        const s = lane.lengths[i / 2]! + len * t;
        // Where the vehicle would be put, before this lane is ranked: a lane it cannot be settled on is no candidate.
        const settle = pointAt(lane, s);
        if (Math.hypot(settle.x - x, settle.z - z) > ADOPT_SETTLE) continue;
        // Nearer is better, so is running the same way, and so is the lane it was on (not a side street it crosses).
        const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t)) + 6 * (1 - along) - (lane.id === current ? 3 : 0);
        if (d < bestD) {
          bestD = d;
          best = { lane, s };
        }
      }
    }
    return best;
  }

  return {
    get vehicles() {
      return vehicles;
    },
    adopt(id, body) {
      const vehicle = vehicles.find((candidate) => candidate.id === id);
      if (!vehicle) return false;
      // The way the body points, or, if it was spun round and no lane goes that way, the way the vehicle was driving.
      // A body the car has carried into a junction is put on the connector it crossed there, or it could never be taken:
      // its own lane ends behind it, and the sim would go on pulling it back while the car pushed it on (C1 fix 7).
      // Every candidate has already been filtered by where the vehicle would land (`nearestLane`), so a lane that ends
      // 7 m behind the body cannot win and then refuse, shutting the connector out.
      const found =
        nearestLane(body.x, body.z, body.heading, ADOPT_REACH, vehicle.lane) ??
        nearestLane(body.x, body.z, vehicle.yaw, ADOPT_REACH, vehicle.lane) ??
        nearestLane(body.x, body.z, body.heading, ADOPT_REACH, vehicle.lane, true) ??
        nearestLane(body.x, body.z, vehicle.yaw, ADOPT_REACH, vehicle.lane, true);
      if (!found) return false;
      const point = pointAt(found.lane, found.s);
      Object.assign(vehicle, { lane: found.lane.id, s: found.s, x: point.x, z: point.z, yaw: point.yaw, speed: Math.max(0, Math.min(body.speed, found.lane.speed * 1.5)), waiting: 0, braking: false });
      return true;
    },
    setTarget(count: number) {
      target = Math.max(0, Math.floor(count));
    },
    step,
  };
}
