//! Filter Motion (demos/fx-filter-motion.json, built by `build_motion.py`): a filter and a gate driven by one 16-step pattern on the studio
//! clock, and a ride that opens the filter over 4 to 64 bars from the next bar line.
//! Pins: phase of the pattern against bar one (load in mid bar, tempo change, jump), the ride (waits for the bar line, reaches the top,
//! closes at once), Mix 0 is the input bit for bit, every knob acts, silence after the tail, bounded, no click, no allocation.
mod clock_fx;
mod signals;
mod alloc_counter;

use alloc_counter::echtzeitpfad_ohne_allokation;
use clock_fx::*;
use signals::rauschen;

const GRAPH: &str = include_str!("../demos/fx-filter-motion.json");
const PANEL: &str = include_str!("../paneele/fx-filter-motion.json");

const CUTOFF: usize = 1;
const RESO: usize = 2;
const DEPTH: usize = 3;
const RIDE: usize = 4;
const RIDE_DEPTH: usize = 5;
const GATE: usize = 6;
const GLIDE: usize = 7;
const DRIVE: usize = 8;
const TYPE: usize = 9;
const RATE: usize = 10;
const LENGTH: usize = 11;
const RIDE_BARS: usize = 12;
const MIX: usize = 13;
const OUTPUT: usize = 14;
const RIDE_RESO: usize = 15;
const RIDE_MODE: usize = 16;
const STEP1: usize = 17;
const NAMES: [&str; 16] = ["Cutoff", "Resonance", "Depth", "Ride", "Ride depth", "Gate", "Glide", "Drive", "Type", "Step length", "Steps",
                           "Ride bars", "Mix", "Output", "Ride reso", "Ride mode"];

/// selector positions
const SEM: f32 = 2.0 / 3.0;
const EIGHTH: f32 = 0.0;
const SIXTEENTH: f32 = 0.5;
const TRIPLET: f32 = 1.0;

fn lade(k: &[(usize, f32)]) -> baukasten_dsp::Programm { load(GRAPH, PANEL, k) }

fn pattern(on: &[u8; 16]) -> Vec<(usize, f32)> { on.iter().enumerate().map(|(i, &v)| (STEP1 + i, f32::from(v))).collect() }

/// A gate only: the filter is wide open and neutral, the steps switch the sound on and off.
fn gate_only(on: &[u8; 16], rate: f32, length: usize) -> Vec<(usize, f32)> {
    let mut k = vec![(TYPE, SEM), (CUTOFF, 1.0), (RESO, 0.0), (DEPTH, 0.0), (GATE, 1.0), (GLIDE, 0.0), (DRIVE, 0.0), (MIX, 1.0), (RIDE, 0.0),
                     (RATE, rate), (LENGTH, (length - 3) as f32 / 13.0)];
    k.extend(pattern(on));
    k
}

const PATTERN: [u8; 16] = [1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0];

/// Every whole step that lies inside the render: is it open where the clock says it must be?
fn check_steps(y: &[f32], beats: &[f64], step_beats: f64, length: usize, what: &str) {
    let first = (beats[0] / step_beats).ceil() as i64;
    let last = (beats[beats.len() - 1] / step_beats).floor() as i64 - 1;
    assert!(last - first > 8, "{what}: too few steps");
    for n in first..=last {
        let from = n as f64 * step_beats;
        let level = rms_beats(y, beats, from + 0.3 * step_beats, from + 0.9 * step_beats);
        let open = PATTERN[n.rem_euclid(length as i64) as usize] == 1;
        if open { assert!(level > 0.1, "{what}: step {n} must be open, rms {level}"); }
        else { assert!(level < 0.01, "{what}: step {n} must be shut, rms {level}"); }
    }
}

#[test]
fn loads_as_an_effect_with_named_knobs() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0);
    let mut pairs: Vec<(usize, String)> = p.regler_namen.clone();
    pairs.sort_by_key(|x| x.0);
    let names: Vec<&str> = pairs.iter().map(|x| x.1.as_str()).collect();
    assert_eq!(&names[..16], NAMES);
    assert_eq!(names.len(), 32);
    for i in 0..16 { assert_eq!(names[16 + i], format!("Step {}", i + 1)); }
}

/// An effect graph names no start values of its own: an insert stage keeps its knobs at the 0.5 fill, the panel pushes the start values.
#[test]
fn the_panel_names_a_start_value_for_every_knob_and_the_graph_none() {
    assert_eq!(start_values(PANEL).len(), 32, "one control per knob");
    let defaults = baukasten_dsp::uebersetze(GRAPH, SR as f32).unwrap().regler_vorgaben();
    assert!(defaults.iter().all(|&v| v == 0.5), "{defaults:?}");
}

/// Loaded without its panel every knob stands at 0.5: the Ride switch there is off, not on.
#[test]
fn a_ride_switch_left_at_the_half_way_fill_rides_nothing() {
    let x = sine(2000.0, 3 * 48_000, 0.3);
    let render = |ride: f32| {
        let mut k = ride_only(FOUR_BARS, 0.0);
        k.push((RIDE, ride));
        run(&mut lade(&k), &mut Clock::at(0.0, 170.0), &x).0
    };
    let (off, half, on) = (render(0.0), render(0.5), render(1.0));
    assert!(off.iter().zip(&half).all(|(a, b)| a.to_bits() == b.to_bits()), "0.5 starts a ride");
    assert!(off != on, "the positive control: 1.0 does ride");
}

#[test]
fn mix_zero_is_the_input_bit_for_bit() {
    let x = rauschen(96_000, 0.5);
    let mut p = lade(&[(MIX, 0.0), (RIDE, 1.0), (DRIVE, 1.0), (RESO, 1.0), (GATE, 1.0)]);
    let (y, _) = run(&mut p, &mut Clock::at(0.0, 140.0), &x);
    assert!(x.iter().zip(&y).all(|(a, b)| a.to_bits() == b.to_bits()), "Mix 0 changes the signal");
}

#[test]
fn the_pattern_sits_on_bar_one() {
    let x = sine(1000.0, 4 * 48_000, 0.3);
    // from bar one, and loaded in the middle of a bar
    for start in [0.0, 5.3, 4097.9] {
        let (y, beats) = run(&mut lade(&gate_only(&PATTERN, SIXTEENTH, 16)), &mut Clock::at(start, 133.0), &x);
        check_steps(&y, &beats, 0.25, 16, &format!("from beat {start}"));
    }
}

#[test]
fn the_pattern_holds_through_a_tempo_change_and_a_jump() {
    let x = sine(1000.0, 3 * 48_000, 0.3);
    let mut p = lade(&gate_only(&PATTERN, SIXTEENTH, 16));
    let mut clock = Clock::at(2.6, 128.0);
    let (y, beats) = run(&mut p, &mut clock, &x);
    check_steps(&y, &beats, 0.25, 16, "128 BPM");
    clock.bpm = 160.0;
    let (y, beats) = run(&mut p, &mut clock, &x);
    check_steps(&y, &beats, 0.25, 16, "after the change to 160 BPM");
    clock.beat = 1000.7;   // a jump of the clock
    let (y, beats) = run(&mut p, &mut clock, &x);
    check_steps(&y, &beats, 0.25, 16, "after a jump");
    clock.beat = 3.1;      // and backwards
    let (y, beats) = run(&mut p, &mut clock, &x);
    check_steps(&y, &beats, 0.25, 16, "after a jump backwards");
}

#[test]
fn step_length_and_pattern_length() {
    let x = sine(1000.0, 6 * 48_000, 0.3);
    for (rate, step, length) in [(EIGHTH, 0.5, 16), (TRIPLET, 1.0 / 6.0, 16), (SIXTEENTH, 0.25, 3), (SIXTEENTH, 0.25, 7), (SIXTEENTH, 0.25, 9),
                                 (SIXTEENTH, 0.25, 12)] {
        let (y, beats) = run(&mut lade(&gate_only(&PATTERN, rate, length)), &mut Clock::at(0.0, 140.0), &x);
        check_steps(&y, &beats, step, length, &format!("step {step}, length {length}"));
    }
}

/// Ride only: the filter shut at 40 Hz, no steps; what comes through of a 2 kHz tone tells how far the ride is.
fn ride_only(bars: f32, mode: f32) -> Vec<(usize, f32)> {
    let mut k = vec![(TYPE, SEM), (CUTOFF, 0.0), (RESO, 0.0), (DEPTH, 0.0), (GATE, 0.0), (GLIDE, 0.0), (DRIVE, 0.0), (MIX, 1.0),
                     (RIDE_DEPTH, 1.0), (RIDE_BARS, bars), (RIDE_MODE, mode), (RIDE_RESO, 0.0), (OUTPUT, 0.5)];
    k.extend(pattern(&[0; 16]));
    k
}
const FOUR_BARS: f32 = 0.0;
const EIGHT_BARS: f32 = 0.2;
const TEAR: f64 = 16.0;   // beats of four bars

#[test]
fn the_ride_waits_for_the_bar_line_opens_over_its_length_and_closes_at_once() {
    let x = sine(2000.0, 16 * 48_000, 0.3);   // one unbroken tone: a repeated block would add clicks and DC
    let mut p = lade(&ride_only(FOUR_BARS, 0.0));
    let mut clock = Clock::at(0.0, 150.0);
    let mut y = Vec::new();
    let mut beats = Vec::new();
    let play = |p: &mut baukasten_dsp::Programm, clock: &mut Clock, until: f64, y: &mut Vec<f32>, beats: &mut Vec<f64>| {
        while clock.beat < until {
            let at = y.len();
            let (a, b) = run(p, clock, &x[at..at + BLOCK]);
            y.extend(a);
            beats.extend(b);
        }
    };
    play(&mut p, &mut clock, 1.5, &mut y, &mut beats);
    p.setze_regler(RIDE, 1.0);                               // switched on in the middle of bar one
    play(&mut p, &mut clock, 28.0, &mut y, &mut beats);
    let shut = rms_beats(&y, &beats, 1.6, 3.9);
    assert!(shut < 0.002, "nothing may move before the bar line: {shut}");
    let early = rms_beats(&y, &beats, 4.5, 5.0);
    let middle = rms_beats(&y, &beats, 4.0 + TEAR * 0.55, 4.0 + TEAR * 0.6);
    let top = rms_beats(&y, &beats, 4.0 + TEAR + 1.0, 4.0 + TEAR + 2.0);
    println!("MESS ride over 4 bars, 2 kHz tone: shut {shut:.5}, after half a beat {early:.5}, just past half {middle:.4}, top {top:.4}");
    assert!(early < 0.01 && middle > 2.0 * early && top > 0.18, "the ride does not rise: {early} {middle} {top}");
    assert!(top > middle * 1.2, "not open at the end of the ride: {middle} {top}");
    let held = rms_beats(&y, &beats, 26.0, 27.0);
    assert!((held - top).abs() < 0.01, "the ride must stay open after its length: {top} {held}");
    // one touch closes: within 30 ms the tone is gone
    let off = clock.beat;
    p.setze_regler(RIDE, 0.0);
    let (a, b) = run(&mut p, &mut clock, &x[y.len()..y.len() + 48_000]);
    let ms30 = off + 0.030 * 150.0 / 60.0;
    let after = rms_beats(&a, &b, ms30, ms30 + 0.5);
    assert!(after < 0.002, "switching off does not close at once: {after}");
    assert!(largest_step(&a) < 0.09, "closing clicks: {}", largest_step(&a));
}

#[test]
fn loaded_in_mid_bar_with_the_ride_on_it_starts_at_the_next_bar_line() {
    let x = sine(2000.0, 4 * 48_000, 0.3);
    let mut k = ride_only(FOUR_BARS, 0.0);
    k.push((RIDE, 1.0));
    let (y, beats) = run(&mut lade(&k), &mut Clock::at(6.5, 150.0), &x);
    assert!(rms_beats(&y, &beats, 6.6, 7.9) < 0.002, "the ride started in mid bar");
    // the rise began at beat 8: the same spot of the ramp as in a ride that was switched on before beat 8
    let mut late = lade(&ride_only(FOUR_BARS, 0.0));
    let mut clock = Clock::at(6.5, 150.0);
    let (mut y2, mut b2) = run(&mut late, &mut clock, &x[..BLOCK * 10]);
    late.setze_regler(RIDE, 1.0);
    let (a, b) = run(&mut late, &mut clock, &x[BLOCK * 10..]);
    y2.extend(a);
    b2.extend(b);
    let (one, two) = (rms_beats(&y, &beats, 14.0, 14.5), rms_beats(&y2, &b2, 14.0, 14.5));
    // at beat 14 the ride is 6 of 16 beats old: the cutoff is near 250 Hz, the 2 kHz tone 36 dB down, far above the shut filter
    assert!((one - two).abs() < 0.0002 && one > 0.002, "the ride is not on the bar: {one} {two}");
}

#[test]
fn a_looped_ride_is_locked_to_bar_one() {
    let x = sine(2000.0, 16 * 48_000, 0.3);
    for (mode, high_at, low_at) in [(0.5f32, 15.0, 16.2), (1.0f32, 24.0 - 16.0, 16.2)] {
        let mut k = ride_only(FOUR_BARS, mode);
        k.push((RIDE, 1.0));
        // loaded at beat 2.3: the cycle still begins on beats 0, 16, 32, not where the graph was loaded
        let (y, beats) = run(&mut lade(&k), &mut Clock::at(2.3, 150.0), &x);
        for cycle in [0.0, 16.0] {
            let high = rms_beats(&y, &beats, cycle + high_at, cycle + high_at + 0.5);
            let low = rms_beats(&y, &beats, cycle + low_at, cycle + low_at + 0.3);
            assert!(high > 0.15 && low < 0.02, "mode {mode}, cycle {cycle}: high {high} low {low}");
        }
    }
}

/// Plays on until the clock reaches `until`, collecting output and beats; the input is one unbroken tone read on from `y.len()`.
fn play_until(p: &mut baukasten_dsp::Programm, clock: &mut Clock, until: f64, x: &[f32], y: &mut Vec<f32>, beats: &mut Vec<f64>) {
    while clock.beat < until {
        let at = y.len();
        let (a, b) = run(p, clock, &x[at..at + BLOCK]);
        y.extend(a);
        beats.extend(b);
    }
}

/// In a project the clock the effect reads is the core clock while the transport stands (hundreds of beats) and the project beat while it
/// plays: PLAY sets it back. A ride switched on before PLAY must not wait until the project reaches the core beat.
#[test]
fn a_ride_switched_on_while_the_transport_stands_opens_after_play() {
    let x = sine(2000.0, 24 * 48_000, 0.3);
    let mut p = lade(&ride_only(FOUR_BARS, 0.0));
    let (mut y, mut beats) = (Vec::new(), Vec::new());
    let mut clock = Clock::at(655.5, 150.0);
    play_until(&mut p, &mut clock, 657.0, &x, &mut y, &mut beats);
    p.setze_regler(RIDE, 1.0);
    play_until(&mut p, &mut clock, 668.0, &x, &mut y, &mut beats);   // the ride has begun on the core clock
    clock.beat = 0.0;                                                 // PLAY from bar one
    let (mut y, mut beats) = (y.split_off(y.len()), Vec::new());
    let x = &x[..];
    play_until(&mut p, &mut clock, 24.0, x, &mut y, &mut beats);
    let (start, late) = (rms_beats(&y, &beats, 0.2, 0.9), rms_beats(&y, &beats, TEAR + 1.0, TEAR + 2.0));
    println!("MESS ride after PLAY: first beat {start:.5}, after four bars {late:.4}");
    assert!(late > 0.18, "the ride stays shut after the clock went back: {late}");
    assert!(start < 0.01, "after PLAY the ride begins shut at the play position: {start}");
}

#[test]
fn a_loop_back_behind_the_switch_on_point_starts_the_ride_again() {
    let x = sine(2000.0, 24 * 48_000, 0.3);
    let mut p = lade(&ride_only(FOUR_BARS, 0.0));
    let (mut y, mut beats) = (Vec::new(), Vec::new());
    let mut clock = Clock::at(0.0, 150.0);
    play_until(&mut p, &mut clock, 9.5, &x, &mut y, &mut beats);
    p.setze_regler(RIDE, 1.0);                                        // starts at beat 12
    play_until(&mut p, &mut clock, 32.0, &x, &mut y, &mut beats);
    clock.beat = 0.0;                                                 // the loop bracket wraps to before beat 12
    let (mut y2, mut b2) = (Vec::new(), Vec::new());
    play_until(&mut p, &mut clock, 20.0, &x, &mut y2, &mut b2);
    let at = rms_beats(&y2, &b2, 10.0, 11.0);
    assert!(at > 0.02, "the ride stands shut after the loop wrapped: {at}");
}

/// The length of a running ride belongs to its start: turning Ride bars must not slam the open filter shut or tear it open.
#[test]
fn ride_bars_turned_during_a_ride_count_from_the_next_start() {
    let x = sine(2000.0, 60 * 48_000, 0.3);
    for (from, to, at) in [(FOUR_BARS, 1.0f32, 24.0f64), (EIGHT_BARS, FOUR_BARS, 20.0), (FOUR_BARS, 1.0, 9.0)] {
        let render = |turn: bool| {
            let mut k = ride_only(from, 0.0);
            k.push((RIDE, 1.0));
            let mut p = lade(&k);
            let (mut y, mut beats) = (Vec::new(), Vec::new());
            let mut clock = Clock::at(0.0, 150.0);
            play_until(&mut p, &mut clock, at, &x, &mut y, &mut beats);
            if turn { p.setze_regler(RIDE_BARS, to); }
            play_until(&mut p, &mut clock, at + 6.0, &x, &mut y, &mut beats);
            y
        };
        let (held, turned) = (render(false), render(true));
        let d = held.iter().zip(&turned).fold(0.0f32, |m, (a, b)| m.max((a - b).abs()));
        assert!(d < 1e-4, "Ride bars {from} -> {to} at beat {at} moves the running ride: {d}");
    }
    // the new length counts after the ride was off over a bar line
    let mut p = lade(&ride_only(FOUR_BARS, 0.0));
    let (mut y, mut beats) = (Vec::new(), Vec::new());
    let mut clock = Clock::at(0.0, 150.0);
    p.setze_regler(RIDE, 1.0);
    play_until(&mut p, &mut clock, 8.0, &x, &mut y, &mut beats);
    p.setze_regler(RIDE, 0.0);
    p.setze_regler(RIDE_BARS, 1.0);                                   // 64 bars
    play_until(&mut p, &mut clock, 13.0, &x, &mut y, &mut beats);
    p.setze_regler(RIDE, 1.0);                                        // starts at beat 16
    play_until(&mut p, &mut clock, 36.0, &x, &mut y, &mut beats);
    let slow = rms_beats(&y, &beats, 16.0 + TEAR + 1.0, 16.0 + TEAR + 2.0);
    assert!(slow < 0.05, "after four bars a ride over 64 bars has hardly begun: {slow}");
}

/// Picking Band in place of SEM must not take the sound away: within 4 dB as the ear weighs it, at the start values on a loud record.
#[test]
fn the_band_pass_is_not_far_below_the_low_pass() {
    let x = loud_master(140.0, 8.0);
    let level = |ty: f32| weighted_db(&run(&mut lade(&[(TYPE, ty)]), &mut Clock::at(0.0, 140.0), &x).0);
    let (sem, band) = (level(SEM), level(1.0));
    println!("MESS SEM {sem:.1} dB, Band {band:.1} dB (weighted, loud record, panel start values)");
    assert!(sem - band < 4.0, "Band is {:.1} dB below SEM", sem - band);
}

#[test]
fn every_knob_does_something() {
    let x = rauschen(48_000 * 10, 0.3);
    // a ride that runs (switched on before the first bar line, 4 bars at 150 BPM end at 8 s), a gate that works, resonance to hear
    let base: Vec<(usize, f32)> = vec![(RIDE, 1.0), (RIDE_BARS, FOUR_BARS), (GATE, 0.5), (RESO, 0.6), (RIDE_DEPTH, 0.6)];
    let render = |extra: (usize, f32)| {
        let mut k = base.clone();
        k.push(extra);
        run(&mut lade(&k), &mut Clock::at(0.0, 150.0), &x).0
    };
    for nr in 1..=32usize {
        let (a, b) = (render((nr, 0.0)), render((nr, 1.0)));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p - q).abs()));
        assert!(d > 0.005, "knob {nr} is dead: {d}");
    }
}

#[test]
fn silence_after_the_tail_at_every_extreme() {
    let mut x = rauschen(48_000, 0.8);
    x.resize(48_000 * 5, 0.0);
    for ty in [0.0f32, 1.0 / 3.0, SEM, 1.0] {
        for cutoff in [0.0f32, 0.5, 1.0] {
            let k = [(TYPE, ty), (CUTOFF, cutoff), (RESO, 1.0), (RIDE, 1.0), (RIDE_RESO, 1.0), (RIDE_BARS, FOUR_BARS), (DRIVE, 1.0), (OUTPUT, 1.0)];
            let (y, _) = run(&mut lade(&k), &mut Clock::at(0.0, 140.0), &x);
            let tail = peak(&y[48_000 * 4..]);
            assert!(tail < 1e-4, "type {ty} cutoff {cutoff}: rings on at {tail}");
        }
    }
}

#[test]
fn bounded_and_without_dc_on_hot_input() {
    let x: Vec<f32> = rauschen(48_000 * 4, 1.0);
    for ty in [0.0f32, 1.0 / 3.0, SEM, 1.0] {
        let k = [(TYPE, ty), (RESO, 1.0), (DRIVE, 1.0), (CUTOFF, 0.6), (OUTPUT, 0.5)];
        let (y, _) = run(&mut lade(&k), &mut Clock::at(0.0, 140.0), &x);
        let dc = (y.iter().map(|v| f64::from(*v)).sum::<f64>() / y.len() as f64).abs();
        assert!(peak(&y) <= 2.5 && dc < 0.02, "type {ty}: peak {} dc {dc}", peak(&y));
    }
}

#[test]
fn riding_the_knobs_does_not_click() {
    let x = sine(100.0, 48_000 * 2, 0.3);
    for nr in [CUTOFF, RESO, DEPTH, GATE, GLIDE, DRIVE, TYPE, RATE, LENGTH, MIX, OUTPUT] {
        let mut p = lade(&[(CUTOFF, 0.8), (RESO, 0.5), (GATE, 0.5)]);
        let mut clock = Clock::at(0.0, 150.0);
        let mut y = Vec::new();
        for (i, block) in x.chunks(BLOCK).enumerate() {
            // a full turn there and back four times a second
            let t = (i as f32 * BLOCK as f32 / 12_000.0).fract();
            p.setze_regler(nr, 1.0 - (2.0 * t - 1.0).abs());
            y.extend(run(&mut p, &mut clock, block).0);
        }
        println!("MESS fx-filter-motion knob {nr} ridden: largest step {:.4}", largest_step(&y));
        assert!(largest_step(&y) < 0.1, "knob {nr} clicks: {}", largest_step(&y));
    }
}

#[test]
fn a_hard_gate_ramps_instead_of_clicking() {
    let x = sine(100.0, 48_000 * 4, 0.5);
    let (y, _) = run(&mut lade(&gate_only(&PATTERN, SIXTEENTH, 16)), &mut Clock::at(0.0, 150.0), &x);
    assert!(largest_step(&y) < 0.03, "{}", largest_step(&y));
}

#[test]
fn glide_slides_between_steps() {
    let x = sine(1000.0, 48_000 * 2, 0.3);
    let level = |glide: f32| {
        let mut k = gate_only(&PATTERN, SIXTEENTH, 16);
        k.push((GLIDE, glide));
        let (y, beats) = run(&mut lade(&k), &mut Clock::at(0.0, 120.0), &x);
        rms_beats(&y, &beats, 0.26, 0.30)   // the start of the first shut step
    };
    let (hard, soft) = (level(0.0), level(1.0));
    assert!(hard < 0.03 && soft > 0.08, "glide: {hard} {soft}");
}

#[test]
fn without_allocation() {
    echtzeitpfad_ohne_allokation(&rauschen(96_000, 0.5), || lade(&[(RIDE, 1.0)]), 32, |v| v);
}

#[test]
fn a_reset_renders_like_a_fresh_load() {
    let x = rauschen(96_000, 0.4);
    let k = [(RIDE, 1.0f32), (RIDE_BARS, EIGHT_BARS), (TYPE, 1.0 / 3.0), (GATE, 0.7)];
    let soll = run(&mut lade(&k), &mut Clock::at(0.0, 140.0), &x).0;
    let mut used = lade(&k);
    run(&mut used, &mut Clock::at(0.0, 140.0), &x);
    used.zuruecksetzen();
    let ist = run(&mut used, &mut Clock::at(0.0, 140.0), &x).0;
    assert!(soll.iter().zip(&ist).all(|(a, b)| a.to_bits() == b.to_bits()), "a reset differs from a fresh load");
}

/// Cost next to a device that ships (Chaos Filter), measured in turns in the same run: on a shared machine the two numbers move together,
/// the ratio is what counts.
#[test]
fn cost_at_48_khz() {
    let x = rauschen(48_000, 0.4);
    let chaos = include_str!("../demos/fx-filter-chaos.json");
    let (mut best, mut reference) = (f64::MAX, f64::MAX);
    for _ in 0..7 {
        let time = |p: &mut baukasten_dsp::Programm| {
            let a = std::time::Instant::now();
            run(p, &mut Clock::at(0.0, 140.0), &x);
            a.elapsed().as_nanos() as f64 / x.len() as f64
        };
        best = best.min(time(&mut lade(&[(RIDE, 1.0)])));
        reference = reference.min(time(&mut baukasten_dsp::uebersetze(chaos, SR as f32).unwrap()));
    }
    println!("MESS cost fx-filter-motion: {best:.0} ns/sample = {:.2} % of one core at 48 kHz; fx-filter-chaos {reference:.0} ns, ratio {:.2}",
             best * SR / 1e7, best / reference);
}

#[test]
fn off_and_on_within_one_bar_runs_the_ride_again_from_the_next_bar_line() {
    let x = sine(2000.0, 24 * 48_000, 0.3);
    let mut p = lade(&ride_only(FOUR_BARS, 0.0));
    let mut clock = Clock::at(0.0, 150.0);
    let (mut y, mut beats) = (Vec::new(), Vec::new());
    play_until(&mut p, &mut clock, 1.5, &x, &mut y, &mut beats);
    p.setze_regler(RIDE, 1.0);                                        // runs from beat 4, at the top from beat 20
    play_until(&mut p, &mut clock, 25.0, &x, &mut y, &mut beats);
    p.setze_regler(RIDE, 0.0);                                        // off and on again before the line on beat 28
    play_until(&mut p, &mut clock, 26.0, &x, &mut y, &mut beats);
    p.setze_regler(RIDE, 1.0);
    play_until(&mut p, &mut clock, 48.0, &x, &mut y, &mut beats);
    let waiting = rms_beats(&y, &beats, 26.2, 27.9);
    assert!(waiting < 0.002, "switched on again the filter stays shut up to the bar line: {waiting}");
    let early = rms_beats(&y, &beats, 28.5, 29.0);
    let top = rms_beats(&y, &beats, 28.0 + TEAR + 1.0, 28.0 + TEAR + 2.0);
    assert!(early < 0.01 && top > 0.18, "the ride climbs again from the bottom: {early} then {top}");
}
