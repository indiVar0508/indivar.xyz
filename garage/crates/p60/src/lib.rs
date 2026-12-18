//! The BMW P60B40 for the garage: its timing and kinematics, and a synthesized engine sound.
//!
//! Built for `wasm32-unknown-unknown` with plain C exports, so the same binary runs in an AudioWorklet (the sound)
//! and on the page (the moving parts, and the car while driving) with no glue code. Each instance keeps one engine,
//! one kinematics frame and one car in static memory; JavaScript reads them through the pointers these functions
//! return.

pub mod car;
pub mod drivetrain;
pub mod engine;
pub mod synth;
pub mod timing;

use car::{Car, Contact, Inputs};
use core::cell::UnsafeCell;
use engine::{IDLE_RPM, LIMIT_RPM};
use synth::{PageEngine, Synth, MAX_FRAMES};
use timing::{KIN_LEN, CYLINDERS};

/// A wasm instance runs on one thread, so a plain cell is enough.
struct Slot<T>(UnsafeCell<Option<T>>);
unsafe impl<T> Sync for Slot<T> {}

static SYNTH: Slot<Synth> = Slot(UnsafeCell::new(None));
static FRAME: Slot<[f32; KIN_LEN]> = Slot(UnsafeCell::new(None));
static DRIVE: Slot<Drive> = Slot(UnsafeCell::new(None));

fn synth() -> &'static mut Synth {
    unsafe { (*SYNTH.0.get()).get_or_insert_with(|| Synth::new(48_000.0, 1)) }
}

fn drive() -> &'static mut Drive {
    unsafe { (*DRIVE.0.get()).get_or_insert_with(Drive::new) }
}

/// Where each part of `drive_io` starts, and its length.
const IO_INPUTS: usize = 0;
const IO_CONTACTS: usize = 7;
const IO_FORCES: usize = 27;
const IO_STATE: usize = 39;
const IO_LEN: usize = 65;

/// The page's car (car.rs) and the array it shares with the page. Wheels go front left, front right, rear left, rear
/// right; car.rs gives the axes and signs.
///
/// | Slots | Contents |
/// | --- | --- |
/// | 0–6 | inputs: throttle, brake, steer (−1…1), handbrake, shift (−1, 0, 1), auto (0/1), assists (0/1) |
/// | 7–26 | contacts ×4: hit (0/1), compression, compression_speed, forward_speed, side_speed |
/// | 27–38 | forces ×4: suspension, forward, side |
/// | 39–64 | state: steer angle, rpm, load, gear (−1 R, 0 N, 1–6), wheel spin ×4 (rad/s), speed (m/s), pedal, cut (0/1), clutch (N·m), backward (0/1), slip ratio ×4, service brake torque ×4 (N·m), traction scale (0–1), stability brake torque ×4 (N·m) |
///
/// The state's load is what the engine gets from the throttle and idle control (as `synth_load`). Its pedal is the
/// accelerator as the engine takes it, before the throttle body follows it: the brake pedal while the automatic box
/// reverses. Cut is 1 while the limiter or an upshift cuts the spark, and clutch is the torque through the clutch. The
/// sound follows the engine from these (`synth_follow`). Backward is 1 while the automatic box is reversing, its pedals
/// swapped (the brake drives, the accelerator brakes and, held at a standstill, turns the car round again). The last
/// three groups are the assists as they acted in the step: each wheel's slip ratio, the brake torque each wheel got
/// after ABS, the traction control's drive scale, and the stability assist's corrective torque on each wheel.
struct Drive {
    car: Car,
    io: [f32; IO_LEN],
}

/// A number from the page, with anything that isn't finite taken as 0 so that it can't poison the car.
fn finite(x: f32) -> f32 {
    if x.is_finite() {
        x
    } else {
        0.0
    }
}

impl Drive {
    fn new() -> Self {
        let mut io = [0.0; IO_LEN];
        io[IO_INPUTS + 5] = 1.0;
        // The assists are on by default, as the Settings page has them; the page writes the setting before every step.
        // The test fixtures that measure the raw car set this to 0 explicitly.
        io[IO_INPUTS + 6] = 1.0;
        let mut drive = Self { car: Car::new(), io };
        drive.publish();
        drive
    }

    fn prepare(&mut self, dt: f32) {
        let input = |k: usize| finite(self.io[IO_INPUTS + k]);
        let inputs = Inputs {
            throttle: input(0),
            brake: input(1),
            steer: input(2),
            handbrake: input(3),
            shift: input(4).round().clamp(-1.0, 1.0) as i32,
            auto: input(5) != 0.0,
            assists: input(6) != 0.0,
        };
        self.car.prepare(finite(dt), inputs);
        self.publish();
    }

    fn step(&mut self, dt: f32) {
        let contacts = core::array::from_fn(|wheel| {
            let value = |k: usize| finite(self.io[IO_CONTACTS + 5 * wheel + k]);
            Contact { hit: value(0) != 0.0, compression: value(1), compression_speed: value(2), forward_speed: value(3), side_speed: value(4) }
        });
        let forces = self.car.step(finite(dt), &contacts);
        for (wheel, force) in forces.iter().enumerate() {
            self.io[IO_FORCES + 3 * wheel..][..3].copy_from_slice(&[force.suspension, force.forward, force.side]);
        }
        self.publish();
    }

    fn publish(&mut self) {
        let car = &self.car;
        let spin = car.wheels.map(|wheel| wheel.spin);
        let slip = car.wheels.map(|wheel| wheel.slip);
        let engine = &car.engine;
        let cut = engine.cut || engine.drive.cutting();
        let backward = car.gearbox.backward as u32 as f32;
        let mut state = [0.0; IO_LEN - IO_STATE];
        state[..13].copy_from_slice(&[car.steer, engine.rpm, engine.effective, car.gear() as f32, spin[0], spin[1], spin[2], spin[3], car.speed, engine.pedal(), cut as u32 as f32, engine.drive.clutch, backward]);
        state[13..17].copy_from_slice(&slip);
        state[17..21].copy_from_slice(&car.brake_torque());
        state[21] = car.traction_scale();
        state[22..26].copy_from_slice(&car.stability_torque());
        self.io[IO_STATE..].copy_from_slice(&state);
    }
}

fn cylinder(cyl: u32) -> Option<usize> {
    (1..=CYLINDERS as u32).contains(&cyl).then_some(cyl as usize)
}

/// Sets up the synthesizer for the audio context's sample rate. `seed` varies the engine's small irregularities.
#[no_mangle]
pub extern "C" fn synth_init(sample_rate: f32, seed: u32) {
    unsafe { *SYNTH.0.get() = Some(Synth::new(sample_rate, seed)) }
}

/// Renders up to `synth_max_frames()` frames and returns the left channel; the right follows `synth_max_frames()` later.
#[no_mangle]
pub extern "C" fn synth_render(frames: u32) -> *const f32 {
    let synth = synth();
    synth.render(frames as usize);
    synth.out.as_ptr()
}

#[no_mangle]
pub extern "C" fn synth_max_frames() -> u32 {
    MAX_FRAMES as u32
}

#[no_mangle]
pub extern "C" fn synth_start() {
    synth().start();
}

/// Lets the engine spin down; if it is following the page's, it is handed back first.
#[no_mangle]
pub extern "C" fn synth_stop() {
    synth().stop();
}

/// Stops dead; if it is following the page's engine, it is handed back first.
#[no_mangle]
pub extern "C" fn synth_reset() {
    synth().reset();
}

/// The accelerator, 0 to 1.
#[no_mangle]
pub extern "C" fn synth_set_throttle(pedal: f32) {
    synth().engine.set_pedal(pedal);
}

#[no_mangle]
pub extern "C" fn synth_rpm() -> f32 {
    synth().engine.rpm
}

/// What the engine gets from the throttle and idle control, 0 to 1.
#[no_mangle]
pub extern "C" fn synth_load() -> f32 {
    synth().engine.effective
}

/// Fits or removes the game turbo kit. The real P60B40 is naturally aspirated.
#[no_mangle]
pub extern "C" fn synth_set_turbo(fitted: u32) {
    synth().engine.turbo = fitted != 0;
}

/// Turbo boost, 0 to 1.
#[no_mangle]
pub extern "C" fn synth_boost() -> f32 {
    synth().engine.boost
}

/// 0 off, 1 cranking, 2 running, 3 stopping.
#[no_mangle]
pub extern "C" fn synth_status() -> u32 {
    synth().engine.status as u32
}

/// Changes gear: up (1) or down (0). Returns 1 if the gearbox took the change, 0 if it refused it (past 6th or
/// neutral, mid-change, or into a gear that would over-rev the engine).
#[no_mangle]
pub extern "C" fn synth_shift(up: u32) -> u32 {
    let drive = &mut synth().engine.drive;
    (if up != 0 { drive.shift_up() } else { drive.shift_down() }) as u32
}

/// −1 reverse (only while following the page's car), 0 neutral, 1 to 6 the gears.
#[no_mangle]
pub extern "C" fn synth_gear() -> i32 {
    let drive = &synth().engine.drive;
    if drive.reverse {
        -1
    } else {
        drive.gear as i32
    }
}

/// While driving, the sound follows the page's engine instead of its own: every frame the page sends its rpm, load,
/// gear (−1 reverse, 0 neutral, 1 to 6), pedal, spark cut (0/1) and clutch torque (N·m), from the car's state in
/// `drive_io`. The drivetrain here stands still, as the page's is the one that turns. After a quarter of a second
/// without a frame the engine drops back to idle on its own, until frames resume. See `Synth::follow`.
#[no_mangle]
pub extern "C" fn synth_follow(rpm: f32, load: f32, gear: i32, pedal: f32, cut: u32, clutch: f32) {
    synth().follow(PageEngine { rpm: finite(rpm), load: finite(load), gear, pedal: finite(pedal), cut: cut != 0, clutch: finite(clutch) });
}

/// Hands the engine back to its own dynamics after `synth_follow`: running in neutral from the page's last revs.
#[no_mangle]
pub extern "C" fn synth_unfollow() {
    synth().unfollow();
}

/// The rear wheels' speed on the rollers, rad/s.
#[no_mangle]
pub extern "C" fn synth_wheel() -> f32 {
    synth().engine.drive.wheel
}

/// Torque through the clutch, N·m: positive drives the wheels, negative is engine braking.
#[no_mangle]
pub extern "C" fn synth_clutch() -> f32 {
    synth().engine.drive.clutch
}

/// Torque the engine and gearbox put into their mounts, N·m: positive as the engine drives, larger in lower gears.
#[no_mangle]
pub extern "C" fn synth_mount() -> f32 {
    synth().engine.drive.mount
}

/// The gearbox's tooth counts, by index: the constant-mesh pair (input, layshaft), then each gear's layshaft and
/// output teeth from 1st to 6th, then the final drive's pinion and crown wheel.
#[no_mangle]
pub extern "C" fn p60_gearbox(id: u32) -> u32 {
    let (cm, fd) = (drivetrain::CONSTANT_MESH, drivetrain::FINAL_DRIVE);
    let mut teeth = [0u32; 16];
    teeth[0] = cm.0;
    teeth[1] = cm.1;
    for (k, (lay, out)) in drivetrain::GEAR_TEETH.iter().enumerate() {
        teeth[2 + 2 * k] = *lay;
        teeth[3 + 2 * k] = *out;
    }
    teeth[14] = fd.0;
    teeth[15] = fd.1;
    teeth.get(id as usize).copied().unwrap_or(0)
}

/// Fills the kinematics frame for a crank angle (degrees), engine load (0 to 1) and speed (rpm), and returns it; see
/// `timing::kinematics` for the layout.
#[no_mangle]
pub extern "C" fn kin_update(crank: f32, load: f32, rpm: f32) -> *const f32 {
    let frame = unsafe { (*FRAME.0.get()).get_or_insert([0.0; KIN_LEN]) };
    timing::kinematics(crank, load, rpm, frame);
    frame.as_ptr()
}

#[no_mangle]
pub extern "C" fn kin_len() -> u32 {
    KIN_LEN as u32
}

#[no_mangle]
pub extern "C" fn p60_fire_angle(cyl: u32) -> f32 {
    cylinder(cyl).map_or(f32::NAN, timing::fire_angle)
}

#[no_mangle]
pub extern "C" fn p60_valve_centre(cyl: u32, exhaust: u32) -> f32 {
    cylinder(cyl).map_or(f32::NAN, |c| timing::valve_centre(c, exhaust != 0))
}

#[no_mangle]
pub extern "C" fn p60_bank_angle(cyl: u32) -> f32 {
    cylinder(cyl).map_or(f32::NAN, timing::bank_angle)
}

#[no_mangle]
pub extern "C" fn p60_pin_phase(cyl: u32) -> f32 {
    cylinder(cyl).map_or(f32::NAN, timing::pin_phase)
}

/// Starts the page's car afresh: standing in neutral with the engine idling, the automatic box on.
#[no_mangle]
pub extern "C" fn drive_init() {
    unsafe { *DRIVE.0.get() = Some(Drive::new()) }
}

/// Hands the page's car the engine as the garage leaves it on Drive out: running at `rpm` (what the sound's own
/// engine last reported, kept between idle and the limiter), in neutral, standing. Call it after `drive_init`.
#[no_mangle]
pub extern "C" fn drive_start(rpm: f32) {
    let drive = drive();
    drive.car.start_at(finite(rpm));
    drive.publish();
}

/// The array the page shares with its car; see `Drive` for the layout.
#[no_mangle]
pub extern "C" fn drive_io() -> *mut f32 {
    drive().io.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn drive_io_len() -> u32 {
    IO_LEN as u32
}

/// Takes the inputs before a physics step of `dt` seconds: steering, gears and pedals. The page can then read the
/// steering angle to aim the front wheels' rays.
#[no_mangle]
pub extern "C" fn drive_prepare(dt: f32) {
    drive().prepare(dt);
}

/// Runs a physics step of `dt` seconds on the contacts, and writes the wheels' forces and the car's state.
#[no_mangle]
pub extern "C" fn drive_step(dt: f32) {
    drive().step(dt);
}

/// Named constants, by index: crank radius, rod length, compression height, valve lift, valve duration, cam base
/// radius (metres and crank degrees), idle and limiter rpm, the rear tyres' rolling radius (m), the seconds a gear
/// change takes, the share of the clutch's torque that reaches the wheels, the suspension's rest length (m), the
/// car's mass (kg), and the speed (m/s) below which, and the pedal (0 to 1) over which, the automatic box turns the car
/// round.
#[no_mangle]
pub extern "C" fn p60_constant(id: u32) -> f32 {
    match id {
        0 => timing::CRANK_RADIUS,
        1 => timing::ROD_LENGTH,
        2 => timing::COMPRESSION_HEIGHT,
        3 => timing::VALVE_LIFT,
        4 => timing::VALVE_DURATION,
        5 => timing::CAM_BASE_RADIUS,
        6 => IDLE_RPM,
        7 => LIMIT_RPM,
        8 => drivetrain::TYRE_RADIUS,
        9 => drivetrain::SHIFT_SECONDS,
        10 => drivetrain::EFFICIENCY,
        11 => car::SUSPENSION_REST,
        12 => drivetrain::MASS,
        13 => car::STOPPED_SPEED,
        14 => car::TURN_PEDAL,
        15 => car::FRONT_BRAKE,
        16 => car::REAR_BRAKE,
        17 => car::STABILITY_BRAKE,
        _ => f32::NAN,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(k: usize) -> f32 {
        unsafe { *drive_io().add(IO_STATE + k) }
    }

    // One test: they share the instance's car.
    #[test]
    fn drive_start_hands_over_the_revs_and_the_state_says_when_the_box_turns_round() {
        drive_init();
        drive_start(4321.0);
        assert_eq!((state(1), state(3)), (4321.0, 0.0), "rpm, and neutral");
        drive_start(f32::NAN);
        assert_eq!(state(1), IDLE_RPM);

        drive_init();
        assert_eq!(state(12), 0.0, "going forward");
        let io = unsafe { core::slice::from_raw_parts_mut(drive_io(), IO_LEN) };
        io[IO_INPUTS + 1] = 1.0;
        for _ in 0..72 {
            drive_prepare(1.0 / 120.0);
            drive_step(1.0 / 120.0);
        }
        assert_eq!((state(12), state(3)), (1.0, -1.0), "held on the brake at a standstill, it turns round into reverse");
        assert_eq!((p60_constant(13), p60_constant(14)), (0.5, 0.5), "stopped below 0.5 m/s, on a pedal over half way");
    }
}
