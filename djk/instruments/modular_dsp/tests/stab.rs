//! `stab` (demos/stab.json, built by build_stab.py): one key plays a whole chord. Pins what the device promises, with numbers: the nine chords,
//! inversion and spread, the parallel shift, the chord being taken at the strike, the latched knobs a sequencer locks per step, the one-shot and
//! Hold envelopes, both sends closing to nothing, the mono low end and silence without a note, the velocity law, clean inversions, Shift in
//! whole semitones and the level of the factory presets on a played stab figure.
use baukasten_dsp::lautheit::{daten, lufs_fenster, presets, regel, spitze_db, Preset};
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/stab.json");
const C4: u8 = 60;

// knob numbers
const CHORD: usize = 1;
const CUTOFF: usize = 2;
const RESO: usize = 3;
const ENV: usize = 4;
const DECAY: usize = 5;
const ECHO: usize = 6;
const FEEDBACK: usize = 7;
const DRIVE: usize = 8;
const WAVE: usize = 9;
const INVERSION: usize = 10;
const SPREAD: usize = 11;
const SHIFT: usize = 12;
const DETUNE: usize = 13;
const HOLD: usize = 14;
const DROP: usize = 15;
const FALL: usize = 16;
const GRIT: usize = 17;
const SPRING: usize = 20;
const KNOBS: usize = 21;

/// semitones above the played key, per chord knob position
const CHORDS: [[i32; 4]; 9] =
    [[0, 3, 7, 12], [0, 3, 7, 10], [0, 3, 10, 14], [0, 5, 7, 12], [0, 2, 7, 12], [0, 4, 7, 11], [0, 7, 12, 19], [0, 5, 10, 15], [0, 12, 0, 12]];

fn load() -> Programm { uebersetze(GRAPH, SR).unwrap() }

/// A bare chord for pitch measurements: open filter without envelope or resonance, no detune, no dirt, no sends, held.
fn bare() -> Programm {
    let mut p = load();
    for (nr, v) in [(CUTOFF, 1.0), (RESO, 0.0), (ENV, 0.0), (DETUNE, 0.0), (GRIT, 0.0), (DRIVE, 0.0), (ECHO, 0.0), (SPRING, 0.0), (HOLD, 1.0), (WAVE, 0.0)] {
        p.setze_regler(nr, v);
    }
    p
}

fn play(p: &mut Programm, seconds: f32) -> Vec<(f32, f32)> {
    (0..(seconds * SR) as usize).map(|_| p.sample_stereo()).collect()
}

fn mono(y: &[(f32, f32)]) -> Vec<f32> { y.iter().map(|(l, r)| (l + r) / 2.0).collect() }
fn rms(y: &[f32]) -> f32 { (y.iter().map(|v| v * v).sum::<f32>() / y.len().max(1) as f32).sqrt() }
fn peak(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }

/// Amplitude of the partial `semitones` above C4 (Hann window over the whole slice).
fn partial(y: &[f32], semitones: i32) -> f32 {
    let f = 261.625_57 * (2f64).powf(semitones as f64 / 12.0);
    let n = y.len() as f64;
    let (mut re, mut im) = (0.0f64, 0.0f64);
    for (i, v) in y.iter().enumerate() {
        let w = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n).cos();
        let ph = std::f64::consts::TAU * f * i as f64 / SR as f64;
        re += *v as f64 * w * ph.cos();
        im += *v as f64 * w * ph.sin();
    }
    ((re * re + im * im).sqrt() * 4.0 / n) as f32
}

/// The steady part of one held C4.
fn held_c4(p: &mut Programm) -> Vec<f32> {
    p.note_an(C4, 0.8);
    let y = mono(&play(p, 0.8));
    y[(0.2 * SR) as usize..].to_vec()
}

#[test]
fn one_key_plays_every_chord_of_the_list() {
    for (i, tones) in CHORDS.iter().enumerate() {
        let mut p = bare();
        p.setze_regler(CHORD, i as f32 / 8.0);
        let y = held_c4(&mut p);
        let loudest = tones.iter().map(|&s| partial(&y, s)).fold(0.0f32, f32::max);
        for &s in tones {
            assert!(partial(&y, s) > 0.2 * loudest, "chord {i}: tone {s} missing ({} of {loudest})", partial(&y, s));
        }
        // the semitones of the first octave that are not in the chord stay empty (saw partials of the tones lie an octave or more up)
        for s in (1..12).filter(|s| !tones.contains(s)) {
            assert!(partial(&y, s) < 0.05 * loudest, "chord {i}: foreign tone {s} ({} of {loudest})", partial(&y, s));
        }
    }
}

#[test]
fn inversion_and_spread_move_tones_by_octaves() {
    let mut p = bare();
    p.setze_regler(INVERSION, 1.0 / 3.0);
    let y = held_c4(&mut p);
    assert!(partial(&y, 0) < 0.1 * partial(&y, 12), "first inversion: the root moved up an octave");
    let mut p = bare();
    p.setze_regler(INVERSION, 2.0 / 3.0);
    let y = held_c4(&mut p);
    assert!(partial(&y, 3) < 0.1 * partial(&y, 15), "second inversion: the third moved up too");
    let mut p = bare();
    p.setze_regler(SPREAD, 1.0 / 3.0);
    let y = held_c4(&mut p);
    assert!(partial(&y, 3) < 0.1 * partial(&y, 15), "open: the second tone is an octave up");
    let mut p = bare();
    p.setze_regler(SPREAD, 1.0);
    let y = held_c4(&mut p);
    assert!(partial(&y, -12) > 0.2 * partial(&y, 15), "deep: the root also sounds an octave down");
}

/// The tones of every chord in every inversion (semitones above the played key, close), in the order the four oscillator pairs take them (Spread
/// moves by that order). A chord with an octave doubling moves the doubling on (minor, 1st: 3 7 12 15), so that no inversion stacks two tones on
/// one pitch. Only Octave has two tones on a pitch, never three.
const INVERSIONS: [[[i32; 4]; 4]; 9] = [
    [[0, 3, 7, 12], [3, 7, 12, 15], [7, 12, 15, 19], [12, 15, 19, 24]],
    [[0, 3, 7, 10], [12, 3, 7, 10], [12, 15, 7, 10], [12, 15, 19, 10]],
    [[0, 3, 10, 14], [12, 3, 10, 14], [12, 15, 10, 14], [12, 15, 22, 14]],
    [[0, 5, 7, 12], [5, 7, 12, 17], [7, 12, 17, 19], [12, 17, 19, 24]],
    [[0, 2, 7, 12], [2, 7, 12, 14], [7, 12, 14, 19], [12, 14, 19, 24]],
    [[0, 4, 7, 11], [12, 4, 7, 11], [12, 16, 7, 11], [12, 16, 19, 11]],
    [[0, 12, 7, 19], [7, 19, 12, 24], [12, 24, 19, 31], [19, 31, 24, 36]],
    [[0, 5, 10, 15], [12, 5, 10, 15], [12, 17, 10, 15], [12, 17, 22, 15]],
    [[0, 12, 0, 12], [0, 12, 12, 24], [12, 24, 12, 24], [12, 24, 24, 36]],
];
const SPREADS: [[i32; 4]; 4] = [[0, 0, 0, 0], [0, 12, 0, 0], [0, 12, 0, 12], [-12, 12, 0, 12]];

/// Four saws at those semitones above C3, all from phase 0 as the device starts them: the reference a rendered chord is compared with.
fn saws(tones: &[i32; 4], samples: usize) -> Vec<f32> {
    let mut y = vec![0.0f32; samples];
    for &s in tones {
        let f = 130.812_78 * (2f64).powf(s as f64 / 12.0);
        for h in (1..=24).map(|h| h as f64).take_while(|h| h * f < 12_000.0) {
            let w = std::f64::consts::TAU * f * h / SR as f64;
            for (i, v) in y.iter_mut().enumerate() {
                *v += ((w * i as f64).sin() / h) as f32;
            }
        }
    }
    y
}

#[test]
fn no_inversion_stacks_two_tones_on_one_pitch() {
    // the table itself: a pitch sounds once, for Octave at most twice, in every inversion and every spread
    for (chord, inversions) in INVERSIONS.iter().enumerate() {
        for (inv, tones) in inversions.iter().enumerate() {
            for (spread, moved) in SPREADS.iter().enumerate() {
                let pitches: Vec<i32> = tones.iter().zip(moved).map(|(a, b)| a + b).collect();
                let most = pitches.iter().map(|p| pitches.iter().filter(|q| *q == p).count()).max().unwrap();
                assert!(most <= if chord == 8 { 2 } else { 1 }, "chord {chord} inversion {inv} spread {spread}: {pitches:?}");
            }
        }
    }
    // and the device plays it: every semitone from an octave under the key to four above, against the four saws of the table
    let (from, to) = ((0.05 * SR) as usize, (0.85 * SR) as usize);
    let semitones: Vec<i32> = (-12..=48).collect();
    let mut bad = Vec::new();
    for (chord, inversions) in INVERSIONS.iter().enumerate() {
        for (inv, tones) in inversions.iter().enumerate() {
            for (spread, moved) in SPREADS.iter().enumerate() {
                let mut p = bare();
                p.setze_regler(CHORD, chord as f32 / 8.0);
                p.setze_regler(INVERSION, inv as f32 / 3.0);
                p.setze_regler(SPREAD, spread as f32 / 3.0);
                p.note_an(48, 100.0 / 127.0);
                let y = mono(&play(&mut p, 0.85));
                let want: [i32; 4] = std::array::from_fn(|t| tones[t] + moved[t]);
                let reference = saws(&want, to);
                // partial() counts from C4, the chord is played on C3
                let got: Vec<f32> = semitones.iter().map(|s| partial(&y[from..to], s - 12)).collect();
                let model: Vec<f32> = semitones.iter().map(|s| partial(&reference[from..to], s - 12)).collect();
                let gain = got.iter().zip(&model).map(|(a, b)| a * b).sum::<f32>() / model.iter().map(|b| b * b).sum::<f32>();
                // in units of one saw's fundamental
                let worst = got.iter().zip(&model).zip(&semitones).map(|((a, b), s)| ((a / gain - b).abs(), *s))
                    .fold((0.0, 0), |m, x| if x.0 > m.0 { x } else { m });
                if worst.0 > 0.4 {
                    bad.push(format!("chord {chord} inversion {inv} spread {spread}: semitone {} is off by {:.2} (want {want:?})", worst.1, worst.0));
                }
            }
        }
    }
    assert!(bad.is_empty(), "{} combinations:\n{}", bad.len(), bad.join("\n"));
}

#[test]
fn shift_moves_in_whole_semitones() {
    // knob 0.62 is +2.88 st on the travel: it has to sound exactly as +3 st, in tune with the bass
    let at = |v: f32| {
        let mut p = bare();
        p.setze_regler(SHIFT, v);
        play(&mut p, 0.2);
        held_c4(&mut p)
    };
    let (between, semitone) = (at(0.62), at(0.625));
    let diff: Vec<f32> = between.iter().zip(&semitone).map(|(a, b)| a - b).collect();
    assert!(rms(&diff) < 0.001 * rms(&semitone), "difference {} of {}", rms(&diff), rms(&semitone));
}

#[test]
fn velocity_follows_the_studio_law_with_unity_at_100() {
    // the law of every instrument of the studio: velocity 40 is 12 dB under velocity 100, velocity 127 is 2 dB over it
    let level = |velocity: u8| {
        let mut p = load();
        p.note_an(C4, velocity as f32 / 127.0);
        20.0 * rms(&mono(&play(&mut p, 0.6))).log10()
    };
    let (soft, normal, hard) = (level(40), level(100), level(127));
    assert!((soft - normal + 12.0).abs() < 0.6, "velocity 40 is {:+.2} dB against 100", soft - normal);
    assert!((hard - normal - 2.0).abs() < 0.6, "velocity 127 is {:+.2} dB against 100", hard - normal);
}

/// The figure a stab is played with, two bars at 132 BPM: a sixteenth on every off-beat, A3, velocity 100. Both channels.
fn offbeat_figure(preset: &Preset) -> (Vec<f32>, Vec<f32>) {
    let mut p = load();
    p.setze_takt(0.0, 132.0 / 60.0 / SR as f64);
    for (nr, v) in &preset.regler {
        p.setze_regler(*nr, *v);
    }
    let sixteenth = (60.0 / 132.0 / 4.0 * SR).round() as usize;
    let (mut l, mut r) = (Vec::new(), Vec::new());
    for step in 0..32 {
        if step % 4 == 2 {
            p.note_an(57, 100.0 / 127.0);
        }
        if step % 4 == 3 {
            p.note_aus(57);
        }
        for _ in 0..sixteenth {
            let (a, b) = p.sample_stereo();
            l.push(a);
            r.push(b);
        }
    }
    (l, r)
}

#[test]
fn every_preset_plays_the_off_beat_figure_at_the_project_level() {
    // levelled as played, so that changing the preset in a set does not jump: the project level on the figure, not on a held chord
    let rule = regel(&daten());
    let mut all = presets("stab");
    assert!(all.len() >= 12, "{} presets read", all.len());
    // the device as it is first loaded counts too: picking the first preset must not jump either
    all.push(Preset { name: "(no preset)".to_string(), regler: Vec::new(), stifte: None });
    let mut bad = Vec::new();
    for preset in &all {
        let (l, r) = offbeat_figure(preset);
        let (lufs, peak) = (lufs_fenster(&l, &r, 0, l.len()), spitze_db(&l, &r));
        println!("FIGURE {} {lufs:.2} LUFS, peak {peak:.2} dBFS", preset.name);
        if (lufs - rule.ziel_lufs).abs() > 1.0 || peak > rule.akkord_spitze_dbfs {
            bad.push(format!("{}: {lufs:.2} LUFS, peak {peak:.2} dBFS", preset.name));
        }
    }
    assert!(bad.is_empty(), "{} presets off the level on the figure:\n{}", bad.len(), bad.join("\n"));
}

#[test]
fn every_preset_is_mono_below_120_hz() {
    // the side at least 14 dB under the mid below 120 Hz, on A2 (the lowest register the pads and steps reach for)
    // a Butterworth low-pass of fourth order at 120 Hz (two biquads), then the energy of the whole line
    let low = |x: Vec<f32>| {
        let w = std::f64::consts::TAU * 120.0 / SR as f64;
        let mut y: Vec<f64> = x.into_iter().map(|v| v as f64).collect();
        for q in [0.541_196, 1.306_563] {
            let alpha = w.sin() / (2.0 * q);
            let (b0, a0, a1, a2) = ((1.0 - w.cos()) / 2.0, 1.0 + alpha, -2.0 * w.cos(), 1.0 - alpha);
            let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
            for v in &mut y {
                let out = (b0 * *v + 2.0 * b0 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
                (x2, x1, y2, y1) = (x1, *v, y1, out);
                *v = out;
            }
        }
        y.iter().map(|v| v * v).sum::<f64>()
    };
    let beat = 60.0 / 132.0;
    let mut bad = Vec::new();
    for preset in presets("stab") {
        let mut p = load();
        p.setze_takt(0.0, 132.0 / 60.0 / SR as f64);
        for (nr, v) in &preset.regler {
            p.setze_regler(*nr, *v);
        }
        // an off-beat line of four beats on A2 and one second of tail
        let mut y = Vec::new();
        for _ in 0..4 {
            y.extend(play(&mut p, 0.5 * beat));
            p.note_an(45, 100.0 / 127.0);
            y.extend(play(&mut p, 0.4 * beat));
            p.note_aus(45);
            y.extend(play(&mut p, 0.1 * beat));
        }
        y.extend(play(&mut p, 1.0));
        let mid = low(y.iter().map(|(l, r)| (l + r) / 2.0).collect());
        let side = low(y.iter().map(|(l, r)| (l - r) / 2.0).collect());
        let db = 10.0 * (side / mid).log10();
        println!("LOW {} side {db:.1} dB", preset.name);
        if db > -14.0 {
            bad.push(format!("{}: {db:.1} dB", preset.name));
        }
    }
    assert!(bad.is_empty(), "side against mid below 120 Hz:\n{}", bad.join("\n"));
}

#[test]
fn shift_moves_the_whole_chord_in_parallel() {
    let mut p = bare();
    p.setze_regler(SHIFT, 0.5 + 5.0 / 24.0);
    let y = held_c4(&mut p);
    for s in [5, 8, 12, 17] {
        assert!(partial(&y, s) > 0.2 * partial(&y, 5), "shifted tone {s} missing");
    }
    assert!(partial(&y, 3) < 0.1 * partial(&y, 8), "the unshifted third is gone");
}

#[test]
fn the_chord_is_taken_at_the_strike() {
    let mut p = bare();
    p.note_an(C4, 0.8);
    play(&mut p, 0.2);
    p.setze_regler(CHORD, 5.0 / 8.0); // maj7 while the minor chord rings
    let y = mono(&play(&mut p, 0.6));
    assert!(partial(&y, 3) > 10.0 * partial(&y, 4), "a ringing chord keeps its third");
    p.note_aus(C4);
    play(&mut p, 1.0);
    let y = held_c4(&mut p);
    assert!(partial(&y, 4) > 10.0 * partial(&y, 3), "the next strike takes the new chord");
}

#[test]
fn chord_inversion_and_spread_are_latched_for_step_locks() {
    let p = load();
    let latched = p.rastende();
    assert_eq!(latched, 1 << (CHORD - 1) | 1 << (INVERSION - 1) | 1 << (SPREAD - 1));
}

#[test]
fn a_tap_plays_the_whole_decay_and_hold_keeps_it_up() {
    // a tap of 30 ms and a key held for the whole time give the same stab with Hold at 0
    let level = |hold: f32, tap: bool| {
        let mut p = load();
        for (nr, v) in [(HOLD, hold), (ECHO, 0.0), (SPRING, 0.0), (DECAY, 0.7)] {
            p.setze_regler(nr, v);
        }
        p.note_an(C4, 0.8);
        let mut y = play(&mut p, 0.03);
        if tap {
            p.note_aus(C4);
        }
        y.extend(play(&mut p, 1.5));
        let m = mono(&y);
        (rms(&m[(0.1 * SR) as usize..(0.2 * SR) as usize]), rms(&m[(1.2 * SR) as usize..]))
    };
    let (tap, held) = (level(0.0, true), level(0.0, false));
    assert!(tap.0 > 0.6 * held.0, "a tap still has its body after 100 ms: {tap:?} {held:?}");
    assert!(held.1 < 0.05 * held.0, "without Hold the chord dies under a held key: {held:?}");
    let organ = level(1.0, false);
    assert!(organ.1 > 0.7 * organ.0, "with Hold the chord stays: {organ:?}");
    let organ_tap = level(1.0, true);
    assert!(organ_tap.1 < 0.05 * organ.0, "and stops when the key is let go: {organ_tap:?}");
}

#[test]
fn with_both_sends_closed_the_chord_ends_in_silence() {
    let mut p = load();
    p.setze_regler(ECHO, 0.0);
    p.setze_regler(SPRING, 0.0);
    p.note_an(C4, 0.8);
    play(&mut p, 0.1);
    p.note_aus(C4);
    play(&mut p, 2.5);
    assert!(peak(&play(&mut p, 0.5)) < 1e-6);
}

#[test]
fn the_echo_at_full_feedback_dies_away() {
    let mut p = load();
    p.setze_takt(0.0, 132.0 / 60.0 / SR as f64);
    for (nr, v) in [(ECHO, 1.0), (FEEDBACK, 1.0), (SPRING, 1.0), (RESO, 1.0), (DRIVE, 1.0)] {
        p.setze_regler(nr, v);
    }
    p.note_an(C4, 1.0);
    let mut early = play(&mut p, 0.2);
    p.note_aus(C4);
    early.extend(play(&mut p, 3.8));
    assert!(peak(&early) < 1.2, "peak {}", peak(&early));
    play(&mut p, 36.0);
    let late = mono(&play(&mut p, 1.0));
    assert!(rms(&late) < 0.002, "the tail ends: rms {}", rms(&late));
}

#[test]
fn no_note_no_sound() {
    let mut p = load();
    for nr in 1..=KNOBS {
        p.setze_regler(nr, 1.0);
    }
    assert_eq!(peak(&play(&mut p, 1.0)), 0.0);
}

#[test]
fn below_120_hz_both_sides_are_the_same() {
    let mut p = load();
    for (nr, v) in [(DETUNE, 1.0), (SPREAD, 1.0), (ECHO, 0.6), (SPRING, 0.6), (HOLD, 1.0)] {
        p.setze_regler(nr, v);
    }
    p.note_an(36, 0.8);
    let y = play(&mut p, 2.0);
    // two one-pole low-passes at 100 Hz isolate the low band of mid and side
    let k = 1.0 - (-std::f32::consts::TAU * 100.0 / SR).exp();
    let low = |x: Vec<f32>| {
        let (mut a, mut b) = (0.0f32, 0.0f32);
        x.into_iter().map(|v| { a += k * (v - a); b += k * (a - b); b }).collect::<Vec<_>>()
    };
    let mid = low(y.iter().map(|(l, r)| (l + r) / 2.0).collect());
    let side = low(y.iter().map(|(l, r)| (l - r) / 2.0).collect());
    assert!(rms(&side) < 0.2 * rms(&mid), "side {} against mid {}", rms(&side), rms(&mid));
}

#[test]
fn every_knob_is_audible_over_its_range() {
    // two strikes at 132 BPM with echo, spring and some detune up, so that every knob has something to act on
    let render = |nr: usize, v: f32| {
        let mut p = load();
        p.setze_takt(0.0, 132.0 / 60.0 / SR as f64);
        for (n, w) in [(ECHO, 0.5), (FEEDBACK, 0.5), (SPRING, 0.4), (CUTOFF, 0.4), (RESO, 0.4)] {
            p.setze_regler(n, w);
        }
        p.setze_regler(nr, v);
        let mut y = Vec::new();
        for note in [48u8, 55] {
            p.note_an(note, 0.8);
            y.extend(play(&mut p, 0.3));
            p.note_aus(note);
            y.extend(play(&mut p, 0.4));
        }
        mono(&y)
    };
    for nr in 1..=KNOBS {
        for (a, b) in [(0.0, 0.5), (0.5, 1.0)] {
            let (x, y) = (render(nr, a), render(nr, b));
            let diff: Vec<f32> = x.iter().zip(&y).map(|(p, q)| p - q).collect();
            assert!(rms(&diff) > 0.03 * rms(&x).max(rms(&y)), "knob {nr} from {a} to {b}: {} of {}", rms(&diff), rms(&x));
        }
    }
    let _ = (WAVE, DROP, FALL);
}

#[test]
fn riding_the_knobs_does_not_click() {
    // every continuous knob from end to end and back within a quarter second while a chord is held: the largest step between two
    // samples stays near that of the same chord with the knob at rest at either end (a click would stand far above it)
    let step = |y: &[(f32, f32)]| y.windows(2).fold(0.0f32, |m, w| m.max((w[1].0 - w[0].0).abs()).max((w[1].1 - w[0].1).abs()));
    let run = |nr: usize, at: &dyn Fn(f32) -> f32| {
        let mut p = load();
        p.setze_takt(0.0, 132.0 / 60.0 / SR as f64);
        for (n, w) in [(HOLD, 1.0), (ECHO, 0.4), (SPRING, 0.3)] {
            p.setze_regler(n, w);
        }
        p.setze_regler(nr, at(0.0));
        p.note_an(C4, 0.8);
        play(&mut p, 0.3);
        let n = (0.25 * SR) as usize;
        let y: Vec<(f32, f32)> = (0..n).map(|i| { p.setze_regler(nr, at(i as f32 / n as f32)); p.sample_stereo() }).collect();
        step(&y)
    };
    let mut bad = Vec::new();
    for nr in (1..=KNOBS).filter(|n| ![CHORD, INVERSION, SPREAD].contains(n)) {
        let rest = run(nr, &|_| 0.0).max(run(nr, &|_| 1.0)).max(run(nr, &|_| 0.5));
        let ridden = run(nr, &|t| 1.0 - (2.0 * t - 1.0).abs());
        if ridden > 1.6 * rest + 0.02 {
            bad.push((nr, ridden, rest));
        }
    }
    assert!(bad.is_empty(), "knob, step while ridden, step at rest: {bad:?}");
}
