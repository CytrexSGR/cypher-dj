//! `synth-mono`, family switch (knob 64, `patch_familie.py`): position 0 is the old sound (the bit-exact proof is `measure_null.py run
//! synth-mono-familie`), position 1 runs the `stromsvf` chain (filter, clamp drive, diode-pump sub). Pins: the switch really changes the
//! path (the old Filter type knob stops acting at 1, the cutoff acts), the level at the default stays within 1 dB of position 0 after the
//! trim of the script, the chain is finite and free of DC at every knob corner, resonance at the top stays bounded, the sub stands an
//! octave under the note.
use baukasten_dsp::{uebersetze, Programm, REGLER};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/synth-mono.json");
const FAMILIE: usize = 64;
const TYP: usize = 5;
const CUTOFF: usize = 1;
const RESO: usize = 2;
const SUB: usize = 9;
const MIX: usize = 8;

fn lade(kn: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in kn {
        p.setze_regler(n, v);
    }
    p
}

fn lauf(p: &mut Programm, s: f32) -> Vec<f32> { (0..(s * SR) as usize).map(|_| p.sample_stereo().0).collect() }

/// The probe of the convention test: A2 C#3 E3 A3 at 0.5 s each, the chord 1.5 s, 1.5 s tail.
fn probe(p: &mut Programm) -> Vec<f32> {
    let mut y = Vec::new();
    for n in [45u8, 49, 52, 57] {
        p.note_an(n, 0.8);
        y.extend(lauf(p, 0.5));
        p.note_aus(n);
    }
    for n in [45u8, 49, 52, 57] {
        p.note_an(n, 0.8);
    }
    y.extend(lauf(p, 1.5));
    p.alle_aus();
    y.extend(lauf(p, 1.5));
    y
}

fn spitze(y: &[f32]) -> f32 { y.iter().fold(0.0, |m, v| m.max(v.abs())) }

/// RMS in dB over the 50 ms frames that are not silent
fn rms_db(y: &[f32]) -> f32 {
    let a: Vec<f32> = y.chunks(2400).filter(|c| (c.iter().map(|v| v * v).sum::<f32>() / c.len() as f32).sqrt() > 1e-3).flatten().cloned().collect();
    20.0 * (a.iter().map(|v| v * v).sum::<f32>() / a.len().max(1) as f32).sqrt().max(1e-9).log10()
}

fn dc_dbfs(y: &[f32]) -> f32 { 20.0 * ((y.iter().map(|&v| v as f64).sum::<f64>() / y.len() as f64).abs() as f32).max(1e-9).log10() }

fn dft_db(y: &[f32], f: f32) -> f32 {
    let n = y.len();
    let w = 2.0 * std::f64::consts::PI * f as f64 / SR as f64;
    let (mut re, mut im, mut sw) = (0.0f64, 0.0f64, 0.0f64);
    for (i, &v) in y.iter().enumerate() {
        let h = 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / n as f64).cos();
        re += v as f64 * h * (w * i as f64).cos();
        im += v as f64 * h * (w * i as f64).sin();
        sw += h;
    }
    20.0 * (2.0 * (re * re + im * im).sqrt() / sw).max(1e-9).log10() as f32
}

fn typ(i: usize) -> f32 { i as f32 / 4.0 }

#[test]
fn schalter_0_laeuft_durch_den_alten_filter_und_1_durch_stromsvf() {
    // position 0: the Filter type knob acts. Position 1: the old selector is not read, so the type knob changes nothing, bit for bit
    let a0 = probe(&mut lade(&[(FAMILIE, 0.0), (TYP, typ(0))]));
    let a4 = probe(&mut lade(&[(FAMILIE, 0.0), (TYP, typ(4))]));
    assert_ne!(a0, a4, "family 0: the type knob must act");
    let b0 = probe(&mut lade(&[(FAMILIE, 1.0), (TYP, typ(0))]));
    let b4 = probe(&mut lade(&[(FAMILIE, 1.0), (TYP, typ(4))]));
    assert_eq!(b0, b4, "family 1: the old filter must not be heard");
    assert_ne!(a0, b0, "the two families sound different");
    // the cutoff and the resonance act in family 1
    let c = probe(&mut lade(&[(FAMILIE, 1.0), (CUTOFF, 0.2)]));
    let r = probe(&mut lade(&[(FAMILIE, 1.0), (RESO, 0.9)]));
    assert_ne!(b0, c, "cutoff");
    assert_ne!(b0, r, "resonance");
    // a cutoff sweep upwards brightens the sound: the energy above 2 kHz rises
    let hoch = |cut: f32| {
        let mut p = lade(&[(FAMILIE, 1.0), (CUTOFF, cut), (3, 0.0)]);
        p.note_an(45, 0.8);
        let y = lauf(&mut p, 0.6);
        dft_db(&y[9_600..9_600 + 8192], 2200.0)
    };
    assert!(hoch(0.9) > hoch(0.3) + 10.0, "cutoff 0.9 {} dB, 0.3 {} dB at 2.2 kHz", hoch(0.9), hoch(0.3));
}

#[test]
fn pegel_von_familie_1_liegt_nach_dem_trim_innerhalb_1_db_von_familie_0() {
    let p0 = rms_db(&probe(&mut lade(&[(FAMILIE, 0.0)])));
    let p1 = rms_db(&probe(&mut lade(&[(FAMILIE, 1.0)])));
    println!("MESS synth-mono family level default: 0 -> {p0:.2} dB, 1 -> {p1:.2} dB, difference {:+.2} dB", p1 - p0);
    assert!((p1 - p0).abs() <= 1.0, "level difference {} dB", p1 - p0);
    // other cutoffs and a resonance, reported and held within 3 dB
    for (cut, reso) in [(0.3f32, 0.5f32), (0.7, 0.5), (0.5, 0.2), (0.5, 0.8)] {
        let a = rms_db(&probe(&mut lade(&[(FAMILIE, 0.0), (CUTOFF, cut), (RESO, reso)])));
        let b = rms_db(&probe(&mut lade(&[(FAMILIE, 1.0), (CUTOFF, cut), (RESO, reso)])));
        println!("MESS synth-mono family level cutoff {cut} reso {reso}: {a:.2} / {b:.2} dB ({:+.2})", b - a);
        assert!((b - a).abs() <= 3.0, "cutoff {cut} reso {reso}: {} dB", b - a);
    }
}

#[test]
fn familie_1_ist_nicht_stumm_und_die_resonanz_oben_bleibt_begrenzt() {
    let y = probe(&mut lade(&[(FAMILIE, 1.0)]));
    assert!(spitze(&y) > 0.05 && rms_db(&y) > -40.0, "silent: peak {} rms {}", spitze(&y), rms_db(&y));
    for reso in [0.9f32, 1.0] {
        let mut p = lade(&[(FAMILIE, 1.0), (RESO, reso), (3, 1.0)]);
        let y = probe(&mut p);
        println!("MESS synth-mono family reso {reso}: peak {:.3} rms {:.1} dB", spitze(&y), rms_db(&y));
        assert!(y.iter().all(|v| v.is_finite()) && p.rettungen == 0, "reso {reso}: not finite or rescued");
        assert!(spitze(&y) < 1.0 && dc_dbfs(&y) < -50.0, "reso {reso}: peak {} dc {}", spitze(&y), dc_dbfs(&y));
    }
}

#[test]
fn familie_1_jeder_regler_bei_0_und_1_bleibt_endlich_ohne_gleichanteil_unter_der_decke() {
    let mut schlimmster = (0.0f32, 0usize, 0.0f32);
    for n in 1..REGLER {
        for w in [0.0f32, 1.0] {
            let mut p = lade(&[(FAMILIE, 1.0), (n, w)]);
            let y = probe(&mut p);
            assert!(y.iter().all(|v| v.is_finite()) && p.rettungen == 0, "knob {n} at {w}: not finite or rescued");
            assert!(dc_dbfs(&y) < -50.0, "knob {n} at {w}: dc {} dBFS", dc_dbfs(&y));
            if spitze(&y) > schlimmster.0 {
                schlimmster = (spitze(&y), n, w);
            }
        }
    }
    println!("MESS synth-mono family worst peak {:.3} at knob {} = {}", schlimmster.0, schlimmster.1, schlimmster.2);
    assert!(schlimmster.0 < 1.0, "peak {} at knob {} = {}", schlimmster.0, schlimmster.1, schlimmster.2);
}

#[test]
fn sub_der_familie_steht_eine_oktave_unter_der_note_und_folgt_dem_regler() {
    // osc 1 on A3 (220 Hz), key held: the sub knob raises the line at 110 Hz (the drift of 25 % moves the pitch by a few cent: strongest bin of +-2 Hz)
    let stufe = |sub: f32, familie: f32| {
        let mut p = lade(&[(FAMILIE, familie), (SUB, sub), (MIX, 0.0), (3, 0.0)]);
        p.note_an(57, 0.8);
        let y = lauf(&mut p, 0.8);
        let seg = &y[19_200..19_200 + 8192];
        (0..9).map(|i| dft_db(seg, 108.0 + i as f32 * 0.5)).fold(f32::MIN, f32::max)
    };
    for familie in [0.0f32, 1.0] {
        let (aus, an) = (stufe(0.0, familie), stufe(1.0, familie));
        println!("MESS synth-mono sub at 110 Hz, family {familie}: knob 0 {aus:.1} dB, knob 1 {an:.1} dB");
        assert!(an > aus + 10.0, "family {familie}: sub knob 0 {aus} dB, 1 {an} dB");
    }
    // half the knob is quieter than the whole knob (the level follows the knob, not a switch)
    assert!(stufe(0.5, 1.0) < stufe(1.0, 1.0) - 1.0);
}
