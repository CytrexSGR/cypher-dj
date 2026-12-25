//! Pump (demos/fx-pump.json, built by `build_motion.py`): tempo-locked volume shaping without a kick to listen to.
//! Pins: the duck sits on the beat (load in mid bar, tempo change, jump), Depth 0 and Mix 0 are the input bit for bit, the rates, Hold,
//! Offset, the curve from soft to hard, the low and high band, every knob acts, silence, no click, no allocation.
mod clock_fx;
mod signals;
mod alloc_counter;

use alloc_counter::echtzeitpfad_ohne_allokation;
use clock_fx::*;
use signals::rauschen;

const GRAPH: &str = include_str!("../demos/fx-pump.json");
const PANEL: &str = include_str!("../paneele/fx-pump.json");

const DEPTH: usize = 1;
const RATE: usize = 2;
const CURVE: usize = 3;
const HOLD: usize = 4;
const OFFSET: usize = 5;
const BAND: usize = 6;
const CROSSOVER: usize = 7;
const MIX: usize = 8;
const OUTPUT: usize = 9;
const NAMES: [&str; 9] = ["Depth", "Rate", "Curve", "Hold", "Offset", "Band", "Crossover", "Mix", "Output"];
const PERIODS: [f64; 8] = [0.25, 1.0 / 3.0, 0.5, 0.75, 1.0, 1.5, 2.0, 4.0];
const QUARTER: f32 = 4.0 / 7.0;

fn lade(k: &[(usize, f32)]) -> baukasten_dsp::Programm { load(GRAPH, PANEL, k) }

/// Full depth, the straight curve: the gain is the position inside the period.
fn straight(rate: f32) -> Vec<(usize, f32)> {
    vec![(DEPTH, 1.0), (RATE, rate), (CURVE, 0.5), (HOLD, 0.0), (OFFSET, 0.5), (BAND, 0.0), (MIX, 1.0), (OUTPUT, 0.5)]
}

/// The level of a tone at position `u` of the period that starts at beat `from`, relative to the tone itself.
fn gain_at(y: &[f32], beats: &[f64], from: f64, period: f64, u: f64) -> f32 {
    rms_beats(y, beats, from + (u - 0.02) * period, from + (u + 0.02) * period) / (0.3 / 2f32.sqrt())
}

/// Every whole period inside the render: low right after the beat, half way up in the middle, nearly full before the next beat.
fn check_pump(y: &[f32], beats: &[f64], period: f64, what: &str) {
    let first = (beats[0] / period).ceil() as i64 + 1;
    let last = (beats[beats.len() - 1] / period).floor() as i64 - 1;
    assert!(last - first >= 2, "{what}: too few periods");
    for n in first..=last {
        let from = n as f64 * period;
        for (u, want) in [(0.2, 0.2f32), (0.5, 0.5), (0.9, 0.9)] {
            let is = gain_at(y, beats, from, period, u);
            assert!((is - want).abs() < 0.07, "{what}: period {n} at {u}: gain {is}, expected {want}");
        }
    }
}

#[test]
fn loads_as_an_effect_with_named_knobs() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0);
    let mut pairs: Vec<(usize, String)> = p.regler_namen.clone();
    pairs.sort_by_key(|x| x.0);
    assert_eq!(pairs.iter().map(|x| x.1.as_str()).collect::<Vec<_>>(), NAMES);
}

/// An effect graph names no start values of its own: an insert stage keeps its knobs at the 0.5 fill, the panel pushes the start values.
#[test]
fn the_panel_names_a_start_value_for_every_knob_and_the_graph_none() {
    assert_eq!(start_values(PANEL).len(), NAMES.len());
    let defaults = baukasten_dsp::uebersetze(GRAPH, SR as f32).unwrap().regler_vorgaben();
    assert!(defaults.iter().all(|&v| v == 0.5), "{defaults:?}");
}

#[test]
fn depth_zero_and_mix_zero_are_the_input_bit_for_bit() {
    let x = rauschen(96_000, 0.5);
    for k in [vec![(DEPTH, 0.0)], vec![(MIX, 0.0), (DEPTH, 1.0)]] {
        let mut k = k;
        k.extend([(BAND, 0.0), (OUTPUT, 0.5)]);
        let (y, _) = run(&mut lade(&k), &mut Clock::at(1.3, 140.0), &x);
        assert!(x.iter().zip(&y).all(|(a, b)| a.to_bits() == b.to_bits()), "{k:?} changes the signal");
    }
}

#[test]
fn the_duck_sits_on_the_beat_of_the_clock() {
    let x = sine(1000.0, 4 * 48_000, 0.3);
    for start in [0.0, 5.37, 8191.9] {
        let (y, beats) = run(&mut lade(&straight(QUARTER)), &mut Clock::at(start, 137.0), &x);
        check_pump(&y, &beats, 1.0, &format!("from beat {start}"));
    }
}

#[test]
fn the_duck_holds_through_a_tempo_change_and_a_jump() {
    let x = sine(1000.0, 3 * 48_000, 0.3);
    let mut p = lade(&straight(QUARTER));
    let mut clock = Clock::at(2.6, 128.0);
    let (y, beats) = run(&mut p, &mut clock, &x);
    check_pump(&y, &beats, 1.0, "128 BPM");
    clock.bpm = 172.0;
    let (y, beats) = run(&mut p, &mut clock, &x);
    check_pump(&y, &beats, 1.0, "after the change to 172 BPM");
    clock.beat = 700.45;
    let (y, beats) = run(&mut p, &mut clock, &x);
    check_pump(&y, &beats, 1.0, "after a jump");
}

#[test]
fn every_rate_has_its_period() {
    let x = sine(2000.0, 12 * 48_000, 0.3);
    for (i, period) in PERIODS.iter().enumerate() {
        let (y, beats) = run(&mut lade(&straight(i as f32 / 7.0)), &mut Clock::at(0.0, 140.0), &x);
        check_pump(&y, &beats, *period, &format!("rate {i}"));
    }
}

#[test]
fn hold_keeps_it_down_and_offset_moves_it() {
    let x = sine(1000.0, 4 * 48_000, 0.3);
    let render = |extra: &[(usize, f32)]| {
        let mut k = straight(QUARTER);
        k.extend_from_slice(extra);
        run(&mut lade(&k), &mut Clock::at(0.0, 120.0), &x)
    };
    let (y, beats) = render(&[(HOLD, 1.0)]);   // half of the period stays down
    assert!(gain_at(&y, &beats, 3.0, 1.0, 0.25) < 0.02 && gain_at(&y, &beats, 3.0, 1.0, 0.45) < 0.02, "hold does not hold");
    assert!((gain_at(&y, &beats, 3.0, 1.0, 0.75) - 0.5).abs() < 0.07, "after the hold the rise fills the rest");
    assert!(gain_at(&y, &beats, 3.0, 1.0, 0.96) < 1.02, "the rise overshoots");
    let (y, beats) = render(&[(OFFSET, 1.0)]);   // a quarter period later
    assert!(gain_at(&y, &beats, 3.0, 1.0, 0.28) < 0.1 && gain_at(&y, &beats, 3.0, 1.0, 0.2) > 0.85, "offset + does not duck later");
    let (y, beats) = render(&[(OFFSET, 0.0)]);   // a quarter period earlier
    assert!(gain_at(&y, &beats, 3.0, 1.0, 0.78) < 0.1, "offset - does not duck earlier");
}

#[test]
fn the_curve_runs_from_soft_to_hard() {
    let x = sine(1000.0, 4 * 48_000, 0.3);
    let level = |curve: f32| {
        let mut k = straight(QUARTER);
        k.push((CURVE, curve));
        let (y, beats) = run(&mut lade(&k), &mut Clock::at(0.0, 120.0), &x);
        (rms_beats(&y, &beats, 2.0, 6.0), gain_at(&y, &beats, 3.0, 1.0, 0.3))
    };
    let (soft, mid, hard) = (level(0.0), level(0.5), level(1.0));
    println!("MESS pump curve: soft {soft:?} straight {mid:?} hard {hard:?}");
    assert!(soft.0 > mid.0 * 1.2 && mid.0 > hard.0 * 1.2, "not louder to quieter: {soft:?} {mid:?} {hard:?}");
    assert!(soft.1 > 0.55 && hard.1 < 0.05, "soft is back early, hard stays down: {soft:?} {hard:?}");
}

#[test]
fn low_and_high_move_only_their_band() {
    // a bass tone and a high tone; measure each by its correlation with itself
    let n = 4 * 48_000;
    let (lo, hi) = (sine(50.0, n, 0.3), sine(6000.0, n, 0.2));
    let x: Vec<f32> = lo.iter().zip(&hi).map(|(a, b)| a + b).collect();
    let amplitude = |y: &[f32], beats: &[f64], hz: f64, from: f64, to: f64| {
        let (mut s, mut c, mut m) = (0.0f64, 0.0f64, 0usize);
        for (i, v) in y.iter().enumerate() {
            if beats[i] >= from && beats[i] < to {
                let w = std::f64::consts::TAU * hz * i as f64 / SR;
                s += f64::from(*v) * w.sin();
                c += f64::from(*v) * w.cos();
                m += 1;
            }
        }
        (2.0 * (s * s + c * c).sqrt() / m as f64) as f32
    };
    for (band, low_down, high_down) in [(0.5f32, true, false), (1.0f32, false, true)] {
        let mut k = straight(6.0 / 7.0);   // half notes: long enough to measure 50 Hz
        k.extend([(BAND, band), (CROSSOVER, 0.4), (HOLD, 1.0)]);
        let (y, beats) = run(&mut lade(&k), &mut Clock::at(0.0, 120.0), &x);
        let (l, h) = (amplitude(&y, &beats, 50.0, 2.2, 2.9), amplitude(&y, &beats, 6000.0, 2.2, 2.9));
        assert_eq!(l < 0.03, low_down, "band {band}: low {l}");
        assert_eq!(h < 0.03, high_down, "band {band}: high {h}");
    }
}

#[test]
fn every_knob_does_something() {
    let x = rauschen(48_000 * 4, 0.3);
    let render = |extra: (usize, f32)| {
        let k = [(DEPTH, 0.8), (BAND, 0.5), extra];
        run(&mut lade(&k), &mut Clock::at(0.0, 150.0), &x).0
    };
    for nr in 1..=NAMES.len() {
        let (a, b) = (render((nr, 0.0)), render((nr, 1.0)));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p - q).abs()));
        assert!(d > 0.005, "knob {nr} ({}) is dead: {d}", NAMES[nr - 1]);
    }
}

#[test]
fn silence_stays_silence() {
    let x = vec![0.0f32; 48_000];
    for band in [0.0f32, 0.5, 1.0] {
        let (y, _) = run(&mut lade(&[(BAND, band), (DEPTH, 1.0), (OUTPUT, 1.0)]), &mut Clock::at(0.0, 140.0), &x);
        assert_eq!(peak(&y), 0.0, "band {band}");
    }
}

#[test]
fn the_wrap_and_riding_the_knobs_do_not_click() {
    let x = sine(100.0, 48_000 * 2, 0.3);
    let (y, _) = run(&mut lade(&straight(QUARTER)), &mut Clock::at(0.0, 150.0), &x);
    println!("MESS pump wrap at full depth: largest step {:.4} (tone alone {:.4})", largest_step(&y), largest_step(&x));
    assert!(largest_step(&y) < 0.015, "the wrap clicks: {}", largest_step(&y));
    for nr in 1..=NAMES.len() {
        let mut p = lade(&[(DEPTH, 0.8), (BAND, 0.5)]);
        let mut clock = Clock::at(0.0, 150.0);
        let mut y = Vec::new();
        for (i, block) in x.chunks(BLOCK).enumerate() {
            let t = (i as f32 * BLOCK as f32 / 12_000.0).fract();
            p.setze_regler(nr, 1.0 - (2.0 * t - 1.0).abs());
            y.extend(run(&mut p, &mut clock, block).0);
        }
        println!("MESS pump knob {nr} ridden: largest step {:.4}", largest_step(&y));
        assert!(largest_step(&y) < 0.1, "knob {nr} clicks: {}", largest_step(&y));
    }
}

#[test]
fn without_allocation() {
    echtzeitpfad_ohne_allokation(&rauschen(96_000, 0.5), || lade(&[]), NAMES.len(), |v| v);
}
