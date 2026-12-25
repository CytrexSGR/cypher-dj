//! The two string machine presets of the Poly Synth (build_organ_string_presets.py): below 120 Hz they are mono, alone and with the Triple Chorus
//! ensemble they are made for on the insert.
use baukasten_dsp::lautheit::{presets, Preset};
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;
const POLY: &str = include_str!("../demos/synth-poly.json");
const CHORUS: &str = include_str!("../demos/fx-chor-drei.json");

fn load(graph: &str, preset: &Preset) -> Programm {
    let mut p = uebersetze(graph, SR).unwrap();
    p.setze_takt(0.0, 132.0 / 60.0 / SR as f64);
    for (nr, v) in &preset.regler {
        p.setze_regler(*nr, *v);
    }
    p
}

fn preset(graph: &str, name: &str) -> Preset {
    presets(graph).into_iter().find(|p| p.name == name).unwrap_or_else(|| panic!("no preset {name}"))
}

/// Energy under a Butterworth low-pass of fourth order at 120 Hz (two biquads).
fn low(x: impl Iterator<Item = f32>) -> f64 {
    let w = std::f64::consts::TAU * 120.0 / SR as f64;
    let mut y: Vec<f64> = x.map(|v| v as f64).collect();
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
    y.iter().map(|v| v * v).sum()
}

/// side against mid in dB below 120 Hz, over the part after the swell
fn side_db(y: &[(f32, f32)]) -> f64 {
    let y = &y[SR as usize..];
    10.0 * (low(y.iter().map(|(l, r)| (l - r) / 2.0)) / low(y.iter().map(|(l, r)| (l + r) / 2.0))).log10()
}

#[test]
fn the_string_presets_are_mono_below_120_hz_alone_and_with_the_ensemble() {
    let ensemble = preset("fx-chor-drei", "fx-chor-drei-string-ensemble");
    let mut bad = Vec::new();
    for name in ["synth-poly-string-machine", "synth-poly-string-machine-dark"] {
        let strings = preset("synth-poly", name);
        for note in [36u8, 45] {
            let mut p = load(POLY, &strings);
            p.note_an(note, 100.0 / 127.0);
            let dry: Vec<(f32, f32)> = (0..5 * SR as usize).map(|_| p.sample_stereo()).collect();
            let mut fx = load(CHORUS, &ensemble);
            let wet: Vec<(f32, f32)> = dry.iter().map(|&(l, r)| { fx.setze_eingang(l, r); fx.sample_stereo() }).collect();
            for (what, y) in [("alone", &dry), ("with the ensemble", &wet)] {
                let db = side_db(y);
                println!("LOW {name} note {note} {what}: side {db:.1} dB");
                if db > -10.0 {
                    bad.push(format!("{name} note {note} {what}: {db:.1} dB"));
                }
            }
        }
    }
    assert!(bad.is_empty(), "side against mid below 120 Hz:\n{}", bad.join("\n"));
}
