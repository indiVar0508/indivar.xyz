// The particle field the drive's effects are drawn from (M4 S6): a fixed number of ring buffers, one per emitter, and a
// simulation step that is a pure function of the field and dt. No allocation happens after the field is made: spawn
// writes into a ring slot, the step reads the rings and compacts the live particles into the attributes the one
// InstancedMesh draws. The component (Particles.tsx) only puts the sprite, the light and the fog on top.
//
import { rng } from '@runek/core';

// Why a ring per emitter rather than a shared free list: a wheel that smokes for a second and a bus that puffs every few
// seconds need different budgets, and the oldest particle of one emitter must never evict another emitter's particle (a
// handbrake slide would eat the sea spray). The total is still bounded: the rings' sizes add up to the component's one
// capacity, and a ring that fills overwrites its own oldest particle and nothing else.

/** Where one emitter's ring lives in the field's arrays: its first slot and how many slots it owns. `head` is the next
 *  slot a spawn writes, so the ring reuses its oldest particle first. */
export type EmitterRing = { start: number; capacity: number; head: number };

/** What a spawn needs: a position, a velocity, a life (s), a size (m) that grows to its end size, an alpha, drag,
 *  buoyancy/gravity (m/s², positive rises) and a colour that drifts over its life. */
export type ParticleSpawn = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size0: number;
  size1: number;
  alpha: number;
  drag: number;
  lift: number;
  /** Linear RGB at birth and at death: smoke cools, spray dries, exhaust fades. */
  from: [number, number, number];
  to: [number, number, number];
};

/** A field: simulation rings (the source of truth) plus the compacted draw arrays the InstancedMesh's attributes read.
 *  The two sets are separate because compaction has to write ahead of the ring order it reads (a ring wrapping at slot 6
 *  would otherwise overwrite slot 0 before it is read). */
export type ParticleField = {
  capacity: number;
  emitters: EmitterRing[];
  /** Ring storage, one value per particle: position and velocity flat xyz, then the scalars. */
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  vz: Float32Array;
  age: Float32Array;
  life: Float32Array;
  size0: Float32Array;
  size1: Float32Array;
  alpha: Float32Array;
  drag: Float32Array;
  lift: Float32Array;
  tint0: Float32Array;
  tint1: Float32Array;
  /** The particle's own share of light (0..1): white water is self-lit by the sky, smoke and exhaust are only lit by the
   *  world. It travels with the particle in the `aSeed` attribute (the shader's `vSeed`). */
  seed: Float32Array;
  /** Draw arrays, compacted from the live particles each step: the attributes the one InstancedMesh reads. */
  drawPos: Float32Array;
  drawSize: Float32Array;
  drawTint: Float32Array;
  drawAlpha: Float32Array;
  /** The self-light share each live particle is drawn with (the shader's `aSeed`). */
  drawSeed: Float32Array;
  /** Live particles after the last step: the InstancedMesh's count. */
  live: number;
};

/** A field of the given ring sizes (one number per emitter). The field's capacity is their sum. */
export function createField(rings: readonly number[]): ParticleField {
  if (!rings.length) throw new Error('a particle field needs at least one emitter');
  for (const capacity of rings) if (!Number.isInteger(capacity) || capacity < 1) throw new Error(`a particle emitter's ring capacity is a whole number of slots (got ${capacity})`);
  const emitters: EmitterRing[] = [];
  let capacity = 0;
  for (const ring of rings) {
    emitters.push({ start: capacity, capacity: ring, head: 0 });
    capacity += ring;
  }
  const scalar = () => new Float32Array(capacity);
  return {
    capacity,
    emitters,
    px: scalar(),
    py: scalar(),
    pz: scalar(),
    vx: scalar(),
    vy: scalar(),
    vz: scalar(),
    age: scalar(),
    life: scalar(),
    size0: scalar(),
    size1: scalar(),
    alpha: scalar(),
    drag: scalar(),
    lift: scalar(),
    tint0: new Float32Array(capacity * 3),
    tint1: new Float32Array(capacity * 3),
    seed: scalar(),
    drawPos: new Float32Array(capacity * 3),
    drawSize: scalar(),
    drawTint: new Float32Array(capacity * 3),
    drawAlpha: scalar(),
    drawSeed: scalar(),
    live: 0,
  };
}

/**
 * Spawns one particle from `emitter`, overwriting that emitter's oldest if its ring is full. `self` is its own share of
 * light (0..1): the spray is white water and carries some of the sky with it, smoke is only lit by the world. The
 * simulation never reads it, so a test can pass a fixed one.
 */
export function spawnParticle(field: ParticleField, emitter: number, spawn: ParticleSpawn, self = 0): void {
  const ring = field.emitters[emitter];
  if (!ring) return;
  const i = ring.start + ring.head;
  ring.head = (ring.head + 1) % ring.capacity;
  field.px[i] = spawn.x;
  field.py[i] = spawn.y;
  field.pz[i] = spawn.z;
  field.vx[i] = spawn.vx;
  field.vy[i] = spawn.vy;
  field.vz[i] = spawn.vz;
  field.age[i] = 0;
  field.life[i] = Math.max(0.001, spawn.life);
  field.size0[i] = Math.max(0.001, spawn.size0);
  field.size1[i] = Math.max(0.001, spawn.size1);
  field.alpha[i] = spawn.alpha;
  field.drag[i] = Math.max(0, spawn.drag);
  field.lift[i] = spawn.lift;
  field.tint0[i * 3] = spawn.from[0];
  field.tint0[i * 3 + 1] = spawn.from[1];
  field.tint0[i * 3 + 2] = spawn.from[2];
  field.tint1[i * 3] = spawn.to[0];
  field.tint1[i * 3 + 1] = spawn.to[1];
  field.tint1[i * 3 + 2] = spawn.to[2];
  field.seed[i] = self;
}

/** How visible a particle is at `t` of its life: it comes in over the first eighth and fades out after that, so a puff
 *  of smoke does not appear at full size. */
const fade = (t: number): number => Math.pow(1 - t, 1.4) * Math.min(1, t * 8);

/**
 * One simulation step of `dt` seconds: drag, buoyancy/gravity, position, life, and then the compaction of every live
 * particle into the draw arrays (size and colour interpolated over the life). Returns the live count, which is the
 * InstancedMesh's `count`. Nothing is allocated.
 */
export function stepField(field: ParticleField, dt: number): number {
  let dest = 0;
  const damp = Math.exp(-dt);
  for (const ring of field.emitters) {
    const end = ring.start + ring.capacity;
    for (let i = ring.start; i < end; i++) {
      const life = field.life[i];
      if (life <= 0) continue;
      const age = field.age[i] + dt;
      if (age >= life) {
        field.age[i] = life; // dead: skipped until the ring overwrites it
        continue;
      }
      field.age[i] = age;
      // Drag is per-particle (a puff of smoke is slowed by the air; a spray droplet is not), so this is a pow of each
      // particle's own coefficient: exp(-drag·dt), worked out as exp(-dt)^drag to keep one pow per step.
      const k = Math.pow(damp, field.drag[i]);
      field.vx[i] *= k;
      field.vy[i] = field.vy[i] * k + field.lift[i] * dt;
      field.vz[i] *= k;
      field.px[i] += field.vx[i] * dt;
      field.py[i] += field.vy[i] * dt;
      field.pz[i] += field.vz[i] * dt;
      const t = age / life;
      const alpha = field.alpha[i] * fade(t);
      if (alpha <= 0.002) continue;
      field.drawPos[dest * 3] = field.px[i];
      field.drawPos[dest * 3 + 1] = field.py[i];
      field.drawPos[dest * 3 + 2] = field.pz[i];
      field.drawSize[dest] = field.size0[i] + (field.size1[i] - field.size0[i]) * t;
      field.drawTint[dest * 3] = field.tint0[i * 3] + (field.tint1[i * 3] - field.tint0[i * 3]) * t;
      field.drawTint[dest * 3 + 1] = field.tint0[i * 3 + 1] + (field.tint1[i * 3 + 1] - field.tint0[i * 3 + 1]) * t;
      field.drawTint[dest * 3 + 2] = field.tint0[i * 3 + 2] + (field.tint1[i * 3 + 2] - field.tint0[i * 3 + 2]) * t;
      field.drawAlpha[dest] = alpha;
      field.drawSeed[dest] = field.seed[i];
      dest++;
    }
  }
  field.live = dest;
  return dest;
}

/** Empties every ring (a car reset must not drag its old smoke along). The rings keep their sizes. */
export function clearField(field: ParticleField): void {
  field.age.fill(0);
  field.life.fill(0);
  for (const ring of field.emitters) ring.head = 0;
  field.live = 0;
}

/**
 * The soft sprite, drawn in code: a round falloff with a little seeded noise in its body, so a puff is not a perfect
 * disc and neighbouring puffs do not tile. `size` is capped at 256 px (runek's rule for a code-drawn texture), and the
 * same seed gives the same bytes. RGBA: white, with the shape in alpha.
 */
export function softSprite(size: number, seed: number): { pixels: Uint8Array; size: number } {
  const side = Math.max(16, Math.min(256, Math.round(size)));
  const pixels = new Uint8Array(side * side * 4);
  const random = rngFrom(seed);
  // A few noise octaves, each a small lattice the size of the sprite; the sprite is 256 px at most, so this is cheap.
  const lattice = (cells: number): Float32Array => {
    const out = new Float32Array(cells * cells);
    for (let i = 0; i < out.length; i++) out[i] = random();
    return out;
  };
  const fine = lattice(8);
  const coarse = lattice(4);
  const sample = (grid: Float32Array, cells: number, u: number, v: number): number => {
    const x = u * cells;
    const y = v * cells;
    const [i, j] = [Math.floor(x) % cells, Math.floor(y) % cells];
    const [fx, fy] = [x - Math.floor(x), y - Math.floor(y)];
    const [ux, uy] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
    const at = (a: number, b: number) => grid[((b + cells) % cells) * cells + ((a + cells) % cells)]!;
    return (at(i, j) * (1 - ux) + at(i + 1, j) * ux) * (1 - uy) + (at(i, j + 1) * (1 - ux) + at(i + 1, j + 1) * ux) * uy;
  };
  const half = (side - 1) / 2;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const [dx, dy] = [(x - half) / half, (y - half) / half];
      const radius = Math.hypot(dx, dy);
      const u = x / side;
      const v = y / side;
      // The body: a soft round core that reaches zero at the sprite's edge, with the noise thinning its rim.
      const body = Math.max(0, 1 - radius);
      const wobble = 0.74 + 0.26 * sample(fine, 8, u, v) + 0.1 * (sample(coarse, 4, u, v) - 0.5);
      const alpha = Math.max(0, Math.min(1, Math.pow(body, 1.35) * wobble * 1.9));
      const at = (y * side + x) * 4;
      pixels[at] = 255;
      pixels[at + 1] = 255;
      pixels[at + 2] = 255;
      pixels[at + 3] = Math.round(alpha * 255);
    }
  }
  return { pixels, size: side };
}

/** The stream the sprite uses: @runek/core's own `rng`, re-exported so this module (and its test) has one seeded stream
 *  and not a second implementation that could drift from it. */
export const rngFrom = rng;
