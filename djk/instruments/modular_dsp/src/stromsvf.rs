//! `stromsvf` block: state-variable filter with current-controlled integrators (two integrators, outputs `tp` 12 dB and `bp` 6 dB, no
//! high-pass, no 24 dB mode). `pos` is the knob travel 0..1, mapped to the corner frequency by a table (`eckfrequenz`, [D1]).
//!
//! Structure: trapezoidal (TPT) integrators in f64, damping d(r) from a table [D16], the damping realised as a fixed linear part
//! `K_FEST` = 2 plus a regenerative part `q` = 2 - d(r) that goes through the soft limiter `v_k * tanh(v / v_k)`. At small signals the
//! two add up to the damping d(r) of the table; once the feedback saturates the fixed part wins, so a self-oscillation
//! (d < 0) settles at an amplitude of about `v_k` and never grows without bound. The implicit zero-delay equation of the
//! limiter is solved by Newton's method (monotonic, always one root). The operational amplifiers' bandwidth is not modelled.
//! The core runs oversampled by `os` (1, 2 or 4) between two linear-phase half-band stages.
//! Latency: none at `os` 1; about 27 samples at `os` 2 and about 40 samples at `os` 4 (base rate).
//!
//! The mode output (`aus` = `tp` or `bp`) is `StromSvf::mische`: a 10 ms linear blend, so that switching the mode never clicks.

use std::f64::consts::PI;

/// reference curve of the corner frequency: f_exp(pos) = F_REF_MIN * F_REF_SPANNE^pos (spec 2.2)
pub const F_REF_MIN: f64 = 20.0;
pub const F_REF_SPANNE: f64 = 800.0;

/// Corner frequency table: knob travel -> Hz, linear in ln f between the points. // default [D1], not measured at a device
pub const STUETZEN: [(f64, f64); 12] = [
    (0.0, 20.0),
    (0.05, 55.0),
    (0.1, 82.0),
    (0.2, 161.0),
    (0.3, 298.0),
    (0.4, 539.0),
    (0.5, 961.0),
    (0.6, 1702.0),
    (0.7, 2995.0),
    (0.8, 5251.0),
    (0.9, 9178.0),
    (1.0, 16000.0),
];

/// Damping d(r), r = resonance knob 0..1 (2 = strongly damped, 0 = stability limit, negative = self-oscillation), linear between
/// the points. // default [D16], not measured at a device
pub const DAEMPFUNG: [(f64, f64); 6] = [(0.0, 2.0), (0.25, 1.41), (0.5, 0.82), (0.75, 0.235), (0.85, 0.0), (1.0, -0.35)];

/// Limiter of the resonance feedback `v_k * tanh(v / v_k)`; the self-oscillation settles at about this amplitude. // default [D16]
pub const VK: f64 = 1.0;

/// Fixed linear damping of the loop; the regenerative part is `K_FEST - d(r)` (a design constant of this block, not a [Dn] value).
const K_FEST: f64 = 2.0;
/// Length of the blend between the low-pass and the band-pass output in seconds.
const MISCH_ZEIT: f32 = 0.010;
/// Highest corner frequency relative to the core's sampling rate (keeps `tan` away from its pole).
const F_MAX_REL: f64 = 0.45;

/// Piecewise linear interpolation of a point table; `x` is clamped to the table, NaN counts as the first point.
fn tabelle(t: &[(f64, f64)], x: f64) -> f64 {
    let x = if x.is_nan() { t[0].0 } else { x.clamp(t[0].0, t[t.len() - 1].0) };
    let i = t.iter().position(|p| p.0 >= x).unwrap_or(t.len() - 1).max(1);
    let ((x0, y0), (x1, y1)) = (t[i - 1], t[i]);
    y0 + (y1 - y0) * (x - x0) / (x1 - x0)
}

/// Damping d(r) of the resonance knob `r` (0..1, clamped) by the table [D16].
pub fn daempfung(r: f64) -> f64 {
    tabelle(&DAEMPFUNG, r)
}

/// Corner frequency in Hz for the knob travel `pos` (0..1, clamped) and the blend `kurve` (0 = reference curve, 1 = table), the blend
/// in ln f.
pub fn eckfrequenz(pos: f64, kurve: f64) -> f64 {
    let p = if pos.is_nan() { 0.0 } else { pos.clamp(0.0, 1.0) };
    let k = if kurve.is_nan() { 1.0 } else { kurve.clamp(0.0, 1.0) };
    let ref_ln = F_REF_MIN.ln() + p * F_REF_SPANNE.ln();
    ((1.0 - k) * ref_ln + k * tabelle_ln(p)).exp()
}

/// ln of the table value at `p`: linear in ln f between the support points.
fn tabelle_ln(p: f64) -> f64 {
    let i = STUETZEN.iter().position(|s| s.0 >= p).unwrap_or(STUETZEN.len() - 1).max(1);
    let ((x0, f0), (x1, f1)) = (STUETZEN[i - 1], STUETZEN[i]);
    f0.ln() + (f1.ln() - f0.ln()) * (p - x0) / (x1 - x0)
}

// ---------------------------------------------------------------- half-band stages

/// Centre tap offset of the half-band FIR (odd). Length 2 * M + 1 = 55 taps, 28 of them non-zero besides the centre.
const M: usize = 27;
/// Non-zero taps h[2j - M], j = 0..=M (odd offsets only); symmetric, so only the first half is stored.
const TAPS: usize = M + 1;
const PAARE: usize = TAPS / 2;
/// Length of the odd-phase history of the decimator (the centre tap reaches 14 pairs back).
const UNGERADE: usize = (M + 1) / 2 + 1;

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

// ---------------------------------------------------------------- the filter

#[derive(Clone, Debug)]
pub struct StromSvf {
    sr: f32,
    kurve: f32,
    os: usize,
    /// integrator states of the core (ic1 belongs to the band-pass, ic2 to the low-pass)
    s1: f64,
    s2: f64,
    /// last band-pass value of the core: the start of Newton's iteration
    bp_alt: f64,
    /// coefficients of the knob positions they were computed for; `None` = recompute
    koeff: Option<(f32, f32)>,
    g: f64,
    c: f64,
    gq: f64,
    q: f64,
    h: [f64; PAARE],
    hoch_a: Hoch,
    hoch_b: Hoch,
    runter_a: [Runter; 2],
    runter_b: [Runter; 2],
    /// blend between `tp` (0) and `bp` (1) of the mode output
    mix: f32,
    mix_gesetzt: bool,
}

impl StromSvf {
    pub fn neu(sr: f32) -> Self {
        StromSvf {
            sr,
            kurve: 1.0,
            os: 4,
            s1: 0.0,
            s2: 0.0,
            bp_alt: 0.0,
            koeff: None,
            g: 0.0,
            c: 1.0,
            gq: 0.0,
            q: 0.0,
            h: halbband_taps(),
            hoch_a: Hoch::neu(),
            hoch_b: Hoch::neu(),
            runter_a: [Runter::neu(), Runter::neu()],
            runter_b: [Runter::neu(), Runter::neu()],
            mix: 0.0,
            mix_gesetzt: false,
        }
    }

    /// `kurve` 0..1 (reference curve .. table) and `os` (1, 2 or 4; anything else counts as 4)
    pub fn setze(&mut self, kurve: f32, os: usize) {
        self.kurve = if kurve.is_nan() { 1.0 } else { kurve.clamp(0.0, 1.0) };
        self.os = if os == 1 || os == 2 { os } else { 4 };
        self.koeff = None;
    }

    /// Coefficients for the knob positions `pos` and `reso` at the core's sampling rate.
    fn koeffizienten(&mut self, pos: f32, reso: f32) {
        if self.koeff == Some((pos, reso)) {
            return;
        }
        let sr_kern = self.sr as f64 * self.os as f64;
        let f = eckfrequenz(pos as f64, self.kurve as f64).clamp(1.0, F_MAX_REL * sr_kern);
        self.g = (PI * f / sr_kern).tan();
        self.q = (K_FEST - daempfung(reso as f64)).max(0.0);
        self.gq = self.g * self.q;
        self.c = 1.0 + self.g * (self.g + K_FEST);
        self.koeff = Some((pos, reso));
    }

    /// One step of the core at its own rate: (lp, bp).
    #[inline]
    fn kern(&mut self, x: f64) -> (f64, f64) {
        let (g, c) = (self.g, self.c);
        let u = self.s1 + g * (x - self.s2);
        let bp = if self.gq > 1e-12 {
            // c * b - g * q * v_k * tanh(b / v_k) = u: monotonic in b (c - g * q > 0 for every d >= -0.35), Newton from the last value
            let mut b = if self.bp_alt.is_finite() { self.bp_alt } else { 0.0 };
            for _ in 0..8 {
                let t = (b / VK).tanh();
                let f = c * b - self.gq * VK * t - u;
                let schritt = f / (c - self.gq * (1.0 - t * t));
                b -= schritt;
                if schritt.abs() <= 1e-13 * (1.0 + b.abs()) {
                    break;
                }
            }
            b
        } else {
            u / c
        };
        let lp = g * bp + self.s2;
        self.s1 = 2.0 * bp - self.s1;
        self.s2 = 2.0 * lp - self.s2;
        // silence ends in exact zeros, never in subnormal floats
        if self.s1.abs() < 1e-20 {
            self.s1 = 0.0;
        }
        if self.s2.abs() < 1e-20 {
            self.s2 = 0.0;
        }
        self.bp_alt = bp;
        (lp, bp)
    }

    /// One sample: (`tp`, `bp`). `pos` is the knob travel 0..1 (clamped), `reso` the resonance knob 0..1 (clamped).
    #[inline]
    pub fn schritt(&mut self, x: f32, pos: f32, reso: f32) -> (f32, f32) {
        let x = if x.is_finite() { x as f64 } else { 0.0 };
        let pos = if pos.is_nan() { 0.0 } else { pos.clamp(0.0, 1.0) };
        let reso = if reso.is_nan() { 0.0 } else { reso.clamp(0.0, 1.0) };
        self.koeffizienten(pos, reso);
        let h = self.h;
        let (tp, bp) = match self.os {
            1 => self.kern(x),
            2 => {
                let (a, b) = self.hoch_a.schritt(x, &h);
                let (t0, b0) = self.kern(a);
                let (t1, b1) = self.kern(b);
                (self.runter_a[0].schritt(t0, t1, &h), self.runter_a[1].schritt(b0, b1, &h))
            }
            _ => {
                let (a, b) = self.hoch_a.schritt(x, &h);
                let (a0, a1) = self.hoch_b.schritt(a, &h);
                let (b0, b1) = self.hoch_b.schritt(b, &h);
                let (t0, p0) = self.kern(a0);
                let (t1, p1) = self.kern(a1);
                let (t2, p2) = self.kern(b0);
                let (t3, p3) = self.kern(b1);
                let (tm0, pm0) = (self.runter_b[0].schritt(t0, t1, &h), self.runter_b[1].schritt(p0, p1, &h));
                let (tm1, pm1) = (self.runter_b[0].schritt(t2, t3, &h), self.runter_b[1].schritt(p2, p3, &h));
                (self.runter_a[0].schritt(tm0, tm1, &h), self.runter_a[1].schritt(pm0, pm1, &h))
            }
        };
        if tp.is_finite() && bp.is_finite() {
            (tp as f32, bp as f32)
        } else {
            self.zuruecksetzen();
            (0.0, 0.0)
        }
    }

    /// Mode output: `tp` at `modus` < 0.5, `bp` at `modus` >= 0.5, crossfaded linearly over 10 ms when the mode changes. The first
    /// call starts at the mode it is given (no blend from 0).
    #[inline]
    pub fn mische(&mut self, modus: f32, tp: f32, bp: f32) -> f32 {
        let ziel = if modus >= 0.5 { 1.0 } else { 0.0 };
        if !self.mix_gesetzt {
            self.mix = ziel;
            self.mix_gesetzt = true;
        } else {
            let schritt = 1.0 / (MISCH_ZEIT * self.sr).max(1.0);
            self.mix = if self.mix < ziel { (self.mix + schritt).min(ziel) } else { (self.mix - schritt).max(ziel) };
        }
        if self.mix <= 0.0 {
            tp
        } else if self.mix >= 1.0 {
            bp
        } else {
            tp + (bp - tp) * self.mix
        }
    }

    pub fn zuruecksetzen(&mut self) {
        self.s1 = 0.0;
        self.s2 = 0.0;
        self.bp_alt = 0.0;
        self.hoch_a = Hoch::neu();
        self.hoch_b = Hoch::neu();
        self.runter_a = [Runter::neu(), Runter::neu()];
        self.runter_b = [Runter::neu(), Runter::neu()];
        self.mix_gesetzt = false;
    }
}
