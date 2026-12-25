//! The preset guard (`baukasten_dsp::preset_guard`) renders a graph directly, the studio plays it through `cypher_bk_*`. A
//! protected preset only keeps its sound in the studio while the two are the same signal: bit for bit, with note velocities
//! between 0 and 1, knobs off their defaults, pins, and audio through an effect. That holds while every voice is computed. The studio
//! also lets silent voices and graphs rest (`docs/architecture/stand/graph-sleep.md`): a voice that wakes for a new note takes its oscillator phase from a closed form
//! instead of a sum over every sample, a rounding difference far below hearing, and bounded here.
use baukasten_dsp::{je_breite, uebersetze_breit_mit_wurzel};
use hall_ffi::baukasten::*;
use std::ffi::CString;

const SR: f64 = 48_000.0;
const BPS: f64 = 2.0 / SR; // 120 BPM
const N: usize = 24_000;

/// (sample, note, velocity; 0 = release)
const NOTES: [(usize, u8, f32); 6] = [(0, 36, 1.0), (100, 60, 0.35), (4_800, 67, 0.75), (9_600, 36, 0.0), (12_000, 60, 0.0), (14_400, 81, 0.5)];
const KNOBS: [(u32, f32); 3] = [(1, 0.3), (2, 0.8), (3, 0.65)];
const PINS: [(u32, u32, u32, f32); 2] = [(0, 0, 0, 0.7), (0, 1, 2, -0.4)];

fn input(i: usize) -> f32 {
    if i < 12_000 { (i as f32 * 110.0 / SR as f32).fract() - 0.5 } else { 0.0 }
}

/// the guard's way (`preset_guard::play`): the program itself, one sample at a time
fn direct(json: &str) -> (Vec<f32>, Vec<f32>) {
    let mut p = uebersetze_breit_mit_wurzel(json, SR as f32, None).unwrap();
    je_breite!(mut p, q => {
        q.setze_takt(0.0, BPS);
        for (nr, w) in KNOBS { q.setze_regler(nr as usize, w); }
        if q.stifte_grund(false, true) {
            for (s, z, c, w) in PINS { q.stift_sofort(s as usize, z as usize, c as usize, w); }
        }
        (0..N).map(|i| {
            for (t, note, vel) in NOTES {
                if t == i { if vel > 0.0 { q.note_an(note, vel) } else { q.note_aus(note) } }
            }
            if q.hat_eingang() { q.setze_eingang(input(i), -input(i)); }
            q.sample_stereo()
        }).unzip()
    })
}

/// the studio's way: the C interface of the core, one block with the events at their samples; `rest`: silent voices may rest, as in the studio
fn through_the_core_interface(json: &str, rest: bool) -> (Vec<f32>, Vec<f32>) {
    let text = CString::new(json).unwrap();
    let mut error = [0 as std::ffi::c_char; 256];
    let h = cypher_bk_neu(text.as_ptr(), SR, error.as_mut_ptr(), error.len());
    assert!(!h.is_null());
    if !rest { cypher_bk_allow_sleep(h, 0); }
    cypher_bk_takt(h, 0.0, BPS);
    for (nr, w) in KNOBS { assert_eq!(cypher_bk_regler_sofort(h, nr, w), 0); }
    if cypher_bk_stifte_grund(h, 0, 1) == 0 {
        for (s, z, c, w) in PINS { assert_eq!(cypher_bk_stift_sofort(h, s, z, c, w), 0); }
    }
    for (t, note, vel) in NOTES {
        assert_eq!(if vel > 0.0 { cypher_bk_note_an(h, t as u32, note, vel) } else { cypher_bk_note_aus(h, t as u32, note) }, 0);
    }
    let (mut l, mut r) = (vec![0.0f32; N], vec![0.0f32; N]);
    if cypher_bk_hat_eingang(h) == 1 {
        let el: Vec<f32> = (0..N).map(input).collect();
        let er: Vec<f32> = el.iter().map(|x| -x).collect();
        assert_eq!(cypher_bk_effekt(h, el.as_ptr(), er.as_ptr(), l.as_mut_ptr(), r.as_mut_ptr(), N), 0);
    } else {
        assert_eq!(cypher_bk_block(h, l.as_mut_ptr(), r.as_mut_ptr(), N), 0);
    }
    cypher_bk_frei(h);
    (l, r)
}

/// what the difference may hold against the signal, in dB (measured 2026-12-25: synth-greif2 -87, synth-poly -105, stab -154, the other two bit for bit)
const REST_DB: f64 = -80.0;

fn demo(graph: &str) -> String {
    std::fs::read_to_string(format!("{}/../modular_dsp/demos/{graph}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

#[test]
fn the_core_interface_plays_a_graph_as_the_preset_guard_renders_it() {
    // an instrument, a graph with a patch field (pins), an effect
    for graph in ["synth-poly", "synth-kraken", "fx-echo"] {
        let json = demo(graph);
        let (want, got) = (direct(&json), through_the_core_interface(&json, false));
        assert!(want.0.iter().any(|x| x.abs() > 0.001), "{graph}: the render is silent");
        for (side, a, b) in [("left", &want.0, &got.0), ("right", &want.1, &got.1)] {
            let first = a.iter().zip(b.iter()).position(|(x, y)| x.to_bits() != y.to_bits());
            assert_eq!(first, None, "{graph}, {side}: the studio path differs from the guard's render from this sample on");
        }
    }
}

#[test]
fn resting_voices_stay_far_below_hearing_against_the_guards_render() {
    let mut parked = false;
    for graph in ["synth-poly", "synth-kraken", "fx-echo", "stab", "synth-greif2"] {
        let json = demo(graph);
        let (want, got) = (direct(&json), through_the_core_interface(&json, true));
        for (side, a, b) in [("left", &want.0, &got.0), ("right", &want.1, &got.1)] {
            // from the last note on (the woken voice), and over the whole render
            for from in [0, NOTES[5].0] {
                let level: f64 = a[from..].iter().map(|x| f64::from(*x).powi(2)).sum();
                let off: f64 = a[from..].iter().zip(&b[from..]).map(|(x, y)| (f64::from(*x) - f64::from(*y)).powi(2)).sum();
                parked |= off > 0.0;
                assert!(off <= level * 10f64.powf(REST_DB / 10.0), "{graph}, {side}, from {from}: {:.1} dB", 10.0 * (off / level).log10());
            }
        }
    }
    assert!(parked, "no voice rested: the case tests nothing");
}
