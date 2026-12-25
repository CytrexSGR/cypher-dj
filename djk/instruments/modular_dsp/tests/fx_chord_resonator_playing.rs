//! Chord Resonator while it is played: it never jumps in level or clips on held material in its own key, it leaves kick and bass
//! alone, root and octave can be stepped without a click, and no preset piles up the 2 to 5 kHz of a drum loop.
mod dj_material;
use dj_material::*;

const GRAPH: &str = include_str!("../demos/fx-chord-resonator.json");
const PANEL: &str = include_str!("../paneele/fx-chord-resonator.json");

const ROOT: usize = 1;
const CHORD: usize = 2;
const DECAY: usize = 3;
const MIX: usize = 4;
const DUCK: usize = 11;
const OCTAVE: usize = 12;

const CHORDS: [[i32; 5]; 8] = [[0, 7, 12, 15, 19], [0, 7, 10, 15, 19], [0, 7, 10, 14, 15], [0, 7, 12, 17, 19], [0, 7, 12, 16, 19],
                               [0, 7, 14, 19, 26], [0, 0, 12, 12, 24], [0, 1, 7, 12, 13]];

fn all() -> Vec<Setting> { settings("fx-chord-resonator", PANEL) }

/// The settings with the panel start under them.
fn open(setting: &[(usize, f32)], more: &[(usize, f32)]) -> baukasten_dsp::Programm {
    let mut knobs = panel_start(PANEL);
    knobs.extend_from_slice(setting);
    load(GRAPH, &knobs, more)
}

/// The MIDI notes the five resonators stand on (without inversion and spread, which only move octaves).
fn tuned_notes(setting: &[(usize, f32)]) -> Vec<i32> {
    let knob = |nr: usize, steps: usize| (setting.iter().rev().find(|k| k.0 == nr).unwrap().1 * (steps - 1) as f32).round() as i32;
    let base = 36 + knob(ROOT, 12) + 12 * knob(OCTAVE, 3);
    CHORDS[knob(CHORD, 8) as usize].iter().map(|st| base + st).collect()
}

#[test]
fn a_held_chord_in_its_own_key_neither_jumps_nor_clips() {
    let n = 6 * 48_000;
    let extreme = [(MIX, 1.0f32), (DUCK, 0.0), (DECAY, 1.0)];
    let mut worst = (-100.0f64, 0.0f32, String::new());
    for (name, setting) in all() {
        let mut full = panel_start(PANEL);
        full.extend_from_slice(&setting);
        let notes = tuned_notes(&full);
        for (material, x) in [("pad", pad(&notes, n, 0.5)), ("pad-12", pad(&notes, n, 0.25)), ("root", sine(note(notes[0]), n, 0.5))] {
            for (how, more) in [("as is", &[][..]), ("extreme", &extreme[..])] {
                let y = run(&mut open(&setting, more), &x);
                let jump = loudness(&y[n / 2..]) - loudness(&dual(&x)[n / 2..]);
                let top = peak(&y);
                println!("MESS fx-chord-resonator held {material} {name} {how}: {jump:+.1} dB loudness, peak {top:.2}");
                if jump > worst.0 { worst.0 = jump; worst.2 = format!("{name} {material} {how}"); }
                worst.1 = worst.1.max(top);
            }
        }
    }
    println!("MESS fx-chord-resonator held material: worst jump {:+.1} dB ({}), highest peak {:.2}", worst.0, worst.2, worst.1);
    assert!(worst.0 <= 6.0, "{worst:?}");
    assert!(worst.1 <= 1.0, "{worst:?}");
}

/// Amplitude of the part of `y` at `hz`.
fn part_at(y: &[(f32, f32)], hz: f64) -> f64 {
    let (mut re, mut im) = (0.0f64, 0.0f64);
    for (i, v) in y.iter().enumerate() {
        let w = 2.0 * std::f64::consts::PI * hz * i as f64 / SR as f64;
        re += 0.5 * (v.0 + v.1) as f64 * w.cos();
        im += 0.5 * (v.0 + v.1) as f64 * w.sin();
    }
    2.0 * (re * re + im * im).sqrt() / y.len() as f64
}

#[test]
fn engaging_it_leaves_kick_and_bass_alone() {
    let n = 4 * 48_000;
    let mut worst = 0.0f64;
    for hz in [45.0, 55.0, 90.0] {
        let x = sine(hz, n, 0.4);
        for (name, setting) in all() {
            let y = run(&mut open(&setting, &[]), &x);
            let change = db(part_at(&y[n / 2..], hz) / 0.4);
            println!("MESS fx-chord-resonator {hz} Hz through {name}: {change:+.2} dB");
            if change.abs() > worst.abs() { worst = change; }
        }
    }
    assert!(worst.abs() <= 1.0, "low end changed by {worst:+.2} dB");
}

#[test]
fn stepping_root_and_octave_does_not_click() {
    let x: Vec<f32> = mix(&[sine(220.0, 5 * 48_000, 0.12), sine(277.18, 5 * 48_000, 0.12), sine(329.63, 5 * 48_000, 0.12)]);
    for (name, knob, positions) in [("octave", OCTAVE, [0.0f32, 0.5, 1.0]), ("root", ROOT, [0.0, 3.0 / 11.0, 7.0 / 11.0])] {
        let standing = positions.iter().map(|v| high_peak(&run(&mut open(&[(DECAY, 0.8), (MIX, 1.0), (knob, *v)], &[]), &x), 48_000))
            .fold(0.0f32, f32::max);
        let mut p = open(&[(DECAY, 0.8), (MIX, 1.0), (knob, positions[0])], &[]);
        let y: Vec<(f32, f32)> = x.iter().enumerate().map(|(t, v)| {
            if t >= 48_000 && (t - 48_000) % 14_111 == 0 { p.setze_regler(knob, positions[((t - 48_000) / 14_111 + 1) % 3]); }
            p.setze_eingang(*v, *v);
            p.sample_stereo()
        }).collect();
        let stepping = high_peak(&y, 48_000);
        println!("MESS fx-chord-resonator {name} steps: above 6 kHz {:.1} dBFS, standing {:.1} dBFS", db(stepping as f64), db(standing as f64));
        assert!(db(stepping as f64) <= db(standing as f64).max(-60.0) + 5.0, "{name} steps click");
    }
}

#[test]
fn no_setting_piles_up_2_to_5_khz() {
    let n = 4 * 48_000;
    let mut too_much = Vec::new();
    for (material, x) in [("loop", track(132.0, n)), ("percussion", percussion(132.0, n))] {
        for (name, setting) in all() {
            let y = run(&mut open(&setting, &[]), &x);
            let rise = 10.0 * (band_energy(&y, 2000.0, 5000.0) / band_energy(&dual(&x), 2000.0, 5000.0)).log10();
            println!("MESS fx-chord-resonator 2..5 kHz on the {material}, {name}: {rise:+.1} dB, loudness {:+.1} dB", loudness(&y) - loudness(&dual(&x)));
            if rise > 3.0 { too_much.push(format!("{name} {material} {rise:+.1}")); }
        }
    }
    assert!(too_much.is_empty(), "{too_much:?}");
}
