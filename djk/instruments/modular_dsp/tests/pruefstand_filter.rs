//! Sound test bench, filters (report 2026-11-30 sections 5 to 7.6 and appendix A1):
//!   1. the Moog-type `ladder` block (`rb_dsp::Ladder`): small-signal response against H(s) = 1/((1+s)^4 + k): self-oscillation at k = 4
//!      (which `reso` reaches it), -3 dB at 0.435 f_c at k = 0, DC gain 1/(1+k), peaks +2.30 / +7.80 / +15.54 dB at 0.616 / 0.819 / 0.927 f_c
//!      for k = 1 / 2 / 3, slope.
//!   2. the TB-303 `diode` block (`diode.rs`): coefficients of the denominator polynomial fitted from the measured response against
//!      Stinchcombe's H_tb (6.727, 14.142, 9.514), k_self = 17.00 at 1.189 w_c, peaks +2.81 / +10.21 / +23.16 dB for k = 5 / 10 / 15,
//!      DC gain 1/(1+k), the knob reaches self-oscillation (reso 1 = 1.02 k_self), -3 dB corner at reso 0 kept at 0.1007 of `cutoff`.
//!   3. `svf`, `ms20`, `sem`: own designs, measured and recorded only (-3 dB point against the knob, slope above the cutoff, peaks).
//! Method: the impulse response of the block at a tiny amplitude (every tanh is linear there), FFT, frequencies prewarped to the
//! analog prototype (Omega = tan(pi f / sr) / tan(pi fc / sr)), because the blocks are bilinear (TPT) filters.
//! Run: cargo test -p baukasten_dsp --test pruefstand_filter -- --nocapture
mod pruefstand_common;
use baukasten_dsp::diode::{Diode, K_MAX};
use baukasten_dsp::ms20::Ms20;
use baukasten_dsp::sem::Sem;
use baukasten_dsp::svf::Svf;
use pruefstand_common::*;
use rb_dsp::MoogLadder as Ladder; // the "ladder" block is the Moog-type ladder; rb_dsp::Ladder is the TB-303 diode ladder
use realfft::num_complex::Complex64;

const SR: f64 = 48_000.0;
const N: usize = 1 << 17;

fn ladder_antwort(fc: f32, reso: f32) -> Antwort {
    let mut l = Ladder::default();
    Antwort::neu(&impulsantwort(|x| l.prozess(x, fc, reso, SR as f32), N, 1e-4), SR)
}

/// Decay rate of the impulse response in 1/s from the RMS of two windows (positive = decays).
fn abklingrate(ir: &[f64], t1: f64, t2: f64) -> f64 {
    let w = (0.1 * SR) as usize;
    let rms = |t: f64| { let a = (t * SR) as usize; (ir[a..a + w].iter().map(|v| v * v).sum::<f64>() / w as f64).sqrt() };
    -(rms(t2) / rms(t1)).ln() / (t2 - t1)
}

/// Slope in dB per octave between the analog-equivalent frequencies o1 and o2 (multiples of fc), from the measured magnitudes.
fn steilheit(a: &Antwort, fc: f64, o1: f64, o2: f64) -> f64 {
    let bin = |o: f64| {
        let f = SR / std::f64::consts::PI * (o * (std::f64::consts::PI * fc / SR).tan()).atan();
        (f * a.n as f64 / SR).round() as usize
    };
    let (k1, k2) = (bin(o1), bin(o2));
    let (w1, w2) = (warp(a.hz(k1), fc, SR), warp(a.hz(k2), fc, SR));
    (db(a.h[k2].norm()) - db(a.h[k1].norm())) / (w2 / w1).log2()
}

#[test]
fn ladder_kleinsignal() {
    let fc = 1000.0f64;
    let kb = |hz: f64| (hz * N as f64 / SR) as usize;
    let mut ok = true;
    // k = 0: -3 dB point and slope
    let a0 = ladder_antwort(fc as f32, 0.0);
    let dc0 = a0.h[1].norm();
    let f3 = a0.abfall(1, dc0 * std::f64::consts::FRAC_1_SQRT_2);
    let o3 = warp(f3, fc, SR);
    let p = (o3 / 0.435 - 1.0).abs() < 0.02;
    ok &= p;
    zeile("ladder", "-3 dB point at k=0 (reso 0)", "0.435 f_c", &format!("{o3:.4} f_c ({f3:.1} Hz at fc {fc} Hz, prewarped)"), pf(p));
    let s = steilheit(&a0, fc, 16.0, 32.0);
    let p = (s + 24.0).abs() < 0.5;
    ok &= p;
    zeile("ladder", "slope 16..32 f_c at k=0", "-24 dB/oct", &format!("{s:.2} dB/oct"), pf(p));
    // DC gain and peaks for k = 1, 2, 3 (reso = k / 4)
    for (k, soll_db, soll_o) in [(1.0f64, 2.30, 0.616), (2.0, 7.80, 0.819), (3.0, 15.54, 0.927)] {
        let a = ladder_antwort(fc as f32, (k / 4.0) as f32);
        let dc = a.h[1].norm();
        let dc_db = db(dc);
        let soll_dc = -db(1.0 + k);
        let p = (dc_db - soll_dc).abs() < 0.2;
        ok &= p;
        zeile("ladder", &format!("DC gain at k={k}"), &format!("{soll_dc:.2} dB (1/(1+k))"), &format!("{dc_db:.2} dB"), pf(p));
        let (fp, ap) = a.spitze(kb(0.2 * fc), kb(2.0 * fc));
        let (pk_db, o) = (db(ap / dc), warp(fp, fc, SR));
        let p = (pk_db - soll_db).abs() < 0.3;
        ok &= p;
        zeile("ladder", &format!("peak height at k={k}"), &format!("+{soll_db:.2} dB re DC"), &format!("{pk_db:+.2} dB"), pf(p));
        let p = (o / soll_o - 1.0).abs() < 0.03;
        ok &= p;
        zeile("ladder", &format!("peak frequency at k={k}"), &format!("{soll_o:.3} f_c"), &format!("{o:.3} f_c"), pf(p));
    }
    // k = 3.9 peak: the report says 36.9 dB; the number comes from the analytic response here
    let (soll39, _) = analytische_spitze(|o| ladder_ideal(o, 3.9), 0.3, 1.5);
    let a = ladder_antwort(fc as f32, 3.9 / 4.0);
    let (_, ap) = a.spitze(kb(0.5 * fc), kb(1.5 * fc));
    let ist39 = db(ap / a.h[1].norm());
    let p = (ist39 - soll39).abs() < 0.5;
    ok &= p;
    zeile("ladder", "peak height at k=3.9 (finite)", &format!("{soll39:.1} dB (analytic; report: 36.9)"), &format!("{ist39:.1} dB"), pf(p));
    // self-oscillation threshold: decay rate of the impulse response against the analytic real part of the pole, reso 0.98 .. 1.0 (lower values decay below the f32 floor inside the windows)
    let wc = 2.0 * SR * (std::f64::consts::PI * fc / SR).tan();
    for reso in [0.98f64, 0.99, 0.995, 1.0] {
        let k = 4.0 * reso;
        let sigma = (1.0 - k.powf(0.25) / std::f64::consts::SQRT_2) * wc; // decay rate, 0 at k = 4
        let mut l = Ladder::default();
        let ir = impulsantwort(|x| l.prozess(x, fc as f32, reso as f32, SR as f32), N, 1e-4);
        let ist = abklingrate(&ir, 0.5, 1.5);
        let (p, soll) = if reso < 1.0 { ((ist / sigma - 1.0).abs() < 0.15, format!("decay {sigma:.1}/s (analytic)")) } else { (ist.abs() < 0.0005 * wc, "sustained (decay 0)".to_string()) };
        ok &= p;
        zeile("ladder", &format!("decay of the impulse response at reso {reso} (k={k:.2})"), &soll, &format!("{ist:.2}/s"), pf(p));
    }
    // the shipped demo knob must reach k = 4: its Resonance knob (log 0.1..1.0, centre 0.3) at travel 1 maps to reso 1.0 = k 4.0 exactly
    let demo: serde_json::Value = serde_json::from_str(include_str!("../demos/saege-ladder.json")).unwrap();
    let knopf = demo["knoten"].as_array().unwrap().iter().find(|n| n["id"] == "k_reso").unwrap();
    let k_max = 4.0 * knopf["max"].as_f64().unwrap();
    let p = k_max == 4.0;
    ok &= p;
    zeile("ladder", "reso -> k mapping, demo knob at travel 1", "k = 4.0", &format!("k = 4 * reso, clamped 0..1; saege-ladder knob max {} gives k {k_max:.2}", knopf["max"]), pf(p));
    assert!(ok, "ladder small-signal response deviates from the ideal Moog ladder, see the PRUEFSTAND lines");
}

// ---------------------------------------------------------------------------------------------------------------------
// diode

/// Ladder frequency omega_c = cutoff / STAGE_SPITZE: the block puts the -3 dB corner of H_tb (0.125587 omega_c) on 0.100714 of `cutoff`
/// (the corner the block had before it became the exact H_tb), so 1 / (0.100714 / 0.125587).
const STAGE_SPITZE: f64 = 1.246_970;

fn diode_antwort(fc: f32, reso: f32) -> Antwort {
    let mut d = Diode::default();
    Antwort::neu(&impulsantwort(|x| d.prozess(x, fc, reso, 0.0, 0.0, SR as f32), N, 1e-3), SR)
}

/// Fit s^4 + a3 s^3 + a2 s^2 + a1 s + 1 to the measured response at k = 0 over Omega 0.1 .. 3 (stage units).
fn koeffizienten(a: &Antwort, fc: f64) -> (f64, f64, f64) {
    let (mut s2, mut s4, mut s6) = (0.0, 0.0, 0.0); // sums of O^2, O^4, O^6
    let (mut r_a2, mut i_a1, mut i_a3) = (0.0, 0.0, 0.0);
    let mut o_stage = 0.1f64;
    while o_stage < 3.0 {
        let f = SR / std::f64::consts::PI * (o_stage / STAGE_SPITZE * (std::f64::consts::PI * fc / SR).tan()).atan();
        let k = (f * a.n as f64 / SR).round() as usize;
        let o = warp(a.hz(k), fc, SR) * STAGE_SPITZE;
        let d = Complex64::new(1.0, 0.0) / a.h[k];
        // Re D = O^4 - a2 O^2 + 1 ;  Im D = a1 O - a3 O^3
        let (o2, o4, o6) = (o * o, o.powi(4), o.powi(6));
        s2 += o2; s4 += o4; s6 += o6;
        r_a2 += o2 * (o4 + 1.0 - d.re);
        i_a1 += o * d.im; i_a3 += o.powi(3) * d.im;
        o_stage *= 1.03;
    }
    let a2 = r_a2 / s4;
    // normal equations of Im D = a1 O - a3 O^3: [s2 -s4; -s4 s6] [a1 a3]^T = [i_a1, -i_a3]^T
    let det = s2 * s6 - s4 * s4;
    let a1 = (s6 * i_a1 - s4 * i_a3) / det;
    let a3 = (s4 * i_a1 - s2 * i_a3) / det;
    (a3, a2, a1)
}

/// Prints every diode row; returns (ok of the checks against the block's own documented model, ok of the checks against the
/// TB-303 targets of Stinchcombe).
fn diode_lauf() -> (bool, bool) {
    let fc = 1000.0f64;
    let kb = |hz: f64| (hz * N as f64 / SR) as usize;
    let (mut eigen_ok, mut tb_ok) = (true, true);
    let a0 = diode_antwort(fc as f32, 0.0);
    let (a3, a2, a1) = koeffizienten(&a0, fc);
    println!("# diode fitted denominator s^4 + {a3:.3} s^3 + {a2:.3} s^2 + {a1:.3} s + 1 + k (omega_c units); H_tb: 6.727, 14.142, 9.514; old block (Moog G1): 7, 15, 10");
    for (name, ist, soll) in [("a3", a3, 6.727), ("a2", a2, 14.142), ("a1", a1, 9.514)] {
        let p = (ist / soll - 1.0).abs() < 0.01;
        tb_ok &= p;
        zeile("diode", &format!("H_tb coefficient {name}"), &format!("{soll} (+-1 %)"), &format!("{ist:.3} ({:+.1} %)", (ist / soll - 1.0) * 100.0), pf(p));
    }
    // Routh-Hurwitz of the fitted polynomial
    let k_self = a1 * (a3 * a2 - a1) / (a3 * a3) - 1.0;
    let o_rand = (a1 / a3).sqrt();
    let p = (k_self - 17.0).abs() < 0.2;
    tb_ok &= p;
    zeile("diode", "k_self of the fitted polynomial", "17.00", &format!("{k_self:.2}"), pf(p));
    let p = (o_rand / 1.189 - 1.0).abs() < 0.02;
    tb_ok &= p;
    zeile("diode", "edge frequency at k_self", "1.189 w_c", &format!("{o_rand:.3} w_c (own normalisation, a0 = 1)"), pf(p));
    let p = K_MAX > k_self && (K_MAX / k_self - 1.02).abs() < 0.005;
    tb_ok &= p;
    zeile("diode", "reso -> k mapping", "reso 1.0 = 1.02 k_self (self-oscillation reachable)", &format!("k = {K_MAX:.3} * reso, reso 1.0 = k {K_MAX:.3}, threshold of the fitted polynomial {k_self:.2}"), pf(p));
    // DC gain, peaks
    let tb = |o: f64, k: f64| { let s = Complex64::new(0.0, o); 1.0 / (s.powi(4) + 6.727 * s.powi(3) + 14.142 * s * s + 9.514 * s + 1.0 + k).norm() };
    for (k, soll_db, soll_o) in [(5.0f64, 2.81, 0.646), (10.0, 10.21, 0.962), (15.0, 23.16, 1.136)] {
        let (an_db, an_o) = analytische_spitze(|o| tb(o, k), 0.2, 2.0);
        let a = diode_antwort(fc as f32, (k / K_MAX) as f32);
        let dc = a.h[1].norm();
        let soll_dc = -db(1.0 + k);
        let p = (db(dc) - soll_dc).abs() < 0.3;
        eigen_ok &= p;
        zeile("diode", &format!("DC gain at k={k}"), &format!("{soll_dc:.2} dB (1/(1+k))"), &format!("{:.2} dB", db(dc)), pf(p));
        let (fp, ap) = a.spitze(kb(0.2 * fc), kb(2.0 * fc));
        let (pk, o) = (db(ap / dc), warp(fp, fc, SR) * STAGE_SPITZE / o_rand);
        let p = (pk - soll_db).abs() < 0.3;
        tb_ok &= p;
        zeile("diode", &format!("peak height at k={k}"), &format!("+{soll_db:.2} dB re DC (cross-check polynomial: {an_db:+.2})"), &format!("{pk:+.2} dB"), pf(p));
        let p = (o / (soll_o / 1.189) - 1.0).abs() < 0.03;
        tb_ok &= p;
        zeile("diode", &format!("peak frequency at k={k}, relative to the edge frequency"), &format!("{:.3} (= {soll_o}/1.189; cross-check {:.3})", soll_o / 1.189, an_o / 1.189), &format!("{o:.3}"), pf(p));
    }
    // slope far above the cutoff, in stage units 16..32
    let s = steilheit(&a0, fc / STAGE_SPITZE, 16.0, 32.0);
    let p = (s + 24.0).abs() < 0.7;
    eigen_ok &= p;
    zeile("diode", "slope 16..32 w_c at reso 0", "-24 dB/oct", &format!("{s:.2} dB/oct"), pf(p));
    // -3 dB corner of the chain at reso 0 relative to the `cutoff` knob (documented in diode.rs as 0.1008)
    let f3 = a0.abfall(1, a0.h[1].norm() * std::f64::consts::FRAC_1_SQRT_2);
    // the block keeps the corner it had before it became the exact H_tb: 0.1007 of `cutoff` (warped), 0.1009 in Hz at 1 kHz
    let p = (f3 / fc / 0.1008 - 1.0).abs() < 0.02;
    eigen_ok &= p;
    zeile("diode", "-3 dB corner at reso 0 against the cutoff knob", "0.1008 of the knob (kept from the old block, H_tb 0.126 w_c)", &format!("{:.4} of the knob ({f3:.1} Hz at {fc} Hz)", f3 / fc), pf(p));
    (eigen_ok, tb_ok)
}

/// Small-signal response of the `diode` block against the exact TB-303 transfer function H_tb (Stinchcombe): coefficients, k_self,
/// peaks, DC gain, slope, the knob reaching self-oscillation, and the -3 dB corner kept at 0.1008 of `cutoff`.
#[test]
fn diode_kleinsignal() {
    let (eigen, _) = diode_lauf();
    assert!(eigen, "diode block: DC gain, slope or -3 dB corner off, see the PRUEFSTAND lines");
}

#[test]
fn diode_gegen_tb303_sollwerte() {
    let (_, tb) = diode_lauf();
    assert!(tb, "diode block deviates from the TB-303 targets (Stinchcombe H_tb), see the PRUEFSTAND lines");
}

// ---------------------------------------------------------------------------------------------------------------------
// own-design filters: record only

fn eigen(block: &str, name: &str, fc: f64, reso_text: &str, a: &Antwort, ordnung: f64) {
    let dc = a.h[1].norm();
    let f3 = a.abfall(1, dc * std::f64::consts::FRAC_1_SQRT_2);
    let s = steilheit(a, fc, 8.0, 16.0);
    zeile(block, &format!("{name} fc {fc} Hz {reso_text}: -3 dB point, slope 8..16 fc"),
          &format!("own design ({} dB/oct)", -6.0 * ordnung),
          &format!("-3 dB at {:.3} fc ({f3:.1} Hz, prewarped {:.3}), slope {s:.1} dB/oct", f3 / fc, warp(f3, fc, SR)), "OWN");
}

fn spitzen(block: &str, name: &str, fc: f64, reso_text: &str, a: &Antwort) {
    let kb = |hz: f64| (hz * a.n as f64 / SR) as usize;
    let (fp, ap) = a.spitze(kb(0.1 * fc).max(2), kb(3.0 * fc));
    zeile(block, &format!("{name} fc {fc} Hz {reso_text}: peak"), "own design", &format!("{:+.2} dB re DC at {:.3} fc", db(ap / a.h[1].norm()), fp / fc), "OWN");
}

#[test]
fn svf_ms20_sem_eigenentwurf() {
    for fc in [200.0f64, 1000.0, 4000.0] {
        for vier in [false, true] {
            let mut f = Svf::default();
            let a = Antwort::neu(&impulsantwort(|x| f.prozess(x, fc as f32, 0.0, vier, SR as f32).0, N, 1e-4), SR);
            eigen("svf", if vier { "svf 4-pole tp" } else { "svf 2-pole tp" }, fc, "reso 0", &a, if vier { 4.0 } else { 2.0 });
        }
        let mut f = Ms20::default();
        let a = Antwort::neu(&impulsantwort(|x| f.prozess(x, fc as f32, 0.0, 0.0, 1, SR as f32).0, N, 1e-4), SR);
        eigen("ms20", "ms20 tp", fc, "reso 0", &a, 2.0);
        let mut f = Sem::default();
        let a = Antwort::neu(&impulsantwort(|x| f.prozess(x, fc as f32, 0.0, 0.0, SR as f32).0, N, 1e-4), SR);
        eigen("sem", "sem lp", fc, "reso 0", &a, 2.0);
    }
    let fc = 1000.0;
    for reso in [0.5f32, 1.0] {
        let mut f = Svf::default();
        let a = Antwort::neu(&impulsantwort(|x| f.prozess(x, fc as f32, reso, false, SR as f32).0, N, 1e-4), SR);
        spitzen("svf", "svf 2-pole tp", fc, &format!("reso {reso}"), &a);
    }
    for reso in [0.45f32, 0.8, 0.88] {
        let mut f = Ms20::default();
        let a = Antwort::neu(&impulsantwort(|x| f.prozess(x, fc as f32, reso, 0.0, 1, SR as f32).0, 1 << 16, 1e-4), SR);
        spitzen("ms20", "ms20 tp", fc, &format!("reso {reso}"), &a);
    }
    for reso in [0.5f32, 1.0] {
        let mut f = Sem::default();
        let a = Antwort::neu(&impulsantwort(|x| f.prozess(x, fc as f32, reso, 0.0, SR as f32).0, N, 1e-4), SR);
        spitzen("sem", "sem lp", fc, &format!("reso {reso}"), &a);
    }
}
