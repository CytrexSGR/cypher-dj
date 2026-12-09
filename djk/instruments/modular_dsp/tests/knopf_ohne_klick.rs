//! Seven front knobs used to click when they were turned while sound ran (hearing report E3, 2026-12-04): harmonizer Delay and
//! Window, multitap Length and Taps, fdn Size and Predelay, micropitch Window. The report's click test: a 440 Hz sine at 0.3, one
//! knob ramped over the full travel in 4 s (up, hold, down), everything above 3 kHz measured with the report's filter (a zero-phase
//! 4th-order Butterworth high-pass). The click limit is -70 dBFS; the test wants 10 dB of margin below it (-80 dBFS). The knob value is
//! written per sample and per block of 64 samples (a host writes it once per block).
//! Before the fix the worst of the seven was at about -46 dBFS (multitap Taps), harmonizer Delay at -49, multitap Length at -59.
//! The sine fades in over 0.5 s: a sine that starts at once puts a step of its own above 3 kHz into the line, and the feedback echoes of
//! that start (multitap, 0.25 feedback) landed inside the measured window at -67 dBFS, which an earlier version of this test counted as
//! a knob click. With the report's filter and a hard start multitap Taps read -67 dBFS from that echo alone; the knob itself was at
//! -73 dBFS (3 dB of margin) until the tap levels got a two-stage smoothing, and is below -95 dBFS since.
use baukasten_dsp::uebersetze;

const SR: f32 = 48_000.0;
/// the click limit and the margin the test keeps below it, in dBFS
const KLICK_GRENZE: f64 = -70.0;
const RESERVE_DB: f64 = 10.0;
/// seconds of the raised-cosine fade-in of the test sine
const EINBLENDEN: f64 = 0.5;
const RAMPE_S: f64 = 4.0;
/// seconds: ramp up from 1 s, hold, ramp down from 6 s, end 11 s
const HOCH: f64 = 1.0;
const RUNTER: f64 = 6.0;
const ENDE: f64 = 11.0;

/// One 2nd-order high-pass section at 3 kHz (RBJ form, the bilinear transform of the analog prototype) with quality `q`, run forward
fn hochpass(x: &mut [f64], q: f64) {
    let w = 2.0 * std::f64::consts::PI * 3000.0 / SR as f64;
    let (a, c) = (w.sin() / (2.0 * q), w.cos());
    let (b0, b1, a0, a1, a2) = ((1.0 + c) / 2.0, -(1.0 + c), 1.0 + a, -2.0 * c, 1.0 - a);
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for v in x.iter_mut() {
        let x0 = *v;
        let o = (b0 * x0 + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
        (x2, x1, y2, y1) = (x1, x0, y1, o);
        *v = o;
    }
}

/// The hearing report's filter: a 4th-order Butterworth high-pass at 3 kHz (two sections, Q = 1 / (2 cos(pi/8)) and 1 / (2 cos(3 pi/8)))
/// run forward and then backward over the signal (zero phase, like `scipy.signal.sosfiltfilt`), so the click keeps its place in time and
/// the 3 kHz corner sits 6 dB down. The test used to cascade four 2nd-order sections of Q 0.7071 forward only (12 dB down at 3 kHz and
/// a stiffer knee), which let a click look up to several dB smaller than the report would read it.
fn bericht_filter(x: &mut Vec<f64>) {
    let pi = std::f64::consts::PI;
    for q in [1.0 / (2.0 * (pi / 8.0).cos()), 1.0 / (2.0 * (3.0 * pi / 8.0).cos())] {
        hochpass(x, q);
    }
    x.reverse();
    for q in [1.0 / (2.0 * (pi / 8.0).cos()), 1.0 / (2.0 * (3.0 * pi / 8.0).cos())] {
        hochpass(x, q);
    }
    x.reverse();
}

/// worst absolute sample above 3 kHz in dBFS inside `[von, bis]` seconds, read with the report's filter (the 440 Hz sine itself stays
/// more than 100 dB down, so it does not count as a click)
fn hf_db(y: &[f32], von: f64, bis: f64) -> f64 {
    let mut h: Vec<f64> = y.iter().map(|v| *v as f64).collect();
    bericht_filter(&mut h);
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
        let e = 0.5 - 0.5 * (std::f64::consts::PI * (t / EINBLENDEN).min(1.0)).cos();
        let x = (0.3 * e * (2.0 * std::f64::consts::PI * 440.0 * t).sin()) as f32;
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
            if db > KLICK_GRENZE - RESERVE_DB {
                schlecht.push(format!("{name} (block {block}): {db:.1} dBFS"));
            }
        }
    }
    assert!(schlecht.is_empty(), "steps above {} dBFS: {schlecht:?}", KLICK_GRENZE - RESERVE_DB);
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

/// The test filter is the report's: 6 dB down at the 3 kHz corner (the zero-phase pass squares the Butterworth magnitude), flat far
/// above, and the 440 Hz test tone more than 90 dB down
#[test]
fn der_klicktest_liest_mit_dem_filter_des_berichts() {
    let pegel = |f: f64| {
        let mut x: Vec<f64> = (0..48_000).map(|i| (2.0 * std::f64::consts::PI * f * i as f64 / SR as f64).sin()).collect();
        bericht_filter(&mut x);
        20.0 * x[12_000..36_000].iter().fold(1e-12f64, |m, v| m.max(v.abs())).log10()
    };
    let (ecke, hoch, ton) = (pegel(3000.0), pegel(12_000.0), pegel(440.0));
    assert!((ecke + 6.0).abs() < 0.3, "corner {ecke:.2} dB, wanted -6");
    assert!(hoch.abs() < 0.2, "12 kHz {hoch:.2} dB, wanted 0");
    assert!(ton < -90.0, "440 Hz {ton:.1} dB, wanted below -90");
}
