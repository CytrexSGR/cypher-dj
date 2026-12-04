//! The fm block in DX7 mode (synth-hydra) leaves no DC on its output: phase modulation puts a sideband at 0 Hz whenever a
//! carrier frequency is a multiple of a modulator frequency (and feedback skews the wave), the DX7 itself was AC coupled.
//! Held notes of the factory presets that showed it in the preview renders (Sub FM Techno, Metal Hit, Noise Perc, FM Bass
//! Growl) must keep their mean over whole periods far below their level.
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;
const HYDRA: &str = include_str!("../demos/synth-hydra.json");

fn mit_preset(preset: &str) -> Programm {
    let mut p = uebersetze(HYDRA, SR).unwrap_or_else(|e| panic!("{e}"));
    let v: serde_json::Value = serde_json::from_str(preset).unwrap();
    for (k, w) in v["werte"].as_object().unwrap() {
        let n: usize = k.trim_start_matches("knob").parse().unwrap();
        p.setze_regler(n, w.as_f64().unwrap() as f32);
    }
    p
}

/// DC of an A1 (55 Hz, so one second holds whole periods) struck and held for one second, relative to its RMS, in dB.
fn dc_db(preset: &str) -> f64 {
    let mut p = mit_preset(preset);
    p.note_an(33, 0.9);
    let n = SR as usize;
    let y: Vec<f64> = (0..n).map(|_| { let (l, r) = p.sample_stereo(); 0.5 * (l + r) as f64 }).collect();
    let mittel = y.iter().sum::<f64>() / n as f64;
    let rms = (y.iter().map(|s| s * s).sum::<f64>() / n as f64).sqrt();
    assert!(rms > 1e-4, "silent");
    20.0 * (mittel.abs() / rms).max(1e-12).log10()
}

macro_rules! preset { ($n:literal) => { include_str!(concat!("../../../ui/presets/factory/modular/synth-hydra-", $n, ".preset.json")) } }

#[test]
fn gehaltene_noten_ohne_gleichanteil() {
    let mut schlecht = vec![];
    for (name, p) in [("sub-fm-techno", preset!("sub-fm-techno")), ("metal-hit", preset!("metal-hit")), ("noise-perc", preset!("noise-perc")),
                      ("fm-bass-growl", preset!("fm-bass-growl")), ("fm-bass-round", preset!("fm-bass-round")), ("drawbar-organ", preset!("drawbar-organ"))] {
        let d = dc_db(p);
        println!("MESS hydra {name}: DC {d:.1} dB below RMS");
        if d > -40.0 { schlecht.push(format!("{name} {d:.1} dB")); }
    }
    assert!(schlecht.is_empty(), "DC on the output: {schlecht:?}");
}
