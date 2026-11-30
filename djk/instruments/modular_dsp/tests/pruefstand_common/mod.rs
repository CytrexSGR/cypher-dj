//! Shared helpers of the sound test bench files `pruefstand_*.rs` (targets: klangpruefstand report sections 6 and 7, appendix A1).
//! Every check prints one line `PRUEFSTAND|block|check|target|measured|verdict` (run with `--nocapture`); the verdict is
//! PASS, FAIL or OWN (own design, no original to match, nothing asserted).
#![allow(dead_code)]
use realfft::num_complex::Complex64;
use realfft::RealFftPlanner;

pub fn zeile(block: &str, check: &str, soll: &str, ist: &str, urteil: &str) {
    println!("PRUEFSTAND|{block}|{check}|{soll}|{ist}|{urteil}");
}

pub fn pf(ok: bool) -> &'static str { if ok { "PASS" } else { "FAIL" } }

pub fn db(v: f64) -> f64 { 20.0 * v.max(1e-300).log10() }

/// Complex spectrum (bins 0..=n/2) of a real signal, no window, length n (the slice length).
pub fn fft(x: &[f64]) -> Vec<Complex64> {
    let n = x.len();
    let mut p = RealFftPlanner::<f64>::new();
    let r2c = p.plan_fft_forward(n);
    let mut a = x.to_vec();
    let mut s = r2c.make_output_vec();
    r2c.process(&mut a, &mut s).unwrap();
    s
}

/// Impulse response of a (small-signal linear) system: `amp` at sample 0, then zeros, `n` samples of output as f64.
pub fn impulsantwort(mut f: impl FnMut(f32) -> f32, n: usize, amp: f32) -> Vec<f64> {
    (0..n).map(|i| f(if i == 0 { amp } else { 0.0 }) as f64 / amp as f64).collect()
}

/// Frequency response H(f_k) = FFT(ir)[k], f_k = k sr / n.
pub struct Antwort { pub h: Vec<Complex64>, pub sr: f64, pub n: usize }

impl Antwort {
    pub fn neu(ir: &[f64], sr: f64) -> Self { Antwort { h: fft(ir), sr, n: ir.len() } }
    pub fn hz(&self, k: usize) -> f64 { k as f64 * self.sr / self.n as f64 }
    /// Level at bin `k` in dB re `bezug` (linear magnitude).
    pub fn pegel(&self, k: usize, bezug: f64) -> f64 { db(self.h[k].norm() / bezug) }
    /// First bin above `ab` where the magnitude falls below `ziel` (linear), interpolated in the bin index.
    pub fn abfall(&self, ab: usize, ziel: f64) -> f64 {
        for k in ab.max(1)..self.h.len() - 1 {
            let (a, b) = (self.h[k].norm(), self.h[k + 1].norm());
            if a >= ziel && b < ziel {
                return self.hz(k) + (a - ziel) / (a - b) * self.sr / self.n as f64;
            }
        }
        f64::NAN
    }
    /// Highest peak (bin range `von..bis`) with parabolic refinement in log magnitude: (Hz, linear magnitude).
    pub fn spitze(&self, von: usize, bis: usize) -> (f64, f64) {
        let mut kb = von;
        for k in von..bis.min(self.h.len() - 1) {
            if self.h[k].norm() > self.h[kb].norm() { kb = k; }
        }
        let l = |k: usize| self.h[k].norm().max(1e-300).ln();
        let (a, b, c) = (l(kb - 1), l(kb), l(kb + 1));
        let d = a - 2.0 * b + c;
        let off = if d.abs() > 1e-12 { 0.5 * (a - c) / d } else { 0.0 };
        (self.hz(kb) + off * self.sr / self.n as f64, (b - 0.25 * (a - c) * off).exp())
    }
}

/// Prewarped analog frequency ratio of a digital bilinear filter: Omega = tan(pi f / sr) / tan(pi fc / sr).
pub fn warp(f: f64, fc: f64, sr: f64) -> f64 {
    (std::f64::consts::PI * f / sr).tan() / (std::f64::consts::PI * fc / sr).tan()
}

/// Analytic |H| of the ideal Moog ladder 1 / ((1 + s)^4 + k) at s = j omega.
pub fn ladder_ideal(omega: f64, k: f64) -> f64 {
    let s = Complex64::new(1.0, omega);
    1.0 / (s * s * s * s + k).norm()
}

/// Analytic peak of `betrag(omega)` re its DC value: (dB, omega), by a fine log scan.
pub fn analytische_spitze(betrag: impl Fn(f64) -> f64, von: f64, bis: f64) -> (f64, f64) {
    let dc = betrag(0.0);
    let (mut bm, mut bo) = (0.0f64, von);
    let mut o = von;
    while o < bis {
        let v = betrag(o);
        if v > bm { bm = v; bo = o; }
        o *= 1.0005;
    }
    (db(bm / dc), bo)
}
