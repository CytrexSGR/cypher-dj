//! `dreiband` block: three-band drive, a stereo sum point (`komp` convention: the input is the sum over the voices of `x + l` and `x + r`,
//! the result stands in voice 0). Outputs `l`, `r` and the band levels `p1`..`p3` (RMS, 20 ms) for the page.
//!
//! Chain per channel: input trim (`eingang`, dB) -> bell (800 Hz, Q 2, +0..12 dB by `resonator`) -> oversampling by `os` -> LR4 split at
//! `kante1`/`kante2` (`kreuz::Kreuz`, three bands, the sum stays flat) -> per band: drive `an_i` (dB), shaper by `charakter`
//! (0 tanh, 0.5 tube curve at bias -1.5 as in `roehre`, 1 hard clip, linear blend between neighbours), back by 1/drive, gain `g_i` (dB) ->
//! solo (1..3 keeps one band) -> sum -> down to the base rate -> level match (`angleich`: RMS followers of 300 ms on the trimmed input and on
//! the sum, gain clamped to +-24 dB, left and right linked) -> `mix` crossfade.
//!
//! The dry branch of the crossfade is the input delayed by the latency of the wet branch (0, 27 or 40 samples at `os` 1, 2, 4), then run
//! through a base-rate `Kreuz` and summed: that is the all-pass the wet branch carries through the crossover. Without it the two branches
//! differ in phase around the edges and `mix` 0.5 would notch there (the lowline lesson of `klemme`, and the crossover on top).
//! The true latency at `os` 4 is 40.5 samples; the dry branch uses 40 (a known half-sample limit, its effect on `mix` 0.5 is not measured).
//! `mix` 0 returns the input bit-exactly (while the weight `w` is 0); then the wet branch is bypassed completely (no work, states stay
//! as they were; at `mix` 1 the dry crossover and the delay read are not run either), and `w` follows "`mix` above 0" with a ramp of
//! 10 ms, so leaving `mix` 0 does not click. A `solo` change moves the band weights over 7 ms.
//!
//! The edges are smoothed in ln f (5 ms) so a modulation of `kante1`/`kante2` does not click. Silence flushes every state to exact zeros.
//! The half-band stages are the shared ones of `halbband.rs`.

use crate::halbband::{halbband_taps, Hoch, Runter, PAARE};
use crate::kreuz::Kreuz;
use std::sync::Arc;

use crate::roehre::{Roehre, RoehrenTabelle, BIAS_REF};

/// The thirteen inputs that are read from voice 0: `eingang`, `resonator`, `charakter`, `kante1`, `kante2`, `an1..3`, `g1..3`, `solo`, `mix`
pub const PARAMETER: usize = 13;

const EINGANG: usize = 0;
const RESONATOR: usize = 1;
const CHARAKTER: usize = 2;
const KANTE1: usize = 3;
const KANTE2: usize = 4;
const AN1: usize = 5;
const G1: usize = 8;
const SOLO: usize = 11;
const MIX: usize = 12;

/// Bell of the resonator: centre, Q and the gain at `resonator` 1. default [D11], not measured at a device
pub const GLOCKE_HZ: f64 = 800.0;
pub const GLOCKE_Q: f64 = 2.0;
pub const GLOCKE_DB: f64 = 12.0;
/// Range of the band drive in dB. default [D12], not measured at a device
pub const ANTRIEB_MAX_DB: f32 = 36.0;
/// Bias of the tube curve at `charakter` 0.5 (the reference bias of `roehre`). default [D13], not measured at a device
pub const ROEHRE_BIAS: f64 = BIAS_REF;
/// Level match: follower time and clamp of the gain in dB. Not a numbered default of the dossier, set in the spec text of 2.4
const ANGLEICH_S: f64 = 0.300;
const ANGLEICH_MAX_DB: f64 = 24.0;
/// Smoothing of the band edges (ln f) and of the band level displays, in seconds
const KANTE_GLATT_S: f64 = 0.005;
const ANZEIGE_S: f64 = 0.020;
/// Mean square under which a band display snaps to 0 (-90 dBFS): the display is a watched slot of the sleep rule and must reach silence
const ANZEIGE_AUS: f64 = 1e-9;
/// Ramp of the weight that blends the input into the crossfade, in seconds
const RAMPE_S: f64 = 0.010;
/// Ramp of a band weight when `solo` changes: the other bands fade out and in instead of being cut (default [D14], not measured at a device)
const SOLO_RAMPE_S: f64 = 0.007;
/// Length of the dry delay line (a power of two above the largest latency)
const VERZ: usize = 64;
/// Silent samples that `nach_stille` really runs (the filter histories are at rest after that); the rest is told in closed form
const STILLE_LAUF: u64 = 2400;
const FLUSH: f64 = 1e-20;

#[inline]
fn db_lin(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

#[inline]
fn flush(v: f64) -> f64 {
    if v.abs() < FLUSH {
        0.0
    } else {
        v
    }
}

#[inline]
fn anzeige_flush(v: f64) -> f64 {
    if v < ANZEIGE_AUS {
        0.0
    } else {
        v
    }
}

/// Parameters in the units of the block, sanitised (not a number -> neutral value, out of range -> clamped).
#[derive(Clone, Copy, PartialEq)]
struct Werte {
    eingang: f64,
    resonator: f64,
    charakter: f64,
    an: [f32; 3],
    g: [f64; 3],
    solo: usize,
    mix: f32,
}

#[inline]
fn zahl(v: f32, standard: f32, lo: f32, hi: f32) -> f32 {
    if v.is_nan() {
        standard
    } else {
        v.clamp(lo, hi)
    }
}

impl Werte {
    fn aus(p: &[f32; PARAMETER]) -> Self {
        Werte {
            eingang: zahl(p[EINGANG], 0.0, -12.0, 24.0) as f64,
            resonator: zahl(p[RESONATOR], 0.0, 0.0, 1.0) as f64,
            charakter: zahl(p[CHARAKTER], 0.0, 0.0, 1.0) as f64,
            an: [0, 1, 2].map(|i| zahl(p[AN1 + i], 0.0, 0.0, ANTRIEB_MAX_DB)),
            g: [0, 1, 2].map(|i| zahl(p[G1 + i], 0.0, -15.0, 15.0) as f64),
            solo: zahl(p[SOLO], 0.0, 0.0, 3.0).round() as usize,
            mix: zahl(p[MIX], 0.0, 0.0, 1.0),
        }
    }
}

/// Peaking bell (RBJ), direct form II transposed, f64.
#[derive(Clone, Copy, Default)]
struct Glocke {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
    db: f64,
    sr: f64,
}

impl Glocke {
    fn setze(&mut self, db: f64, sr: f64) {
        if db == self.db && sr == self.sr && self.sr > 0.0 {
            return;
        }
        (self.db, self.sr) = (db, sr);
        let w0 = 2.0 * std::f64::consts::PI * GLOCKE_HZ / sr;
        let a = 10f64.powf(db / 40.0);
        let al = w0.sin() / (2.0 * GLOCKE_Q);
        let c = w0.cos();
        let a0 = 1.0 + al / a;
        self.b = [(1.0 + al * a) / a0, -2.0 * c / a0, (1.0 - al * a) / a0];
        self.a = [-2.0 * c / a0, (1.0 - al / a) / a0];
    }

    #[inline]
    fn schritt(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = flush(self.b[1] * x - self.a[0] * y + self.z[1]);
        self.z[1] = flush(self.b[2] * x - self.a[1] * y);
        y
    }
}

/// Oversampler of one channel (os 2: one half-band pair, os 4: two).
#[derive(Clone, Debug)]
struct Ueber {
    hoch_a: Hoch,
    hoch_b: Hoch,
    runter_a: Runter,
    runter_b: Runter,
}

impl Ueber {
    fn neu() -> Self {
        Ueber { hoch_a: Hoch::neu(), hoch_b: Hoch::neu(), runter_a: Runter::neu(), runter_b: Runter::neu() }
    }

    /// One base-rate sample through `f` at `os` times the rate.
    #[inline]
    fn lauf(&mut self, os: usize, h: &[f64; PAARE], x: f64, f: &mut impl FnMut(f64) -> f64) -> f64 {
        match os {
            1 => f(x),
            2 => {
                let (a, b) = self.hoch_a.schritt(x, h);
                let (w0, w1) = (f(a), f(b));
                self.runter_a.schritt(w0, w1, h)
            }
            _ => {
                let (a, b) = self.hoch_a.schritt(x, h);
                let (a0, a1) = self.hoch_b.schritt(a, h);
                let (b0, b1) = self.hoch_b.schritt(b, h);
                let (w0, w1, w2, w3) = (f(a0), f(a1), f(b0), f(b1));
                let (m0, m1) = (self.runter_b.schritt(w0, w1, h), self.runter_b.schritt(w2, w3, h));
                self.runter_a.schritt(m0, m1, h)
            }
        }
    }
}

/// What runs at the oversampled rate: split, shapers, sums.
#[derive(Clone)]
struct Kern {
    kreuz: Kreuz,
    roehre: [Roehre; 3],
    /// previous drive input of the hard clip (ADAA1)
    hart_alt: [f64; 3],
    /// sum of squares of the band outputs since the last base-rate sample, and the number of oversampled samples
    energie: [f64; 3],
}

/// Everything the oversampled loop needs, copied per base-rate sample.
struct Lauf<'a> {
    f1: f32,
    f2: f32,
    sr_os: f32,
    w: &'a Werte,
    antrieb: [f64; 3],
    /// divisor after the shaper per band: the drive to the power `1 - rueck` (the drive itself while `rueck` is 0)
    teiler: [f64; 3],
    gewinn: [f64; 3],
    tabelle: &'a RoehrenTabelle,
    /// band weights of `solo` (1 = in, 0 = out), moving over `SOLO_RAMPE_S`
    solo_g: [f64; 3],
}

impl Kern {
    fn neu() -> Self {
        Kern { kreuz: Kreuz::default(), roehre: Default::default(), hart_alt: [0.0; 3], energie: [0.0; 3] }
    }

    /// One oversampled sample: split, shape per band, sum.
    #[inline]
    fn schritt(&mut self, v: f64, l: &Lauf) -> f64 {
        let (lo, mid, hi) = self.kreuz.prozess(v as f32, l.f1, l.f2, 3, l.sr_os);
        let baender = [lo as f64, mid as f64, hi as f64];
        let c = l.w.charakter;
        let (wt, wr, wh) = if c < 0.5 { (1.0 - 2.0 * c, 2.0 * c, 0.0) } else { (0.0, 2.0 - 2.0 * c, 2.0 * c - 1.0) };
        let mut summe = 0.0;
        for i in 0..3 {
            let b = baender[i];
            let u = b * l.antrieb[i];
            let hart_vor = self.hart_alt[i];
            self.hart_alt[i] = u;
            let sg = l.solo_g[i];
            if sg == 0.0 {
                continue;
            }
            let mut y = 0.0;
            if wt > 0.0 {
                y += wt * u.tanh();
            }
            if wr > 0.0 {
                y += wr * self.roehre[i].prozess(l.tabelle, b as f32, l.w.an[i], l.sr_os) as f64;
            }
            if wh > 0.0 {
                y += wh * hart_adaa(u, hart_vor);
            }
            let y = y / l.teiler[i] * l.gewinn[i] * sg;
            self.energie[i] += y * y;
            summe += y;
        }
        summe
    }
}

/// Hard clip at +-1 with first-order antiderivative antialiasing.
#[inline]
fn hart_adaa(u: f64, alt: f64) -> f64 {
    let f = |v: f64| if v.abs() <= 1.0 { 0.5 * v * v } else { v.abs() - 0.5 };
    let d = u - alt;
    if d.abs() > 1e-6 {
        (f(u) - f(alt)) / d
    } else {
        (0.5 * (u + alt)).clamp(-1.0, 1.0)
    }
}

#[derive(Clone)]
struct Kanal {
    glocke: Glocke,
    ueber: Ueber,
    kern: Kern,
    /// dry branch: the input history and a base-rate crossover (its sum is the all-pass of the wet branch)
    verz: [f64; VERZ],
    trocken: Kreuz,
}

impl Kanal {
    fn neu() -> Self {
        Kanal { glocke: Glocke::default(), ueber: Ueber::neu(), kern: Kern::neu(), verz: [0.0; VERZ], trocken: Kreuz::default() }
    }
}

#[derive(Clone)]
pub struct Dreiband {
    sr: f32,
    os: usize,
    angleich: bool,
    h: [f64; PAARE],
    tabelle: Arc<RoehrenTabelle>,
    k: [Kanal; 2],
    pos: usize,
    latenz: usize,
    /// last parameters (for the derived values) and the values derived from them
    werte: Option<Werte>,
    antrieb: [f64; 3],
    teiler: [f64; 3],
    /// how much of the drive is NOT taken back after the shaper, 0..1 (0: all of it, the output of a driven band falls with the drive, the
    /// historic behaviour; 1: none, a driven band keeps its level and crunches)
    rueck: f64,
    gewinn: [f64; 3],
    trim: f64,
    /// smoothed edges in ln f, the Hz they stand for, and whether they are settled at their targets
    kante_ln: [f64; 2],
    kante_hz: [f32; 2],
    kante_gesetzt: bool,
    a_kante: f64,
    /// follower states (mean squares) of the level match and the band displays
    ms_ein: f64,
    ms_nass: f64,
    a_angleich: f64,
    anzeige: [f64; 3],
    a_anzeige: f64,
    w: f64,
    rampe: f64,
    solo_g: [f64; 3],
    solo_schritt: f64,
}

impl std::fmt::Debug for Dreiband {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Dreiband").field("sr", &self.sr).field("os", &self.os).field("angleich", &self.angleich).finish()
    }
}

/// Latency in samples of the wet path for an oversampling factor (the dry path is aligned inside the block): none at os 1, 27 at os 2,
/// 40 at os 4. `uebersetzen.rs` adds it to the graph latency (`Programm::latenz`).
pub fn latenz_fuer(os: usize) -> usize {
    match os {
        1 => 0,
        2 => 27,
        _ => 40,
    }
}

impl Dreiband {
    /// `os` is 1, 2 or 4 (anything else counts as 2, the default [D14]).
    pub fn neu(sr: f32, os: usize, angleich: bool) -> Self {
        let sr = if sr.is_finite() && sr > 0.0 { sr } else { 48_000.0 };
        let os = if os == 1 || os == 2 || os == 4 { os } else { 2 };
        let s = sr as f64;
        Dreiband {
            sr,
            os,
            angleich,
            h: halbband_taps(),
            tabelle: Arc::new(RoehrenTabelle::neu(ROEHRE_BIAS)),
            k: [Kanal::neu(), Kanal::neu()],
            pos: 0,
            latenz: latenz_fuer(os),
            werte: None,
            antrieb: [1.0; 3],
            teiler: [1.0; 3],
            rueck: 0.0,
            gewinn: [1.0; 3],
            trim: 1.0,
            kante_ln: [0.0; 2],
            kante_hz: [748.0, 2100.0],
            kante_gesetzt: false,
            a_kante: 1.0 - (-1.0 / (KANTE_GLATT_S * s)).exp(),
            ms_ein: 0.0,
            ms_nass: 0.0,
            a_angleich: 1.0 - (-1.0 / (ANGLEICH_S * s)).exp(),
            anzeige: [0.0; 3],
            a_anzeige: 1.0 - (-1.0 / (ANZEIGE_S * s)).exp(),
            w: 0.0,
            rampe: 1.0 / (RAMPE_S * s),
            solo_g: [1.0; 3],
            solo_schritt: 1.0 / (SOLO_RAMPE_S * s),
        }
    }

    /// The share of the drive that stays after the shaper (0..1, default 0 = the historic divide by the full drive).
    pub fn mit_rueck(mut self, rueck: f64) -> Self {
        self.rueck = rueck.clamp(0.0, 1.0);
        self.werte = None;
        self
    }

    /// Derived values from the parameters (only when they changed).
    fn ableiten(&mut self, w: Werte) {
        if self.werte == Some(w) {
            return;
        }
        self.werte = Some(w);
        self.trim = db_lin(w.eingang);
        for i in 0..3 {
            self.antrieb[i] = db_lin(w.an[i] as f64);
            self.teiler[i] = if self.rueck == 0.0 { self.antrieb[i] } else { self.antrieb[i].powf(1.0 - self.rueck) };
            self.gewinn[i] = db_lin(w.g[i]);
        }
        let sr = self.sr as f64;
        self.k.iter_mut().for_each(|k| k.glocke.setze(GLOCKE_DB * w.resonator, sr));
    }

    /// The edges follow their targets in ln f; settled edges cost nothing.
    fn kanten(&mut self, p: &[f32; PARAMETER]) {
        let hoch = 0.45 * self.sr;
        let f1 = zahl(p[KANTE1], 748.0, 20.0, hoch);
        let f2 = zahl(p[KANTE2], 2100.0, 20.0, hoch).max(f1);
        let ziel = [(f1 as f64).ln(), (f2 as f64).ln()];
        if !self.kante_gesetzt {
            self.kante_ln = ziel;
            self.kante_hz = [f1, f2];
            self.kante_gesetzt = true;
            return;
        }
        let mut bewegt = false;
        for i in 0..2 {
            let d = ziel[i] - self.kante_ln[i];
            if d != 0.0 {
                bewegt = true;
                self.kante_ln[i] = if d.abs() < 1e-7 { ziel[i] } else { self.kante_ln[i] + d * self.a_kante };
            }
        }
        if bewegt {
            let f1 = (self.kante_ln[0].exp() as f32).clamp(20.0, hoch);
            self.kante_hz = [f1, (self.kante_ln[1].exp() as f32).clamp(f1, hoch)];
        }
    }

    /// One sample: (`l`, `r`, `p1`, `p2`, `p3`) from the summed inputs and the parameters in the order of the interface.
    #[inline]
    pub fn schritt(&mut self, l: f32, r: f32, p: &[f32; PARAMETER]) -> (f32, f32, f32, f32, f32) {
        let fin = |v: f32| if v.is_finite() { v } else { 0.0 };
        let (l, r) = (fin(l), fin(r));
        let w = Werte::aus(p);
        self.pos = (self.pos + 1) % VERZ;
        self.k[0].verz[self.pos] = l as f64;
        self.k[1].verz[self.pos] = r as f64;
        let ziel = if w.mix > 0.0 { 1.0 } else { 0.0 };
        if ziel > self.w {
            self.w = (self.w + self.rampe).min(1.0);
        } else if ziel < self.w {
            self.w = (self.w - self.rampe).max(0.0);
        }
        if self.w == 0.0 && w.mix == 0.0 {
            // bypass: the input as it is, nothing runs
            self.anzeige = [0.0; 3];
            return (l, r, 0.0, 0.0, 0.0);
        }
        self.ableiten(w);
        self.kanten(p);
        for (i, g) in self.solo_g.iter_mut().enumerate() {
            let ziel = if w.solo == 0 || w.solo == i + 1 { 1.0 } else { 0.0 };
            if ziel > *g {
                *g = (*g + self.solo_schritt).min(1.0);
            } else if ziel < *g {
                *g = (*g - self.solo_schritt).max(0.0);
            }
        }
        let (nass, anz) = self.nass([l, r], &w);
        let gain = if self.angleich {
            let g = ((self.ms_ein + 1e-12) / (self.ms_nass + 1e-12)).sqrt();
            g.clamp(db_lin(-ANGLEICH_MAX_DB), db_lin(ANGLEICH_MAX_DB))
        } else {
            1.0
        };
        let mut aus = [0.0f32; 2];
        for (c, a) in aus.iter_mut().enumerate() {
            let k = &mut self.k[c];
            let x = if c == 0 { l } else { r };
            let gemischt = if w.mix >= 1.0 {
                // wet only: the dry weight is 0, so neither the delay line nor the dry crossover is run (the output is the same)
                nass[c] * gain
            } else {
                let alt = k.verz[(self.pos + VERZ - self.latenz) % VERZ];
                let (lo, mid, hi) = k.trocken.prozess(alt as f32, self.kante_hz[0], self.kante_hz[1], 3, self.sr);
                let trocken = flush(lo as f64 + mid as f64 + hi as f64);
                (1.0 - w.mix as f64) * trocken + w.mix as f64 * nass[c] * gain
            };
            let v = (1.0 - self.w) * x as f64 + self.w * gemischt;
            *a = if v.is_finite() { v as f32 } else { 0.0 };
        }
        for (a, e) in self.anzeige.iter_mut().zip(anz) {
            *a = anzeige_flush(*a + (e - *a) * self.a_anzeige);
        }
        let ok = aus.iter().all(|v| v.is_finite()) && self.ms_ein.is_finite() && self.ms_nass.is_finite();
        if !ok {
            self.zuruecksetzen();
            return (l, r, 0.0, 0.0, 0.0);
        }
        (aus[0], aus[1], self.anzeige[0].sqrt() as f32, self.anzeige[1].sqrt() as f32, self.anzeige[2].sqrt() as f32)
    }

    /// The wet branch at the base rate for both channels, before the level match gain: (samples, band mean squares).
    #[inline]
    fn nass(&mut self, x: [f32; 2], w: &Werte) -> ([f64; 2], [f64; 3]) {
        let (os, h) = (self.os, self.h);
        let lauf = Lauf {
            f1: self.kante_hz[0],
            f2: self.kante_hz[1],
            sr_os: self.sr * os as f32,
            w,
            antrieb: self.antrieb,
            teiler: self.teiler,
            gewinn: self.gewinn,
            tabelle: &*self.tabelle,
            solo_g: self.solo_g,
        };
        let mut aus = [0.0; 2];
        let (mut ein, mut nass, mut anz) = (0.0, 0.0, [0.0; 3]);
        for c in 0..2 {
            let k = &mut self.k[c];
            let t = x[c] as f64 * self.trim;
            ein += t * t;
            let g = k.glocke.schritt(t);
            k.kern.energie = [0.0; 3];
            let Kanal { ueber, kern, .. } = k;
            let y = ueber.lauf(os, &h, g, &mut |v| kern.schritt(v, &lauf));
            let y = if y.abs() < 1e-18 { 0.0 } else { y }; // -360 dB: no ringing of a vanishing rest at the output
            aus[c] = y;
            nass += y * y;
            for i in 0..3 {
                anz[i] += kern.energie[i] / os as f64;
            }
        }
        self.ms_ein = flush(self.ms_ein + (0.5 * ein - self.ms_ein) * self.a_angleich);
        self.ms_nass = flush(self.ms_nass + (0.5 * nass - self.ms_nass) * self.a_angleich);
        (aus, anz.map(|e| 0.5 * e))
    }

    /// The device slept `n` samples of silence (the stage was idle): the first `STILLE_LAUF` samples run for real (the filter histories
    /// are at rest after that), the followers move on in closed form for the rest. A bypassed block (`mix` 0) has nothing to advance.
    pub fn nach_stille(&mut self, n: u64) {
        self.nach(n, STILLE_LAUF);
    }

    /// The voice rest of an instrument: the block ran on silence for the whole hold before it was skipped, so its filters are at rest
    /// and only the followers move on, in closed form. O(1), the waking block costs a normal block.
    pub(crate) fn nach_ruhe(&mut self, n: u64) {
        self.nach(n, 0);
    }

    fn nach(&mut self, n: u64, lauf_max: u64) {
        let Some(w) = self.werte else { return };
        if self.w == 0.0 && w.mix == 0.0 {
            return;
        }
        let mut p = [0.0f32; PARAMETER];
        p[KANTE1] = self.kante_hz[0];
        p[KANTE2] = self.kante_hz[1];
        let (e, g, s, m) = (w.eingang as f32, w.resonator as f32, w.charakter as f32, w.mix);
        (p[EINGANG], p[RESONATOR], p[CHARAKTER], p[MIX], p[SOLO]) = (e, g, s, m, w.solo as f32);
        for i in 0..3 {
            p[AN1 + i] = w.an[i];
            p[G1 + i] = w.g[i] as f32;
        }
        let lauf = n.min(lauf_max);
        for _ in 0..lauf {
            self.schritt(0.0, 0.0, &p);
        }
        let rest = (n - lauf) as f64;
        if rest > 0.0 {
            let (a_l, a_a) = ((1.0 - self.a_angleich).powf(rest), (1.0 - self.a_anzeige).powf(rest));
            self.ms_ein = flush(self.ms_ein * a_l);
            self.ms_nass = flush(self.ms_nass * a_l);
            self.anzeige.iter_mut().for_each(|a| *a = anzeige_flush(*a * a_a));
        }
    }

    pub fn zuruecksetzen(&mut self) {
        self.k = [Kanal::neu(), Kanal::neu()];
        self.ms_ein = 0.0;
        self.ms_nass = 0.0;
        self.anzeige = [0.0; 3];
        self.w = 0.0;
        self.solo_g = [1.0; 3];
        self.werte = None;
        self.kante_gesetzt = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(mix: f32) -> [f32; PARAMETER] {
        let mut p = [0.0; PARAMETER];
        p[KANTE1] = 748.0;
        p[KANTE2] = 2100.0;
        p[MIX] = mix;
        p
    }

    /// The crossfade weight settles on its target and stays there bit for bit (it used to step down by one ramp and up again every
    /// sample at the target 1, so a steady block let 0.2 % of the dry signal through).
    #[test]
    fn rampe_rastet_beim_ziel_ein() {
        let mut d = Dreiband::neu(48_000.0, 1, true);
        for i in 0..4000 {
            d.schritt(0.3 * (i as f32 * 0.05).sin(), 0.0, &p(1.0));
            if i >= 480 {
                assert_eq!(d.w.to_bits(), 1.0f64.to_bits(), "sample {i}: w {}", d.w);
            }
        }
        for i in 0..1000 {
            d.schritt(0.3 * (i as f32 * 0.05).sin(), 0.0, &p(0.0));
        }
        assert_eq!(d.w, 0.0);
    }
}

#[cfg(test)]
mod solo_tests {
    use super::*;

    /// The band weights settle on their target and stay there bit for bit (same latch as the crossfade weight).
    #[test]
    fn solo_gewicht_rastet_beim_ziel_ein() {
        let mut d = Dreiband::neu(48_000.0, 1, true);
        let mut p = [0.0; PARAMETER];
        (p[KANTE1], p[KANTE2], p[MIX], p[SOLO]) = (748.0, 2100.0, 1.0, 2.0);
        for i in 0..6000 {
            d.schritt(0.3 * (i as f32 * 0.05).sin(), 0.0, &p);
            if i >= 1000 {
                assert_eq!(d.solo_g.map(f64::to_bits), [0.0f64.to_bits(), 1.0f64.to_bits(), 0.0f64.to_bits()], "sample {i}: {:?}", d.solo_g);
            }
        }
    }
}
