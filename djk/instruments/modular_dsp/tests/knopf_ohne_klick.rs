//! Seven front knobs used to click when they were turned while sound ran (hearing report E3, 2026-12-04): harmonizer Delay and
//! Window, multitap Length and Taps, fdn Size and Predelay, micropitch Window. The report's click test: a 440 Hz sine at 0.3, one
//! knob ramped over the full travel in 4 s (up, hold, down), everything above 3 kHz measured. The wanted result is no step above
//! -70 dBFS. The knob value is written per sample and per block of 64 samples (a host writes it once per block).
//! Before the fix the worst of the seven was at about -46 dBFS (multitap Taps), harmonizer Delay at -49, multitap Length at -59.
use baukasten_dsp::uebersetze;

const SR: f32 = 48_000.0;
const RAMPE_S: f64 = 4.0;
/// seconds: ramp up from 1 s, hold, ramp down from 6 s, end 11 s
const HOCH: f64 = 1.0;
const RUNTER: f64 = 6.0;
const ENDE: f64 = 11.0;

/// one 2nd-order high-pass biquad at 3 kHz, Q 0.7071
fn hochpass(x: &mut [f64]) {
    let w = 2.0 * std::f64::consts::PI * 3000.0 / SR as f64;
    let (a, c) = (w.sin() / (2.0 * 0.7071), w.cos());
    let (b0, b1, a0, a1, a2) = ((1.0 + c) / 2.0, -(1.0 + c), 1.0 + a, -2.0 * c, 1.0 - a);
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for v in x.iter_mut() {
        let x0 = *v;
        let o = (b0 * x0 + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
        (x2, x1, y2, y1) = (x1, x0, y1, o);
        *v = o;
    }
}

/// worst absolute sample above 3 kHz in dBFS inside `[von, bis]` seconds (eight 2nd-order stages: the 440 Hz sine itself
/// stays 130 dB down, so it does not count as a click)
fn hf_db(y: &[f32], von: f64, bis: f64) -> f64 {
    let mut h: Vec<f64> = y.iter().map(|v| *v as f64).collect();
    for _ in 0..4 {
        hochpass(&mut h);
    }
    let (a, b) = ((von * SR as f64) as usize, (bis * SR as f64) as usize);
    20.0 * h[a..b].iter().fold(1e-12f64, |m, v| m.max(v.abs())).log10()
}

fn wert(t: f64) -> f64 {
    if t < HOCH { 0.0 } else if t < HOCH + RAMPE_S { (t - HOCH) / RAMPE_S } else if t < RUNTER { 1.0 }
    else if t < RUNTER + RAMPE_S { 1.0 - (t - RUNTER) / RAMPE_S } else { 0.0 }
}

/// the worst step above 3 kHz of a full-travel ramp of `knopf` of `graph`, the knob written every `block` samples
fn klick(graph: &str, knopf: usize, block: usize) -> f64 {
    let json = std::fs::read_to_string(format!("{}/demos/{graph}.json", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let mut p = uebersetze(&json, SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_regler(knopf, 0.0);
    let n = (ENDE * SR as f64) as usize;
    let mut y = vec![0.0f32; n];
    for (i, o) in y.iter_mut().enumerate() {
        let t = i as f64 / SR as f64;
        if i % block == 0 {
            p.setze_regler(knopf, wert(t) as f32);
        }
        let x = 0.3 * (2.0 * std::f64::consts::PI * 440.0 * t).sin() as f32;
        p.setze_eingang(x, x);
        let (l, r) = p.sample_stereo();
        assert!(l.is_finite() && r.is_finite(), "{graph} knob {knopf}: not finite");
        *o = l;
    }
    assert_eq!(p.rettungen, 0, "{graph} knob {knopf}: rescued");
    hf_db(&y, HOCH - 0.1, HOCH + RAMPE_S + 0.5).max(hf_db(&y, RUNTER - 0.1, RUNTER + RAMPE_S + 0.5))
}

#[test]
fn sieben_knoepfe_klicken_bei_vier_sekunden_rampe_nicht() {
    let faelle = [
        ("fx-harmonizer", 4, "harmonizer Delay"), ("fx-harmonizer", 3, "harmonizer Window"),
        ("fx-multitap", 2, "multitap Length"), ("fx-multitap", 1, "multitap Taps"),
        ("fx-fdn", 3, "fdn Size"), ("fx-fdn", 6, "fdn Predelay"),
        ("fx-micropitch", 3, "micropitch Window"),
    ];
    let mut schlecht = vec![];
    for (graph, knopf, name) in faelle {
        for block in [1usize, 64] {
            let db = klick(graph, knopf, block);
            println!("MESS click {name}, 4 s ramp, knob written every {block} samples: worst step above 3 kHz {db:.1} dBFS");
            if db > -70.0 {
                schlecht.push(format!("{name} (block {block}): {db:.1} dBFS"));
            }
        }
    }
    assert!(schlecht.is_empty(), "steps above -70 dBFS: {schlecht:?}");
}

/// Static settings are untouched by the glide: the first sample takes the knob value as it is, so a fresh load renders like before
#[test]
fn ohne_drehen_gleitet_nichts() {
    for graph in ["fx-harmonizer", "fx-multitap", "fx-micropitch"] {
        let json = std::fs::read_to_string(format!("{}/demos/{graph}.json", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let mut a = uebersetze(&json, SR).unwrap();
        let mut b = uebersetze(&json, SR).unwrap();
        b.setze_regler(1, 0.5); // the same value the fill has: setting a knob to its present value changes nothing
        for i in 0..(2 * SR as usize) {
            let x = 0.3 * (2.0 * std::f64::consts::PI * 440.0 * i as f64 / SR as f64).sin() as f32;
            a.setze_eingang(x, x);
            b.setze_eingang(x, x);
            assert_eq!(a.sample_stereo(), b.sample_stereo(), "{graph}: sample {i}");
        }
    }
}
