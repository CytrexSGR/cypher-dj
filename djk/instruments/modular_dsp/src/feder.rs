//! `feder` block: a spring reverb tank as one stereo sum point.
//!
//! Per side (left tank on the left input, right tank on the right input) up to three springs run in parallel. Each spring is a loop of a
//! delay line (`Leitung`, transit 25..65 ms from `spannung`, scaled by a fixed ratio per spring, the right tank by one more fixed ratio so
//! the two tanks differ), a dispersion chain of 48 stretched allpasses (`diffusor::Kette`, delay 2 samples, coefficient `chirp`), a band-pass
//! (one-pole high-pass at `tief`, one-pole low-pass at `hoch`) and the loop gain from `decay`. The chain delays low frequencies more than high
//! ones (about 5 ms between 500 Hz and 3 kHz at `chirp` 0.6), so each echo is a falling chirp, the "boing" of a real spring.
//!
//! The loop gain gives RT60 = `decay` in the 1.5 kHz band: `g = 10^(-3 T / decay)` for the loop time `T`, divided by the band-pass gain at
//! 1.5 kHz so the filters do not shorten that band, and clamped to 0.98. The delay line is shortened by the group delay of the chain at 1.5 kHz
//! (and the one sample of the loop memory), so the echoes of that band are spaced `T` apart. The input is scaled by `sqrt(1 - g^2)` so noise
//! keeps its power through the loop. The springs are summed and scaled by `1 / sqrt(max(springs, 1))`.
//!
//! Click free: the transit time glides behind a 100 ms one-pole, and every spring has its own 10 ms on/off ramp on its input and output, so
//! changing `federn` fades springs in and out. Springs always run (a spring that is off keeps decaying silently), so a spring that comes back
//! never plays stale memory. Output is `dry + mix * nass * wet`, so `mix 0` returns the input bit-exactly. `nass` (fixed, default 1) is the
//! make-up gain of the wet path: the tank itself keeps only about -8 dB of the input power (band-pass, two springs summed under
//! `1 / sqrt(n)`), so a device that wants `mix` to mean the wet level against the dry sets it (the Federtank graph sets 2.6, +8.3 dB). Everything written to a line is clamped to
//! +-4 with non-finite values as 0 (`leitung.rs`). All buffers are allocated in `neu`; `prozess` does not allocate.
use crate::diffusor::Kette;
use crate::leitung::Leitung;

/// most springs per side
pub const FEDERN_MAX: usize = 3;
/// allpasses per dispersion chain
pub const KETTE: usize = 48;
/// delay of each dispersion allpass in samples
const KETTE_VERZ: usize = 2;
/// transit time at `spannung` 0 and 1, in ms
const TRANSIT_MIN_MS: f64 = 25.0;
const TRANSIT_MAX_MS: f64 = 65.0;
/// fixed transit ratio of spring 0, 1, 2
const FEDER_VERHAELTNIS: [f64; FEDERN_MAX] = [1.0, 1.17, 1.39];
/// extra ratio of the right tank
const RECHTS_VERHAELTNIS: f64 = 1.061;
/// reference frequency of the loop gain and the delay compensation
const REF_HZ: f64 = 1500.0;
/// largest loop gain
const G_MAX: f64 = 0.98;
/// glide of the transit time and length of a spring's on/off ramp
const GLATT_S: f64 = 0.100;
const RAMPE_S: f64 = 0.010;
/// ranges of the values and of the `hoch` input
pub const HOCH_MIN: f32 = 500.0;
pub const HOCH_MAX: f32 = 16_000.0;
pub const TIEF_MIN: f32 = 20.0;
pub const TIEF_MAX: f32 = 1000.0;
pub const DECAY_MIN: f32 = 0.2;
pub const DECAY_MAX: f32 = 10.0;
pub const CHIRP_MIN: f32 = 0.3;
pub const CHIRP_MAX: f32 = 0.8;

/// One spring: the loop state of one side
struct Feder {
    leitung: Leitung,
    kette: Kette<KETTE>,
    tp: f32,
    hp: f32,
    rueck: f32,
    zeit: f64,
}

pub struct FederTank {
    sr: f64,
    /// [left, right][spring]
    federn: [[Feder; FEDERN_MAX]; 2],
    /// current and target level of each spring (shared by both sides)
    pegel: [f32; FEDERN_MAX],
    schritt: f32,
    k_glatt: f64,
    k_tief: f32,
    /// group delay of the chain at the reference frequency in samples
    kette_gd: f64,
    /// cache of the loop gains and the low-pass coefficient: spannung, decay, hoch bits
    cache: [u32; 3],
    gain: [[f64; FEDERN_MAX]; 2],
    k_hoch: f32,
    betrag_ref: f64,
    /// make-up gain of the wet path (linear)
    nass: f32,
    erst: bool,
}

impl crate::spitze::Gedaechtnis for FederTank {
    fn spitze_nehmen(&mut self) -> f32 {
        let mut m = 0.0f32;
        for f in self.federn.iter_mut().flatten() {
            m = crate::spitze::groesser(m, f.leitung.spitze_nehmen());
        }
        m
    }
    fn spitze_zaehle(&mut self, ja: bool) {
        self.federn.iter_mut().flatten().for_each(|f| f.leitung.spitze_zaehle(ja));
    }
    fn spitze_schalte(&mut self, an: bool) {
        self.federn.iter_mut().flatten().for_each(|f| f.leitung.spitze_schalte(an));
    }
}

impl FederTank {
    /// `tief` (Hz, 20..1000) is the high-pass corner and `chirp` (0.3..0.8) the dispersion coefficient; both are fixed here
    pub fn neu(sr: f32, tief: f32, chirp: f32) -> Self {
        let sr = sr as f64;
        let tief = if tief.is_finite() { tief.clamp(TIEF_MIN, TIEF_MAX) } else { 150.0 };
        let chirp = if chirp.is_finite() { chirp.clamp(CHIRP_MIN, CHIRP_MAX) } else { 0.6 };
        let max_s = (TRANSIT_MAX_MS * 1e-3 * sr * FEDER_VERHAELTNIS[FEDERN_MAX - 1] * RECHTS_VERHAELTNIS).ceil() as usize + 8;
        let g = chirp as f64;
        let u = KETTE_VERZ as f64 * 2.0 * std::f64::consts::PI * REF_HZ / sr;
        let gd = KETTE_VERZ as f64 * (1.0 - g * g) / (1.0 + g * g - 2.0 * g * u.cos());
        let neue = || Feder {
            leitung: Leitung::neu(max_s),
            kette: Kette::neu([KETTE_VERZ; KETTE], [chirp; KETTE]),
            tp: 0.0,
            hp: 0.0,
            rueck: 0.0,
            zeit: 0.0,
        };
        FederTank {
            sr,
            federn: std::array::from_fn(|_| std::array::from_fn(|_| neue())),
            pegel: [0.0; FEDERN_MAX],
            schritt: (1.0 / (RAMPE_S * sr)) as f32,
            k_glatt: 1.0 - (-1.0 / (GLATT_S * sr)).exp(),
            k_tief: (1.0 - (-2.0 * std::f64::consts::PI * tief as f64 / sr).exp()) as f32,
            kette_gd: gd * KETTE as f64,
            cache: [0; 3],
            gain: [[0.0; FEDERN_MAX]; 2],
            k_hoch: 0.0,
            betrag_ref: 1.0,
            nass: 1.0,
            erst: true,
        }
    }

    /// Fixes the make-up gain of the wet path (linear, 0..8; default 1, a non-finite value counts as 1)
    pub fn mit_nass(mut self, nass: f32) -> Self {
        self.nass = if nass.is_finite() { nass.clamp(0.0, 8.0) } else { 1.0 };
        self
    }

    fn transit_samples(&self, spannung: f32, seite: usize, i: usize) -> f64 {
        let ms = TRANSIT_MIN_MS + (TRANSIT_MAX_MS - TRANSIT_MIN_MS) * spannung as f64;
        let rechts = if seite == 1 { RECHTS_VERHAELTNIS } else { 1.0 };
        ms * 1e-3 * self.sr * FEDER_VERHAELTNIS[i] * rechts
    }

    /// Recomputes the loop gains and the low-pass coefficient (called only when `spannung`, `decay` or `hoch` changed)
    fn tabellen(&mut self, spannung: f32, decay: f32, hoch: f32) {
        let w = 2.0 * std::f64::consts::PI * REF_HZ / self.sr;
        let k_hoch = 1.0 - (-2.0 * std::f64::consts::PI * hoch as f64 / self.sr).exp();
        let k_tief = self.k_tief as f64;
        // band-pass gain at the reference: low-pass at hoch, high-pass at tief = 1 - low-pass (complex, so subtract before the magnitude)
        let phase = |k: f64| {
            let (re, im) = (1.0 - (1.0 - k) * w.cos(), (1.0 - k) * w.sin());
            (k * re / (re * re + im * im), -k * im / (re * re + im * im))
        };
        let (hr, hi) = phase(k_tief);
        let (pr, pi) = phase(k_hoch);
        let (ar, ai) = (1.0 - hr, -hi);
        let betrag = ((ar * pr - ai * pi).powi(2) + (ar * pi + ai * pr).powi(2)).sqrt();
        self.betrag_ref = betrag.max(1e-3);
        self.k_hoch = k_hoch as f32;
        for s in 0..2 {
            for i in 0..FEDERN_MAX {
                let t = self.transit_samples(spannung, s, i) / self.sr;
                let g = 10f64.powf(-3.0 * t / decay as f64) / self.betrag_ref;
                self.gain[s][i] = g.min(G_MAX);
            }
        }
        self.cache = [spannung.to_bits(), decay.to_bits(), hoch.to_bits()];
    }

    /// One sample: (left, right) = dry + mix * nass * wet. `federn` is rounded to 1..3, `decay` in s (0.2..10), `spannung` 0..1, `mix` 0..1,
    /// `hoch` in Hz (500..16000, the low-pass corner); non-finite values count as 2, 2.0, 0.5, 0 and 5000.
    #[inline]
    #[allow(clippy::too_many_arguments)]
    pub fn prozess(&mut self, l: f32, r: f32, federn: f32, decay: f32, spannung: f32, mix: f32, hoch: f32) -> (f32, f32) {
        let ein = [if l.is_finite() { l } else { 0.0 }, if r.is_finite() { r } else { 0.0 }];
        let n = if federn.is_nan() { 2 } else { (federn.round() as isize).clamp(1, FEDERN_MAX as isize) as usize };
        let decay = if decay.is_nan() { 2.0 } else { decay.clamp(DECAY_MIN, DECAY_MAX) };
        let spannung = if spannung.is_nan() { 0.5 } else { spannung.clamp(0.0, 1.0) };
        let mix = if mix.is_nan() { 0.0 } else { mix.clamp(0.0, 1.0) };
        let hoch = if hoch.is_nan() { 5000.0 } else { hoch.clamp(HOCH_MIN, HOCH_MAX) };
        if self.erst || [spannung.to_bits(), decay.to_bits(), hoch.to_bits()] != self.cache {
            self.tabellen(spannung, decay, hoch);
        }
        let ziel: [f32; FEDERN_MAX] = std::array::from_fn(|i| if i < n { 1.0 } else { 0.0 });
        if self.erst {
            self.pegel = ziel;
        }
        for i in 0..FEDERN_MAX {
            let d = ziel[i] - self.pegel[i];
            self.pegel[i] = if d.abs() <= self.schritt { ziel[i] } else { self.pegel[i] + self.schritt * d.signum() };
        }
        let aktiv: f32 = self.pegel.iter().sum();
        let norm = 1.0 / aktiv.max(1.0).sqrt();
        let mut wet = [0.0f32; 2];
        for s in 0..2 {
            let mut summe = 0.0f32;
            for i in 0..FEDERN_MAX {
                let t = self.transit_samples(spannung, s, i);
                let f = &mut self.federn[s][i];
                if self.erst {
                    f.zeit = t;
                } else {
                    f.zeit += self.k_glatt * (t - f.zeit);
                }
                let g = self.gain[s][i];
                let verz = (f.zeit - self.kette_gd - 1.0).max(2.0);
                let eing = ein[s] * self.pegel[i] * (1.0 - g * g).sqrt() as f32;
                let v = f.leitung.prozess(eing + f.rueck, verz);
                let c = f.kette.prozess(v);
                f.tp += self.k_hoch * (c - f.tp);
                f.hp += self.k_tief * (f.tp - f.hp);
                let band = f.tp - f.hp;
                let band = if band.is_finite() && band.abs() > 1e-30 { band } else { 0.0 };
                f.rueck = (g as f32) * band;
                summe += self.pegel[i] * band;
            }
            wet[s] = summe * norm;
        }
        self.erst = false;
        let m = mix * self.nass;
        (ein[0] + m * wet[0], ein[1] + m * wet[1])
    }

    /// The device slept (V3): levels and transit times take their targets at the next sample (as after a load); the lines are kept
    pub fn nach_schlaf(&mut self) { self.erst = true; }

    pub fn zuruecksetzen(&mut self) {
        for f in self.federn.iter_mut().flatten() {
            f.leitung.zuruecksetzen();
            f.kette.zuruecksetzen();
            f.tp = 0.0;
            f.hp = 0.0;
            f.rueck = 0.0;
            f.zeit = 0.0;
        }
        self.pegel = [0.0; FEDERN_MAX];
        self.cache = [0; 3];
        self.gain = [[0.0; FEDERN_MAX]; 2];
        self.erst = true;
    }
}
