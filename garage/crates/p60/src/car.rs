//! The M3 GTR on the road, for the page's drive world: four wheels that each spin and slip, tyres that turn slip into
//! force inside a friction circle, coil-over suspension, the viscous limited-slip differential BMW's 2001 release
//! names, and an automatic way of working the sequential gearbox. The page ray-casts each wheel through Rapier at
//! 120 Hz and hands the contacts here; `Car::step` runs the engine, clutch, gearbox, differential and wheels in 1 ms
//! sub-steps and returns each wheel's forces for the page to apply to the body. The suspension, tyre, brake, steering
//! and differential numbers are illustrative, meant to be fun and catchable rather than taken from a source.
//!
//! Conventions, in the chassis' frame: y up, z forward, and x completing a right-handed frame (the car's left).
//! - A wheel's forward axis is the chassis' +z turned by the wheel's steering angle about the chassis' +y; its side
//!   axis is the chassis' +x turned the same way. Only the front wheels steer, and a positive angle turns them
//!   toward +x.
//! - `Contact::forward_speed` and `side_speed` are the wheel's velocity over the ground at its contact, along those
//!   axes: a car rolling forward at v has forward_speed +v (the ground's velocity relative to the wheel is their
//!   negative). The page fills them from the body's motion at the wheel even when `hit` is false.
//! - `Force::forward` and `side` push the chassis along those axes, at the contact; `Force::suspension` pushes it away
//!   from the ground along the contact normal.
//! - `Contact::compression` is how far the suspension is shortened from its rest length (m, never negative), and
//!   `compression_speed` how fast it shortens (m/s, positive while compressing).
//! - Wheels go front left, front right, rear left, rear right. Spins are rad/s, positive rolling forward.

use crate::drivetrain::{overall_ratio, Axle, Drivetrain, AXLE_INERTIA, EFFICIENCY, GEARS, MASS, TYRE_RADIUS};
use crate::engine::{Engine, Status, IDLE_RPM, LIMIT_RPM};
use core::f32::consts::PI;

pub const FL: usize = 0;
pub const FR: usize = 1;
pub const RL: usize = 2;
pub const RR: usize = 3;

/// Each wheel's suspension: rest length (m), spring rate (N/m), and damping in bump and rebound (N·s/m). S1 softened the
/// springs from 60 kN/m and the damping from 4/6 kN·s/m: at 60 kN/m a wheel sank 46 mm under the car's own weight and the
/// body barely moved, which is what read as "rigid". 42 kN/m leaves 65 mm of sag (a fifth of the rest length) and, with the
/// damping at a ratio of 0.44/0.57 (from 0.49/0.73), lets the body roll and pitch while still settling in one swing. Each
/// wheel's force is bounded to `MAX_LOAD` so a wall hit can never make the damper throw the car.
pub const SUSPENSION_REST: f32 = 0.30;
pub const SPRING: f32 = 42_000.0;
const BUMP: f32 = 3_200.0;
const REBOUND: f32 = 4_200.0;
/// How far a spring may compress (m), and the most force one wheel may ever make (N): a bump stop, at 6× the weight one
/// wheel carries at rest (1.85 m/s² over the wheels). Without it a kerb or a wall handing the damper a metre a second of
/// compression made 10–20 kN of wheel force in one step, and that is what used to throw the car.
const TRAVEL: f32 = 0.22;
const MAX_LOAD: f32 = 6.0 * MASS * 9.81 / 4.0;
/// The anti-roll bars (N/m of compression difference across an axle): the front carries more of the roll, as a rear-drive
/// coupé's does, and both exist so the springs could be softened without the body lying over in a corner. At 1 g and a
/// 0.08 m difference across an axle the front bar moves 1.6 kN from the inner wheel to the outer one, about half the
/// weight on one wheel — enough to feel the body take a set, not enough to make it stiff again.
const ANTI_ROLL_FRONT: f32 = 6_000.0;
const ANTI_ROLL_REAR: f32 = 4_000.0;

/// The tyres: friction, and the slip ratio and slip angle (rad) at which grip peaks.
pub const MU: f32 = 1.4;
const PEAK_SLIP_RATIO: f32 = 0.1;
const PEAK_SLIP_ANGLE: f32 = 0.12;
/// Below this speed (m/s) slip blends into rolling without slipping.
pub const BLEND_SPEED: f32 = 3.0;
/// Rolling resistance as a share of each tyre's load: the rolling road's 165 N over the car's weight.
const ROLLING_RESISTANCE: f32 = 0.015;

/// A front wheel's inertia (kg·m²). Each rear wheel turns half of the axle's, which includes the driveline.
const FRONT_INERTIA: f32 = 1.0;
const REAR_INERTIA: f32 = AXLE_INERTIA / 2.0;

/// Each wheel's brake torque at full pedal (N·m): enough to lock it without the assists. The handbrake works the rears.
pub const FRONT_BRAKE: f32 = 3_000.0;
pub const REAR_BRAKE: f32 = 2_000.0;
/// S1b: the handbrake is a slip-held brake, not a locked one. It holds the rear wheels near `HANDBRAKE_SLIP` (a slip
/// ratio past the tyres' 0.1 peak, −0.18) with a torque solved against each wheel's own inertia, so the rears step out
/// and keep enough side grip to steer with, and they roll again the moment the lever is released.
const HANDBRAKE_SLIP: f32 = -0.18;
/// The slip band under `HANDBRAKE_SLIP` over which the lever's torque is let go, and the most torque it can ask for
/// (N·m, near the 2 000 the rear service brake puts in): a handbrake that eases off as the tyre reaches its target,
/// rather than a fixed torque that locks the wheel and takes the slide away from the driver.
const HANDBRAKE_BAND: f32 = 0.25;
const HANDBRAKE: f32 = 1_800.0;
/// The torque the lever's slip hold is solved against (N·m). The brake above is a brake; this is the hold's authority to
/// keep the wheel at `HANDBRAKE_SLIP` against what the tyre and the engine's drag put back into it each step — at 1 800
/// the hold only just beat them at 75 km/h and the outer rear sat at −0.5 of slip instead of −0.18.
const HANDBRAKE_HOLD: f32 = 6_000.0;
/// The lever itself ramps in over `HANDBRAKE_SECONDS`, because a key is a switch and a hand is not.
const HANDBRAKE_SECONDS: f32 = 0.2;

/// The assists (all only with `Inputs::assists` on). Everything they move ramps over at least `0.1 s`, so a step
/// never changes one by more than a twelfth of its range; the blend lets switching the setting mid-corner fade out.
const ASSIST_BLEND: f32 = 0.25;
/// ABS: the least speed (m/s) it works at, and how long its brake torque takes to reach the friction circle's limit.
/// It caps each wheel's service brake at the longitudinal force the tyre's lateral grip leaves (`MU · load` less what
/// cornering is using), and lets go as the slip passes `ABS_SLIP`; the handbrake is not in this path.
const ABS_SECONDS: f32 = 0.25;
/// ABS lets go much faster than it takes hold: a wheel already sliding has to roll again within a step or two, while
/// applying the brake gently is what keeps it from locking in the first place.
const ABS_RELEASE_SECONDS: f32 = 0.1;
/// The slip ratio (negative: the tread slower than the road) ABS holds a braked wheel at, and the band below it over
/// which its brake is let go. Both are past the tyre's peak (0.1), where its force is still near the limit.
const ABS_SLIP: f32 = -0.12;
const ABS_BAND: f32 = 0.08;
const ABS_SPEED: f32 = 1.5;
/// Traction control: the rear slip ratios between which the drive torque is cut from full to nothing, and the least
/// speed (m/s) it works at.
const TRACTION_LOW: f32 = 0.12;
const TRACTION_HIGH: f32 = 0.18;
const TRACTION_SECONDS: f32 = 0.12;
const TRACTION_SPEED: f32 = 2.0;
/// The most the applied drive scale may move per second: a twelfth of its range in one 1/120 s step, so switching the
/// assists off mid-cut can't jerk the axle even though its parts move on different clocks.
const TRACTION_RAMP: f32 = 10.0;
/// The stability assist: the most corrective brake torque one front wheel gets (N·m), how far the rear axle's slip
/// angle must pass the front's (rad) before it calls it oversteer, and how long its torque cut and brake take to move.
pub const STABILITY_BRAKE: f32 = 1_200.0;
const OVERSTEER_MARGIN: f32 = 0.03;
const OVERSTEER_BAND: f32 = 0.15;
const STABILITY_SECONDS: f32 = 0.1;
/// The automatic box holds its gear while the steering asks more than this share of the lock.
const CORNER_STEER: f32 = 0.3;

/// The viscous differential's locking torque, N·m per rad/s between the rear wheels.
const LSD: f32 = 40.0;

/// Full steering lock at rest and at 200 km/h (rad), and how quickly the wheels follow the input (s).
const LOCK: f32 = 0.6;
const FAST_LOCK: f32 = 0.12;
const LOCK_FALL: f32 = (LOCK / FAST_LOCK - 1.0) / (200.0 / 3.6);
/// How quickly the wheels follow the input without the assists (s). With them on they follow at once: the page ramps
/// the keyboard's input itself (ramps.ts), and this lag on top of that only made the car answer late.
const STEER_SECONDS: f32 = 0.1;
/// With the assists on, the lock asks the tyres for about a g of sideways acceleration at every speed: the bicycle
/// model's `atan(L·a/v²)`, with `L` the wheelbase (m) and `a` 9.81 m/s². `ASSIST_SLIP` adds the slip angle the tyres
/// run at in a corner, near the peak of their curve, and the lock never goes past the mechanical `LOCK`.
const ASSIST_AIM: f32 = 2.646;
const ASSIST_SLIP: f32 = 0.014;
/// S1c: how much of the cornering aim the assists leave the driver while the handbrake lever is on. The aim above is the
/// lock a cornering car needs to hold about a g, and at 75 km/h it is 4.2°: a pull with that much lock turned the car 16°
/// in a second, where a handbrake turn should turn it 30–40°. Twice the aim rotates it 25–30° and keeps the sideslip at
/// 9°, short of the raw car's lock (13.8° here, which slid it 24° sideways). A lever is the driver asking for a slide, so
/// the assist backs off; it does not go away (the 0.25 steer the brief uses stays a quarter of a turn).
const HANDBRAKE_LOCK: f32 = 2.0;
/// S1c: the slip angle past which the front tyres are sliding rather than gripping. When the driver is steering the way
/// that straightens that slide, the assists give back the raw car's speed-scheduled lock: half of the assisted aim at
/// 75 km/h is 2°, which cannot move a front tyre that is already 15° into its curve, so the countersteer had no authority
/// at all. It applies to nothing else — a corner's wheel is turned into the corner, not against the tyres.
const STRAIGHTEN: f32 = 1.0;

/// Sub-steps last at most this long (s); a step longer than `MAX_STEP` is cut short.
const SUBSTEP: f32 = 0.001;
const MAX_STEP: f32 = 0.05;

/// The automatic box changes up at between `CRUISE_UP_RPM` (the throttle barely open) and `UP_RPM` (fully open), but
/// not with the throttle shut or the brake on; it changes down below `DOWN_RPM`, and rests in neutral below `REST_RPM`
/// in 1st with the throttle shut.
const CRUISE_UP_RPM: f32 = 5_000.0;
const UP_RPM: f32 = 8_000.0;
const DOWN_RPM: f32 = 3_500.0;
const REST_RPM: f32 = 2_000.0;
/// At this much throttle it kicks down, a gear at a time, while the next gear down would stay under `KICKDOWN_RPM`.
const KICKDOWN: f32 = 0.9;
const KICKDOWN_RPM: f32 = 7_000.0;
/// While the rear treads run this far below the road speed (a slip ratio), above `SLIDE_SPEED` (m/s), the rears are
/// sliding: it waits for them to roll again before changing down or engaging a gear.
const SLIDE: f32 = 0.15;
const SLIDE_SPEED: f32 = 5.0;
/// Pulling away, it lets the revs rise toward this at full throttle before it engages 1st (less with less throttle),
/// or engages after `LAUNCH_SECONDS` regardless.
const LAUNCH_RPM: f32 = 3_500.0;
const LAUNCH_SECONDS: f32 = 0.3;
/// The brake held more than `TURN_PEDAL` of the way for this long (s) at a standstill, below `STOPPED_SPEED` (m/s),
/// turns the car round.
const TURN_SECONDS: f32 = 0.5;
pub const STOPPED_SPEED: f32 = 0.5;
pub const TURN_PEDAL: f32 = 0.5;
/// A pedal pressed less than this counts as released.
const PEDAL: f32 = 0.05;

/// What the driver does.
#[derive(Clone, Copy, Default, Debug)]
pub struct Inputs {
    /// The accelerator and brake pedals, 0 to 1.
    pub throttle: f32,
    pub brake: f32,
    /// −1 to 1, positive turning the front wheels toward the chassis' +x.
    pub steer: f32,
    /// 0 to 1.
    pub handbrake: f32,
    /// The gear lever, used without the automatic box: 1 up, −1 down, 0 at rest. Each move away from rest is one
    /// change.
    pub shift: i32,
    /// The automatic box chooses the gears.
    pub auto: bool,
    /// The driving assists are on: the steering lock follows the tyres' grip (see `steering_lock`). Off is the raw car.
    pub assists: bool,
}

/// What a wheel's ray found: see the module's conventions.
#[derive(Clone, Copy, Default, Debug)]
pub struct Contact {
    pub hit: bool,
    pub compression: f32,
    pub compression_speed: f32,
    pub forward_speed: f32,
    pub side_speed: f32,
}

/// A wheel's push on the body (N): see the module's conventions.
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Force {
    pub suspension: f32,
    pub forward: f32,
    pub side: f32,
}

#[derive(Clone, Copy, Default, Debug)]
pub struct Wheel {
    /// rad/s, positive rolling forward.
    pub spin: f32,
    /// The torque the differential sends it (N·m); none at the front.
    pub drive: f32,
    /// Its tyre's slip ratio in the last sub-step.
    pub slip: f32,
}

/// A tyre's slip ratio and slip angle (rad), from its contact's speed over the ground along the wheel's forward and
/// side axes and its tread's speed (spin × radius), all m/s. Both divide by the forward speed, but never by less than
/// `BLEND_SPEED`: below it they become slip speeds, which the tyre drives back toward rolling without slipping,
/// rather than blowing up toward a standstill.
pub fn slips(forward: f32, side: f32, tread: f32) -> (f32, f32) {
    let speed = forward.abs().max(BLEND_SPEED);
    ((tread - forward) / speed, (side / speed).atan())
}

/// How much of μ × load a tyre still has once its slip is past the peak, and how far past the peak (in multiples of it)
/// that fall takes: from 1 at the peak to `FALL_OFF` by `FALL_OFF_SPAN`, flat after. S1's change: a tyre used to be
/// clipped flat at μ × load, so a locked rear wheel (slip ≈ −1, ten times the peak) kept exactly the grip of a rolling
/// one and only the geometry of the slide decided what happened — a cliff. A tyre that loses a little grip past the peak
/// slides progressively, and a handbrake can be steered with.
const FALL_OFF: f32 = 0.93;
const FALL_OFF_SPAN: f32 = 2.0;

/// The share of μ × load a tyre holds at `s` times the peak slip: `s` itself up to the peak, then eased down to
/// `FALL_OFF` by `FALL_OFF_SPAN` times the peak and flat after. Eased (a smoothstep), so the peak keeps a zero slope and
/// the curve has no corner in it to make a wheel snap.
fn grip_share(s: f32) -> f32 {
    if s <= 1.0 {
        return s;
    }
    let t = ((s - 1.0) / FALL_OFF_SPAN).min(1.0);
    1.0 - (1.0 - FALL_OFF) * t * t * (3.0 - 2.0 * t)
}

/// `grip_share`'s slope with respect to `s`.
fn grip_slope(s: f32) -> f32 {
    if s <= 1.0 {
        return 1.0;
    }
    let t = (s - 1.0) / FALL_OFF_SPAN;
    if t >= 1.0 {
        0.0
    } else {
        -(1.0 - FALL_OFF) * (6.0 * t * (1.0 - t)) / FALL_OFF_SPAN
    }
}

/// A tyre's force (N) along the wheel's forward and side axes at a slip ratio, a slip angle (rad) and a load (N). Each
/// grows linearly with its slip up to a peak, falls gently past it (see `grip_share`), and the two together stay inside
/// μ × load. A positive slip ratio (the tread outrunning the ground) drives forward; the side force pushes back against
/// the slip angle.
pub fn tyre_force(slip_ratio: f32, slip_angle: f32, load: f32) -> (f32, f32) {
    if load <= 0.0 {
        return (0.0, 0.0);
    }
    let (x, y) = (slip_ratio / PEAK_SLIP_RATIO, slip_angle / PEAK_SLIP_ANGLE);
    let s = x.hypot(y);
    let grip = MU * load * grip_share(s) / s.max(1e-6);
    (grip * x, -grip * y)
}

/// How fast `tyre_force`'s forward force grows with the slip ratio (N per unit of slip ratio). It is the exact derivative
/// of the curve above, which the sub-step needs to step a light wheel against a stiff tyre implicitly: past the peak the
/// force still grows a little with the slip — less, the further past it — instead of standing still.
fn traction_slope(slip_ratio: f32, slip_angle: f32, load: f32) -> f32 {
    if load <= 0.0 {
        return 0.0;
    }
    let (x, y) = (slip_ratio / PEAK_SLIP_RATIO, slip_angle / PEAK_SLIP_ANGLE);
    let s = x.hypot(y).max(1e-6);
    let linear = MU * load / PEAK_SLIP_RATIO;
    // d(force_x)/d(x) = share(s)·y²/s³ + (x²/s²)·share'(s), from the quotient rule on share(s)·x/s.
    let share = grip_share(s);
    linear * (share * y * y / (s * s * s) + (x * x / (s * s)) * grip_slope(s))
}

/// How fast a tyre's torque on its wheel grows with the wheel's spin (N·m per rad/s) at a slip ratio, a slip angle, a load
/// and the wheel's forward speed: the term the sub-step adds, times its length, to the wheel's inertia to step the spin
/// implicitly against a stiff tyre. Only the slope's positive part counts: past the peak the force falls with slip, and a
/// negative term would shrink the inertia toward nothing (below it at the bump stop's load and a slow wheel), which makes
/// the spin run away. The falling force itself is still applied, explicitly, through `tyre_force`.
fn spin_stiffness(slip_ratio: f32, slip_angle: f32, load: f32, forward_speed: f32) -> f32 {
    let speed = forward_speed.abs().max(BLEND_SPEED);
    traction_slope(slip_ratio, slip_angle, load).max(0.0) * TYRE_RADIUS * TYRE_RADIUS / speed
}

/// The suspension's push on the body (N): its spring, and its damper in bump or rebound, with the spring bottomed out at
/// `TRAVEL` and the whole force held to `MAX_LOAD`. It never pulls.
fn suspension(contact: &Contact) -> f32 {
    if !contact.hit {
        return 0.0;
    }
    let compression = contact.compression.clamp(0.0, TRAVEL);
    let damping = if contact.compression_speed > 0.0 { BUMP } else { REBOUND };
    (SPRING * compression + damping * contact.compression_speed).clamp(0.0, MAX_LOAD)
}


/// The four wheels' suspension forces (N) with the anti-roll bars' share moved across each axle: the more compressed
/// wheel of a pair takes more, the other less, never below nothing. The bars are what let the springs be softened without
/// the body leaning over in a corner, and they load the axle a corner is working, which is where a real bar's load goes.
fn axle_loads(contacts: &[Contact; 4]) -> [f32; 4] {
    let mut loads = contacts.map(|contact| suspension(&contact));
    for (a, b, bar) in [(FL, FR, ANTI_ROLL_FRONT), (RL, RR, ANTI_ROLL_REAR)] {
        let difference = bar * (contacts[a].compression.min(TRAVEL) - contacts[b].compression.min(TRAVEL));
        loads[a] = (loads[a] + difference).clamp(0.0, MAX_LOAD);
        loads[b] = (loads[b] - difference).clamp(0.0, MAX_LOAD);
    }
    loads
}

/// The most the front wheels turn (rad) at a road speed (m/s). With the assists off it is the car as it always was:
/// 0.6 rad at rest, falling to 0.12 rad by 200 km/h, which asks the tyres for far more slip angle than they have grip
/// for. With them on it is the lock the tyres can use: `min(LOCK, atan(ASSIST_AIM·9.81/v²) + ASSIST_SLIP)`, with the
/// speed floored at 1 m/s, which keeps the car near the peak of its tyre curve at every speed instead of sliding past
/// it.
pub fn steering_lock(speed: f32, assists: bool) -> f32 {
    let v = speed.abs();
    if assists {
        LOCK.min((ASSIST_AIM * 9.81 / v.max(1.0).powi(2)).atan() + ASSIST_SLIP)
    } else {
        LOCK / (1.0 + LOCK_FALL * v)
    }
}

/// A spin after friction that can change it by at most `most` this step: it slows the wheel, and holds it still once
/// it can.
fn brake(spin: f32, most: f32) -> f32 {
    if spin > most {
        spin - most
    } else if spin < -most {
        spin + most
    } else {
        0.0
    }
}

/// The engine speed (rpm) that the road speed (m/s) asks for in a gear, whatever the wheels are doing.
fn road_revs(speed: f32, gear: usize) -> f32 {
    speed / TYRE_RADIUS * overall_ratio(gear) * 30.0 / PI
}

/// The engine speed the automatic box lets the revs reach before it pulls away: more with more throttle.
fn launch_rpm(go: f32) -> f32 {
    IDLE_RPM + (LAUNCH_RPM - IDLE_RPM) * go * go
}

/// Works the sequential gearbox and its clutch as a driver would: changes up near the limiter at full throttle and
/// earlier when cruising, down as the revs fall or when the throttle is floored, rests in neutral instead of creeping,
/// pulls away with the revs up, and turns the car round when the brake is held at a standstill. It judges a gear by
/// both the road speed and the rear wheels' speed, so a lock-up or wheelspin can't lead it into one that over-revs.
#[derive(Default)]
pub struct AutoBox {
    /// Reversing: the brake pedal drives and the accelerator brakes, until the car is turned round again.
    pub backward: bool,
    /// Seconds the brake has been held at a standstill.
    hold: f32,
    /// Seconds the car has waited in neutral to pull away.
    launch: f32,
}

impl AutoBox {
    /// The pedals as the car takes them, (drive, brake): swapped while reversing.
    pub fn pedals(&self, throttle: f32, brake: f32) -> (f32, f32) {
        if self.backward {
            (brake, throttle)
        } else {
            (throttle, brake)
        }
    }

    /// Chooses the gear for the pedals as `pedals` gives them (`go` drives, `stop` brakes), at the engine's speed and
    /// the car's (m/s, forward positive). `cornering` holds the gear: with the assists on, the box doesn't change up
    /// while the steering asks much of the lock. It still changes down, so a kickdown works in a corner.
    pub fn choose(&mut self, drive: &mut Drivetrain, rpm: f32, speed: f32, go: f32, stop: f32, dt: f32, cornering: bool) {
        if drive.reverse {
            self.backward = true;
        } else if drive.gear > 0 {
            self.backward = false;
        }
        let pressed = go > PEDAL;
        let stopped = speed.abs() < STOPPED_SPEED;
        self.hold = if stopped && stop > TURN_PEDAL && !pressed { self.hold + dt } else { 0.0 };
        if self.hold >= TURN_SECONDS && drive.set_reverse(!self.backward) {
            self.backward = !self.backward;
            self.hold = 0.0;
            return;
        }
        self.launch = if pressed && drive.gear == 0 { self.launch + dt } else { 0.0 };
        if self.backward {
            if pressed && !drive.reverse {
                drive.set_reverse(true);
            } else if !pressed && drive.reverse && rpm < REST_RPM {
                drive.set_reverse(false);
            }
            return;
        }
        let up = CRUISE_UP_RPM + (UP_RPM - CRUISE_UP_RPM) * go;
        // What a gear would ask of the engine: the more of the road speed's and the rear wheels' demands.
        let revs = |drive: &Drivetrain, gear: usize| drive.road_rpm(gear).max(road_revs(speed, gear));
        let sliding = speed > SLIDE_SPEED && drive.wheel * TYRE_RADIUS < (1.0 - SLIDE) * speed;
        match drive.gear {
            0 if pressed && speed > STOPPED_SPEED => {
                // Already rolling: the lowest gear that keeps below the change-up point, once the rears roll.
                if !sliding {
                    let gear = (1..=GEARS).find(|&gear| revs(drive, gear) < up).unwrap_or(GEARS);
                    drive.change(gear, true);
                }
            }
            0 if pressed => {
                // Pulling away: the revs rise first, so a hard launch spins the tyres.
                if rpm >= launch_rpm(go) || self.launch >= LAUNCH_SECONDS {
                    drive.shift_up();
                }
            }
            0 => {}
            gear => {
                // Judged by what the gears ask, not the engine's own speed, which flares while the clutch is open.
                let now = revs(drive, gear);
                let lower = if gear > 1 { revs(drive, gear - 1) } else { f32::INFINITY };
                let falling = now < DOWN_RPM && lower < up;
                let kicking = go >= KICKDOWN && lower < KICKDOWN_RPM;
                if gear == 1 && !pressed && now < REST_RPM {
                    drive.shift_down();
                } else if pressed && stop < PEDAL && now > up && gear < GEARS && !cornering {
                    drive.shift_up();
                } else if !sliding && (falling || kicking) {
                    drive.shift_down();
                }
            }
        }
    }
}

pub struct Car {
    /// The P60, whose drivetrain (`engine.drive`) turns the rear axle through the differential.
    pub engine: Engine,
    pub wheels: [Wheel; 4],
    /// The front wheels' steering angle (rad), positive toward the chassis' +x.
    pub steer: f32,
    /// The front tyres' mean slip angle (rad) in the last sub-step: how far the car is sliding under them.
    slide: f32,
    /// The automatic box is choosing the gears.
    pub auto: bool,
    pub gearbox: AutoBox,
    /// The car's speed over the ground at the rear wheels (m/s, forward positive), as of the last step.
    pub speed: f32,
    brake: f32,
    /// The lever as the driver holds it (0 to 1) and as it is ramped in (see `HANDBRAKE_SECONDS`).
    handbrake: f32,
    lever_input: f32,
    lever: i32,
    /// The assists are on, and how much they are blended in (0 with them off, 1 with them on; it ramps either way).
    assists: bool,
    blend: f32,
    /// Each wheel's service brake torque after ABS (N·m); with the assists off the raw pedal's is used instead.
    abs: [f32; 4],
    /// The traction control's drive-torque scale, 1 full and 0 cut, and the stability assist's demand (0 to 1).
    traction: f32,
    /// The drive scale actually applied, after the stability cut and the assist blend, rate-limited as a whole.
    traction_applied: f32,
    stability: f32,
    /// The stability assist acts (tests switch it off alone to compare matched runs).
    stability_assist: bool,
    /// The stability assist's corrective brake torque at each wheel (N·m): one outer front at a time.
    stability_brake: [f32; 4],
}

impl Default for Car {
    fn default() -> Self {
        Self::new()
    }
}

impl Car {
    /// Standing in neutral with the engine idling, as the garage hands it over.
    pub fn new() -> Self {
        let mut engine = Engine::new();
        engine.status = Status::Running;
        engine.rpm = IDLE_RPM;
        engine.drive.road = true;
        Self {
            engine,
            wheels: [Wheel::default(); 4],
            steer: 0.0,
            slide: 0.0,
            auto: true,
            gearbox: AutoBox::default(),
            speed: 0.0,
            brake: 0.0,
            handbrake: 0.0,
            lever_input: 0.0,
            lever: 0,
            assists: true,
            blend: 0.0,
            abs: [0.0; 4],
            traction: 1.0,
            traction_applied: 1.0,
            stability: 0.0,
            stability_assist: true,
            stability_brake: [0.0; 4],
        }
    }

    /// The service brake torque each wheel actually got after ABS (N·m), blended with the raw pedal as the setting
    /// moves: what the page reads to show, and the handling tests read to prove the assist ramps rather than yanks.
    pub fn brake_torque(&self) -> [f32; 4] {
        core::array::from_fn(|i| {
            let raw = (if i < RL { FRONT_BRAKE } else { REAR_BRAKE }) * self.brake;
            // ABS only ever takes brake away from the pedal's demand: it can't add torque, and a released pedal (or
            // the automatic box swapping the pedals into reverse) is zero on the very next step.
            (raw + (self.abs[i] - raw) * self.blend).min(raw).max(0.0)
        })
    }

    /// The traction control's drive-torque scale after blending: 1 is full torque, 0 is cut.
    pub fn traction_scale(&self) -> f32 {
        self.traction_applied
    }

    /// The stability assist's corrective brake torque at each wheel (N·m), after blending.
    pub fn stability_torque(&self) -> [f32; 4] {
        self.stability_brake.map(|torque| torque * self.blend)
    }

    /// Takes the engine over from the garage as it drives out: running at `rpm`, kept between idle and the limiter,
    /// in neutral, standing; from there its idle control brings the revs down as the garage's would.
    pub fn start_at(&mut self, rpm: f32) {
        self.engine.rpm = rpm.clamp(IDLE_RPM, LIMIT_RPM);
    }

    /// −1 reverse, 0 neutral, 1 to 6 the gears.
    pub fn gear(&self) -> i32 {
        if self.engine.drive.reverse {
            -1
        } else {
            self.engine.drive.gear as i32
        }
    }

    /// Takes the driver's inputs before a physics step of `dt` seconds: steers (less, the faster the car goes), works
    /// the gearbox, and sets the pedals.
    pub fn prepare(&mut self, dt: f32, inputs: Inputs) {
        let dt = dt.clamp(0.0, MAX_STEP);
        self.assists = inputs.assists;
        let mut lock = steering_lock(self.speed, inputs.assists);
        // The assists give the lock back to a driver who is straightening a slide (see `STRAIGHTEN`), never to one
        // winding it on further into the corner. And a handbrake pull is the driver asking for the slide, so the lever
        // gets the mechanical lock rather than the cornering aim: at 75 km/h the aim is 4°, which turns the car 16° in
        // a second where a handbrake turn should turn it 30-40°.
        if inputs.assists {
            if inputs.handbrake > PEDAL {
                lock = (lock * HANDBRAKE_LOCK).min(LOCK);
            } else if self.slide.abs() > STRAIGHTEN * PEAK_SLIP_ANGLE && inputs.steer * self.slide > 0.0 {
                lock = steering_lock(self.speed, false);
            }
        }
        let aim = lock * inputs.steer.clamp(-1.0, 1.0);
        if inputs.assists {
            self.steer = aim;
        } else {
            self.steer += (aim - self.steer) * (dt / STEER_SECONDS).min(1.0);
        }
        let (throttle, brake) = (inputs.throttle.clamp(0.0, 1.0), inputs.brake.clamp(0.0, 1.0));
        self.auto = inputs.auto;
        let cornering = inputs.assists && inputs.steer.abs() > CORNER_STEER;
        let drive = &mut self.engine.drive;
        if self.auto {
            let (go, stop) = self.gearbox.pedals(throttle, brake);
            self.gearbox.choose(drive, self.engine.rpm, self.speed, go, stop, dt, cornering);
        } else {
            if inputs.shift != self.lever {
                match inputs.shift {
                    1 => drive.shift_up(),
                    -1 => drive.shift_down(),
                    _ => false,
                };
            }
            // So that the automatic box, switched back on, picks up the direction the car was left in.
            self.gearbox.backward = drive.reverse;
        }
        self.lever = inputs.shift;
        let (go, stop) = if self.auto { self.gearbox.pedals(throttle, brake) } else { (throttle, brake) };
        self.engine.set_pedal(go);
        self.brake = stop;
        // The lever ramps both ways over HANDBRAKE_SECONDS: full torque in one step was what snapped the rear out.
        let wanted = inputs.handbrake.clamp(0.0, 1.0);
        self.lever_input = wanted;
        let most = dt / HANDBRAKE_SECONDS;
        self.handbrake += (wanted - self.handbrake).clamp(-most, most);
    }

    /// Runs a physics step of `dt` seconds on the wheels' contacts, in sub-steps of at most 1 ms, and returns each
    /// wheel's push on the body: its suspension's, and its tyre's averaged over the step.
    pub fn step(&mut self, dt: f32, contacts: &[Contact; 4]) -> [Force; 4] {
        let dt = dt.clamp(0.0, MAX_STEP);
        let n = ((dt / SUBSTEP).ceil() as usize).max(1);
        let h = dt / n as f32;
        self.speed = 0.5 * (contacts[RL].forward_speed + contacts[RR].forward_speed);
        let loads = axle_loads(contacts);
        let mut forces = loads.map(|load| Force { suspension: load, forward: 0.0, side: 0.0 });
        for _ in 0..n {
            for (force, (forward, side)) in forces.iter_mut().zip(self.substep(h, contacts, &loads)) {
                force.forward += forward / n as f32;
                force.side += side / n as f32;
            }
        }
        forces
    }

    /// One sub-step: each tyre's force at its wheel's spin, then the wheels' new spins. Returns the tyres' forces.
    fn substep(&mut self, h: f32, contacts: &[Contact; 4], loads: &[f32; 4]) -> [(f32, f32); 4] {
        let mut tyres = [(0.0, 0.0); 4];
        // Each tyre's slip angle at its wheel's spin, before the assists move this sub-step.
        let mut angle = [0.0; 4];
        // How fast each tyre's torque on its wheel grows with the wheel's spin (N·m per rad/s). Adding h × this to the
        // wheel's inertia steps the spin implicitly against the tyre, so a light wheel on a stiff tyre stays stable.
        let mut stiffness = [0.0; 4];
        for i in 0..4 {
            let (contact, load, wheel) = (&contacts[i], loads[i], &mut self.wheels[i]);
            let (r, a) = slips(contact.forward_speed, contact.side_speed, wheel.spin * TYRE_RADIUS);
            angle[i] = a;
            tyres[i] = tyre_force(r, a, load);
            stiffness[i] = spin_stiffness(r, a, load, contact.forward_speed);
            wheel.slip = if load > 0.0 { r } else { 0.0 };
        }
        self.slide = 0.5 * (angle[FL] + angle[FR]);
        self.assist(h, contacts, loads, &angle, &tyres);
        // The torque the brakes and rolling resistance put against each wheel's spin (N·m). The service brake is the
        // raw pedal blended with ABS's own torque; the handbrake is separate, so ABS never touches it, and the
        // stability assist adds its own on the outer front.
        let mut friction = [0.0; 4];
        let brakes = self.brake_torque();
        let stability = self.stability_torque();
        for i in 0..4 {
            // The handbrake's own torque, eased off as the rear tyre reaches the slip the lever holds (below). It is not
            // in the ABS's path, so the assist never takes it away.
            let lever = if i < RL {
                0.0
            } else {
                let held = ((self.wheels[i].slip - (HANDBRAKE_SLIP - HANDBRAKE_BAND)) / HANDBRAKE_BAND).clamp(0.0, 1.0);
                HANDBRAKE * self.handbrake * held
            };
            friction[i] = brakes[i] + stability[i] + lever + ROLLING_RESISTANCE * loads[i] * TYRE_RADIUS;
        }
        for i in [FL, FR] {
            let inertia = FRONT_INERTIA + h * stiffness[i];
            let wheel = &mut self.wheels[i];
            wheel.spin = brake(wheel.spin - h * TYRE_RADIUS * tyres[i].0 / inertia, h * friction[i] / inertia);
        }
        self.rear_axle(h, &tyres, &stiffness, &friction);
        // The handbrake, after the axle has moved: it may only slow a rear wheel, and only as far as the slip target, so
        // the tyre never sits at a lock-up's −1 slip and the rear keeps the side grip that makes the slide steerable.
        // The hold is a torque solved against the wheel's own inertia, as the ABS solves its brake, and capped by what the
        // lever can put in — a rate was what let the tyre win at 80 km/h and reach −0.9 of slip.
        if self.handbrake > 0.0 {
            for i in [RL, RR] {
                let contact = &contacts[i];
                // A braking slip in the direction of travel, never past stopped: the tread is slower than the ground by
                // the target's share, and below the blend speed that share would reverse it (−0.18 × 3 m/s is −0.54 m/s
                // of tread on a standing car), turning the rears backwards and driving the car back. Held at rest, the
                // lever holds the wheel still; rolling backwards, it slows the reverse instead of speeding it.
                let ground = contact.forward_speed;
                let tread = ground.signum() * (ground.abs() + HANDBRAKE_SLIP * ground.abs().max(BLEND_SPEED)).max(0.0);
                let target = tread / TYRE_RADIUS;
                // As a torque against the wheel's own inertia (as the ABS solves its brake): `HANDBRAKE / REAR_INERTIA`
                // is how fast the lever alone can lift a wheel it has pulled past the target, so the bound follows from
                // the lever's torque instead of standing on its own, and the tyre's stiffness — what the lever has to
                // fight, not inertia it has to move — no longer makes the lever a suggestion at speed.
                let most = HANDBRAKE_HOLD / REAR_INERTIA * self.handbrake * h;
                let wheel = &mut self.wheels[i];
                wheel.spin += (target - wheel.spin).clamp(-most, most);
            }
            // The lever brakes the axle, and the axle is what the drivetrain turns and the engine drags: leaving
            // `drive.wheel` where the engine left it let engine braking undo the hold every sub-step, which is how the
            // rear sat at −0.5 of slip while the lever was asking for −0.18.
            self.engine.drive.wheel = 0.5 * (self.wheels[RL].spin + self.wheels[RR].spin);
        }
        tyres
    }

    /// Moves the assists on this sub-step: their blend in or out, ABS's brake torque at each wheel, the traction
    /// control's drive scale, and the stability assist's demand and corrective brake torque. Every target moves at most
    /// a fixed share of its range per second, so a 1/120 s step can't change one by more than a twelfth of its range.
    fn assist(&mut self, h: f32, contacts: &[Contact; 4], loads: &[f32; 4], angle: &[f32; 4], tyres: &[(f32, f32); 4]) {
        let toward = |current: f32, target: f32, most: f32| current + (target - current).clamp(-most, most);
        let blending = if self.assists { 1.0 } else { 0.0 };
        self.blend = toward(self.blend, blending, h / ASSIST_BLEND).clamp(0.0, 1.0);

        // ABS: each wheel's brake is let go when its slip passes the target and reapplied as it rolls again. The
        // torque it may put in is what the friction circle leaves for braking once the tyre's lateral force is paid
        // for, so a wheel that is also cornering hard releases earlier and recovers instead of staying locked.
        for i in 0..4 {
            let front = i < RL;
            let raw = (if front { FRONT_BRAKE } else { REAR_BRAKE }) * self.brake;
            let moving = contacts[i].hit && contacts[i].forward_speed.abs() > ABS_SPEED && loads[i] > 0.0;
            let target = if self.assists && self.brake > PEDAL && moving {
                let lateral = tyres[i].1.abs();
                let capacity = ((MU * loads[i]).powi(2) - lateral * lateral).max(0.0).sqrt() * TYRE_RADIUS;
                // Full capacity while the wheel is at or above the target slip, nothing once it is ABS_BAND past it.
                let feedback = ((self.wheels[i].slip - (ABS_SLIP - ABS_BAND)) / ABS_BAND).clamp(0.0, 1.0);
                (capacity * feedback).min(raw)
            } else {
                raw
            };
            let range = if front { FRONT_BRAKE } else { REAR_BRAKE };
            if !self.assists && self.blend == 0.0 {
                self.abs[i] = raw;
            } else {
                let seconds = if target < self.abs[i] { ABS_RELEASE_SECONDS } else { ABS_SECONDS };
                self.abs[i] = toward(self.abs[i], target, range * h / seconds).clamp(0.0, range);
            }
        }

        // Traction control: a rear slip ratio beyond the low mark cuts the drive torque, fully by the high mark. In
        // reverse the wheels spin the other way, so it reads the slip's sign from the direction the box is driving.
        let reverse = self.engine.drive.reverse;
        let rear_slip = if reverse { -self.wheels[RL].slip.min(self.wheels[RR].slip) } else { self.wheels[RL].slip.max(self.wheels[RR].slip) };
        let driven = self.engine.pedal() > PEDAL && self.speed.abs() > TRACTION_SPEED;
        let traction = if self.assists && driven {
            ((TRACTION_HIGH - rear_slip) / (TRACTION_HIGH - TRACTION_LOW)).clamp(0.0, 1.0)
        } else {
            1.0
        };

        // Stability: oversteer is the rear axle's slip angle past the front's and past the tyre's peak. It derives it
        // from the wheels' own contact speeds, not from the body's sideslip.
        let front = 0.5 * (angle[FL].abs() + angle[FR].abs());
        let rear = 0.5 * (angle[RL] + angle[RR]);
        let oversteer = self.assists
            && self.stability_assist
            && self.lever_input < PEDAL
            && contacts[RL].hit
            && contacts[RR].hit
            && rear.abs() > PEAK_SLIP_ANGLE
            && rear.abs() > front + OVERSTEER_MARGIN;
        let demand = if oversteer {
            ((rear.abs() - (front + OVERSTEER_MARGIN)) / OVERSTEER_BAND).clamp(0.0, 1.0)
        } else {
            0.0
        };
        self.stability = toward(self.stability, demand, h / STABILITY_SECONDS).clamp(0.0, 1.0);
        let scale = toward(self.traction, traction.min(1.0 - self.stability), h / TRACTION_SECONDS).clamp(0.0, 1.0);
        self.traction = scale;
        // Rate-limit the scale the axle actually gets, as a whole: the traction and blend ramps moving at once could
        // otherwise add up to more than a twelfth of the range in a step when the assists are switched off mid-cut.
        let applied = 1.0 + (self.traction - 1.0) * self.blend;
        self.traction_applied = toward(self.traction_applied, applied, h * TRACTION_RAMP).clamp(0.0, 1.0);

        // Once the torque is cut, brake the outer front (the right in a left turn, where the rear's slip angle is
        // negative) to bring the nose back round. Bounded, and ramped in and out over STABILITY_SECONDS.
        let mut targets = [0.0; 4];
        if self.assists && self.stability > 0.3 {
            let wheel = if rear < 0.0 { FR } else { FL };
            targets[wheel] = STABILITY_BRAKE * ((self.stability - 0.3) / 0.7).clamp(0.0, 1.0);
        }
        for i in 0..4 {
            self.stability_brake[i] = toward(self.stability_brake[i], targets[i], STABILITY_BRAKE * h / STABILITY_SECONDS).clamp(0.0, STABILITY_BRAKE);
        }
    }

    /// The rear wheels: the drivetrain turns the differential against both tyres, and the viscous coupling leans
    /// against any difference between the two wheels, sending more torque to the slower one.
    fn rear_axle(&mut self, h: f32, tyres: &[(f32, f32); 4], stiffness: &[f32; 4], friction: &[f32; 4]) {
        let torque = [TYRE_RADIUS * tyres[RL].0, TYRE_RADIUS * tyres[RR].0];
        let spread = self.wheels[RL].spin - self.wheels[RR].spin;
        // With the clutch locked the wheels turn with the engine, well clear of a standstill, so the brakes simply
        // load the axle. Otherwise they act on each wheel after the drivetrain's step, where they can hold it still.
        let held = self.engine.drive.locked;
        let mut load = torque[0] + torque[1];
        if held {
            load += (friction[RL] + friction[RR]) * self.engine.drive.wheel.signum();
        }
        let inertia = AXLE_INERTIA + h * (stiffness[RL] + stiffness[RR]);
        // The handbrake takes the drive away with it: a locked rear axle can't be driven, and the lever's own slip hold is
        // what decides the rear wheels' speed until it is let go.
        self.engine.drive_scale = self.traction_scale() * (1.0 - self.handbrake);
        self.engine.step_road(h, Axle { inertia, load });
        let drive = &mut self.engine.drive;
        let carrier = drive.clutch * drive.ratio() * EFFICIENCY;
        let coupling = REAR_INERTIA + h * (LSD + 0.5 * (stiffness[RL] + stiffness[RR]));
        let spread = spread - h * (LSD * spread + torque[0] - torque[1]) / coupling;
        let (mut left, mut right) = (drive.wheel + 0.5 * spread, drive.wheel - 0.5 * spread);
        if !held && !drive.locked {
            left = brake(left, h * friction[RL] / (REAR_INERTIA + h * stiffness[RL]));
            right = brake(right, h * friction[RR] / (REAR_INERTIA + h * stiffness[RR]));
            drive.wheel = 0.5 * (left + right);
        }
        let locking = LSD * (left - right);
        self.wheels[RL].spin = left;
        self.wheels[RR].spin = right;
        self.wheels[RL].drive = 0.5 * (carrier - locking);
        self.wheels[RR].drive = 0.5 * (carrier + locking);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::drivetrain::MASS;
    use crate::engine::LIMIT_RPM;

    const GRAVITY: f32 = 9.81;

    const HZ: f32 = 120.0;
    const WEIGHT: f32 = MASS * GRAVITY;
    const AUTO: Inputs = Inputs { throttle: 0.0, brake: 0.0, steer: 0.0, handbrake: 0.0, shift: 0, auto: true, assists: true };

    #[test]
    fn no_slip_means_no_force() {
        assert_eq!(tyre_force(0.0, 0.0, 3000.0), (0.0, 0.0));
        for speed in [-30.0, -1.0, 0.0, 2.0, 50.0] {
            assert_eq!(slips(speed, 0.0, speed), (0.0, 0.0), "rolling freely at {speed} m/s");
        }
    }

    #[test]
    fn the_force_grows_to_mu_times_the_load_then_falls_gently_away() {
        let load = 3000.0;
        let grip = MU * load;
        // Up to the peak the curve is the linear one it always was, in both directions.
        for k in 0..=10 {
            let slip = 0.01 * k as f32;
            let (forward, side) = tyre_force(slip, 0.0, load);
            assert_eq!(side, 0.0);
            assert!((forward - grip * slip / PEAK_SLIP_RATIO).abs() < 0.01, "{forward} N at slip ratio {slip}");
            let (_, side) = tyre_force(0.0, slip, load);
            assert!((-side - grip * slip / PEAK_SLIP_ANGLE).abs() < 0.01, "{side} N at slip angle {slip}");
        }
        assert!(((tyre_force(PEAK_SLIP_RATIO, 0.0, load).0 - grip).abs() < 0.01), "the peak is μ × load");
        assert!(((tyre_force(0.0, PEAK_SLIP_ANGLE, load).1 + grip).abs() < 0.01), "the peak is μ × load");
        // Past it, a gentle fall-off: still most of the grip at twice the peak, FALL_OFF of it at three times, and flat
        // after that. The old curve was clipped flat at μ × load, which is the cliff S1 removed.
        let at = |multiple: f32| -tyre_force(0.0, multiple * PEAK_SLIP_ANGLE, load).1 / grip;
        assert!(at(2.0) > 0.9 && at(2.0) < 1.0, "{:.3} of the grip at twice the peak", at(2.0));
        assert!((at(3.0) - FALL_OFF).abs() < 1e-3, "{:.3} at three times the peak", at(3.0));
        assert!((at(8.0) - FALL_OFF).abs() < 1e-3, "{:.3} far past the peak", at(8.0));
        assert!(at(1.0) > at(2.0) && at(2.0) > at(3.0) && at(3.0) >= at(8.0), "the fall is monotone");
        // It falls, but never off a cliff: a locked rear wheel keeps FALL_OFF of its grip instead of the whole of it.
        assert!((tyre_force(-1.0, 0.0, load).0 / grip + FALL_OFF).abs() < 1e-3, "a locked wheel still brakes");
        assert_eq!(tyre_force(0.5, 0.3, 0.0), (0.0, 0.0), "no load, no grip");
    }

    #[test]
    fn the_fall_off_is_continuous_and_its_slope_is_the_curve_s_own() {
        // No step anywhere in the curve: two neighbouring slips never move the force by more than the slope allows.
        let load = 3000.0;
        let mut last: Option<f32> = None;
        for k in 0..=6000 {
            let ratio = 0.001 * k as f32;
            let (forward, _) = tyre_force(ratio, 0.02, load);
            assert!(forward.is_finite());
            if let Some(before) = last {
                assert!((forward - before).abs() < 45.0, "a jump at slip ratio {ratio}");
            }
            last = Some(forward);
        }
        // `traction_slope` is the derivative the sub-step integrates with, so it must match a numerical difference.
        for ratio in [-0.3, -0.2, -0.12, -0.05, 0.0, 0.05, 0.1, 0.15, 0.2] {
            // A step wide enough that 32-bit rounding in a force of a few kN doesn't swamp the difference.
            let d = 5e-4;
            let measured = (tyre_force(ratio + d, 0.03, load).0 - tyre_force(ratio - d, 0.03, load).0) / (2.0 * d);
            let slope = traction_slope(ratio, 0.03, load);
            assert!((measured - slope).abs() < 0.05 * measured.abs().max(1.0), "at {ratio}: {measured} vs {slope}");
        }
    }

    #[test]
    fn the_implicit_wheel_step_never_meets_a_negative_inertia() {
        // Past the peak the tyre's force falls with slip, so its slope is negative; the sub-step adds h × the slope to
        // a wheel's inertia, and a negative sum would make the spin run away. Swept over every load up to the bump stop's
        // bound, the slowest speeds and slips well past the peak, the lightest wheel must keep a positive inertia.
        for load in [500.0, 2750.0, 8000.0, MAX_LOAD] {
            for speed in [0.0, 1.0, BLEND_SPEED, 6.0, 20.0] {
                for k in -60..=60 {
                    let ratio = 0.01 * k as f32;
                    for angle in [0.0, 0.05, 0.2, 0.5] {
                        let stiffness = spin_stiffness(ratio, angle, load, speed);
                        assert!(stiffness.is_finite());
                        assert!(FRONT_INERTIA + SUBSTEP * stiffness > 0.5 * FRONT_INERTIA,
                            "inertia {} at load {load}, speed {speed}, slip {ratio}, angle {angle}",
                            FRONT_INERTIA + SUBSTEP * stiffness);
                    }
                }
            }
        }
    }

    #[test]
    fn the_combined_force_never_leaves_the_friction_circle() {
        let load = 2500.0;
        for i in -40..=40 {
            for j in -40..=40 {
                let (forward, side) = tyre_force(0.05 * i as f32, 0.04 * j as f32, load);
                assert!(forward.hypot(side) <= MU * load * (1.0 + 1e-6), "{forward}, {side}");
            }
        }
        // Spinning the wheel takes grip from cornering: why power oversteers.
        let (_, gripping) = tyre_force(0.0, 0.1, load);
        let (_, spinning) = tyre_force(0.3, 0.1, load);
        assert!(-spinning < 0.5 * -gripping, "{spinning} N spinning, {gripping} N rolling");
    }

    #[test]
    fn the_low_speed_blend_is_continuous() {
        let mut last: Option<(f32, f32)> = None;
        for k in 0..=600 {
            let speed = 0.01 * k as f32;
            let (ratio, angle) = slips(speed, 0.2, speed + 0.2);
            let (forward, side) = tyre_force(ratio, angle, 3000.0);
            assert!(forward.is_finite() && side.is_finite(), "at {speed} m/s");
            assert!(forward > 0.0 && side < 0.0, "a slip speed still pulls at {speed} m/s");
            if let Some((f, s)) = last {
                assert!((forward - f).abs() < 50.0 && (side - s).abs() < 50.0, "a jump at {speed} m/s: {f} → {forward}, {s} → {side}");
            }
            last = Some((forward, side));
        }
        let below = slips(BLEND_SPEED - 1e-3, 0.5, BLEND_SPEED + 0.5);
        let above = slips(BLEND_SPEED + 1e-3, 0.5, BLEND_SPEED + 0.5);
        assert!((below.0 - above.0).abs() < 1e-3 && (below.1 - above.1).abs() < 1e-3, "{below:?} vs {above:?}");
    }

    /// The page's side of the car as Rapier will step it at 120 Hz: a body on flat ground that heaves, pitches and
    /// runs straight on, each axle's two wheels alike, integrated semi-implicitly as Rapier does.
    struct Rig {
        /// The centre of mass's height (m) and how fast it rises (m/s).
        height: f32,
        climb: f32,
        /// Nose-up pitch (rad) and its rate (rad/s).
        pitch: f32,
        nod: f32,
        /// Distance (m) and speed (m/s) along the road.
        run: f32,
        speed: f32,
    }

    /// Illustrative: the axles' distances ahead of and behind the centre of mass, the wheel mounts' height above it
    /// (m), and the body's pitch inertia (kg·m²).
    const AHEAD: f32 = 1.33;
    const BEHIND: f32 = 1.40;
    const MOUNT: f32 = 0.13;
    const PITCH_INERTIA: f32 = 1800.0;

    fn axle(wheel: usize) -> f32 {
        if wheel < 2 {
            AHEAD
        } else {
            -BEHIND
        }
    }

    impl Rig {
        /// Standing with the springs at their rest length, the tyres just touching the ground.
        fn touching() -> Self {
            Self { height: SUSPENSION_REST + TYRE_RADIUS - MOUNT, climb: 0.0, pitch: 0.0, nod: 0.0, run: 0.0, speed: 0.0 }
        }

        fn contacts(&self) -> [Contact; 4] {
            core::array::from_fn(|i| {
                let z = axle(i);
                let compression = SUSPENSION_REST + TYRE_RADIUS - (self.height + MOUNT + z * self.pitch);
                Contact {
                    hit: compression > 0.0,
                    compression: compression.max(0.0),
                    compression_speed: -(self.climb + z * self.nod),
                    // The body's velocity at the contact patch, below the centre of mass: nodding nose-up moves it on.
                    forward_speed: self.speed + self.height * self.nod,
                    side_speed: 0.0,
                }
            })
        }

        fn apply(&mut self, forces: &[Force; 4]) {
            let dt = 1.0 / HZ;
            let (mut lift, mut push, mut torque) = (0.0, 0.0, 0.0);
            for (i, force) in forces.iter().enumerate() {
                lift += force.suspension;
                push += force.forward;
                torque += force.suspension * axle(i) + force.forward * self.height;
            }
            self.climb += (lift / MASS - GRAVITY) * dt;
            self.height += self.climb * dt;
            self.speed += push / MASS * dt;
            self.run += self.speed * dt;
            self.nod += torque / PITCH_INERTIA * dt;
            self.pitch += self.nod * dt;
        }
    }

    /// Drives `car` on `rig` at 120 Hz for `seconds` with `inputs`, calling `watch` after each step.
    fn drive(car: &mut Car, rig: &mut Rig, inputs: Inputs, seconds: f32, mut watch: impl FnMut(&Car, &Rig, &[Force; 4])) {
        for _ in 0..(seconds * HZ).round() as usize {
            car.prepare(1.0 / HZ, inputs);
            let forces = car.step(1.0 / HZ, &rig.contacts());
            rig.apply(&forces);
            watch(car, rig, &forces);
        }
    }

    /// The car standing on the rig, idling, its springs settled.
    fn settled() -> (Car, Rig) {
        let (mut car, mut rig) = (Car::new(), Rig::touching());
        drive(&mut car, &mut rig, AUTO, 3.0, |_, _, _| {});
        (car, rig)
    }

    /// Turns every wheel (and the drivetrain's side of the axle) at `spin` rad/s.
    fn spin_all(car: &mut Car, spin: f32) {
        for wheel in &mut car.wheels {
            wheel.spin = spin;
        }
        car.engine.drive.wheel = spin;
    }

    /// Settled, then coasting at `speed` (m/s, negative backwards) in neutral, every wheel rolling with the ground.
    fn coasting(speed: f32) -> (Car, Rig) {
        let (mut car, mut rig) = settled();
        rig.speed = speed;
        car.speed = speed;
        spin_all(&mut car, speed / TYRE_RADIUS);
        (car, rig)
    }

    /// Settled, then rolling at `speed` (m/s) in `gear` with the clutch shut.
    fn rolling(speed: f32, gear: usize) -> (Car, Rig) {
        let (mut car, mut rig) = settled();
        rig.speed = speed;
        car.speed = speed;
        spin_all(&mut car, speed / TYRE_RADIUS);
        car.engine.drive.gear = gear;
        car.engine.drive.locked = true;
        car.engine.rpm = car.engine.drive.road_rpm(gear);
        (car, rig)
    }

    #[test]
    fn takes_the_engine_over_at_the_garage_s_revs_and_lets_them_fall_to_idle_in_neutral() {
        let (mut car, mut rig) = settled();
        car.start_at(5200.0);
        assert_eq!((car.engine.status, car.engine.rpm, car.gear()), (Status::Running, 5200.0, 0));
        let (mut lowest, mut rose) = (car.engine.rpm, 0.0f32);
        drive(&mut car, &mut rig, AUTO, 3.0, |car, _, _| {
            rose = rose.max(car.engine.rpm - lowest);
            lowest = lowest.min(car.engine.rpm);
        });
        assert!(rose < 1.0, "the revs only fall, foot off in neutral: rose {rose} rpm");
        assert!((car.engine.rpm - IDLE_RPM).abs() < 50.0, "back to idle: {} rpm", car.engine.rpm);
        assert_eq!(car.gear(), 0);
        assert!(rig.speed.abs() < 0.01, "standing still: {} m/s", rig.speed);
        // Revs the garage can't hand over are kept between idle and the limiter.
        car.start_at(0.0);
        assert_eq!(car.engine.rpm, IDLE_RPM);
        car.start_at(20_000.0);
        assert_eq!(car.engine.rpm, LIMIT_RPM);
    }

    #[test]
    fn full_throttle_in_first_spins_the_rears_from_a_standstill() {
        let (mut car, mut rig) = settled();
        let (mut rear, mut front) = (0.0f32, 0.0f32);
        drive(&mut car, &mut rig, Inputs { throttle: 1.0, ..AUTO }, 0.5, |car, _, _| {
            rear = rear.max(car.wheels[RL].slip.min(car.wheels[RR].slip));
            front = front.max(car.wheels[FL].slip.abs());
        });
        assert_eq!(car.gear(), 1);
        assert!(rear > 0.2, "rear slip ratio {rear}");
        assert!(front < 0.05, "the fronts roll: {front}");
        assert!(rig.speed > 0.5, "and it moves off: {} m/s", rig.speed);
    }

    #[test]
    fn hard_braking_without_the_assists_locks_the_wheels() {
        let (mut car, mut rig) = rolling(100.0 / 3.6, 3);
        let mut locked = None;
        drive(&mut car, &mut rig, Inputs { brake: 1.0, assists: false, ..AUTO }, 0.5, |car, rig, _| {
            if locked.is_none() && car.wheels.iter().all(|wheel| wheel.spin == 0.0) {
                locked = Some(rig.speed);
            }
        });
        let ground = locked.expect("all four wheels lock");
        assert!(ground > 20.0, "locked with the ground at {ground} m/s");
    }

    #[test]
    fn the_abs_keeps_every_wheel_rolling_under_full_braking_and_stops() {
        let (mut car, mut rig) = rolling(100.0 / 3.6, 3);
        let mut worst = 0.0f32;
        let mut checked = false;
        drive(&mut car, &mut rig, Inputs { brake: 1.0, auto: false, ..AUTO }, 3.5, |car, rig, _| {
            if rig.speed > 2.0 {
                checked = true;
                for wheel in &car.wheels {
                    worst = worst.min(wheel.slip);
                }
            }
        });
        assert!(checked, "the car was still moving");
        assert!(worst > -0.2, "a wheel locked: slip ratio {worst}");
        assert!(rig.speed.abs() < STOPPED_SPEED, "stopped at {} m/s", rig.speed);
    }

    #[test]
    fn the_handbrake_holds_the_rears_at_a_slip_they_can_still_steer_with() {
        let (mut car, mut rig) = rolling(60.0 / 3.6, 3);
        let mut worst = 0.0f32;
        let mut checked = false;
        drive(&mut car, &mut rig, Inputs { handbrake: 1.0, ..AUTO }, 0.6, |car, _, _| {
            // Not a lock-up: the tyre sits near the handbrake's own slip target, past its peak but holding grip. The last
            // tenth of a second is where it settles.
            if car.handbrake > 0.9 && car.speed > 5.0 {
                checked = true;
                worst = worst.min(car.wheels[RL].slip.min(car.wheels[RR].slip));
            }
        });
        assert!(checked, "the car was still moving");
        assert!(worst < -0.16, "the handbrake barely slowed the rears: slip ratio {worst}");
        // Near the lever's own target (HANDBRAKE_SLIP, −0.18) and nowhere near a lock-up's −1: still a slide the tyre has
        // side grip for. S1's rate-limited hold let the tyre reach −0.9 in the page at 80 km/h; S1b holds it with a torque.
        assert!(worst > -0.6, "the handbrake locked the rears: slip ratio {worst}");
    }

    #[test]
    fn the_handbrake_holds_a_standing_car_still_and_brings_a_slow_roll_to_rest() {
        // A handbrake can only slow a wheel toward stopped: held at a standstill it holds the car, it never turns the
        // rears backwards and pushes it (the slip target below the blend speed once aimed the tread at −0.54 m/s).
        let (mut car, mut rig) = settled();
        let mut fastest = 0.0f32;
        drive(&mut car, &mut rig, Inputs { handbrake: 1.0, ..AUTO }, 3.0, |_, rig, _| fastest = fastest.max(rig.speed.abs()));
        assert!(fastest < 0.05, "the lever moved a standing car: {fastest} m/s");
        // Rolling forward at walking pace, the lever stops it, and it stays stopped: no creep back past zero.
        let (mut car, mut rig) = coasting(2.0);
        let mut backwards = 0.0f32;
        drive(&mut car, &mut rig, Inputs { handbrake: 1.0, ..AUTO }, 4.0, |_, rig, _| backwards = backwards.min(rig.speed));
        assert!(backwards > -0.05, "the lever drove the car backwards: {backwards} m/s");
        assert!(rig.speed.abs() < 0.05, "the lever left it rolling at {} m/s", rig.speed);
    }

    #[test]
    fn the_handbrake_slows_a_car_rolling_backwards_and_never_speeds_it_up() {
        let (mut car, mut rig) = coasting(-3.0);
        let mut fastest = 0.0f32;
        drive(&mut car, &mut rig, Inputs { handbrake: 1.0, ..AUTO }, 2.0, |_, rig, _| fastest = fastest.max(-rig.speed));
        assert!(fastest <= 3.0 + 0.01, "the lever sped the reverse up to {fastest} m/s");
        assert!(rig.speed > -1.0, "the lever barely slowed the reverse: {} m/s", rig.speed);
    }

    #[test]
    fn the_handbrake_ramps_in_and_lets_go_over_a_fifth_of_a_second() {
        let (mut car, mut rig) = rolling(60.0 / 3.6, 3);
        let mut seen = 0.0f32;
        // One step at the lever: a switch pressed is not a handbrake pulled, so it moves by no more than a step's share.
        drive(&mut car, &mut rig, Inputs { handbrake: 1.0, ..AUTO }, 1.0 / HZ, |car, _, _| seen = car.handbrake);
        assert!(seen > 0.0 && seen < 0.1, "one step took the lever to {seen}");
        // It is all the way on inside a fifth of a second (plus a step).
        drive(&mut car, &mut rig, Inputs { handbrake: 1.0, ..AUTO }, HANDBRAKE_SECONDS, |car, _, _| seen = car.handbrake);
        assert!(seen > 0.99, "the lever reached {seen} after {HANDBRAKE_SECONDS} s");
        // And it comes off the same way: released, it is still partly on one step later, and off within the same time.
        drive(&mut car, &mut rig, AUTO, 1.0 / HZ, |car, _, _| seen = car.handbrake);
        assert!(seen > 0.9, "the lever fell to {seen} in one step");
        drive(&mut car, &mut rig, AUTO, HANDBRAKE_SECONDS, |car, _, _| seen = car.handbrake);
        assert!(seen < 0.01, "the lever was still {seen} after the release had its time");
    }


    #[test]
    fn traction_control_holds_the_rear_slip_from_a_roll() {
        let (mut car, mut rig) = rolling(20.0 / 3.6, 1);
        let manual = Inputs { throttle: 1.0, auto: false, ..AUTO };
        let mut rear = 0.0f32;
        let mut seconds = 0.0;
        drive(&mut car, &mut rig, manual, 2.0, |car, _, _| {
            seconds += 1.0 / HZ;
            if seconds > 0.2 {
                rear = rear.max(car.wheels[RL].slip.max(car.wheels[RR].slip));
            }
        });
        assert!(rear <= 0.15, "the rears spun to a slip ratio of {rear}");
    }

    #[test]
    fn switching_the_assists_off_never_moves_the_applied_drive_scale_more_than_a_twelfth_in_a_step() {
        // Lightly loaded wheels at 8 m/s with the rears spinning: the traction control is cutting hard, then the
        // assists are switched off. The scale the axle actually gets must not jump even though its parts move apart.
        let mut car = Car::new();
        car.assists = true;
        car.blend = 1.0;
        car.speed = 8.0;
        car.engine.set_pedal(1.0);
        car.wheels[RL].slip = 0.3;
        car.wheels[RR].slip = 0.3;
        let contacts = [contact(0.002, 8.0, 0.0); 4];
        let loads = [200.0; 4];
        let angle = [0.0; 4];
        let tyres = [(0.0, 0.0); 4];
        for _ in 0..240 {
            car.assist(1.0 / HZ, &contacts, &loads, &angle, &tyres);
        }
        assert!(car.traction_scale() < 0.05, "the cut settled at {}", car.traction_scale());
        car.assists = false;
        let mut last = car.traction_scale();
        let mut most = 0.0f32;
        for _ in 0..240 {
            car.assist(1.0 / HZ, &contacts, &loads, &angle, &tyres);
            let now = car.traction_scale();
            most = most.max((now - last).abs());
            last = now;
        }
        assert!(most <= 1.0 / 12.0 + 1e-4, "the applied scale moved {most} in one step");
        assert!((last - 1.0).abs() < 1e-4, "back to full: {last}");
    }

    #[test]
    fn the_stability_brake_reverses_sides_without_flipping_whole_in_a_step() {
        let mut car = Car::new();
        car.assists = true;
        car.blend = 1.0;
        let contacts = [contact(0.02, 20.0, 0.0); 4];
        let loads = [3000.0; 4];
        let tyres = [(0.0, 0.0); 4];
        // The rear axle is well past the front and the tyre's peak: oversteer one way...
        let mut angle = [0.0; 4];
        angle[RL] = 0.2;
        angle[RR] = 0.2;
        for _ in 0..240 {
            car.assist(1.0 / HZ, &contacts, &loads, &angle, &tyres);
        }
        let one = car.stability_torque();
        assert!(one[FL] > 1000.0 && one[FR] == 0.0, "brakes the left front: {one:?}");
        // ...then the other. Each wheel ramps, so the signed differential crosses over small rather than swapping.
        let mut last = one;
        let mut most = 0.0f32;
        angle[RL] = -0.2;
        angle[RR] = -0.2;
        for _ in 0..240 {
            car.assist(1.0 / HZ, &contacts, &loads, &angle, &tyres);
            let now = car.stability_torque();
            let before = last[FL] - last[FR];
            let after = now[FL] - now[FR];
            most = most.max((after - before).abs());
            last = now;
        }
        assert!(last[FR] > 1000.0 && last[FL] == 0.0, "brakes the right front: {last:?}");
        assert!(most <= STABILITY_BRAKE / 6.0 + 1e-3, "the differential moved {most} in one step");
    }

    #[test]
    fn from_matched_state_only_the_stability_assist_applies_a_corrective_torque() {
        // Two identical cars, the same contacts and the same oversteer; the only difference is the stability assist.
        let mut on = Car::new();
        let mut off = Car::new();
        for car in [&mut on, &mut off] {
            car.assists = true;
            car.blend = 1.0;
        }
        off.stability_assist = false;
        let contacts = [contact(0.02, 20.0, 0.0); 4];
        let loads = [3000.0; 4];
        let tyres = [(0.0, 0.0); 4];
        let mut angle = [0.0; 4];
        angle[RL] = 0.2;
        angle[RR] = 0.2;
        for _ in 0..240 {
            on.assist(1.0 / HZ, &contacts, &loads, &angle, &tyres);
            off.assist(1.0 / HZ, &contacts, &loads, &angle, &tyres);
        }
        let assisted = on.stability_torque();
        let plain = off.stability_torque();
        assert!(assisted.iter().any(|&torque| torque > 1000.0), "corrects: {assisted:?}");
        assert!(plain.iter().all(|&torque| torque == 0.0), "no assist: {plain:?}");
    }

    #[test]
    fn the_box_holds_its_gear_in_a_corner_but_kicks_down() {
        let mut drive = Drivetrain::default();
        drive.road = true;
        drive.gear = 2;
        drive.wheel = 40.0 / TYRE_RADIUS;
        drive.locked = true;
        let mut gearbox = AutoBox::default();
        gearbox.choose(&mut drive, 8000.0, 40.0, 1.0, 0.0, 1.0 / HZ, true);
        assert_eq!(drive.gear, 2, "held 2nd in the corner");
        drive.shift = 0.0;
        gearbox.choose(&mut drive, 8000.0, 40.0, 1.0, 0.0, 1.0 / HZ, false);
        assert_eq!(drive.gear, 3, "changed up on the straight");

        let mut drive = Drivetrain::default();
        drive.road = true;
        drive.gear = 3;
        drive.wheel = 30.0 / TYRE_RADIUS;
        drive.locked = true;
        let mut gearbox = AutoBox::default();
        let kickdown = Inputs { throttle: 1.0, steer: 1.0, ..AUTO };
        for _ in 0..2 {
            gearbox.choose(&mut drive, 4000.0, 30.0, kickdown.throttle, 0.0, 1.0 / HZ, true);
            drive.shift = 0.0;
            drive.locked = true;
        }
        assert!(drive.gear < 3, "kicks down in the corner: {}", drive.gear);
    }

    fn contact(compression: f32, forward: f32, side: f32) -> Contact {
        Contact { hit: true, compression, compression_speed: 0.0, forward_speed: forward, side_speed: side }
    }

    #[test]
    fn a_steady_corner_holds_up_to_the_friction_limit() {
        // Leaning into the corner: the outside (right) wheels carry more than the inside ones.
        let compressions = [0.02, 0.07, 0.025, 0.065];
        let mut last = [0.0f32; 4];
        for step in 0..=40 {
            let side = 0.5 * step as f32;
            let contacts = compressions.map(|c| contact(c, 20.0, side));
            let mut car = Car::new();
            spin_all(&mut car, 20.0 / TYRE_RADIUS);
            let mut forces = [Force::default(); 4];
            for _ in 0..24 {
                forces = car.step(1.0 / HZ, &contacts);
            }
            let angle = (side / 20.0).atan();
            for (i, force) in forces.iter().enumerate() {
                let limit = MU * force.suspension;
                assert!(force.suspension > 0.0);
                assert!(force.forward.hypot(force.side) <= limit * 1.0001, "wheel {i} at {angle} rad: {force:?}");
                assert!(force.side <= 0.0, "wheel {i} pushes back against the slide: {force:?}");
                // It grows to the peak and then eases down: never up again past it, and never by a step.
                if angle <= PEAK_SLIP_ANGLE {
                    assert!(-force.side >= last[i] - 1e-3 * limit, "wheel {i} grows with the slip angle");
                } else if angle > 1.5 * PEAK_SLIP_ANGLE {
                    // Past the peak and past the shoulder: it comes down, gently and never back up.
                    assert!(-force.side <= last[i] + 1e-3 * limit, "wheel {i} falls away past the peak");
                }
                // Past the peak it comes down gently, never up: the tyre holds most of the load's grip even sliding.
                if angle > 3.0 * PEAK_SLIP_ANGLE {
                    assert!(-force.side > FALL_OFF * 0.98 * limit, "wheel {i} keeps its sliding grip at {angle} rad: {force:?}");
                    assert!(-force.side < limit, "wheel {i} past the peak at {angle} rad: {force:?}");
                }
                last[i] = -force.side;
            }
        }
    }

    #[test]
    fn the_lsd_sends_torque_to_the_slower_rear_wheel() {
        // The rear left tyre barely touches; the right carries its share. Full throttle in 2nd at 10 m/s.
        let contacts = [contact(0.045, 10.0, 0.0), contact(0.045, 10.0, 0.0), contact(0.01, 10.0, 0.0), contact(0.05, 10.0, 0.0)];
        let mut car = Car::new();
        spin_all(&mut car, 10.0 / TYRE_RADIUS);
        car.engine.drive.gear = 2;
        car.engine.drive.locked = true;
        car.engine.rpm = car.engine.drive.road_rpm(2);
        let inputs = Inputs { throttle: 1.0, auto: false, ..AUTO };
        for _ in 0..60 {
            car.prepare(1.0 / HZ, inputs);
            car.step(1.0 / HZ, &contacts);
        }
        let (light, loaded) = (car.wheels[RL], car.wheels[RR]);
        assert!(light.spin > loaded.spin + 1.0, "the light wheel spins up: {} vs {} rad/s", light.spin, loaded.spin);
        assert!(loaded.drive > light.drive, "{} N·m to the slower wheel, {} to the faster", loaded.drive, light.drive);
        let locking = LSD * (light.spin - loaded.spin);
        assert!((loaded.drive - light.drive - locking).abs() < 0.01 * locking, "{} N·m apart, {locking} expected", loaded.drive - light.drive);
    }

    #[test]
    fn stays_stable_at_120_hz_with_1_ms_substeps() {
        // Dropped onto its tyres with the springs at rest length, then left idling for 10 s.
        let (mut car, mut rig) = (Car::new(), Rig::touching());
        let (mut most, mut last) = (0.0f32, [Force::default(); 4]);
        drive(&mut car, &mut rig, AUTO, 10.0, |_, _, forces| {
            for force in forces {
                most = most.max(force.suspension.abs()).max(force.forward.abs()).max(force.side.abs());
            }
            last = *forces;
        });
        assert!(most < 2.0 * WEIGHT / 4.0, "no wheel pushes more than twice its share of the weight: {most} N");
        assert!(rig.climb.abs() < 1e-3 && rig.nod.abs() < 1e-3, "settled: {} m/s, {} rad/s", rig.climb, rig.nod);
        let carried: f32 = last.iter().map(|force| force.suspension).sum();
        assert!((carried - WEIGHT).abs() < 0.005 * WEIGHT, "the springs carry {carried} N of {WEIGHT}");
        assert!(last.iter().all(|force| force.forward.abs() < 1.0 && force.side == 0.0), "{last:?}");
        assert!(rig.speed.abs() < 1e-3 && rig.run.abs() < 0.01, "stays put: {} m at {} m/s", rig.run, rig.speed);
    }

    /// The gear changes the box makes while driving with `inputs` (from, to, and the revs it changed at), and the
    /// highest revs on the way.
    fn changes(car: &mut Car, rig: &mut Rig, inputs: Inputs, seconds: f32) -> (Vec<(i32, i32, f32)>, f32) {
        let (mut gear, mut rpm, mut highest, mut seen) = (car.gear(), car.engine.rpm, 0.0f32, Vec::new());
        drive(car, rig, inputs, seconds, |car, _, _| {
            if car.gear() != gear {
                seen.push((gear, car.gear(), rpm));
                gear = car.gear();
            }
            rpm = car.engine.rpm;
            highest = highest.max(rpm);
        });
        (seen, highest)
    }

    #[test]
    fn the_automatic_box_changes_up_at_full_throttle_and_down_as_the_revs_fall() {
        let (mut car, mut rig) = settled();
        assert_eq!(car.gear(), 0, "waits in neutral");
        let (mut ups, mut highest) = (Vec::new(), 0.0f32);
        for _ in 0..150 {
            let (seen, high) = changes(&mut car, &mut rig, Inputs { throttle: 1.0, ..AUTO }, 0.1);
            ups.extend(seen);
            highest = highest.max(high);
            if car.gear() == 4 {
                break;
            }
        }
        assert_eq!(car.gear(), 4, "{ups:?}");
        assert_eq!((ups[0].0, ups[0].1), (0, 1), "pulls away in 1st");
        for &(from, to, rpm) in &ups[1..] {
            assert_eq!(to, from + 1, "{ups:?}");
            assert!(rpm >= 8000.0, "{from} → {to} at {rpm} rpm");
        }
        assert!(highest < LIMIT_RPM, "never on the limiter: {highest} rpm");

        let (downs, _) = changes(&mut car, &mut rig, Inputs { brake: 0.3, ..AUTO }, 15.0);
        assert!(rig.speed.abs() < STOPPED_SPEED, "stopped: {} m/s", rig.speed);
        assert_eq!(downs.iter().map(|&(_, to, _)| to).collect::<Vec<_>>(), [3, 2, 1, 0], "{downs:?}");
        for &(from, to, rpm) in &downs {
            let below = if to == 0 { REST_RPM } else { 3500.0 };
            assert!(rpm < below, "{from} → {to} at {rpm} rpm");
        }

        let (turned, _) = changes(&mut car, &mut rig, Inputs { brake: 1.0, ..AUTO }, 0.6);
        assert_eq!(turned.iter().map(|&(_, to, _)| to).collect::<Vec<_>>(), [-1], "held on the brake, it reverses");

        let (mut car, mut rig) = settled();
        let (ups, _) = changes(&mut car, &mut rig, Inputs { throttle: 0.5, ..AUTO }, 20.0);
        let &(_, _, rpm) = ups.iter().find(|&&(from, _, _)| from == 1).expect("changes up from 1st");
        assert!((6500.0..7000.0).contains(&rpm), "half throttle changes up at {rpm} rpm");
    }

    /// The engine speed (rpm) that the road speed (m/s) asks for in a gear, whatever the wheels are doing.
    fn road_revs(speed: f32, gear: usize) -> f32 {
        speed / TYRE_RADIUS * crate::drivetrain::overall_ratio(gear) * 30.0 / core::f32::consts::PI
    }

    /// Rolling in `gear` at the road speed that gives `rpm`, with the clutch shut.
    fn rolling_at(gear: usize, rpm: f32) -> (Car, Rig) {
        rolling(rpm / road_revs(1.0, gear), gear)
    }

    #[test]
    fn after_locking_up_at_160_kmh_the_box_keeps_to_gears_the_road_speed_allows() {
        let (mut car, mut rig) = rolling(160.0 / 3.6, 4);
        let allowed = |car: &Car, rig: &Rig| car.gear() < 1 || road_revs(rig.speed, car.gear() as usize) <= LIMIT_RPM;
        let mut locked = false;
        drive(&mut car, &mut rig, Inputs { brake: 1.0, assists: false, ..AUTO }, 0.7, |car, rig, _| {
            locked |= car.wheels[RL].spin == 0.0 && car.wheels[RR].spin == 0.0;
            assert!(allowed(car, rig), "braking: gear {} at {} m/s", car.gear(), rig.speed);
        });
        assert!(locked, "the rears lock");
        // Off the brake and flat out: the rears roll again and the drivetrain doesn't drag them back into a slide.
        let (mut seconds, mut rolling_again) = (0.0, None);
        drive(&mut car, &mut rig, Inputs { throttle: 1.0, assists: false, ..AUTO }, 2.0, |car, rig, _| {
            seconds += 1.0 / HZ;
            assert!(allowed(car, rig), "flat out: gear {} at {} m/s", car.gear(), rig.speed);
            let slip = car.wheels[RL].slip.min(car.wheels[RR].slip);
            match rolling_again {
                None if slip > -0.15 => rolling_again = Some(seconds),
                Some(_) => assert!(slip > -0.15, "dragged to {slip} after {seconds} s, in gear {} at {} m/s", car.gear(), rig.speed),
                None => {}
            }
        });
        let after = rolling_again.expect("the rears roll again");
        assert!(after < 0.3, "the rears roll again after {after} s");
    }

    #[test]
    fn lifting_off_at_high_revs_holds_the_gear() {
        let (mut car, mut rig) = rolling_at(3, 7900.0);
        drive(&mut car, &mut rig, AUTO, 1.0, |car, _, _| assert_eq!(car.gear(), 3, "at {} rpm", car.engine.rpm));
    }

    #[test]
    fn flooring_it_at_low_revs_kicks_down_to_the_lowest_gear_under_7000_rpm() {
        let (mut car, mut rig) = rolling_at(5, 4500.0);
        let (downs, _) = changes(&mut car, &mut rig, Inputs { throttle: 1.0, ..AUTO }, 1.0);
        assert_eq!(downs.iter().map(|&(_, to, _)| to).collect::<Vec<_>>(), [4, 3], "{downs:?}");
        assert!(road_revs(rig.speed, 2) > 7000.0, "2nd would ask {} rpm", road_revs(rig.speed, 2));
    }

    #[test]
    fn the_steering_lock_falls_with_speed() {
        let mut car = Car::new();
        let raw = Inputs { steer: 1.0, assists: false, ..AUTO };
        for _ in 0..120 {
            car.prepare(1.0 / HZ, raw);
        }
        assert!((car.steer - 0.6).abs() < 1e-3, "{} rad at rest", car.steer);
        car.speed = 200.0 / 3.6;
        for _ in 0..120 {
            car.prepare(1.0 / HZ, Inputs { steer: -1.0, ..raw });
        }
        assert!((car.steer + 0.12).abs() < 1e-3, "{} rad at 200 km/h", car.steer);
    }

    #[test]
    fn with_the_assists_off_the_lock_is_the_car_s_own() {
        // LOCK / (1 + LOCK_FALL·|v|): 0.6 rad standing still, 0.12 rad at 200 km/h, and the same either way along the road.
        for kmh in [0.0, 40.0, 60.0, 100.0, 200.0] {
            let speed = kmh / 3.6;
            let expected = LOCK / (1.0 + LOCK_FALL * speed);
            assert!((steering_lock(speed, false) - expected).abs() < 1e-6, "{kmh} km/h: {}", steering_lock(speed, false));
            assert!((steering_lock(-speed, false) - expected).abs() < 1e-6, "reversing at {kmh} km/h");
        }
        assert!((steering_lock(0.0, false) - 0.6).abs() < 1e-6);
        assert!((steering_lock(200.0 / 3.6, false) - 0.12).abs() < 1e-6);
    }

    #[test]
    fn with_the_assists_on_the_lock_is_what_the_tyres_can_use() {
        // min(LOCK, atan(2.646·9.81/v²) + 0.014), with the speed floored at 1 m/s: full lock at a crawl.
        let aim = |v: f32| LOCK.min((ASSIST_AIM * 9.81 / v.max(1.0).powi(2)).atan() + ASSIST_SLIP);
        for kmh in [0.0, 1.0, 40.0, 60.0, 100.0, 200.0] {
            let speed = kmh / 3.6;
            assert!((steering_lock(speed, true) - aim(speed)).abs() < 1e-6, "{kmh} km/h: {}", steering_lock(speed, true));
        }
        assert_eq!(steering_lock(0.0, true), LOCK, "full lock standing still");
        // Near the tyre's peak slip angle at 60 km/h (0.12 rad), and well under it at 100: no more lock than grip for.
        assert!((steering_lock(60.0 / 3.6, true) - 0.1071).abs() < 0.001, "{} rad at 60 km/h", steering_lock(60.0 / 3.6, true));
        assert!((steering_lock(100.0 / 3.6, true) - 0.0476).abs() < 0.001, "{} rad at 100 km/h", steering_lock(100.0 / 3.6, true));
        assert!(steering_lock(100.0 / 3.6, true) < 0.4 * steering_lock(100.0 / 3.6, false), "far tighter than the raw car");
        // It falls all the way up, and never goes past the mechanical lock.
        let mut last = f32::INFINITY;
        for k in 0..=200 {
            let lock = steering_lock(k as f32 / 3.6, true);
            assert!(lock <= LOCK && lock <= last + 1e-6, "falls with speed: {lock} after {last} at {k} km/h");
            last = lock;
        }
    }
}
