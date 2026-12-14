// The traffic simulation (M2 T1): lanes full of drivers following the Intelligent Driver Model, giving way at
// junctions first come first served with a 4 s deadlock timeout, and a seeded population that spawns out of view
// around the player and despawns far behind. One step is O(N) after a per-lane ordering.
import { forward, ROAD_CLASSES } from '../format';
import { pointAt, type Lane, type LaneGraph } from './lanes';
import { mulberry32 } from './random';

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
};

/** The running traffic. */
export interface Traffic {
  readonly vehicles: readonly Vehicle[];
  setTarget(count: number): void;
  step(dt: number, player: Player): void;
}

const SIZE: Record<VehicleKind, { length: number; width: number }> = {
  bus: { length: 11.5, width: 2.5 },
  taxi: { length: 3.7, width: 1.6 },
  car: { length: 4.2, width: 1.75 },
};

// IDM constants. A bus accelerates and follows more gently, and leaves a longer headway.
const B = 2.0;
const S0 = 2.5;
const CAR_A = 1.2;
const CAR_T = 1.4;
const BUS_A = 0.8;
const BUS_T = 1.8;
const LOOKAHEAD = 30;
const SPAWN_CLEARANCE = 25;
const NEXT_LEADER_RANGE = 80;
const JUNCTION_REQUEST = 12;
const JUNCTION_CLEAR = 8;
const STOP_LINE = 3;
const JUNCTION_TIMEOUT = 4;
const PLAYER_AHEAD = 40;
const PLAYER_LATERAL = 2.0;
const UNSAFE_BRAKING = -0.5;

/** The yaw of a lane's first or last segment, in the forward() heading convention. */
function segmentYaw(lane: Lane, atEnd: boolean): number {
  const count = lane.points.length / 2;
  if (count < 2) return 0;
  const i = atEnd ? count - 2 : 0;
  const dx = lane.points[2 * i + 2] - lane.points[2 * i];
  const dz = lane.points[2 * i + 3] - lane.points[2 * i + 1];
  return dx === 0 && dz === 0 ? 0 : Math.atan2(-dx, -dz);
}

/** The angle between two headings, in [0, π]. */
function turn(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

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
  const viewCos = Math.cos((70 * Math.PI) / 180);

  let target = Math.max(0, Math.floor(opts.target));
  let vehicles: Vehicle[] = [];
  let nextId = 1;
  let firstStep = true;

  // Per-vehicle state indexed by id; ids are assigned in order and never reused.
  const factor: number[] = [];
  const route: number[] = [];
  const requestSeq: number[] = [];
  const requestStamp: number[] = [];

  // Junction holding, indexed by junction id; `activeHolders` keeps the few live ones cheap to scan.
  const holderId = new Int32Array(junctionCount).fill(-1);
  const holderLane = new Int32Array(junctionCount);
  const activeHolders: number[] = [];
  const bestSeq = new Float64Array(junctionCount).fill(Infinity);
  const bestIdx = new Int32Array(junctionCount);
  let requestCounter = 0;
  let stamp = 0;
  let activeRequests: number[] = [];

  /** Lane selection weights: length, with index 0 twice as likely as the road's other lanes. */
  const weights = new Float64Array(lanes.length);
  let totalWeight = 0;
  for (let i = 0; i < lanes.length; i++) {
    weights[i] = lanes[i].length * (lanes[i].index === 0 ? 2 : 1);
    totalWeight += weights[i];
  }
  const cumulative = new Float64Array(lanes.length + 1);
  for (let i = 0; i < lanes.length; i++) cumulative[i + 1] = cumulative[i] + weights[i];

  const startYaw = new Float64Array(lanes.length);
  const endYaw = new Float64Array(lanes.length);
  for (let i = 0; i < lanes.length; i++) {
    startYaw[i] = segmentYaw(lanes[i], false);
    endYaw[i] = segmentYaw(lanes[i], true);
  }

  const buckets: number[][] = Array.from({ length: lanes.length }, () => []);
  const used: number[] = [];

  // Reused per-step scratch, grown when the population grows.
  let leaderGap = new Float64Array(0);
  let leaderSpeed = new Float64Array(0);
  let accs = new Float64Array(0);
  let requestJunction = new Int32Array(0);
  let isRequesting = new Uint8Array(0);
  const at: number[] = []; // vehicle id -> index in `vehicles`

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
    const candidates = lane.next;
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

  function spawn(player: Player): Vehicle | null {
    for (let attempt = 0; attempt < 200; attempt++) {
      const lane = pickLane();
      if (!lane) return null;
      const s = rng() * lane.length;
      const point = pointAt(lane, s);
      const dx = point.x - player.x;
      const dz = point.z - player.z;
      const distance = Math.hypot(dx, dz);
      if (distance < spawnMin || distance > spawnMax) continue;
      // Out of view: behind the player (over 70° off their forward) or far enough away.
      const [fx, fz] = forward(player.heading);
      const facing = distance > 1e-6 ? (dx * fx + dz * fz) / distance : 1;
      if (!(distance > clearOfView || facing < viewCos)) continue;
      let clear = true;
      for (const vehicle of vehicles) {
        if (vehicle.lane === lane.id && Math.abs(vehicle.s - s) < SPAWN_CLEARANCE) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;

      const name = ROAD_CLASSES[lane.cls];
      const busLane = lane.index === 0 && (name === 'primary' || name === 'secondary' || name === 'link');
      let kind: VehicleKind;
      if (busLane && rng() < 0.1) kind = 'bus';
      else kind = rng() < 0.55 ? 'taxi' : 'car';
      const variant = Math.floor(rng() * 8);
      const size = SIZE[kind];
      const id = nextId++;
      const vehicle: Vehicle = {
        id,
        kind,
        variant,
        lane: lane.id,
        s,
        speed: 0,
        length: size.length,
        width: size.width,
        x: point.x,
        z: point.z,
        yaw: point.yaw,
        braking: false,
        waiting: 0,
      };
      factor[id] = 0.85 + rng() * 0.25;
      route[id] = chooseNext(lane.id);
      return vehicle;
    }
    return null;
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

  /** The lowest limit over the next LOOKAHEAD metres of the vehicle's path, including its next lane. */
  function limitAhead(laneId: number, s: number, next: number): number {
    let best = Infinity;
    let remaining = LOOKAHEAD;
    let guard = 0;
    while (remaining > 1e-6 && laneId >= 0 && guard++ < 8) {
      const lane = lanes[laneId];
      const end = Math.min(lane.length, s + remaining);
      const lengths = lane.lengths;
      let k = 0;
      while (k + 1 < lengths.length && lengths[k + 1] < s - 1e-6) k++;
      for (; k < lengths.length && lengths[k] <= end + 1e-6; k++) {
        if (lane.limit[k] < best) best = lane.limit[k];
      }
      const usedMetres = end - s;
      remaining -= usedMetres;
      if (end < lane.length || usedMetres <= 1e-9) break;
      laneId = next;
      s = 0;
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

  function step(dt: number, player: Player): void {
    // Population: despawn the far ones, honour a lowered target (farthest first), then add.
    const gone = new Set<number>();
    for (const vehicle of vehicles) if (distanceTo(vehicle, player) > despawn) gone.add(vehicle.id);
    dropIds(gone);
    if (vehicles.length > target) {
      const ranked = vehicles
        .map((vehicle) => ({ id: vehicle.id, d: distanceTo(vehicle, player) }))
        .sort((a, b) => b.d - a.d || a.id - b.id);
      dropIds(new Set(ranked.slice(0, vehicles.length - target).map((entry) => entry.id)));
    }
    if (firstStep) {
      while (vehicles.length < target) {
        const vehicle = spawn(player);
        if (!vehicle) break;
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

    // Junction requests, in vehicle order, first come first served.
    stamp++;
    const requesters: number[] = [];
    const requestingIds: number[] = [];
    for (let i = 0; i < count; i++) {
      isRequesting[i] = 0;
      requestJunction[i] = -1;
      const vehicle = vehicles[i];
      const lane = lanes[vehicle.lane];
      if (lane.length <= 0 || lane.next.length === 0) continue;
      if (vehicle.s > lane.length || lane.length - vehicle.s > JUNCTION_REQUEST) continue;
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

    // Release holders that have cleared the junction (8 m into their next lane) or vanished.
    let kept = 0;
    for (let k = 0; k < activeHolders.length; k++) {
      const junctionId = activeHolders[k];
      const id = holderId[junctionId];
      const index = at[id];
      const vehicle = index === undefined ? undefined : vehicles[index];
      if (!vehicle || vehicle.id !== id || (vehicle.lane !== holderLane[junctionId] && vehicle.s >= JUNCTION_CLEAR)) {
        holderId[junctionId] = -1;
      } else {
        activeHolders[kept++] = junctionId;
      }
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
        leaderGap[i] = Math.max(0.1, leader.s - vehicles[i].s - (vehicles[i].length + leader.length) / 2);
        leaderSpeed[i] = leader.speed;
      }
    }
    // With no one ahead on this lane: the last vehicle on the chosen next lane, up to 80 m ahead.
    for (let i = 0; i < count; i++) {
      if (leaderGap[i] !== Infinity) continue;
      const vehicle = vehicles[i];
      const next = route[vehicle.id] ?? -1;
      if (next < 0) continue;
      const bucket = buckets[next];
      if (!bucket || !bucket.length) continue;
      const leader = vehicles[bucket[bucket.length - 1]];
      const gap = lanes[vehicle.lane].length - vehicle.s - vehicle.length / 2 + leader.s - leader.length / 2;
      if (gap <= NEXT_LEADER_RANGE) {
        leaderGap[i] = Math.max(0.1, gap);
        leaderSpeed[i] = leader.speed;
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
      const gap = Math.max(0.1, ahead - (vehicle.length + 4.5) / 2);
      if (gap < leaderGap[i]) {
        const [pfx, pfz] = forward(player.heading);
        leaderGap[i] = gap;
        leaderSpeed[i] = player.speed * (pfx * fx + pfz * fz);
      }
    }
    // A non-holder requester treats its junction's stop line as a stopped leader until it has waited 4 s.
    for (let i = 0; i < count; i++) {
      if (!isRequesting[i] || vehicles[i].waiting >= JUNCTION_TIMEOUT) continue;
      const vehicle = vehicles[i];
      const junctionId = requestJunction[i];
      if (holderId[junctionId] === vehicle.id) continue;
      // Vehicles on the holder's lane queue normally behind it.
      const holderIndex = holderId[junctionId] >= 0 ? at[holderId[junctionId]] : undefined;
      if (holderIndex !== undefined && vehicles[holderIndex].lane === vehicle.lane) continue;
      const gap = Math.max(0.1, lanes[vehicle.lane].length - STOP_LINE - vehicle.s - vehicle.length / 2);
      if (gap < leaderGap[i]) {
        leaderGap[i] = gap;
        leaderSpeed[i] = 0;
      }
    }

    for (let i = 0; i < count; i++) {
      const vehicle = vehicles[i];
      const lane = lanes[vehicle.lane];
      const next = route[vehicle.id] ?? -1;
      const personal = factor[vehicle.id] || 1;
      let v0 = Math.min(lane.speed * personal, limitAhead(vehicle.lane, vehicle.s, next));
      if (next >= 0 && lane.length - vehicle.s <= LOOKAHEAD) {
        const angle = (turn(endYaw[vehicle.lane], startYaw[next]) * 180) / Math.PI;
        // Above 30° to 4.2 m/s, above 60° to 3.3 m/s.
        if (angle > 60) v0 = Math.min(v0, 3.3);
        else if (angle > 30) v0 = Math.min(v0, 4.2);
      }
      if (!(v0 > 0.1)) v0 = 0.1;

      const a = vehicle.kind === 'bus' ? BUS_A : CAR_A;
      const T = vehicle.kind === 'bus' ? BUS_T : CAR_T;
      const free = 1 - (vehicle.speed / v0) ** 4;
      let acc: number;
      const gap = leaderGap[i];
      if (gap !== Infinity) {
        const sStar =
          S0 + vehicle.speed * T + (vehicle.speed * (vehicle.speed - leaderSpeed[i])) / (2 * Math.sqrt(a * B));
        acc = a * (free - (sStar / gap) ** 2);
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

    // Move: carry a step's leftover distance into the next lane, picking a route on entering it.
    for (let i = 0; i < count; i++) {
      const vehicle = vehicles[i];
      const nextSpeed = Math.max(0, vehicle.speed + accs[i] * dt);
      let s = vehicle.s + nextSpeed * dt;
      let laneId = vehicle.lane;
      let removed = false;
      let guard = 0;
      while (s > lanes[laneId].length && guard++ < 8) {
        const next = route[vehicle.id] ?? -1;
        if (next < 0) {
          removed = true;
          break;
        }
        s -= lanes[laneId].length;
        laneId = next;
        vehicle.waiting = 0;
        route[vehicle.id] = chooseNext(laneId);
      }
      if (removed) {
        gone.add(vehicle.id);
        continue;
      }
      vehicle.lane = laneId;
      vehicle.s = s;
      vehicle.speed = nextSpeed;
      vehicle.braking = accs[i] < UNSAFE_BRAKING;
      const point = pointAt(lanes[laneId], s);
      vehicle.x = point.x;
      vehicle.z = point.z;
      vehicle.yaw = point.yaw;
    }
    if (gone.size) dropIds(gone);
  }

  return {
    get vehicles() {
      return vehicles;
    },
    setTarget(count: number) {
      target = Math.max(0, Math.floor(count));
    },
    step,
  };
}
