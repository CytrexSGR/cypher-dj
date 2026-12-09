//! `synth-neuro`, family switch (knob 58, `patch_familie.py`): position 0 is the old sound (the bit-exact proof is `measure_null.py run
//! synth-neuro-familie`), position 1 runs the `stromsvf` chain (filter, clamp drive on knob 59, diode-pump sub). Pins: the switch really
//! changes the path (the old Type knob stops acting at 1, the cutoff acts), the level at the defaults stays within 1 dB of position 0 after
//! the trim of the script, the chain is finite and free of DC at every knob corner, resonance at the top stays bounded, the sub stands at
//! the note pitch and follows its knob, and the clamp knob acts at position 1 only.
use baukasten_dsp::{uebersetze, Programm, REGLER};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/synth-neuro.json");
const FAMILIE: usize = 58;
const KLEMME: usize = 59;
const TYP: usize = 7;
const CUTOFF: usize = 1;
const TIEFE: usize = 2;
const RESO: usize = 9;
const SUB: usize = 8;

/// Every knob at its `vorgabe` (what a fresh instance starts from), then `kn` on top
fn lade(kn: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_takt(0.0, 2.0 / SR as f64);
    let v = p.regler_vorgaben();
    for nr in 1..=REGLER {
        p.setze_regler(nr, v[nr - 1]);
    }
    for &(n, w) in kn {
        p.setze_regler(n, w);
    }
    p
}

fn lauf(p: &mut Programm, s: f32) -> Vec<f32> { (0..(s * SR) as usize).map(|_| p.sample_stereo().0).collect() }

/// A2 C#3 E3 A3 at 0.5 s each, then A3 held 1.5 s, 1.5 s tail (a mono legato bass: the last strike of a chord wins, so the chord is a run)
fn probe(p: &mut Programm) -> Vec<f32> {
    let mut y = Vec::new();
    for n in [45u8, 49, 52, 57] {
        p.note_an(n, 0.8);
        y.extend(lauf(p, 0.5));
        p.note_aus(n);
    }
    p.note_an(45, 0.8);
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

fn typ(i: usize) -> f32 { i as f32 / 6.0 }

#[test]
fn schalter_0_laeuft_durch_die_alten_filter_und_1_durch_stromsvf() {
    // position 0: the Type knob acts. Position 1: the old selector is not read, so the Type knob changes nothing, bit for bit
    let a0 = probe(&mut lade(&[(FAMILIE, 0.0), (TYP, typ(0))]));
    let a3 = probe(&mut lade(&[(FAMILIE, 0.0), (TYP, typ(3))]));
    assert_ne!(a0, a3, "family 0: the type knob must act");
    let b0 = probe(&mut lade(&[(FAMILIE, 1.0), (TYP, typ(0))]));
    let b3 = probe(&mut lade(&[(FAMILIE, 1.0), (TYP, typ(3))]));
    assert_eq!(b0, b3, "family 1: the old filters must not be heard");
    assert_ne!(a3, b3, "the two families sound different");
    // the cutoff and the resonance act in family 1
    assert_ne!(b0, probe(&mut lade(&[(FAMILIE, 1.0), (CUTOFF, 0.2)])), "cutoff");
    assert_ne!(b0, probe(&mut lade(&[(FAMILIE, 1.0), (RESO, 0.9)])), "resonance");
    // a cutoff sweep upwards brightens the sound: the energy above 2 kHz rises (no modulation, no fold, no drive, so the saw is rich)
    let hoch = |cut: f32| {
        let mut p = lade(&[(FAMILIE, 1.0), (CUTOFF, cut), (TIEFE, 0.0), (4, 0.0), (5, 0.0)]);
        p.note_an(45, 0.8);
        let y = lauf(&mut p, 0.8);
        dft_db(&y[19_200..19_200 + 8192], 2200.0)
    };
    assert!(hoch(0.9) > hoch(0.3) + 10.0, "cutoff 0.9 {} dB, 0.3 {} dB at 2.2 kHz", hoch(0.9), hoch(0.3));
}

#[test]
fn pegel_von_familie_1_liegt_nach_dem_trim_innerhalb_1_db_von_familie_0() {
    let p0 = rms_db(&probe(&mut lade(&[(FAMILIE, 0.0)])));
    let p1 = rms_db(&probe(&mut lade(&[(FAMILIE, 1.0)])));
    println!("MESS synth-neuro family level default: 0 -> {p0:.2} dB, 1 -> {p1:.2} dB, difference {:+.2} dB", p1 - p0);
    assert!((p1 - p0).abs() <= 1.0, "level difference {} dB", p1 - p0);
    // other cutoffs and resonances, reported and held within 3 dB (knob 9 is the old resonance and the new one at once)
    for (cut, reso) in [(0.3f32, 0.5f32), (0.7, 0.5), (0.5, 0.2), (0.5, 0.8)] {
        let a = rms_db(&probe(&mut lade(&[(FAMILIE, 0.0), (CUTOFF, cut), (RESO, reso)])));
        let b = rms_db(&probe(&mut lade(&[(FAMILIE, 1.0), (CUTOFF, cut), (RESO, reso)])));
        println!("MESS synth-neuro family level cutoff {cut} reso {reso}: {a:.2} / {b:.2} dB ({:+.2})", b - a);
        assert!((b - a).abs() <= 3.0, "cutoff {cut} reso {reso}: {} dB", b - a);
    }
}

#[test]
fn familie_1_ist_nicht_stumm_und_die_resonanz_oben_bleibt_begrenzt() {
    let y = probe(&mut lade(&[(FAMILIE, 1.0)]));
    assert!(spitze(&y) > 0.02 && rms_db(&y) > -45.0, "silent: peak {} rms {}", spitze(&y), rms_db(&y));
    for reso in [0.9f32, 1.0] {
        let mut p = lade(&[(FAMILIE, 1.0), (RESO, reso)]);
        let y = probe(&mut p);
        println!("MESS synth-neuro family reso {reso}: peak {:.3} rms {:.1} dB", spitze(&y), rms_db(&y));
        assert!(y.iter().all(|v| v.is_finite()) && p.rettungen == 0, "reso {reso}: not finite or rescued");
        assert!(spitze(&y) < 0.97 && dc_dbfs(&y) < -50.0, "reso {reso}: peak {} dc {}", spitze(&y), dc_dbfs(&y));
    }
}

#[test]
fn familie_1_jeder_regler_bei_0_und_1_bleibt_endlich_ohne_gleichanteil_unter_der_decke() {
    let mut schlimmster = (0.0f32, 0usize, 0.0f32);
    for n in 1..=KLEMME {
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
    println!("MESS synth-neuro family worst peak {:.3} at knob {} = {}", schlimmster.0, schlimmster.1, schlimmster.2);
    assert!(schlimmster.0 < 0.97, "peak {} at knob {} = {}", schlimmster.0, schlimmster.1, schlimmster.2);
}

/// What the Sub knob adds: the difference of two renders that differ only in that knob (the oscillators, the drift and the chaos are seeded,
/// so the rest cancels exactly)
fn sub_anteil(familie: f32, sub: f32) -> Vec<f32> {
    let render = |s: f32| {
        let mut p = lade(&[(FAMILIE, familie), (SUB, s), (TIEFE, 0.0)]);
        p.note_an(45, 0.8);
        lauf(&mut p, 0.9)
    };
    render(sub).iter().zip(render(0.0)).map(|(a, b)| a - b).collect()
}

#[test]
fn sub_der_familie_steht_auf_dem_notenton_unter_der_huelle_und_folgt_dem_regler() {
    // A2 = 110 Hz: the old sub is a sine there, the family's square at 220 Hz is divided to 110 Hz (the drift moves it by a few cent)
    let stufe = |familie: f32, sub: f32| {
        let d = sub_anteil(familie, sub);
        let seg = &d[19_200..19_200 + 8192];
        (0..9).map(|i| dft_db(seg, 108.0 + i as f32 * 0.5)).fold(f32::MIN, f32::max)
    };
    for familie in [0.0f32, 1.0] {
        let (halb, voll) = (stufe(familie, 0.5), stufe(familie, 1.0));
        println!("MESS synth-neuro sub at 110 Hz, family {familie}: knob 0.5 {halb:.1} dB, knob 1 {voll:.1} dB");
        assert!(voll > -40.0, "family {familie}: the sub line is missing, {voll} dB");
        assert!(voll > halb + 1.0, "family {familie}: half the knob must be quieter, {halb} vs {voll} dB");
    }
    // the family's sub sits at the old one's level within 3 dB after the trim of the script
    let (alt, neu) = (stufe(0.0, 1.0), stufe(1.0, 1.0));
    println!("MESS synth-neuro sub level: old {alt:.1} dB, family {neu:.1} dB ({:+.1})", neu - alt);
    assert!((neu - alt).abs() <= 3.0, "sub level {} dB against the old one", neu - alt);
    // and it sounds only while the note is held (the amp envelope shapes it): after the release it is gone
    let mut p = lade(&[(FAMILIE, 1.0), (SUB, 1.0), (TIEFE, 0.0)]);
    p.note_an(45, 0.8);
    lauf(&mut p, 0.4);
    p.note_aus(45);
    lauf(&mut p, 1.6);
    let rest = lauf(&mut p, 0.2);
    assert!(spitze(&rest) < 1e-3, "the sub rings on after the release: {}", spitze(&rest));
}

#[test]
fn klemmenregler_wirkt_nur_in_familie_1_und_0_ist_der_filter_bitgenau() {
    let a0 = probe(&mut lade(&[(FAMILIE, 0.0), (KLEMME, 0.0)]));
    let a1 = probe(&mut lade(&[(FAMILIE, 0.0), (KLEMME, 1.0)]));
    assert_eq!(a0, a1, "family 0: the clamp knob is not read");
    let b0 = probe(&mut lade(&[(FAMILIE, 1.0), (KLEMME, 0.0)]));
    let b1 = probe(&mut lade(&[(FAMILIE, 1.0), (KLEMME, 1.0)]));
    let bh = probe(&mut lade(&[(FAMILIE, 1.0), (KLEMME, 0.5)]));
    assert_ne!(b0, b1, "family 1: the clamp knob acts");
    assert_ne!(b0, bh);
    println!("MESS synth-neuro clamp: level 0 {:.2} dB, 0.5 {:.2} dB, 1 {:.2} dB", rms_db(&b0), rms_db(&bh), rms_db(&b1));
    assert!(spitze(&b1) < 0.97 && b1.iter().all(|v| v.is_finite()));
}
