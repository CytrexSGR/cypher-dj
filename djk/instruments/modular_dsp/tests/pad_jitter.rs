//! The device `pad-jitter` end to end: the jitter block in the pitch bus and in the amplitude path of the juno pad moves the pitch of a held
//! note by at most the Pitch depth and its level by at most the Amp depth, and with both depths at 0 only the pad's own movement (chorus, filter envelope) remains: measured 5 ct and 0.6 dB, against 21 ct and 1.75 dB with the depths at 40 ct and 3 dB.
//! Measured on the rendered note: the fundamental per 0.5 s window (Hann, zero padded, parabolic peak interpolation) in cents against the
//! mean, and the RMS per 0.5 s window in dB against the mean.
use baukasten_dsp::{uebersetze, Programm, REGLER};
use realfft::RealFftPlanner;
use std::path::Path;

const SR: f32 = 48_000.0;
const FENSTER: usize = 24_000;

fn graph() -> String {
    std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("demos/pad-jitter.json")).unwrap()
}

/// A3 held for 14 s with the knobs at 0.5 except `regler`; the first 2 s (attack, filter) are dropped.
fn spiele(regler: &[(usize, f32)]) -> Vec<f32> {
    let mut p: Programm = uebersetze(&graph(), SR).unwrap();
    for nr in 1..=REGLER { p.setze_regler(nr, 0.5); }
    for &(nr, w) in regler { p.setze_regler(nr, w); }
    p.note_an(57, 0.8);
    let x: Vec<f32> = (0..14 * 48_000).map(|_| p.sample_stereo().0).collect();
    assert_eq!(p.rettungen, 0);
    x[2 * 48_000..].to_vec()
}

fn mittel(v: &[f64]) -> f64 { v.iter().sum::<f64>() / v.len() as f64 }
fn streuung(v: &[f64]) -> f64 { let m = mittel(v); (v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / v.len() as f64).sqrt() }

/// fundamental per window in cents against the mean over the windows
fn grundton_cent(x: &[f32]) -> Vec<f64> {
    let n = 1 << 17; // 0.37 Hz bins
    let mut plan = RealFftPlanner::<f32>::new();
    let fft = plan.plan_fft_forward(n);
    let f: Vec<f64> = x.chunks_exact(FENSTER).map(|c| {
        let mut ein = vec![0.0f32; n];
        for (i, v) in c.iter().enumerate() { ein[i] = v * (0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / FENSTER as f32).cos()); }
        let mut aus = fft.make_output_vec();
        fft.process(&mut ein, &mut aus).unwrap();
        let mag: Vec<f64> = aus.iter().map(|c| ((c.re * c.re + c.im * c.im) as f64).max(1e-30).ln()).collect();
        let (lo, hi) = ((200.0 * n as f64 / 48_000.0) as usize, (240.0 * n as f64 / 48_000.0) as usize);
        let k = (lo..hi).max_by(|&a, &b| mag[a].partial_cmp(&mag[b]).unwrap()).unwrap();
        let (a, b, c) = (mag[k - 1], mag[k], mag[k + 1]);
        let d = 0.5 * (a - c) / (a - 2.0 * b + c);
        (k as f64 + d) * 48_000.0 / n as f64
    }).collect();
    let m = mittel(&f);
    f.iter().map(|v| 1200.0 * (v / m).log2()).collect()
}

fn pegel_db(x: &[f32]) -> Vec<f64> {
    let d: Vec<f64> = x.chunks_exact(FENSTER).map(|c| 10.0 * (c.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / c.len() as f64).max(1e-20).log10()).collect();
    let m = mittel(&d);
    d.iter().map(|v| v - m).collect()
}

#[test]
fn jitter_moves_pitch_and_level_within_the_depths() {
    // knob 9 rate 1 = 8 Hz (bands 8 .. 0.25 Hz), knob 10 pitch 1 = 40 ct, knob 11 amp 1 = 3 dB
    let still = spiele(&[(9, 1.0), (10, 0.0), (11, 0.0)]);
    let bewegt = spiele(&[(9, 1.0), (10, 1.0), (11, 1.0)]);
    let (c0, c1) = (grundton_cent(&still), grundton_cent(&bewegt));
    let (p0, p1) = (pegel_db(&still), pegel_db(&bewegt));
    eprintln!("MESS pitch std still {:.2} ct, jitter {:.2} ct, max |dev| {:.1} ct", streuung(&c0), streuung(&c1), c1.iter().fold(0.0f64, |m, v| m.max(v.abs())));
    eprintln!("MESS level std still {:.3} dB, jitter {:.3} dB, max |dev| {:.2} dB", streuung(&p0), streuung(&p1), p1.iter().fold(0.0f64, |m, v| m.max(v.abs())));
    assert!(streuung(&c0) < 8.0, "with Pitch depth 0 only the pad's own movement remains, got {:.2} ct", streuung(&c0));
    assert!(streuung(&p0) < 1.0, "with Amp depth 0 only the pad's own movement remains, got {:.3} dB", streuung(&p0));
    assert!(streuung(&c1) > 2.5 * streuung(&c0).max(1.0), "the pitch must move: {:.2} ct against {:.2} ct", streuung(&c1), streuung(&c0));
    assert!(streuung(&p1) > 2.0 * streuung(&p0).max(0.05), "the level must move: {:.3} dB against {:.3} dB", streuung(&p1), streuung(&p0));
    // bounds: the curve stays inside the depth; the window measurement adds a few cents / tenths of a dB
    assert!(c1.iter().all(|v| v.abs() <= 40.0 * 2.0 + 5.0), "pitch peak beyond the depth (the mean offset can double it): {c1:?}");
    assert!(p1.iter().all(|v| v.abs() <= 3.0 * 2.0 + 0.5), "level peak beyond the depth: {p1:?}");
}

#[test]
fn jitter_pad_is_deterministic() {
    let a = spiele(&[(9, 1.0), (10, 0.7), (11, 0.7)]);
    let b = spiele(&[(9, 1.0), (10, 0.7), (11, 0.7)]);
    assert!(a.iter().zip(&b).all(|(x, y)| x.to_bits() == y.to_bits()), "same graph, same render");
}
