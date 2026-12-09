//! `klemme` block: overdrive with an input clamp before the gain. The input is scaled by `pegel_ein` (volts per audio unit), clamped
//! symmetrically at `knie` volts, then amplified by `gain` and scaled back to audio units. Two outputs: `roh` (the clamp output, before
//! any level adaptation, at the base rate) and `aus` (crossfade `mix` between the input and the adapted wet branch).
//! `mix` 0 returns the input bit-exactly.
//!
//! The wet branch runs oversampled by `os` (1, 2 or 4) between two linear-phase half-band stages, because the clamp makes harmonics that
//! would fold back otherwise. Latency of the wet branch: none at `os` 1, 27 samples at `os` 2 and 40.5 samples at `os` 4. The dry
//! branch of the crossfade runs through a delay line of that latency (40 samples at `os` 4), so the two branches are aligned and the
//! crossfade is no comb filter. The unchanged input is returned only while `mix` is 0 and the weight `w` is 0; `w` follows
//! "`mix` above 0" with a ramp of 10 ms and blends the undelayed input with the aligned crossfade, so leaving `mix` 0 does not click.
//! `roh` is the plain clamp of the current input sample at the base rate, not band-limited: it is a measuring tap with the exact
//! peak `knie * gain / pegel_ein`. A band-limited clamp output overshoots that peak (Gibbs), so it could not name it.
//! The half-band stages hold finite histories: after the input stops, both outputs fall to exact zeros after a few dozen samples.
//! The wet branch always runs, also at `mix` 0, so that raising `mix` finds the filter histories filled.
//!
//! The half-band design is the same as in `stromsvf.rs` (a copy; a shared module is Task 24's cleanup).

use std::f64::consts::PI;

/// Input scaling in volts per audio unit. default [D13], not measured at a device
pub const PEGEL_EIN: f32 = 2.0;
/// Knee of the symmetric clamp in volts (diode threshold of the build file). default [D13], not measured at a device
pub const KNIE: f32 = 0.7;
/// Gain behind the clamp, 1 + 33.1 / 5.6 rounded as the build file gives it. default [D13], not measured at a device
pub const GAIN: f32 = 6.9;
/// Level adaptation of the wet branch in dB: with a full-scale sine the wet branch is 10 dB above the dry one, this brings the
/// loudness at `mix` 1 to at most +3 dB above `mix` 0 (the clamp gives a fixed level, so a quieter input stays louder than dry).
/// default [D13], not measured at a device
pub const ANPASS_STANDARD_DB: f32 = -8.0;

/// Centre tap offset of the half-band FIR (odd). Length 2 * M + 1 = 55 taps, 28 of them non-zero besides the centre.
const M: usize = 27;
/// Non-zero taps h[2j - M], j = 0..=M (odd offsets only); symmetric, so only the first half is stored.
const TAPS: usize = M + 1;
const PAARE: usize = TAPS / 2;
/// Length of the odd-phase history of the decimator (the centre tap reaches 14 pairs back).
const UNGERADE: usize = (M + 1) / 2 + 1;
/// Length of the dry delay line (a power of two above the largest latency, 40 samples at `os` 4).
const VERZ: usize = 64;
/// Ramp time of the weight that blends the undelayed input into the aligned crossfade, in seconds.
const RAMPE_S: f64 = 0.010;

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
fn halbband_taps() -> [f64; PAARE] {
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
struct Hoch {
    x: [f64; TAPS],
}

impl Hoch {
    fn neu() -> Self {
        Hoch { x: [0.0; TAPS] }
    }

    #[inline]
    fn schritt(&mut self, v: f64, h: &[f64; PAARE]) -> (f64, f64) {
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
struct Runter {
    gerade: [f64; TAPS],
    ungerade: [f64; UNGERADE],
}

impl Runter {
    fn neu() -> Self {
        Runter { gerade: [0.0; TAPS], ungerade: [0.0; UNGERADE] }
    }

    #[inline]
    fn schritt(&mut self, a: f64, b: f64, h: &[f64; PAARE]) -> f64 {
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

/// A finite positive number or `standard`.
fn positiv(v: f32, standard: f32) -> f32 {
    if v.is_finite() && v > 0.0 {
        v
    } else {
        standard
    }
}

#[derive(Clone, Debug)]
pub struct Klemme {
    os: usize,
    /// volts per audio unit, knee in volts, gain behind the clamp (all finite and positive)
    pegel_ein: f64,
    knie: f64,
    gain: f64,
    /// linear gain of the wet branch for `anpass` (0 dB when the value is not finite or positive in dB)
    anpass: f64,
    h: [f64; PAARE],
    hoch_a: Hoch,
    hoch_b: Hoch,
    runter_a: Runter,
    runter_b: Runter,
    /// latency of the wet branch in samples (0, 27 or 40), the delay of the dry branch of the crossfade
    latenz: usize,
    /// the last `VERZ` input samples, written at `pos`
    verz: [f64; VERZ],
    pos: usize,
    /// 0: the input as it is, 1: the aligned crossfade; moves by `rampe` per sample toward 1 while `mix` > 0, else toward 0
    w: f64,
    rampe: f64,
}

impl Klemme {
    /// `os` is 1, 2 or 4 (anything else counts as 4); `anpass_db` is the level adaptation of the wet branch, 0 or below (anything else
    /// counts as 0). A non-positive or non-finite `pegel_ein`, `knie` or `gain` is replaced by its default.
    pub fn neu(sr: f32, os: usize, pegel_ein: f32, knie: f32, gain: f32, anpass_db: f32) -> Self {
        let anpass_db = if anpass_db.is_finite() && anpass_db < 0.0 { anpass_db } else { 0.0 };
        Klemme {
            os: if os == 1 || os == 2 { os } else { 4 },
            pegel_ein: positiv(pegel_ein, PEGEL_EIN) as f64,
            knie: positiv(knie, KNIE) as f64,
            gain: positiv(gain, GAIN) as f64,
            anpass: 10f64.powf(anpass_db as f64 / 20.0),
            h: halbband_taps(),
            hoch_a: Hoch::neu(),
            hoch_b: Hoch::neu(),
            runter_a: Runter::neu(),
            runter_b: Runter::neu(),
            latenz: match os {
                1 => 0,
                2 => 27,
                _ => 40,
            },
            verz: [0.0; VERZ],
            pos: 0,
            w: 0.0,
            rampe: 1.0 / (RAMPE_S * if sr.is_finite() && sr > 0.0 { sr as f64 } else { 48_000.0 }),
        }
    }

    /// The clamp before the gain, in audio units: the input scaled to volts, held at +-`knie`, amplified, scaled back.
    #[inline]
    fn klemmen(&self, x: f64) -> f64 {
        (x * self.pegel_ein).clamp(-self.knie, self.knie) * self.gain / self.pegel_ein
    }

    /// One sample: (`aus`, `roh`). `mix` is clamped to 0..1 (not a number counts as 0).
    #[inline]
    pub fn schritt(&mut self, x: f32, mix: f32) -> (f32, f32) {
        let x = if x.is_finite() { x } else { 0.0 };
        let mix = if mix.is_nan() { 0.0 } else { mix.clamp(0.0, 1.0) };
        let roh = self.klemmen(x as f64);
        let h = self.h;
        let nass = match self.os {
            1 => roh,
            2 => {
                let (a, b) = self.hoch_a.schritt(x as f64, &h);
                let (w0, w1) = (self.klemmen(a), self.klemmen(b));
                self.runter_a.schritt(w0, w1, &h)
            }
            _ => {
                let (a, b) = self.hoch_a.schritt(x as f64, &h);
                let (a0, a1) = self.hoch_b.schritt(a, &h);
                let (b0, b1) = self.hoch_b.schritt(b, &h);
                let (w0, w1, w2, w3) = (self.klemmen(a0), self.klemmen(a1), self.klemmen(b0), self.klemmen(b1));
                let (m0, m1) = (self.runter_b.schritt(w0, w1, &h), self.runter_b.schritt(w2, w3, &h));
                self.runter_a.schritt(m0, m1, &h)
            }
        };
        self.pos = (self.pos + 1) % VERZ;
        self.verz[self.pos] = x as f64;
        let ziel = if mix > 0.0 { 1.0 } else { 0.0 };
        self.w = if ziel > self.w { (self.w + self.rampe).min(1.0) } else { (self.w - self.rampe).max(0.0) };
        let aus = if self.w == 0.0 && mix == 0.0 {
            x
        } else {
            let trocken = self.verz[(self.pos + VERZ - self.latenz) % VERZ];
            let gemischt = (1.0 - mix as f64) * trocken + mix as f64 * nass * self.anpass;
            let a = (1.0 - self.w) * x as f64 + self.w * gemischt;
            if a.is_finite() {
                a as f32
            } else {
                0.0
            }
        };
        (aus, roh as f32)
    }

    pub fn zuruecksetzen(&mut self) {
        self.hoch_a = Hoch::neu();
        self.hoch_b = Hoch::neu();
        self.runter_a = Runter::neu();
        self.runter_b = Runter::neu();
        self.verz = [0.0; VERZ];
        self.w = 0.0;
    }
}
