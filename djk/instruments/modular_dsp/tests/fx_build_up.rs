//! Build Up (demos/fx-build-up.json, built by `build_buildup.py` around the `buildup` block): one switch that builds to a drop.
//! Pins: the sound passes bit for bit while nothing runs and from the drop on; the start on the bar line (a sixteenth late still counts);
//! tap, hold and a second press; tempo changes and jumps of the host beat; the gap; no low end at the end of the build; never over
//! -1 dBFS on a loud record; the riser stays under the music; no click; silence in gives silence out; no allocation.
mod clock_fx;
mod signals;
mod alloc_counter;

use alloc_counter::echtzeitpfad_ohne_allokation;
use baukasten_dsp::Programm;
use clock_fx::*;
use signals::rauschen;

const GRAPH: &str = include_str!("../demos/fx-build-up.json");
const PANEL: &str = include_str!("../paneele/fx-build-up.json");

const FIRE: usize = 1;
const BARS: usize = 2;
const FILTER: usize = 3;
const RISER: usize = 4;
const ROLL: usize = 5;
const SPACE: usize = 6;
const GAP: usize = 7;
const MIX: usize = 8;
const CURVE: usize = 9;
const TONE: usize = 10;
const NAMES: [&str; 10] = ["Fire", "Bars", "Filter", "Riser", "Roll", "Space", "Gap", "Mix", "Curve", "Tone"];

/// selector positions
const ONE_BAR: f32 = 0.0;
const TWO_BARS: f32 = 0.2;
const EIGHT_BARS: f32 = 0.6;
const NO_GAP: f32 = 0.0;
const HALF_BEAT: f32 = 0.5;
const BAR_GAP: f32 = 1.0;
const NO_ROLL: f32 = 0.0;

/// 2 ms in beats at 150 BPM: the way back to the dry signal ends on the drop
const FADE_BEATS: f64 = 96.0 * 150.0 / 60.0 / SR;

fn lade(k: &[(usize, f32)]) -> Programm { load(GRAPH, PANEL, k) }

/// Runs `x` under the clock and turns knobs at given beats (`(beat, knob, value)` in ascending order); left side and beats.
fn play(p: &mut Programm, clock: &mut Clock, x: &[f32], events: &[(f64, usize, f32)]) -> (Vec<f32>, Vec<f64>) {
    let (mut y, mut beats) = (Vec::with_capacity(x.len()), Vec::with_capacity(x.len()));
    let mut next = 0;
    for block in x.chunks(BLOCK) {
        let bps = clock.per_sample();
        p.setze_takt(clock.beat, bps);
        for (i, &v) in block.iter().enumerate() {
            let beat = clock.beat + i as f64 * bps;
            while next < events.len() && beat >= events[next].0 {
                p.setze_regler(events[next].1, events[next].2);
                next += 1;
            }
            p.setze_eingang(v, v);
            y.push(p.sample_stereo().0);
            beats.push(beat);
        }
        clock.beat += block.len() as f64 * bps;
    }
    (y, beats)
}

/// a press of Fire at `at`, let go `held` beats later
fn press(at: f64, held: f64) -> [(f64, usize, f32); 2] { [(at, FIRE, 1.0), (at + held, FIRE, 0.0)] }
fn tap(at: f64) -> [(f64, usize, f32); 2] { press(at, 0.3) }

/// broadband input that is never exactly zero, so "the same" means the same signal
fn music(beats: f64, bpm: f64) -> Vec<f32> { loud_master(bpm, beats) }

/// the beats of the first and the last sample that differ from the input
fn changed(x: &[f32], y: &[f32], beats: &[f64]) -> Option<(f64, f64)> {
    let mut d = x.iter().zip(y).zip(beats).filter(|((a, b), _)| a.to_bits() != b.to_bits()).map(|(_, b)| *b);
    let first = d.next()?;
    Some((first, d.last().unwrap_or(first)))
}

/// a build that must start on `start` and be gone on `drop`
fn expect_span(x: &[f32], y: &[f32], beats: &[f64], start: f64, drop: f64, what: &str) {
    let (first, last) = changed(x, y, beats).unwrap_or_else(|| panic!("{what}: nothing happened"));
    assert!(first >= start - 1e-6 && first < start + 0.3, "{what}: starts at beat {first}, not {start}");
    assert!(last < drop && last > drop - 0.3, "{what}: back at beat {last}, not {drop}");
}

#[test]
fn loads_as_an_effect_with_named_knobs() {
    let p = lade(&[]);
    assert!(p.hat_eingang());
    assert_eq!(p.latenz(), 0);
    let mut named: Vec<(usize, String)> = p.regler_namen.iter().map(|(n, s)| (*n, s.clone())).collect();
    named.sort();
    assert_eq!(named.iter().map(|(_, s)| s.as_str()).collect::<Vec<_>>(), NAMES);
    let start = start_values(PANEL);
    assert_eq!(start.len(), NAMES.len());
    // the panel is the home of the start values: the graph keeps the 0.5 fill of an insert stage
    let g: serde_json::Value = serde_json::from_str(GRAPH).unwrap();
    assert!(g["knoten"].as_array().unwrap().iter().all(|k| k.get("vorgabe").is_none()));
    assert_eq!(start[FIRE - 1], (FIRE, 0.0), "the switch starts off");
}

#[test]
fn the_graph_without_its_panel_fires_nothing() {
    let x = music(16.0, 150.0);
    let mut p: Programm = baukasten_dsp::uebersetze(GRAPH, SR as f32).unwrap();
    let (y, beats) = play(&mut p, &mut Clock::at(0.0, 150.0), &x, &[]);
    assert_eq!(changed(&x, &y, &beats), None, "every knob at the 0.5 fill");
}

#[test]
fn nothing_running_is_the_input_bit_for_bit() {
    let x = music(16.0, 150.0);
    let (y, beats) = play(&mut lade(&[]), &mut Clock::at(0.0, 150.0), &x, &[]);
    assert_eq!(changed(&x, &y, &beats), None);
    // a switch that stands on when the graph loads is no press
    let (y, beats) = play(&mut lade(&[(FIRE, 1.0)]), &mut Clock::at(0.0, 150.0), &x, &[]);
    assert_eq!(changed(&x, &y, &beats), None, "a loaded switch fired");
    // Mix at zero: a build runs and nothing is heard of it
    let (y, beats) = play(&mut lade(&[(MIX, 0.0)]), &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
    assert_eq!(changed(&x, &y, &beats), None, "Mix 0 is the input");
}

#[test]
fn a_tap_runs_from_the_next_bar_line_to_its_end_and_the_dry_signal_returns_on_the_one() {
    let x = music(32.0, 150.0);
    let (y, beats) = play(&mut lade(&[]), &mut Clock::at(0.0, 150.0), &x, &tap(1.5));
    expect_span(&x, &y, &beats, 4.0, 20.0, "tap");
}

#[test]
fn a_press_a_sixteenth_late_counts_for_that_bar() {
    let x = music(32.0, 150.0);
    for (at, start) in [(4.0, 4.0), (4.24, 4.0), (4.3, 8.0), (3.9, 4.0)] {
        let (y, beats) = play(&mut lade(&[]), &mut Clock::at(0.0, 150.0), &x, &tap(at));
        let (first, last) = changed(&x, &y, &beats).unwrap();
        assert!(first >= f64::max(start, at) - 1e-6 && first < f64::max(start, at) + 0.3, "press at {at}: starts at {first}");
        assert!(last < start + 16.0 && last > start + 15.6, "press at {at}: back at {last}, not {}", start + 16.0);
    }
}

#[test]
fn the_length_follows_the_bars_knob() {
    let x = music(148.0, 170.0);
    for (i, bars) in [1.0, 2.0, 4.0, 8.0, 16.0, 32.0].into_iter().enumerate() {
        let (y, beats) = play(&mut lade(&[(BARS, i as f32 / 5.0)]), &mut Clock::at(0.0, 170.0), &x, &tap(1.0));
        expect_span(&x, &y, &beats, 4.0, 4.0 + 4.0 * bars, &format!("{bars} bars"));
    }
}

#[test]
fn holding_and_letting_go_drops_on_the_next_beat() {
    let x = music(32.0, 150.0);
    let run = |events: &[(f64, usize, f32)]| play(&mut lade(&[]), &mut Clock::at(0.0, 150.0), &x, events);
    // held for more than a beat: letting go in the middle of a beat drops on the next one
    let (y, beats) = run(&press(1.0, 9.5));
    expect_span(&x, &y, &beats, 4.0, 11.0, "release at 10.5");
    // a release a sixteenth after the beat counts for it: dry at once, after the 2 ms way back
    let (y, beats) = run(&press(1.0, 9.1));
    let (_, last) = changed(&x, &y, &beats).unwrap();
    assert!(last > 10.1 && last < 10.1 + FADE_BEATS + 0.001, "release at 10.1: back at {last}");
}

#[test]
fn the_hold_counts_from_the_start_of_the_build_so_an_early_press_is_never_lost() {
    let x = music(32.0, 150.0);
    let run = |events: &[(f64, usize, f32)]| play(&mut lade(&[]), &mut Clock::at(0.0, 150.0), &x, events);
    // (press, held): a beat or longer but let go before the bar, or less than a beat into the build: a tap, it runs to its end
    for (at, held) in [(1.0, 2.0), (2.9, 1.05), (1.0, 1.5), (2.9, 1.6)] {
        let (y, beats) = run(&press(at, held));
        expect_span(&x, &y, &beats, 4.0, 20.0, &format!("pressed at {at}, held {held}"));
    }
    // held a beat or more into the build: letting go drops on the next beat
    let (y, beats) = run(&press(2.9, 2.6));
    expect_span(&x, &y, &beats, 4.0, 6.0, "let go 1.5 beats into the build");
}

#[test]
fn a_press_in_the_last_beat_arms_the_next_build() {
    let x = music(48.0, 150.0);
    let run = |events: &[(f64, usize, f32)]| play(&mut lade(&[]), &mut Clock::at(0.0, 150.0), &x, events);
    // the second build starts on the one the first one ends on
    let (y, beats) = run(&[tap(1.0), tap(19.3)].concat());
    let (_, last) = changed(&x, &y, &beats).unwrap();
    assert!(last < 36.0 && last > 35.6, "no second build after a press in the last beat: back at {last}");
    let second = beats.iter().position(|b| *b >= 21.0).unwrap();
    assert!(x[second..].iter().zip(&y[second..]).any(|(a, b)| a != b));
    // and it can be held like any other: let go 3 beats into it
    let (y, beats) = run(&[tap(1.0).to_vec(), press(19.3, 4.2).to_vec()].concat());
    let (_, last) = changed(&x, &y, &beats).unwrap();
    assert!(last < 24.0 && last > 23.7, "held queued build let go at 23.5: back at {last}");
    // a second press before the drop takes the waiting one back
    let (y, beats) = run(&[tap(1.0), tap(19.1), tap(19.5)].concat());
    expect_span(&x, &y, &beats, 4.0, 20.0, "taken back");
    // two quick taps that stop a build do not start another one
    let (y, beats) = run(&[tap(1.0), tap(9.4), tap(9.75)].concat());
    expect_span(&x, &y, &beats, 4.0, 10.0, "double tap to stop");
}

#[test]
fn a_second_press_stops_a_running_build_and_takes_a_waiting_one_back() {
    let x = music(48.0, 150.0);
    let run = |events: &[(f64, usize, f32)]| play(&mut lade(&[]), &mut Clock::at(0.0, 150.0), &x, events);
    let (y, beats) = run(&[tap(1.0), tap(9.5)].concat());
    expect_span(&x, &y, &beats, 4.0, 10.0, "second tap at 9.5");
    let (y, beats) = run(&[tap(1.0), tap(2.0)].concat());
    assert_eq!(changed(&x, &y, &beats), None, "second tap before the bar line");
    // and after the end Fire works again, also on the very one of the drop
    for again in [22.0, 20.1] {
        let (y, beats) = run(&[tap(1.0), tap(again)].concat());
        let start = if again == 22.0 { 24.0 } else { 20.0 };
        let second = beats.iter().position(|b| *b >= start + 1.0).unwrap();
        assert!(x[second..].iter().zip(&y[second..]).any(|(a, b)| a != b), "no second build after a press at {again}");
        let (_, last) = changed(&x, &y, &beats).unwrap();
        assert!(last < start + 16.0 && last > start + 15.6, "second build back at {last}");
    }
}

#[test]
fn the_drop_stays_on_its_beat_through_a_tempo_change() {
    for (first, second) in [(150.0, 172.0), (172.0, 134.0)] {
        let x = rauschen(48_000 * 12, 0.4);
        let mut p = lade(&[]);
        let mut clock = Clock::at(0.0, first);
        let (mut y, mut beats) = (Vec::new(), Vec::new());
        let mut events = tap(1.0).to_vec();
        for (n, block) in x.chunks(BLOCK).enumerate() {
            if n == 48_000 * 4 / BLOCK { clock.bpm = second; }
            let (a, b) = play(&mut p, &mut clock, block, &events);
            events.retain(|e| e.0 > clock.beat);
            y.extend(a);
            beats.extend(b);
        }
        expect_span(&x, &y, &beats, 4.0, 20.0, &format!("{first} to {second} BPM"));
    }
}

#[test]
fn a_jump_of_the_beat_keeps_the_build_and_ends_it_on_a_bar_line() {
    let x = rauschen(48_000 * 16, 0.4);
    let (first, rest) = x.split_at(48_000 * 56 / 10);   // 14 beats at 150 BPM
    // (beat the clock lands on, drop): a loop wrap by three bars keeps the place in the build, a restart at zero ends on a bar line
    for (land, drop) in [(2.0, 8.0), (0.0, 8.0), (100.0, 108.0)] {
        let mut p = lade(&[]);
        let mut clock = Clock::at(0.0, 150.0);
        let (mut y, mut beats) = play(&mut p, &mut clock, first, &tap(1.0));
        assert!((clock.beat - 14.0).abs() < 0.01, "{}", clock.beat);
        let cut = y.len();
        clock.beat = land;
        let (a, b) = play(&mut p, &mut clock, rest, &[]);
        y.extend(a);
        beats.extend(b);
        let (_, last) = changed(&x[cut..], &y[cut..], &beats[cut..]).unwrap_or_else(|| panic!("landing on {land}: the build was lost"));
        assert!(last < drop && last > drop - 0.3, "landing on {land}: back at {last}, not {drop}");
    }
    // a press that still waits for its bar line waits for the next one of the new clock
    let mut p = lade(&[]);
    let mut clock = Clock::at(0.0, 150.0);
    play(&mut p, &mut clock, &first[..48_000 * 8 / 10], &tap(1.0));   // two beats
    clock.beat = 101.0;
    let (y, beats) = play(&mut p, &mut clock, rest, &[]);
    expect_span(rest, &y, &beats, 104.0, 120.0, "armed jump");
}

#[test]
fn the_gap_is_silent_without_space_and_holds_the_tail_with_it() {
    let x = music(32.0, 150.0);
    for (gap, beats_of) in [(HALF_BEAT, 0.5), (BAR_GAP, 4.0)] {
        let (y, beats) = play(&mut lade(&[(GAP, gap), (SPACE, 0.0)]), &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
        let from = 20.0 - beats_of;
        let loud = y.iter().zip(&beats).filter(|(_, b)| **b >= from + 0.02 && **b < 20.0 - FADE_BEATS).fold(0.0f32, |m, (v, _)| m.max(v.abs()));
        assert_eq!(loud, 0.0, "gap of {beats_of} beats is not silent");
        assert!(rms_beats(&y, &beats, from - 0.5, from) > 0.02, "gap of {beats_of} beats started early");
    }
    let (y, beats) = play(&mut lade(&[(GAP, BAR_GAP), (SPACE, 1.0)]), &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
    let (early, late) = (rms_beats(&y, &beats, 16.1, 17.0), rms_beats(&y, &beats, 19.0, 19.9));
    println!("MESS fx-build-up tail in a one bar gap: {early:.4} then {late:.4}");
    assert!(early > 0.005 && late < early, "no tail in the gap, or it does not die away: {early} {late}");
}

/// level below 120 Hz of the samples whose beat lies in from..to
fn low_db(y: &[f32], beats: &[f64], from: f64, to: f64) -> f64 {
    // two low-pass biquads at 120 Hz (Butterworth, 48 kHz)
    let (b, a) = ([6.1005e-5, 1.2201e-4, 6.1005e-5], [-1.977786, 0.978030]);
    let low = biquad(biquad(y.iter().map(|&v| f64::from(v)), b, a).into_iter(), b, a);
    let (mut s, mut n) = (0.0f64, 0usize);
    for (v, beat) in low.iter().zip(beats) {
        if *beat >= from && *beat < to { s += v * v; n += 1; }
    }
    10.0 * (s / n as f64 + 1e-20).log10()
}

#[test]
fn the_end_of_the_build_has_no_low_end_and_the_drop_has_all_of_it() {
    for bpm in [134.0, 145.0, 172.0] {
        let x = music(32.0, bpm);
        for filter in [0.0f32, 0.6, 1.0] {
            let (y, beats) = play(&mut lade(&[(FILTER, filter), (GAP, NO_GAP)]), &mut Clock::at(0.0, bpm), &x, &tap(1.0));
            let (end, drop) = (low_db(&y, &beats, 19.0, 19.98), low_db(&y, &beats, 20.0, 21.0));
            let kw = |from: f64, to: f64| weighted_db(&y.iter().zip(&beats).filter(|(_, b)| **b >= from && **b < to).map(|(v, _)| *v).collect::<Vec<_>>());
            println!("MESS fx-build-up {bpm} BPM filter {filter}: below 120 Hz {end:.1} dB at the end, {drop:.1} dB on the drop; last bar {:.1}, first bar {:.1} dB K-weighted",
                     kw(16.0, 20.0), kw(20.0, 24.0));
            assert!(end < drop - 15.0, "{bpm} BPM filter {filter}: low end {end:.1} against {drop:.1}");
        }
    }
}

#[test]
fn a_loud_record_never_goes_over_minus_one_dbfs() {
    // the record peaks at -1 dBFS
    let x: Vec<f32> = { let m = music(48.0, 145.0); let p = peak(&m); m.iter().map(|v| v * 0.891 / p).collect() };
    for k in [vec![], vec![(FILTER, 1.0), (RISER, 1.0), (SPACE, 1.0), (CURVE, 0.0)], vec![(FILTER, 0.0), (RISER, 1.0), (SPACE, 1.0), (TONE, 1.0)]] {
        let mut k = k;
        k.push((BARS, EIGHT_BARS));
        let (y, _) = play(&mut lade(&k), &mut Clock::at(0.0, 145.0), &x, &tap(1.0));
        println!("MESS fx-build-up {k:?}: peak {:.2} dBFS", 20.0 * peak(&y).log10());
        assert!(peak(&y) <= 0.8913, "{k:?}: peak {}", peak(&y));
        let dc = (y.iter().map(|v| f64::from(*v)).sum::<f64>() / y.len() as f64).abs();
        assert!(dc < 0.005, "{k:?}: dc {dc}");
    }
}

#[test]
fn the_riser_stays_under_the_music() {
    let x = music(40.0, 145.0);
    let base = [(BARS, EIGHT_BARS), (ROLL, NO_ROLL), (SPACE, 0.0), (FILTER, 0.0), (GAP, NO_GAP)];
    for tone in [0.0f32, 1.0] {
        let render = |riser: f32| {
            let mut k = base.to_vec();
            k.extend([(RISER, riser), (TONE, tone)]);
            play(&mut lade(&k), &mut Clock::at(0.0, 145.0), &x, &tap(1.0))
        };
        let (with, beats) = render(1.0);
        let (without, _) = render(0.0);
        let riser: Vec<f32> = with.iter().zip(&without).map(|(a, b)| a - b).collect();
        let (top, music) = (rms_beats(&riser, &beats, 34.0, 36.0), rms_beats(&x, &beats, 34.0, 36.0));
        let early = rms_beats(&riser, &beats, 5.0, 7.0);
        println!("MESS fx-build-up riser tone {tone}: {:.1} dB under the music at the top, {:.1} dB at the start", 20.0 * (top / music).log10(), 20.0 * (early / music).log10());
        assert!(top < 0.75 * music && top > 0.15 * music, "tone {tone}: riser {top} against music {music}");
        assert!(early < 0.3 * top, "tone {tone}: the riser does not rise: {early} to {top}");
    }
}

#[test]
fn the_roll_repeats_the_running_beat_ever_faster() {
    // a click on every beat, at a different height each beat: a repeat carries the height of the captured beat
    let bpm = 150.0;
    let beat = (60.0 / bpm * SR) as usize;
    let x: Vec<f32> = (0..beat * 24).map(|i| if i % beat < 200 { 0.1 + 0.02 * (i / beat) as f32 } else { 0.0 }).collect();
    // Filter at 0 still high-passes, so count bursts, not heights: onsets per beat in the last four beats of a four bar build
    let onsets = |roll: f32| {
        let (y, beats) = play(&mut lade(&[(ROLL, roll), (SPACE, 0.0), (RISER, 0.0), (FILTER, 0.0), (GAP, NO_GAP), (CURVE, 1.0)]), &mut Clock::at(0.0, bpm), &x, &tap(1.0));
        let count = |from: f64, to: f64| {
            let mut n = 0;
            let mut quiet = 1000;
            for (v, b) in y.iter().zip(&beats) {
                if v.abs() > 0.03 { if quiet > 500 && *b >= from - 0.01 && *b < to - 0.01 { n += 1; } quiet = 0; } else { quiet += 1; }
            }
            n
        };
        (count(16.0, 18.0), count(18.0, 19.0), count(19.0, 19.5), count(19.5, 20.0))
    };
    // 16..18 is one live beat and its repeat, then 1/8 for a beat, 1/16 and 1/32 for half a beat each
    assert_eq!(onsets(0.0), (2, 1, 1, 0), "no roll");
    assert_eq!(onsets(1.0 / 3.0), (2, 2, 1, 1), "up to 1/8");
    assert_eq!(onsets(2.0 / 3.0), (2, 2, 2, 2), "up to 1/16");
    assert_eq!(onsets(1.0), (2, 2, 2, 4), "up to 1/32");
}

#[test]
fn silence_in_gives_silence_out_and_the_tail_ends() {
    let zero = vec![0.0f32; 48_000 * 12];
    let (y, _) = play(&mut lade(&[(SPACE, 1.0), (RISER, 1.0), (TONE, 1.0)]), &mut Clock::at(0.0, 150.0), &zero, &tap(1.0));
    assert_eq!(peak(&y), 0.0);
    // the music stops as the build starts: what was in the roll and the room dies away, nothing stays
    let mut x = music(8.0, 150.0);
    x.truncate(48_000 * 2);
    x.resize(48_000 * 16, 0.0);
    let (y, beats) = play(&mut lade(&[(SPACE, 1.0), (RISER, 1.0)]), &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
    let after = y.iter().zip(&beats).filter(|(_, b)| **b >= 20.0).fold(0.0f32, |m, (v, _)| m.max(v.abs()));
    assert_eq!(after, 0.0, "something sounds after the drop on silence");
}

#[test]
fn neither_the_start_nor_the_drop_nor_a_release_clicks() {
    let x = sine(100.0, 48_000 * 10, 0.3);
    for events in [tap(1.0).to_vec(), press(1.0, 9.5).to_vec(), press(1.0, 9.1).to_vec()] {
        for gap in [NO_GAP, HALF_BEAT] {
            let (y, _) = play(&mut lade(&[(RISER, 0.0), (GAP, gap), (SPACE, 0.5)]), &mut Clock::at(0.0, 150.0), &x, &events);
            println!("MESS fx-build-up largest step {:.4} (gap {gap})", largest_step(&y));
            assert!(largest_step(&y) < 0.03, "a click: step {}", largest_step(&y));
        }
    }
}

#[test]
fn riding_the_knobs_does_not_click() {
    let x = sine(100.0, 48_000 * 4, 0.3);
    for nr in [BARS, FILTER, ROLL, SPACE, GAP, MIX, CURVE] {
        let mut p = lade(&[(RISER, 0.0), (BARS, TWO_BARS)]);
        let mut clock = Clock::at(0.0, 150.0);
        let (mut y, mut events) = (Vec::new(), tap(0.1).to_vec());
        for (i, block) in x.chunks(BLOCK).enumerate() {
            // a full turn there and back four times a second
            let t = (i as f32 * BLOCK as f32 / 12_000.0).fract();
            p.setze_regler(nr, 1.0 - (2.0 * t - 1.0).abs());
            y.extend(play(&mut p, &mut clock, block, &events).0);
            events.retain(|e| e.0 > clock.beat);
        }
        println!("MESS fx-build-up knob {nr} ridden: largest step {:.4}", largest_step(&y));
        assert!(largest_step(&y) < 0.1, "knob {nr} clicks: {}", largest_step(&y));
    }
}

#[test]
fn every_knob_does_something() {
    let x = music(32.0, 150.0);
    let render = |k: &[(usize, f32)]| play(&mut lade(k), &mut Clock::at(0.0, 150.0), &x, &tap(1.0)).0;
    for (nr, a, b) in [(BARS, ONE_BAR, TWO_BARS), (FILTER, 0.0, 1.0), (RISER, 0.0, 1.0), (ROLL, 0.0, 1.0), (SPACE, 0.0, 1.0),
                       (GAP, NO_GAP, BAR_GAP), (MIX, 0.3, 1.0), (CURVE, 0.0, 1.0), (TONE, 0.0, 1.0)] {
        let (p, q) = (render(&[(nr, a)]), render(&[(nr, b)]));
        let diff: Vec<f32> = p.iter().zip(&q).map(|(a, b)| a - b).collect();
        let d = weighted_db(&diff) - weighted_db(&p);
        println!("MESS fx-build-up knob {nr} from {a} to {b}: difference {d:.1} dB");
        assert!(d > -30.0, "{} does nothing", NAMES[nr - 1]);
    }
}

/// energy above 3 kHz in dB of the samples whose beat lies in from..to (two high-pass biquads, Butterworth, 48 kHz)
fn high_db(y: &[f32], beats: &[f64], from: f64, to: f64) -> f64 {
    let (b, a) = ([0.756637, -1.513274, 0.756637], [-1.454244, 0.574062]);
    let high = biquad(biquad(y.iter().map(|&v| f64::from(v)), b, a).into_iter(), b, a);
    let w: Vec<f64> = high.iter().zip(beats).filter(|(_, at)| **at >= from && **at < to).map(|(v, _)| *v).collect();
    10.0 * (w.iter().map(|v| v * v).sum::<f64>() / w.len() as f64 + 1e-20).log10()
}

#[test]
fn a_tempo_change_in_the_roll_does_not_click() {
    let x = sine(220.0, 48_000 * 10, 0.3);
    // a four bar build rolls in its last four beats, 16..20; `tempo` gives the tempo at a beat
    let render = |tempo: &dyn Fn(f64) -> f64| {
        let mut p = lade(&[(RISER, 0.0), (SPACE, 0.0), (FILTER, 0.0), (GAP, NO_GAP)]);
        let mut clock = Clock::at(0.0, tempo(0.0));
        let (mut y, mut beats) = (Vec::new(), Vec::new());
        let mut events = tap(1.0).to_vec();
        for block in x.chunks(BLOCK) {
            clock.bpm = tempo(clock.beat);
            let (a, b) = play(&mut p, &mut clock, block, &events);
            events.retain(|e| e.0 > clock.beat);
            y.extend(a);
            beats.extend(b);
        }
        (largest_step(&y), high_db(&y, &beats, 16.0, 19.9))
    };
    let (step, high) = render(&|_| 145.0);
    for (name, tempo) in [("a step down", (|b: f64| if b < 17.3 { 145.0 } else { 120.0 }) as fn(f64) -> f64),
                          ("a step up", |b| if b < 17.3 { 134.0 } else { 172.0 }),
                          ("a ramp down", |b| 145.0 - 7.0 * ((b - 16.0) / 3.0).clamp(0.0, 1.0)),
                          ("a ramp up", |b| 138.0 + 22.0 * ((b - 16.0) / 3.0).clamp(0.0, 1.0))] {
        let (s, h) = render(&tempo);
        println!("MESS fx-build-up {name} in the roll: step {s:.4} (steady {step:.4}), above 3 kHz {h:.1} dB (steady {high:.1})");
        assert!(s < 1.5 * step.max(0.012), "{name}: a click, step {s} against {step}");
        assert!(h < high + 4.0, "{name}: crackle, {h:.1} dB above 3 kHz against {high:.1}");
    }
}

/// RMS of the riser alone (the same render with the Riser control at zero taken away), beat by beat from `from` to `to`
fn riser_per_beat(x: &[f32], k: &[(usize, f32)], at: f64, from: usize, to: usize) -> Vec<f32> {
    let render = |riser: f32| {
        let mut k = k.to_vec();
        k.push((RISER, riser));
        play(&mut lade(&k), &mut Clock::at(0.0, 150.0), x, &tap(at))
    };
    let ((with, beats), (without, _)) = (render(1.0), render(0.0));
    let riser: Vec<f32> = with.iter().zip(&without).map(|(a, b)| a - b).collect();
    (from..to).map(|b| rms_beats(&riser, &beats, b as f64, b as f64 + 1.0)).collect()
}

#[test]
fn the_riser_holds_through_a_sparse_break() {
    let beat = (60.0 / 150.0 * SR) as usize;
    let noise = rauschen(beat * 40, 0.4);
    // a stab of a quarter beat every two bars
    let stabs: Vec<f32> = noise.iter().enumerate().map(|(i, v)| if i % (8 * beat) < beat / 4 { *v } else { 0.0 }).collect();
    let k = [(BARS, EIGHT_BARS), (ROLL, NO_ROLL), (SPACE, 0.0), (FILTER, 0.0), (GAP, NO_GAP)];
    // from the third beat of the build on: before that the rise itself grows by more than these bounds from beat to beat
    let per = riser_per_beat(&stabs, &k, 1.0, 8, 36);
    println!("MESS fx-build-up riser in a sparse break: {:?}", per.iter().map(|v| (20.0 * v.log10()).round()).collect::<Vec<_>>());
    assert!(per[0] > 0.0);
    for (i, w) in per.windows(2).enumerate() {
        assert!(w[1] > 0.8 * w[0] && w[1] < 1.6 * w[0], "the riser pumps at beat {}: {} then {}", 8 + i + 1, w[0], w[1]);
    }
    // the music stops just before the press: the riser still comes
    let mut stops = noise.clone();
    stops[beat * 4..].fill(0.0);
    let per = riser_per_beat(&stops, &k, 5.0, 30, 36);
    assert!(per.iter().all(|v| *v > 0.01), "no riser over a break that went silent: {per:?}");
}

#[test]
fn a_channel_silent_for_four_bars_has_no_riser() {
    let beat = (60.0 / 150.0 * SR) as usize;
    let mut x = rauschen(beat * 80, 0.4);
    x[beat * 4..].fill(0.0);
    let per = riser_per_beat(&x, &[(ROLL, NO_ROLL), (SPACE, 0.0)], 45.0, 48, 63);
    assert!(per.iter().all(|v| *v == 0.0), "a riser on a silent channel: {per:?}");
}

#[test]
fn the_roll_never_falls_silent_while_the_source_plays() {
    let beat = (60.0 / 150.0 * SR) as usize;
    let tone = sine(1_000.0, beat * 24, 0.3);
    // a four bar build rolls over 16..20. The source: (a) a stab on the second half of every beat, (b) beat 16 a rest, the rest plays
    let stabs: Vec<f32> = tone.iter().enumerate().map(|(i, v)| if i % beat >= beat / 2 && i % beat < 3 * beat / 4 { *v } else { 0.0 }).collect();
    let rest: Vec<f32> = tone.iter().enumerate().map(|(i, v)| if i / beat == 16 { 0.0 } else { *v }).collect();
    let k = [(RISER, 0.0), (SPACE, 0.0), (FILTER, 0.0), (GAP, NO_GAP)];
    for (name, x, from) in [("off-beat stabs", stabs, 16), ("a rest on the first beat of the roll", rest, 17)] {
        let (y, beats) = play(&mut lade(&k), &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
        for b in from..20 {
            let level = rms_beats(&y, &beats, b as f64, b as f64 + 1.0);
            println!("MESS fx-build-up roll, {name}: beat {b} {level:.4}");
            assert!(level > 0.02, "{name}: silent in beat {b}: {level}");
        }
    }
}

#[test]
fn each_step_of_the_roll_takes_a_fresh_beat() {
    let beat = (60.0 / 150.0 * SR) as usize;
    // every beat at its own height
    let x: Vec<f32> = sine(1_000.0, beat * 24, 1.0).iter().enumerate().map(|(i, v)| v * 0.02 * (i / beat) as f32).collect();
    let (y, beats) = play(&mut lade(&[(RISER, 0.0), (SPACE, 0.0), (FILTER, 0.0), (GAP, NO_GAP)]), &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
    // 16..18 repeats beat 16; the steps at 18 and 19 take the beat just finished (17, 18), the one at 19.5 the beat half heard (19)
    for (from, to, of) in [(17.0, 18.0, 16.0), (18.0, 19.0, 17.0), (19.0, 19.5, 18.0), (19.5, 20.0 - FADE_BEATS, 19.0)] {
        let height = rms_beats(&y, &beats, from, to) * std::f32::consts::SQRT_2 / 0.02;
        println!("MESS fx-build-up roll {from}..{to}: beat {height:.2}");
        assert!((height - of).abs() < 0.7, "{from}..{to} repeats beat {height}, not {of}");
    }
}

#[test]
fn the_gap_takes_at_most_half_the_build() {
    let x = music(16.0, 150.0);
    let (y, beats) = play(&mut lade(&[(BARS, ONE_BAR), (GAP, BAR_GAP), (SPACE, 0.0)]), &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
    assert!(rms_beats(&y, &beats, 5.0, 5.9) > 0.01, "a one bar build with a one bar gap is all silence");
    assert_eq!(rms_beats(&y, &beats, 6.05, 7.9), 0.0, "the second half is the gap");
}

#[test]
fn the_fastest_roll_is_heard_before_a_gap() {
    let x = music(32.0, 150.0);
    for gap in [0.25, HALF_BEAT, 0.75] {
        let render = |roll: f32| play(&mut lade(&[(GAP, gap), (ROLL, roll), (SPACE, 0.0), (RISER, 0.0)]), &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
        let ((fast, beats), (slow, _)) = (render(1.0), render(2.0 / 3.0));
        let end = 20.0 - [0.25, 0.5, 1.0][(gap * 4.0) as usize - 1];
        let differ = fast.iter().zip(&slow).zip(&beats).filter(|((a, b), at)| a != b && **at < end - 0.02).count();
        assert!(differ > 1000, "gap {gap}: 1/32 sounds like 1/16 ({differ} samples differ)");
    }
}

#[test]
fn without_allocation() {
    echtzeitpfad_ohne_allokation(&rauschen(192_000, 0.5), || lade(&[]), 10, |v| v);
}

#[test]
fn a_reset_renders_like_a_fresh_load() {
    let x = rauschen(48_000 * 8, 0.4);
    let k = [(TONE, 0.5f32), (SPACE, 1.0)];
    let soll = play(&mut lade(&k), &mut Clock::at(0.0, 150.0), &x, &tap(1.0)).0;
    let mut used = lade(&k);
    play(&mut used, &mut Clock::at(0.0, 150.0), &x, &tap(1.0));
    used.zuruecksetzen();
    for (n, v) in start_values(PANEL).into_iter().chain(k) { used.setze_regler(n, v); }
    let ist = play(&mut used, &mut Clock::at(0.0, 150.0), &x, &tap(1.0)).0;
    assert!(soll.iter().zip(&ist).all(|(a, b)| a.to_bits() == b.to_bits()), "a reset differs from a fresh load");
}
