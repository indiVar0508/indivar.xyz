//! A physically informed flat-plane V8, synthesized sample by sample.
//!
//! Each cylinder fires in turn. Its combustion sizes the blowdown pulse that leaves when its exhaust valve opens,
//! and each bank's pulses run down that bank's own pipes: short comb-filter waveguides for the primaries and the
//! tailpipe. Because a flat-plane crank alternates banks, each bank hears evenly spaced pulses, like a four-cylinder,
//! which is where the wail comes from. Intake suction rings the airbox and pulls rush through the restrictors; the
//! valvetrain ticks; the block rings; the starter whines and chugs on each compression; unburned fuel pops in the
//! exhaust on the overrun and at the limiter. With the game turbo kit fitted, the compressor whistles as it spools,
//! the blow-off valve hisses when the throttle snaps shut, and the turbines soften the exhaust. On the rolling road
//! the straight-cut gears whine, loudest under load, and the tyres hum on the rollers.
//!
//! While driving, the page steps its own engine with the car (car.rs), and the synthesizer follows that engine instead
//! of stepping its own: see `Synth::follow`.

use crate::drivetrain::{Drivetrain, CONSTANT_MESH, GEARS, GEAR_TEETH, TYRE_RADIUS};
use crate::engine::{Engine, Status, LIMIT_RPM, PEAK_TORQUE};
use crate::timing::{bank, fire_angle, valve_events, CYLINDERS};
use core::f32::consts::TAU;

pub const MAX_FRAMES: usize = 1024;
const DELAY: usize = 2048;

/// Crank degrees a blowdown pulse lasts, and where it peaks within that.
const BLOWDOWN_WIDTH: f32 = 160.0;
const BLOWDOWN_PEAK: f32 = 0.08;
/// The valve opening sets a floor on how fast the gas leaves, so at low rpm a pulse lasts at most this long.
const BLOWDOWN_SECONDS: f32 = 0.006;
const SUCTION_WIDTH: f32 = 200.0;
/// Hot exhaust gas, m/s.
const EXHAUST_SOUND_SPEED: f32 = 480.0;

const EXHAUST_GAIN: f32 = 2.4;
const INTAKE_GAIN: f32 = 0.5;
const OUTPUT_GAIN: f32 = 1.1;

struct Rng(u32);

impl Rng {
    fn next_u32(&mut self) -> u32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        x
    }
    /// Uniform in [0, 1).
    fn unit(&mut self) -> f32 {
        (self.next_u32() >> 8) as f32 / (1u32 << 24) as f32
    }
    /// Uniform in [-1, 1).
    fn noise(&mut self) -> f32 {
        self.unit() * 2.0 - 1.0
    }
    /// Roughly normal, unit variance.
    fn gauss(&mut self) -> f32 {
        self.noise() + self.noise() + self.noise()
    }
}

#[derive(Clone, Copy, Default)]
struct Pulse {
    phase: f32,
    amp: f32,
}

/// A delay-line resonator: what a pipe does to a pulse that reflects back and forth along it.
struct Pipe {
    buf: [f32; DELAY],
    at: usize,
    delay: usize,
    feedback: f32,
    damp: f32,
    lowpass: f32,
}

impl Pipe {
    fn new(sample_rate: f32, metres: f32, feedback: f32, damping_hz: f32) -> Self {
        let delay = ((2.0 * metres / EXHAUST_SOUND_SPEED) * sample_rate).round().clamp(1.0, (DELAY - 1) as f32) as usize;
        Self { buf: [0.0; DELAY], at: 0, delay, feedback, damp: one_pole(damping_hz, sample_rate), lowpass: 0.0 }
    }
    fn tick(&mut self, x: f32) -> f32 {
        let back = self.buf[(self.at + DELAY - self.delay) % DELAY];
        self.lowpass += (back - self.lowpass) * self.damp;
        let y = x + self.feedback * self.lowpass;
        self.buf[self.at] = y;
        self.at = (self.at + 1) % DELAY;
        y
    }
}

fn one_pole(cutoff: f32, sample_rate: f32) -> f32 {
    1.0 - (-TAU * cutoff / sample_rate).exp()
}

#[derive(Clone, Copy)]
struct Biquad {
    b: [f32; 3],
    a: [f32; 2],
    z: [f32; 2],
}

impl Biquad {
    /// Band-pass with 0 dB at the centre.
    fn bandpass(freq: f32, q: f32, sample_rate: f32) -> Self {
        let w = TAU * freq / sample_rate;
        let alpha = w.sin() / (2.0 * q);
        let a0 = 1.0 + alpha;
        Self { b: [alpha / a0, 0.0, -alpha / a0], a: [-2.0 * w.cos() / a0, (1.0 - alpha) / a0], z: [0.0; 2] }
    }
    fn tick(&mut self, x: f32) -> f32 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

/// Did the crank pass `event` going from `from` to `to` (with `to` possibly wrapped past 720)?
fn crossed(from: f32, to: f32, event: f32) -> bool {
    if to >= from {
        from < event && event <= to
    } else {
        event > from || event <= to
    }
}

/// A blowdown pulse's shape over its width: a sharp rise, then a long decay.
fn blowdown(x: f32) -> f32 {
    let u = x / BLOWDOWN_PEAK;
    u * (1.0 - u).exp()
}

struct Events {
    fire: f32,
    exhaust_opens: f32,
    exhaust_closes: f32,
    intake_opens: f32,
    intake_closes: f32,
}

/// The page's engine as it last sent it: the revs and load to ease toward, its throttle, and how far each sample of
/// the block being rendered moves the revs and load.
#[derive(Clone, Copy)]
struct Follow {
    rpm: f32,
    load: f32,
    throttle: f32,
    step: (f32, f32),
}

pub struct Synth {
    dt: f32,
    pub engine: Engine,
    follow: Option<Follow>,
    rng: Rng,
    events: [Events; CYLINDERS],
    /// Each cylinder's own small difference in how hard it burns.
    bias: [f32; CYLINDERS],
    combustion: [f32; CYLINDERS],
    blowdown: [Pulse; CYLINDERS],
    suction: [Pulse; CYLINDERS],
    pops: [Pulse; 2],
    primaries: [Pipe; 2],
    tailpipes: [Pipe; 2],
    muffle: [f32; 2],
    muffle_coeff: f32,
    radiated: [f32; 2],
    airbox: Biquad,
    rush: Biquad,
    tick_tone: Biquad,
    ring: [Biquad; 2],
    pop_tone: Biquad,
    starter_tone: Biquad,
    hiss_tone: Biquad,
    blowoff_tone: Biquad,
    roller_tone: Biquad,
    /// Phases of the constant-mesh pair's whine and the engaged pair's.
    whine: [f32; 2],
    /// The turbines take the edge off the exhaust: a lowpass blended in by `fitted`.
    turbine: [f32; 2],
    turbine_coeff: f32,
    fitted: f32,
    whistle_phase: f32,
    blowoff: f32,
    blowoff_decay: f32,
    tick: f32,
    tick_decay: f32,
    /// Combustion's knock on the block this sample.
    kick: f32,
    pop_decay: f32,
    starter: f32,
    starter_phase: f32,
    dc_in: [f32; 2],
    dc_out: [f32; 2],
    level: f32,
    /// Left channel in [0, MAX_FRAMES), right in [MAX_FRAMES, 2 * MAX_FRAMES).
    pub out: [f32; 2 * MAX_FRAMES],
}

impl Synth {
    pub fn new(sample_rate: f32, seed: u32) -> Self {
        let mut rng = Rng(seed.max(1));
        let events = core::array::from_fn(|i| {
            let cyl = i + 1;
            let (exhaust_opens, exhaust_closes) = valve_events(cyl, true);
            let (intake_opens, intake_closes) = valve_events(cyl, false);
            Events { fire: fire_angle(cyl), exhaust_opens, exhaust_closes, intake_opens, intake_closes }
        });
        let bias = core::array::from_fn(|_| 1.0 + 0.06 * rng.noise());
        Self {
            dt: 1.0 / sample_rate,
            engine: Engine::new(),
            follow: None,
            rng,
            events,
            bias,
            combustion: [0.0; CYLINDERS],
            blowdown: [Pulse::default(); CYLINDERS],
            suction: [Pulse::default(); CYLINDERS],
            pops: [Pulse::default(); 2],
            // Illustrative lengths: the banks' pipes differ a little, as real ones do.
            primaries: [Pipe::new(sample_rate, 0.74, -0.35, 3200.0), Pipe::new(sample_rate, 0.79, -0.35, 3200.0)],
            tailpipes: [Pipe::new(sample_rate, 2.0, -0.55, 2400.0), Pipe::new(sample_rate, 2.15, -0.55, 2400.0)],
            muffle: [0.0; 2],
            muffle_coeff: one_pole(3200.0, sample_rate),
            radiated: [0.0; 2],
            airbox: Biquad::bandpass(210.0, 2.2, sample_rate),
            rush: Biquad::bandpass(1100.0, 0.7, sample_rate),
            tick_tone: Biquad::bandpass(5200.0, 3.0, sample_rate),
            ring: [Biquad::bandpass(1150.0, 14.0, sample_rate), Biquad::bandpass(2430.0, 18.0, sample_rate)],
            pop_tone: Biquad::bandpass(900.0, 0.8, sample_rate),
            starter_tone: Biquad::bandpass(2800.0, 2.0, sample_rate),
            hiss_tone: Biquad::bandpass(4200.0, 1.2, sample_rate),
            blowoff_tone: Biquad::bandpass(1900.0, 0.7, sample_rate),
            roller_tone: Biquad::bandpass(650.0, 0.9, sample_rate),
            whine: [0.0; 2],
            turbine: [0.0; 2],
            turbine_coeff: one_pole(1800.0, sample_rate),
            fitted: 0.0,
            whistle_phase: 0.0,
            blowoff: 0.0,
            blowoff_decay: (-1.0 / (0.2 * sample_rate)).exp(),
            tick: 0.0,
            kick: 0.0,
            tick_decay: (-1.0 / (0.0009 * sample_rate)).exp(),
            pop_decay: (-1.0 / (0.014 * sample_rate)).exp(),
            starter: 0.0,
            starter_phase: 0.0,
            dc_in: [0.0; 2],
            dc_out: [0.0; 2],
            level: 0.0,
            out: [0.0; 2 * MAX_FRAMES],
        }
    }

    pub fn start(&mut self) {
        let catch_after = 0.55 + 0.35 * self.rng.unit();
        self.engine.start(catch_after);
    }

    /// While driving, the page's engine (car.rs) sets the pace, and the sound follows it rather than its own: the page
    /// sends its rpm, load (as `Engine::effective`), gear (−1 reverse, 0 neutral, 1 to 6) and throttle (as
    /// `Engine::throttle`) every frame. Each block eases the revs and load from where they are to the latest, so they
    /// never jump. The drivetrain here stands still in that gear: the page's is the one that turns.
    pub fn follow(&mut self, rpm: f32, load: f32, gear: i32, throttle: f32) {
        // Reverse runs through 1st's gears.
        let (gear, reverse) = if gear < 0 { (1, true) } else { (gear.min(GEARS as i32) as usize, false) };
        self.engine.drive = Drivetrain::default();
        self.engine.drive.gear = gear;
        self.engine.drive.reverse = reverse;
        self.follow = Some(Follow { rpm: rpm.max(0.0), load: load.clamp(0.0, 1.0), throttle: throttle.clamp(0.0, 1.0), step: (0.0, 0.0) });
    }

    /// Hands the engine back to its own dynamics after `follow`: it runs on from the page's last revs, in neutral,
    /// with the foot off.
    pub fn unfollow(&mut self) {
        if self.follow.take().is_some() {
            self.engine.drive = Drivetrain::default();
            self.engine.set_pedal(0.0);
        }
    }

    pub fn render(&mut self, frames: usize) {
        let frames = frames.min(MAX_FRAMES);
        if self.follow.is_none() && self.engine.status == Status::Off && self.engine.drive.wheel <= 0.0 && self.level < 1e-4 {
            self.level = 0.0;
            self.out[..frames].fill(0.0);
            self.out[MAX_FRAMES..MAX_FRAMES + frames].fill(0.0);
            return;
        }
        if let Some(follow) = &mut self.follow {
            let n = frames as f32;
            follow.step = ((follow.rpm - self.engine.rpm) / n, (follow.load - self.engine.effective) / n);
        }
        for n in 0..frames {
            let (l, r) = self.sample();
            self.out[n] = l;
            self.out[MAX_FRAMES + n] = r;
        }
    }

    fn sample(&mut self) -> (f32, f32) {
        let from = self.engine.angle;
        match self.follow {
            Some(page) => self.engine.follow(self.dt, self.engine.rpm + page.step.0, self.engine.effective + page.step.1, page.throttle),
            None => self.engine.step(self.dt),
        }
        let to = self.engine.angle;
        let moved = (to - from).rem_euclid(720.0);

        if moved > 0.0 {
            for i in 0..CYLINDERS {
                let e = &self.events[i];
                let (fire, ex_open, ex_close, in_open, in_close) = (e.fire, e.exhaust_opens, e.exhaust_closes, e.intake_opens, e.intake_closes);
                if crossed(from, to, fire) {
                    self.fire(i);
                }
                if crossed(from, to, ex_open) {
                    // Even without a burn, the cylinder pumps out the air it drew in, harder the faster it turns: on a
                    // long overrun in gear, with the fuel cut, that is most of what's heard.
                    let pumped = 0.05 + 0.12 * (self.engine.rpm / LIMIT_RPM).min(1.0);
                    self.blowdown[i] = Pulse { phase: 0.0, amp: pumped + self.combustion[i] };
                    self.maybe_pop(i);
                }
                if crossed(from, to, in_open) {
                    self.suction[i] = Pulse { phase: 0.0, amp: 0.15 + 0.85 * self.engine.effective.sqrt() };
                }
                if crossed(from, to, ex_close) || crossed(from, to, in_close) {
                    self.tick = 0.012 + 0.01 * self.rng.unit();
                }
            }
        }

        // Exhaust: each bank's blowdown pulses, plus any pops, through its pipes.
        let mut banks = [0.0f32; 2];
        let blowdown_step = moved.max(BLOWDOWN_WIDTH * self.dt / BLOWDOWN_SECONDS);
        for i in 0..CYLINDERS {
            let p = &mut self.blowdown[i];
            if p.amp > 0.0 {
                banks[bank(i + 1)] += p.amp * blowdown(p.phase / BLOWDOWN_WIDTH);
                p.phase += blowdown_step;
                if p.phase >= BLOWDOWN_WIDTH {
                    p.amp = 0.0;
                }
            }
        }
        for (b, pop) in self.pops.iter_mut().enumerate() {
            if pop.amp > 1e-4 {
                let crack = self.pop_tone.tick(self.rng.noise()) * 3.0;
                let thump = (TAU * 75.0 * pop.phase).sin() * (-pop.phase / 0.035).exp();
                banks[b] += pop.amp * (crack + 0.6 * thump);
                pop.amp *= self.pop_decay;
                pop.phase += self.dt;
            }
        }
        let mut exhaust = [0.0f32; 2];
        self.fitted += ((if self.engine.turbo { 1.0 } else { 0.0 }) - self.fitted) * (self.dt / 0.3).min(1.0);
        for b in 0..2 {
            let y = self.tailpipes[b].tick(self.primaries[b].tick(banks[b]));
            self.muffle[b] += (y - self.muffle[b]) * self.muffle_coeff;
            self.turbine[b] += (self.muffle[b] - self.turbine[b]) * self.turbine_coeff;
            let through = self.muffle[b] + (self.turbine[b] * 0.8 - self.muffle[b]) * self.fitted;
            // Sound radiated from the pipe's end follows the change in flow, which tilts the pulses toward the treble.
            exhaust[b] = (through - 0.55 * self.radiated[b]) * EXHAUST_GAIN;
            self.radiated[b] = through;
        }

        // Intake: suction rings the airbox and drags rush through the restrictors.
        let mut suction = 0.0f32;
        for p in self.suction.iter_mut() {
            if p.amp > 0.0 {
                let s = (core::f32::consts::PI * p.phase / SUCTION_WIDTH).sin();
                suction -= p.amp * s * s;
                p.phase += moved;
                if p.phase >= SUCTION_WIDTH {
                    p.amp = 0.0;
                }
            }
        }
        let flow = (self.engine.rpm / LIMIT_RPM).min(1.2) * self.engine.effective.powf(0.7);
        let rush = self.rush.tick(self.rng.noise() * flow * (0.5 + 0.9 * -suction));
        let intake = (self.airbox.tick(suction) * 2.5 + rush * 0.25) * INTAKE_GAIN;

        // Valvetrain ticks and block ring.
        let click = self.tick_tone.tick(self.rng.noise() * self.tick);
        self.tick *= self.tick_decay;
        let ring = self.ring[0].tick(self.kick * 0.5) + self.ring[1].tick(self.kick * 0.3);
        self.kick = 0.0;

        // Starter: a geared whine whose load swells on each compression.
        let cranking = self.engine.status == Status::Cranking;
        self.starter += ((if cranking { 1.0 } else { 0.0 }) - self.starter) * (self.dt / 0.04).min(1.0);
        let mut starter = 0.0;
        if self.starter > 1e-3 {
            self.starter_phase = (self.starter_phase + self.engine.rpm.max(120.0) * 2.2 * self.dt).fract();
            let ph = TAU * self.starter_phase;
            let whine = ph.sin() + 0.5 * (2.0 * ph).sin() + 0.3 * (3.0 * ph).sin();
            let load = 1.0 - 0.5 * (4.0 * self.engine.angle.to_radians()).sin().max(0.0);
            starter = self.starter * (0.04 * whine * load + 0.03 * self.starter_tone.tick(self.rng.noise()));
        }

        let turbo = self.turbo_sound();
        let gears = self.gear_sound();
        let common = intake + click + ring * 0.06 + starter + turbo + gears;
        let left = exhaust[0] * 0.65 + exhaust[1] * 0.35 + common;
        let right = exhaust[0] * 0.35 + exhaust[1] * 0.65 + common;

        let audible = self.engine.status != Status::Off || self.engine.rpm > 0.0 || self.engine.drive.wheel > 0.5;
        self.level += ((if audible { 1.0 } else { 0.0 }) - self.level) * (self.dt / 0.05).min(1.0);
        let gain = OUTPUT_GAIN * self.level;
        (self.finish(0, left) * gain, self.finish(1, right) * gain)
    }

    /// The game turbo kit: the compressor's whistle and hiss rise with boost; the blow-off valve dumps with a hiss.
    fn turbo_sound(&mut self) -> f32 {
        let boost = self.engine.boost;
        if self.engine.blowoff > 0.0 {
            self.blowoff = self.blowoff.max(self.engine.blowoff);
            self.engine.blowoff = 0.0;
        }
        if boost < 1e-3 && self.blowoff < 1e-4 {
            return 0.0;
        }
        self.whistle_phase = (self.whistle_phase + (1800.0 + 6500.0 * boost) * self.dt).fract();
        let ph = TAU * self.whistle_phase;
        let whistle = (ph.sin() + 0.35 * (2.0 * ph).sin()) * 0.03 * boost * boost.sqrt();
        let hiss = self.hiss_tone.tick(self.rng.noise()) * 0.05 * boost * self.engine.effective;
        let dump = self.blowoff_tone.tick(self.rng.noise()) * 0.8 * self.blowoff;
        self.blowoff *= self.blowoff_decay;
        whistle + hiss + dump
    }

    /// Straight-cut gears whine at their tooth-meshing frequency: the constant-mesh pair whenever the input shaft
    /// turns, the engaged pair in gear, both much louder when they carry torque. The tyres hum on the rollers.
    pub(crate) fn gear_sound(&mut self) -> f32 {
        let drive = &self.engine.drive;
        let input = self.engine.rpm / 60.0;
        let road = drive.wheel * TYRE_RADIUS;
        if input < 1.0 && road < 0.05 {
            return 0.0;
        }
        let load = (drive.clutch.abs() / PEAK_TORQUE).min(1.5);
        self.whine[0] = (self.whine[0] + input * CONSTANT_MESH.0 as f32 * self.dt).fract();
        let mut whine = (TAU * self.whine[0]).sin() * (0.0015 + 0.026 * load);
        if drive.gear > 0 {
            let layshaft = input * CONSTANT_MESH.0 as f32 / CONSTANT_MESH.1 as f32;
            self.whine[1] = (self.whine[1] + layshaft * GEAR_TEETH[drive.gear - 1].0 as f32 * self.dt).fract();
            whine += (TAU * self.whine[1]).sin() * 0.018 * load;
        }
        let hum = self.roller_tone.tick(self.rng.noise()) * 0.06 * (road / 70.0).min(1.2);
        whine + hum
    }

    /// Soft saturation, then a DC blocker.
    fn finish(&mut self, channel: usize, x: f32) -> f32 {
        let y = (2.0 * x).tanh() / 2.0;
        let out = y - self.dc_in[channel] + 0.995 * self.dc_out[channel];
        self.dc_in[channel] = y;
        self.dc_out[channel] = out;
        out.clamp(-1.0, 1.0)
    }

    fn fire(&mut self, i: usize) {
        let e = &self.engine;
        if e.status != Status::Running || e.cut || (e.effective < 0.02 && e.rpm > 2200.0) {
            // No spark (the limiter) or no fuel (cut off on the overrun): the cylinder only pumps.
            self.combustion[i] = 0.0;
            return;
        }
        let idle = e.idleness();
        let load = 0.12 + 0.88 * e.effective.powf(0.75);
        let mut burn = load * self.bias[i] * (1.0 + (0.05 + 0.22 * idle) * self.rng.gauss());
        let catching = e.elapsed < 0.35;
        if self.rng.unit() < if catching { 0.3 } else { 0.012 * idle } {
            burn *= 0.2;
        }
        let burn = burn.max(0.0);
        self.combustion[i] = burn;
        self.kick = burn;
    }

    fn maybe_pop(&mut self, i: usize) {
        let e = &self.engine;
        if e.status != Status::Running || self.combustion[i] > 0.0 {
            return;
        }
        let chance = if e.cut {
            0.35
        } else if e.overrun >= 0.0 && e.overrun < 1.6 && e.rpm > 2200.0 {
            0.16 * (e.rpm / 6000.0).min(1.0)
        } else {
            0.0
        };
        if self.rng.unit() < chance {
            let b = bank(i + 1);
            self.pops[b] = Pulse { phase: 0.0, amp: 0.5 + 0.6 * self.rng.unit() };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f32 = 48_000.0;

    fn render_seconds(synth: &mut Synth, seconds: f32, left: &mut Vec<f32>) {
        for _ in 0..(seconds * RATE / 128.0) as usize {
            synth.render(128);
            left.extend_from_slice(&synth.out[..128]);
        }
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
    }

    /// Power at one frequency (Goertzel).
    fn power(x: &[f32], freq: f32) -> f32 {
        let k = TAU * freq / RATE;
        let (mut s1, mut s2) = (0.0f64, 0.0f64);
        for &v in x {
            let s = v as f64 + 2.0 * (k as f64).cos() * s1 - s2;
            s2 = s1;
            s1 = s;
        }
        ((s1 * s1 + s2 * s2 - 2.0 * (k as f64).cos() * s1 * s2) / x.len() as f64) as f32
    }

    #[test]
    fn silent_until_started() {
        let mut synth = Synth::new(RATE, 7);
        synth.render(512);
        assert!(synth.out.iter().all(|&v| v == 0.0));
    }

    #[test]
    fn stays_finite_and_below_full_scale_through_a_start_rev_and_stop() {
        let mut synth = Synth::new(RATE, 7);
        let mut out = Vec::new();
        synth.start();
        render_seconds(&mut synth, 4.0, &mut out);
        synth.engine.set_pedal(1.0);
        render_seconds(&mut synth, 2.0, &mut out);
        synth.engine.set_pedal(0.0);
        render_seconds(&mut synth, 2.0, &mut out);
        synth.engine.stop();
        render_seconds(&mut synth, 2.5, &mut out);
        assert!(out.iter().all(|v| v.is_finite() && v.abs() < 1.0));
        assert_eq!(synth.engine.status, Status::Off);
        assert!(rms(&out[out.len() - 4800..]) < 1e-3, "falls silent once stopped");
    }

    #[test]
    fn revving_is_louder_than_idling() {
        let mut synth = Synth::new(RATE, 3);
        let mut idle = Vec::new();
        synth.start();
        render_seconds(&mut synth, 4.0, &mut idle);
        let idle = idle[idle.len() - 24_000..].to_vec();
        let mut revving = Vec::new();
        synth.engine.set_pedal(1.0);
        render_seconds(&mut synth, 1.5, &mut revving);
        let revving = revving[revving.len() - 24_000..].to_vec();
        assert!(rms(&idle) > 0.01, "idle is audible: {}", rms(&idle));
        assert!(rms(&revving) > 1.5 * rms(&idle), "{} vs {}", rms(&revving), rms(&idle));
    }

    #[test]
    fn the_game_turbo_whistles_on_boost_and_hisses_when_the_throttle_snaps_shut() {
        // Full throttle until boost settles (its pitch would otherwise sweep), then a snap lift: the boosted stretch,
        // the lift, and the whistle's pitch.
        let run = |turbo: bool| {
            let mut synth = Synth::new(RATE, 11);
            synth.engine.turbo = turbo;
            let mut out = Vec::new();
            synth.start();
            render_seconds(&mut synth, 3.0, &mut out);
            synth.engine.set_pedal(1.0);
            render_seconds(&mut synth, 3.0, &mut out);
            let boosted = out[out.len() - 9600..].to_vec();
            let pitch = 1800.0 + 6500.0 * synth.engine.boost;
            synth.engine.set_pedal(0.0);
            let mut lift = Vec::new();
            render_seconds(&mut synth, 0.15, &mut lift);
            (boosted, lift, pitch)
        };
        let (boosted, lift, pitch) = run(true);
        let (plain, plain_lift, _) = run(false);
        assert!(pitch > 7000.0, "spooled up: {pitch} Hz");
        for buffer in [&boosted, &lift, &plain, &plain_lift] {
            assert!(buffer.iter().all(|v| v.is_finite() && v.abs() < 1.0));
        }
        assert!(power(&boosted, pitch) > 5.0 * power(&plain, pitch), "whistle {} vs {}", power(&boosted, pitch), power(&plain, pitch));
        assert!(rms(&lift) > 0.0 && rms(&plain_lift) > 0.0);
    }

    #[test]
    fn the_blow_off_valve_hisses_and_dies_away() {
        let hiss = |synth: &mut Synth, seconds: f32| (0..(seconds * RATE) as usize).map(|_| synth.turbo_sound()).collect::<Vec<_>>();
        let mut synth = Synth::new(RATE, 13);
        assert!(hiss(&mut synth, 0.05).iter().all(|&v| v == 0.0), "silent without boost or a blow-off");
        synth.engine.blowoff = 0.9;
        let burst = hiss(&mut synth, 0.1);
        assert!(rms(&burst) > 0.08, "hiss {}", rms(&burst));
        assert_eq!(synth.engine.blowoff, 0.0, "taken");
        hiss(&mut synth, 1.5);
        assert!(rms(&hiss(&mut synth, 0.1)) < 0.002, "gone");
    }

    #[test]
    fn straight_cut_gears_whine_under_load_and_the_rollers_hum_with_speed() {
        let sound = |synth: &mut Synth| (0..(0.2 * RATE) as usize).map(|_| synth.gear_sound()).collect::<Vec<_>>();
        let mut synth = Synth::new(RATE, 17);
        assert!(sound(&mut synth).iter().all(|&v| v == 0.0), "silent when nothing turns");
        synth.engine.rpm = 4200.0;
        let neutral = sound(&mut synth);
        synth.engine.drive.gear = 3;
        synth.engine.drive.clutch = 400.0;
        synth.engine.drive.wheel = 4200.0 * core::f32::consts::PI / 30.0 / crate::drivetrain::overall_ratio(3);
        let loaded = sound(&mut synth);
        let mesh = 4200.0 / 60.0 * crate::drivetrain::CONSTANT_MESH.0 as f32;
        assert!(power(&loaded, mesh) > 10.0 * power(&neutral, mesh), "whine {} vs {}", power(&loaded, mesh), power(&neutral, mesh));
        assert!(loaded.iter().all(|v| v.is_finite() && v.abs() < 0.2));
        synth.engine.rpm = 0.0;
        synth.engine.drive.clutch = 0.0;
        let rolling = sound(&mut synth);
        synth.engine.drive.wheel *= 0.3;
        let slower = sound(&mut synth);
        assert!(rms(&rolling) > 2.0 * rms(&slower), "roller hum {} vs {}", rms(&rolling), rms(&slower));
    }

    #[test]
    fn a_long_overrun_in_gear_still_pumps_audibly() {
        let mut synth = Synth::new(RATE, 19);
        let mut out = Vec::new();
        synth.start();
        render_seconds(&mut synth, 4.0, &mut out);
        let idle = rms(&out[out.len() - 24_000..]);
        // Rolling in 4th at 6,000 rpm with the foot off: the car keeps the engine turning, with its fuel cut.
        let drive = &mut synth.engine.drive;
        drive.gear = 4;
        drive.wheel = 6000.0 * core::f32::consts::PI / 30.0 / crate::drivetrain::overall_ratio(4);
        drive.locked = true;
        synth.engine.rpm = 6000.0;
        out.clear();
        render_seconds(&mut synth, 3.0, &mut out);
        assert!(synth.engine.rpm > 4000.0, "the car keeps it turning: {} rpm", synth.engine.rpm);
        let overrun = rms(&out[out.len() - 24_000..]);
        assert!(overrun > 0.5 * idle, "overrun {overrun} vs idle {idle}");
        assert!(out.iter().all(|v| v.is_finite() && v.abs() < 1.0));
    }

    /// Renders `seconds` in blocks while the page sends its engine about 60 times a second: `page(t)` gives its rpm,
    /// load, gear and throttle `t` seconds in.
    fn follow_seconds(synth: &mut Synth, seconds: f32, page: impl Fn(f32) -> (f32, f32, i32, f32)) {
        for k in 0..(seconds * RATE / 128.0) as usize {
            if k % 6 == 0 {
                let (rpm, load, gear, throttle) = page(k as f32 * 128.0 / RATE);
                synth.follow(rpm, load, gear, throttle);
            }
            synth.render(128);
        }
    }

    #[test]
    fn following_the_page_eases_the_revs_across_each_block_and_leaves_the_rollers_alone() {
        let mut synth = Synth::new(RATE, 23);
        synth.start();
        render_seconds(&mut synth, 3.0, &mut Vec::new());
        let (from, angle) = (synth.engine.rpm, synth.engine.angle);
        synth.follow(5000.0, 0.4, 3, 0.4);
        synth.render(128);
        // No jump: the revs ramp from the engine's own to the page's across the block, so the crank turns at their
        // average speed and arrives at the page's by the end of it.
        let turned = (synth.engine.angle - angle).rem_euclid(720.0);
        let average = (from + 5000.0) / 2.0 * 6.0 * 128.0 / RATE;
        assert!((turned - average).abs() < 0.03 * average, "turned {turned}° against {average}°");
        assert!((synth.engine.rpm - 5000.0).abs() < 0.1 && (synth.engine.effective - 0.4).abs() < 1e-4);
        // The page owns the drivetrain: in 3rd under load the rollers stay still and the revs stay where they're put.
        follow_seconds(&mut synth, 1.0, |_| (5000.0, 0.4, 3, 0.4));
        let drive = &synth.engine.drive;
        assert_eq!((drive.gear, drive.wheel, drive.clutch), (3, 0.0, 0.0));
        assert!((synth.engine.rpm - 5000.0).abs() < 0.1, "{} rpm", synth.engine.rpm);
        assert_eq!(synth.engine.status, Status::Running);
    }

    #[test]
    fn following_the_page_keeps_the_limiter_the_turbo_kit_and_the_overrun() {
        let mut synth = Synth::new(RATE, 29);
        synth.engine.turbo = true;
        synth.start();
        render_seconds(&mut synth, 3.0, &mut Vec::new());
        // Flat out: boost builds from the page's revs and throttle.
        follow_seconds(&mut synth, 2.0, |_| (7000.0, 1.0, 3, 1.0));
        assert!(synth.engine.boost > 0.7, "boost {}", synth.engine.boost);
        // Past the limit the spark is cut, and it comes back once the revs fall below where the limiter lets go.
        follow_seconds(&mut synth, 0.1, |_| (8600.0, 1.0, 3, 1.0));
        assert!(synth.engine.cut && synth.combustion.iter().all(|&burn| burn == 0.0), "cut");
        follow_seconds(&mut synth, 0.1, |_| (8200.0, 1.0, 3, 1.0));
        assert!(!synth.engine.cut && synth.combustion.iter().any(|&burn| burn > 0.0), "firing again");
        // Snapping the throttle shut: the page's throttle falls away as a throttle body closes, and the blow-off
        // valve dumps.
        let mut dumped = 0.0f32;
        for k in 0..(0.3 * RATE / 128.0) as usize {
            let t = k as f32 * 128.0 / RATE;
            if k % 6 == 0 {
                let shut = (-t / 0.07).exp();
                synth.follow(8200.0 - 3000.0 * t, shut, 3, shut);
            }
            synth.render(128);
            dumped = dumped.max(synth.blowoff);
        }
        assert!(dumped > 0.4, "blow-off {dumped}");
        // On the overrun the fuel is cut and the exhaust pops.
        let mut popped = false;
        for _ in 0..30 {
            follow_seconds(&mut synth, 0.02, |_| (6000.0, 0.0, 3, 0.0));
            popped |= synth.pops.iter().any(|pop| pop.amp > 1e-4);
        }
        assert!(synth.engine.overrun > 0.0 && synth.combustion.iter().all(|&burn| burn == 0.0) && popped);
    }

    #[test]
    fn the_engine_carries_on_from_where_the_page_left_it() {
        let mut synth = Synth::new(RATE, 31);
        let mut out = Vec::new();
        synth.start();
        render_seconds(&mut synth, 3.0, &mut out);
        follow_seconds(&mut synth, 0.5, |_| (6000.0, 0.3, 4, 0.3));
        synth.unfollow();
        synth.render(128);
        // Its own engine again, running in neutral from the page's revs; with the foot off, it falls back to idle.
        assert_eq!((synth.engine.status, synth.engine.drive.gear), (Status::Running, 0));
        assert!((synth.engine.rpm - 6000.0).abs() < 50.0, "{} rpm", synth.engine.rpm);
        render_seconds(&mut synth, 4.0, &mut out);
        assert!((synth.engine.rpm - crate::engine::IDLE_RPM).abs() < 60.0, "idles at {}", synth.engine.rpm);
        assert!(out.iter().all(|v| v.is_finite() && v.abs() < 1.0));
    }

    #[test]
    fn steady_running_is_tonal_at_the_firing_frequency() {
        let mut synth = Synth::new(RATE, 5);
        let mut out = Vec::new();
        synth.start();
        render_seconds(&mut synth, 3.0, &mut out);
        synth.engine.set_pedal(0.3);
        render_seconds(&mut synth, 6.0, &mut out);
        let rpm = synth.engine.rpm;
        out.clear();
        render_seconds(&mut synth, 1.0, &mut out);
        assert!((synth.engine.rpm - rpm).abs() < 100.0, "steady: {rpm} → {}", synth.engine.rpm);
        let order = rpm / 60.0;
        let firing = power(&out, 4.0 * order);
        let between = power(&out, 4.25 * order);
        assert!(firing > 10.0 * between, "firing {firing} vs {between} at {rpm} rpm");
    }
}
