//! The four measurable gates of the TAKT voice (`demos/takt-stimme.json`, spec section 6): filter slopes, the bit-reduction step
//! quantizer, the slice note mode and the repitch ratio. Each gate swaps the placeholder sample for a test signal.
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use std::f64::consts::PI;
use std::path::PathBuf;

const SR: f32 = 48_000.0;
const PLATZHALTER: &str = "amiga-rauschen.f32";

fn wurzel(name: &str) -> PathBuf {
    let w = std::env::temp_dir().join(format!("bk-takt-tore-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&w).unwrap();
    w
}

/// Writes `frames` as 48 kHz interleaved stereo float32 (the same value in both channels) and returns the sample root.
fn schreibe(name: &str, frames: &[f32]) -> PathBuf {
    let w = wurzel(name);
    let mut bytes = Vec::with_capacity(frames.len() * 8);
    for &f in frames {
        bytes.extend_from_slice(&f.to_le_bytes());
        bytes.extend_from_slice(&f.to_le_bytes());
    }
    std::fs::write(w.join("tore.f32"), bytes).unwrap();
    w
}

fn sinus(hz: f64, amp: f64, sekunden: f64) -> Vec<f32> {
    (0..(sekunden * SR as f64) as usize).map(|i| (amp * (2.0 * PI * hz * i as f64 / SR as f64).sin()) as f32).collect()
}

/// The graph text with the placeholder sample replaced; `grenzen` replaces the slice boundaries of the `takt` node when given.
fn graph(grenzen: Option<&[u32]>) -> String {
    let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/demos/takt-stimme.json")).expect("demos/takt-stimme.json");
    let mut g: serde_json::Value = serde_json::from_str(&text).unwrap();
    let mut n = 0;
    for k in g["knoten"].as_array_mut().unwrap() {
        if k["art"] == "takt" {
            n += 1;
            k["datei"] = "tore.f32".into();
            if let Some(gr) = grenzen {
                k["grenzen"] = serde_json::json!(gr);
            }
        }
    }
    assert_eq!(n, 1, "one takt node");
    assert!(!g.to_string().contains(PLATZHALTER));
    g.to_string()
}

/// Plays `note` (velocity 1) with the knob positions `regler` and returns the left output from `von_ms` up to `bis_ms`.
fn messe(wurzel: &PathBuf, grenzen: Option<&[u32]>, regler: &[(usize, f32)], note: u8, von_ms: f32, bis_ms: f32) -> Vec<f64> {
    let mut p: Programm = uebersetze_mit_wurzel(&graph(grenzen), SR, Some(wurzel)).expect("takt-stimme translates");
    p.setze_takt(0.0, 2.0 / SR as f64);
    for &(nr, w) in regler {
        p.setze_regler(nr, w);
    }
    p.note_an(note, 1.0);
    let (a, b) = ((von_ms * SR / 1000.0) as usize, (bis_ms * SR / 1000.0) as usize);
    let mut aus = Vec::with_capacity(b - a);
    for i in 0..b {
        let (l, _) = p.sample_stereo();
        assert!(l.is_finite(), "non-finite output");
        if i >= a {
            aus.push(l as f64);
        }
    }
    aus
}

fn rms(x: &[f64]) -> f64 {
    (x.iter().map(|v| v * v).sum::<f64>() / x.len() as f64).sqrt()
}

/// Frequency from positive-going zero crossings over the window.
fn nulldurchgaenge_hz(x: &[f64]) -> f64 {
    let (mut erste, mut letzte, mut n) = (0usize, 0usize, 0usize);
    for i in 1..x.len() {
        if x[i - 1] < 0.0 && x[i] >= 0.0 {
            if n == 0 {
                erste = i;
            }
            letzte = i;
            n += 1;
        }
    }
    assert!(n >= 3, "too few zero crossings: {n}");
    (n - 1) as f64 * SR as f64 / (letzte - erste) as f64
}

/// Least-squares fit of a sin and cos at `hz` (plus an offset); returns the power of the fit over the power of the residual in dB.
fn fit_snr_db(x: &[f64], hz: f64) -> f64 {
    let n = x.len() as f64;
    let w = |i: usize| 2.0 * PI * hz * i as f64 / SR as f64;
    let (mut ss, mut cc, mut sc, mut s1, mut c1, mut xs, mut xc, mut x1) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    for (i, &v) in x.iter().enumerate() {
        let (s, c) = (w(i).sin(), w(i).cos());
        ss += s * s;
        cc += c * c;
        sc += s * c;
        s1 += s;
        c1 += c;
        xs += v * s;
        xc += v * c;
        x1 += v;
    }
    // Solve the 3x3 normal equations [ss sc s1; sc cc c1; s1 c1 n] [a b d] = [xs xc x1] by Cramer's rule.
    let det = |m: [[f64; 3]; 3]| {
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
    };
    let a = [[ss, sc, s1], [sc, cc, c1], [s1, c1, n]];
    let d0 = det(a);
    let col = |k: usize, r: [f64; 3]| {
        let mut m = a;
        for row in 0..3 {
            m[row][k] = r[row];
        }
        det(m) / d0
    };
    let (ka, kb) = (col(0, [xs, xc, x1]), col(1, [xs, xc, x1]));
    let (mut pf, mut pr) = (0.0, 0.0);
    for (i, &v) in x.iter().enumerate() {
        let f = ka * w(i).sin() + kb * w(i).cos();
        pf += f * f;
        pr += (v - f) * (v - f);
    }
    10.0 * (pf / pr.max(1e-30)).log10()
}

/// Position of `wert` on a log range (the knob mapping of `regler` with `log` 1).
fn log_pos(wert: f64, min: f64, max: f64) -> f32 {
    ((wert / min).ln() / (max / min).ln()) as f32
}

#[test]
fn tiefpass4_faellt_24_db_und_legacy_12_db_je_oktave() {
    let (w2, w4) = (schreibe("sin2k", &sinus(2000.0, 0.5, 1.0)), schreibe("sin4k", &sinus(4000.0, 0.5, 1.0)));
    let cut = log_pos(500.0, 20.0, 20000.0);
    let abstand = |filter: f32| {
        let regler = [(8, filter), (9, cut), (10, 0.0)];
        let r2 = rms(&messe(&w2, None, &regler, 60, 100.0, 600.0));
        let r4 = rms(&messe(&w4, None, &regler, 60, 100.0, 600.0));
        20.0 * (r2 / r4).log10()
    };
    let leiter = abstand(0.2);
    assert!((21.0..=27.0).contains(&leiter), "Lowpass 4: {leiter:.2} dB per octave");
    let legacy = abstand(0.4);
    assert!((10.0..=14.0).contains(&legacy), "Legacy: {legacy:.2} dB per octave");
}

#[test]
fn bit_reduktion_auf_4_bit_zeigt_den_stufenquantisierer() {
    let w = schreibe("sin100", &sinus(100.0, 0.9, 1.0));
    let snr = |br: f32| {
        let x = messe(&w, None, &[(8, 0.0), (11, 0.0), (9, 1.0), (26, br)], 60, 300.0, 800.0);
        fit_snr_db(&x, 100.0)
    };
    let vier = snr(0.8);
    assert!((18.0..=32.0).contains(&vier), "4 bits: SNR {vier:.2} dB");
    let sechzehn = snr(0.0);
    assert!(sechzehn > 60.0, "16 bits: SNR {sechzehn:.2} dB");
}

#[test]
fn eine_scheibennote_spielt_ihre_scheibe() {
    let mut s = Vec::new();
    for hz in [200.0, 400.0, 800.0, 1600.0] {
        s.extend(sinus(hz, 0.5, 0.25));
    }
    let w = schreibe("scheiben", &s);
    let grenzen = [0u32, 12000, 24000, 36000, 48000];
    let regler = [(1, 1.0f32)];
    let f2 = nulldurchgaenge_hz(&messe(&w, Some(&grenzen), &regler, 2, 60.0, 200.0));
    assert!((f2 - 800.0).abs() <= 16.0, "note 2: {f2:.1} Hz");
    let f0 = nulldurchgaenge_hz(&messe(&w, Some(&grenzen), &regler, 0, 60.0, 200.0));
    assert!((f0 - 200.0).abs() <= 4.0, "note 0: {f0:.1} Hz");
}

#[test]
fn repitch_auf_das_doppelte_ist_eine_oktave_hoeher() {
    let w = schreibe("sin440", &sinus(440.0, 0.5, 1.0));
    // Repitch k6: log range 0.25..4, so the position of 2.0 follows from the range, not from a literal.
    let pos = log_pos(2.0, 0.25, 4.0);
    assert!((pos - 0.75).abs() < 1e-6);
    let hoch = nulldurchgaenge_hz(&messe(&w, None, &[(1, 0.0), (6, pos)], 60, 100.0, 400.0));
    assert!((hoch - 880.0).abs() <= 8.8, "repitch 2.0: {hoch:.1} Hz");
    let mitte = nulldurchgaenge_hz(&messe(&w, None, &[(1, 0.0), (6, log_pos(1.0, 0.25, 4.0))], 60, 100.0, 400.0));
    assert!((mitte - 440.0).abs() <= 4.4, "repitch 1.0: {mitte:.1} Hz");
}
