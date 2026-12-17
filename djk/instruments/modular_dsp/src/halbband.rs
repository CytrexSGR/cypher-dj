//! Half-band stages shared by the oversampled blocks (`klemme`, `stromsvf`, `dreiband`): a 55-tap Kaiser-window half-band FIR (about 70 dB stop
//! band, DC gain exactly 1), an interpolator 2x (`Hoch`) and a decimator 2x (`Runter`). Latency of one up/down pair: 27 samples at the base
//! rate for `os` 2, about 40.5 for `os` 4.

use std::f64::consts::PI;

/// Centre tap offset of the half-band FIR (odd). Length 2 * M + 1 = 55 taps, 28 of them non-zero besides the centre.
pub(crate) const M: usize = 27;
/// Non-zero taps h[2j - M], j = 0..=M (odd offsets only); symmetric, so only the first half is stored.
pub(crate) const TAPS: usize = M + 1;
pub(crate) const PAARE: usize = TAPS / 2;
/// Length of the odd-phase history of the decimator (the centre tap reaches 14 pairs back).
pub(crate) const UNGERADE: usize = (M + 1) / 2 + 1;

fn bessel_i0(x: f64) -> f64 {
    let (mut summe, mut term, mut k) = (1.0, 1.0, 1.0);
    while term > 1e-14 * summe {
        term *= (x / (2.0 * k)).powi(2);
        summe += term;
        k += 1.0;
    }
    summe
}

/// The half-band taps h[2j - M] for j = 0..PAARE (Kaiser window, about 70 dB stop band, DC gain of the whole filter exactly 1):
/// the odd taps sum to 0.5, the centre tap is 0.5.
pub(crate) fn halbband_taps() -> [f64; PAARE] {
    let beta = 0.1102 * (70.0 - 8.7);
    let mut h = [0.0; PAARE];
    for (j, hj) in h.iter_mut().enumerate() {
        let o = 2.0 * j as f64 - M as f64; // odd offset, negative half
        let sinc = (PI * o / 2.0).sin() / (PI * o);
        let r = o / (M as f64 + 1.0);
        *hj = sinc * bessel_i0(beta * (1.0 - r * r).max(0.0).sqrt()) / bessel_i0(beta);
    }
    let summe: f64 = 2.0 * h.iter().sum::<f64>();
    h.iter_mut().for_each(|v| *v *= 0.5 / summe);
    h
}

/// Interpolator 2x: one input sample gives two output samples. The even output is the filter of the stuffed input, the odd
/// output is the centre tap alone (all other odd-phase taps are zero).
#[derive(Clone, Debug)]
pub(crate) struct Hoch {
    x: [f64; TAPS],
}

impl Hoch {
    pub(crate) fn neu() -> Self {
        Hoch { x: [0.0; TAPS] }
    }

    #[inline]
    pub(crate) fn schritt(&mut self, v: f64, h: &[f64; PAARE]) -> (f64, f64) {
        self.x.copy_within(0..TAPS - 1, 1);
        self.x[0] = v;
        let mut s = 0.0;
        for j in 0..PAARE {
            s += h[j] * (self.x[j] + self.x[TAPS - 1 - j]);
        }
        (2.0 * s, self.x[(M - 1) / 2])
    }
}

/// Decimator 2x: two input samples give one output sample.
#[derive(Clone, Debug)]
pub(crate) struct Runter {
    gerade: [f64; TAPS],
    ungerade: [f64; UNGERADE],
}

impl Runter {
    pub(crate) fn neu() -> Self {
        Runter { gerade: [0.0; TAPS], ungerade: [0.0; UNGERADE] }
    }

    #[inline]
    pub(crate) fn schritt(&mut self, a: f64, b: f64, h: &[f64; PAARE]) -> f64 {
        self.gerade.copy_within(0..TAPS - 1, 1);
        self.gerade[0] = a;
        self.ungerade.copy_within(0..UNGERADE - 1, 1);
        self.ungerade[0] = b;
        let mut s = 0.5 * self.ungerade[(M + 1) / 2];
        for j in 0..PAARE {
            s += h[j] * (self.gerade[j] + self.gerade[TAPS - 1 - j]);
        }
        s
    }
}
