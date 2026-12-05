//! `kennlinie` block: dynamics with a signed slope (expansion .. constant gain .. compression .. reversal) as one stereo sum point.
//!
//! The detector is a peak follower with separate attack and release one-poles on `max(|L|, |R|)` (stereo linked) or, with `key` on,
//! on `max(|KL|, |KR|)`; the key is never heard. The level `D` in dB goes through the gain computer
//! `gain_dB = -funktion * over(D - schwelle)`, where `over` is 0 below the knee, the identity above it and a quadratic blend of width
//! `knie` around the threshold (the usual soft knee). The result is clamped to `[-daempf_max, +gain_max]`, so the two limits override
//! the curve as the Omnipressor's ATTEN and GAIN LIMIT do. Meaning of `funktion` (slope of the output level over the input level above
//! the threshold, `1 - funktion`): 0 constant gain, 0..1 compression, 1 infinite compression (flat), above 1 reversal (louder in,
//! quieter out), below 0 expansion (slope above 1, up to `gain_max`).
//!
//! At `funktion` exactly 0 the input is returned unchanged (explicit branch, bit exact); the detector keeps running so that moving the
//! function away from 0 finds a settled level. Zero latency, no lookahead. The output of the active branch is clamped to +-4 (as
//! `leitung::GRENZE`); non-finite input counts as 0 and non-finite parameters as their neutral value. Nothing is allocated after
//! `neu`: the block is a handful of floats.

/// largest write level (+12 dBFS), as `leitung::GRENZE`
const GRENZE: f32 = 4.0;
/// smallest level that is taken as a signal (-180 dBFS): keeps `ln` finite
const BODEN: f32 = 1e-9;
/// below this the detector is 0
const NULL: f32 = 1e-30;
const FUNKTION: (f32, f32) = (-3.0, 2.0);
const SCHWELLE: (f32, f32) = (-60.0, 0.0);
const ATTACK: (f32, f32) = (0.1, 200.0);
const RELEASE: (f32, f32) = (5.0, 2000.0);
const DAEMPF: (f32, f32) = (1.0, 40.0);
const GAIN: (f32, f32) = (0.0, 30.0);
/// largest knee in dB
pub const KNIE_MAX: f32 = 24.0;

pub struct Kennlinie {
    sr: f32,
    knie: f32,
    key: bool,
    huelle: f32,
    /// smoothing coefficients and the times they were made from (recomputed only when a time moves)
    k_att: f32,
    k_rel: f32,
    att_ms: f32,
    rel_ms: f32,
    /// start values of the three inputs that `prozess` does not take
    start: (f32, f32, f32),
}

fn begrenze(v: f32, (lo, hi): (f32, f32), neutral: f32) -> f32 {
    if v.is_nan() { neutral } else { v.clamp(lo, hi) }
}

impl Kennlinie {
    /// `attack_ms`, `release_ms`, `schwelle_db`, `daempf_max_db` and `gain_max_db` are the start values of the inputs of the same names
    /// (clamped to their ranges; `prozess` uses them, `prozess_voll` overrides them per sample), `knie_db` is fixed; `key` detects on
    /// the key input.
    #[allow(clippy::too_many_arguments)]
    pub fn neu(sr: f32, attack_ms: f32, release_ms: f32, schwelle_db: f32, knie_db: f32, daempf_max_db: f32, gain_max_db: f32, key: bool) -> Self {
        let (a, r) = (begrenze(attack_ms, ATTACK, 5.0), begrenze(release_ms, RELEASE, 100.0));
        Kennlinie { sr, knie: begrenze(knie_db, (0.0, KNIE_MAX), 6.0), key, huelle: 0.0,
                    k_att: Self::koeff(sr, a), k_rel: Self::koeff(sr, r), att_ms: a, rel_ms: r,
                    start: (begrenze(schwelle_db, SCHWELLE, -20.0), begrenze(daempf_max_db, DAEMPF, 30.0), begrenze(gain_max_db, GAIN, 12.0)) }
    }

    fn koeff(sr: f32, ms: f32) -> f32 { 1.0 - (-1.0 / (ms * sr / 1000.0)).exp() }

    pub fn zuruecksetzen(&mut self) {
        self.huelle = 0.0;
    }

    /// The device slept `n` samples of silence: the envelope falls on with the release coefficient of the last sample, `(1 - k)^n`
    /// (its own decay law), in O(1). The gain is a function of the envelope, so nothing else is state.
    pub fn nach_stille(&mut self, n: u64) {
        let f = (1.0 - self.k_rel as f64).clamp(0.0, 1.0).powf(n as f64) as f32;
        self.huelle *= f;
        if self.huelle < NULL { self.huelle = 0.0; }
    }

    /// One sample. `funktion` -3..2, `schwelle` -60..0 dB, `attack` 0.1..200 ms, `release` 5..2000 ms, `daempf_max` 1..40 dB,
    /// `gain_max` 0..30 dB; (`kl`, `kr`) is the key, used only when the block was made with `key`.
    #[inline]
    #[allow(clippy::too_many_arguments)]
    pub fn prozess(&mut self, l: f32, r: f32, kl: f32, kr: f32, funktion: f32) -> (f32, f32) {
        let (s, d, g) = self.start;
        self.prozess_voll(l, r, kl, kr, [funktion, s, self.att_ms, self.rel_ms, d, g])
    }

    /// As `prozess`, with all six parameters: `[funktion, schwelle, attack, release, daempf_max, gain_max]`.
    #[inline]
    pub fn prozess_voll(&mut self, l: f32, r: f32, kl: f32, kr: f32, p: [f32; 6]) -> (f32, f32) {
        let (l, r) = (if l.is_finite() { l } else { 0.0 }, if r.is_finite() { r } else { 0.0 });
        let f = begrenze(p[0], FUNKTION, 0.0);
        let schwelle = begrenze(p[1], SCHWELLE, -20.0);
        let (att, rel) = (begrenze(p[2], ATTACK, 5.0), begrenze(p[3], RELEASE, 100.0));
        let (daempf, gain) = (begrenze(p[4], DAEMPF, 30.0), begrenze(p[5], GAIN, 12.0));
        if att != self.att_ms { self.att_ms = att; self.k_att = Self::koeff(self.sr, att); }
        if rel != self.rel_ms { self.rel_ms = rel; self.k_rel = Self::koeff(self.sr, rel); }
        let a = if self.key { kl.abs().max(kr.abs()) } else { l.abs().max(r.abs()) };
        let a = if a.is_finite() { a } else { 0.0 };
        let k = if a > self.huelle { self.k_att } else { self.k_rel };
        self.huelle += k * (a - self.huelle);
        if self.huelle < NULL { self.huelle = 0.0; }
        if f == 0.0 { return (l, r); }
        let d = 20.0 * self.huelle.max(BODEN).log10();
        let x = d - schwelle;
        let w = self.knie;
        let ueber = if 2.0 * x <= -w { 0.0 } else if 2.0 * x >= w { x } else { (x + 0.5 * w) * (x + 0.5 * w) / (2.0 * w) };
        let g_db = (-f * ueber).clamp(-daempf, gain);
        let g = (g_db * (std::f32::consts::LN_10 / 20.0)).exp();
        ((l * g).clamp(-GRENZE, GRENZE), (r * g).clamp(-GRENZE, GRENZE))
    }
}
