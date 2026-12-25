//! A break track at another tempo than its break (groovebox reference, "break track"). Step n of the pattern triggers slice n of 32 with a gate
//! of one sixteenth. The TAKT voice plays a slice once, at its own speed: below the tempo of the break the slice ends before the step does (a
//! hole), above it the next step cuts it. The knob Repitch is the playback speed of the slices and closes the hole.
use baukasten_dsp::uebersetze_mit_wurzel;

const SR: f32 = 48_000.0;
const SLICES: usize = 32;
/// Two bars at 170: 8 beats.
const FRAMES: usize = 135_529;
const SLICE: usize = FRAMES / SLICES;

fn step(bpm: f64) -> usize {
    (48_000.0 * 60.0 / bpm / 4.0).round() as usize
}

/// The position of the knob Repitch (0.25..4, logarithmic, 1 in the middle) for a playback speed.
fn repitch(speed: f64) -> f32 {
    ((speed / 0.25).ln() / 16f64.ln()) as f32
}

/// The TAKT voice on a break of 32 equal slices that is a steady tone from end to end, so every silence in the output is a hole.
fn graph() -> (String, std::path::PathBuf) {
    static W: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();
    let wurzel = W.get_or_init(|| {
        let w = std::env::temp_dir().join(format!("bk-takt-break-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        let daten: Vec<u8> = (0..FRAMES)
            .flat_map(|i| {
                let x = 0.5 * (std::f32::consts::TAU * 1000.0 * i as f32 / SR).cos();
                [x.to_le_bytes(), x.to_le_bytes()].concat()
            })
            .collect();
        std::fs::write(w.join("break.f32"), daten).unwrap();
        w
    });
    let json = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/takt-stimme.json")).expect("demos/takt-stimme.json");
    let mut g: serde_json::Value = serde_json::from_str(&json).unwrap();
    let takt = g["knoten"].as_array_mut().unwrap().iter_mut().find(|k| k["art"] == "takt").expect("the takt node");
    takt["datei"] = "break.f32".into();
    takt["grenzen"] = (0..=SLICES).map(|k| (k * FRAMES + SLICES / 2) / SLICES).collect::<Vec<_>>().into();
    (g.to_string(), wurzel.clone())
}

/// Triggers slice `n` for `gate` samples and listens for `length` samples: how far into them the voice still sounds.
fn sounds_for(knobs: &[(usize, f32)], n: u8, gate: usize, length: usize) -> usize {
    let (json, wurzel) = graph();
    let mut p = uebersetze_mit_wurzel(&json, SR, Some(&wurzel)).expect("the graph translates");
    p.setze_takt(0.0, 2.0 / SR as f64);
    p.setze_regler(1, 1.0); // Mode: slice
    for &(nr, w) in knobs {
        p.setze_regler(nr, w);
    }
    p.note_an(n, 0.8);
    let mut last = 0;
    for i in 0..length {
        if i == gate {
            p.note_aus(n);
        }
        if p.sample_stereo().0.abs() > 0.02 {
            last = i + 1;
        }
    }
    last
}

#[test]
fn at_its_own_tempo_a_slice_fills_its_step() {
    let s = step(170.0);
    let heard = sounds_for(&[], 5, s, 2 * s);
    assert!(heard.abs_diff(s) < 120, "{heard} of {s}");
}

#[test]
fn below_its_tempo_there_is_a_hole_after_every_slice() {
    let s = step(128.0);
    let heard = sounds_for(&[], 5, s, 2 * s);
    assert!(heard.abs_diff(SLICE) < 120, "the slice ends by itself: {heard} of {s}");
    assert!(s - heard > 1200, "a hole of about 29 ms: {} samples", s - heard);
    // a longer note does not help: a slice is played once
    assert!(sounds_for(&[], 5, 2 * s, 2 * s).abs_diff(SLICE) < 120);
}

#[test]
fn repitch_at_studio_tempo_over_break_tempo_closes_the_hole() {
    let s = step(128.0);
    let knob = repitch(128.0 / 170.0);
    assert!((knob - 0.398).abs() < 0.001, "the value the reference names: {knob}");
    let heard = sounds_for(&[(6, knob)], 5, s, 2 * s);
    assert!(heard.abs_diff(s) < 120, "{heard} of {s}");
}

#[test]
fn above_its_tempo_the_step_cuts_the_end_of_the_slice() {
    let s = step(176.0);
    assert!(s < SLICE);
    let heard = sounds_for(&[], 5, s, 2 * s);
    // the gate falls at the end of the step, the release is 5 ms
    assert!(heard >= s - 120 && heard <= s + 240, "{heard} of {s}");
}
