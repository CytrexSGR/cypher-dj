//! Multi-operator FM synthesis (type 35, `fm`): six operators per voice, sixteen legacy algorithms plus the 32 DX7 algorithms,
//! one ADSR per operator, feedback per operator, fixed-frequency operators, key scaling, operator waveforms and an optional 2x
//! oversampling path.
//!
//! **Operators.** Operator `o` (1..6) runs at `hz * verh_o * 2^(fein_o / 1200)`, or, with `fixhz_o > 0`, at
//! `fixhz_o * 2^(fein_o / 1200)` whatever the key (fixed mode). Its unit output is `u_o = env_o * wave(phi_o + m_o)`, where
//! `m_o` is the phase modulation in radians from its modulators and `wave` is a sine (default) or one of three drawn spectra
//! (`welle`). As a modulator, operator `j` adds `I_j * u_j` to its targets, with the peak index `I_j = pegel_j * INDEX_MAX *
//! index * velocity factor` (the classic phase modulation form of "FM"). As a carrier, it adds `pegel_o * u_o` to the output;
//! the carrier sum is divided by the number of carriers of the algorithm, so `|aus| <= 1` for every setting.
//!
//! **Algorithms.** `algo` 0..15 are the legacy routings of `ALGORITHMEN` (algorithms 0..7 use operators 1..4, 8..15 all six);
//! `algo` 16..47 are the 32 DX7 algorithms of `DX7` (`algo = 15 + n` for DX7 algorithm `n`). The DX7 table is re-implemented from
//! the MIT-licensed `plaits/dsp/fm/algorithms.cc` (Emilie Gillet, Mutable Instruments; the opcode table was replayed through
//! its bus semantics and written out as modulator masks), which follows the Yamaha DX7 routings. A modulator always has a
//! higher number than its target, so one pass from operator 6 down to 1 computes a sample without delay; only the feedback
//! reads earlier samples.
//!
//! **Feedback.** Every operator has its own feedback `o<n>_rueck` (0..1, scaled by `FB_MAX` 1.5): it modulates itself with
//! `beta * (u[n-1] + u[n-2]) / 2`. Averaging the last two samples suppresses the period-2 oscillation ("hunting") of the plain
//! one-sample loop: measured, the plain loop breaks into noise at beta 1.3, the averaged one stays periodic up to beta 1.5
//! (`REPORT-fm.md`). The input `rueck` (global) feeds the algorithm's own feedback position: the self loop of operator
//! `rueck` (4 or 6 for the legacy routings, as in the DX7 for the others) and, for DX7 #4 and #6, the loop from operator
//! `quelle` back into operator 6.
//!
//! **Key scaling.** Per operator: level scaling (`kl`, `kr`: depth -1..1 left and right of the breakpoint `bp`, a MIDI note;
//! `klk`, `krk`: linear or exponential curve; full depth is 36 dB at three octaves from the breakpoint) and rate scaling
//! (`rate`: the envelope times shrink by `2^(-rate * (note - 60) / 24)`). Velocity sensitivity per operator `vsens` (0..1; -1
//! follows the global `anschlag`, which scales the modulator indices as before).
//!
//! **Waveforms.** `welle` 0 is the sine; 1 odd harmonics (1/n), 2 a formant-like peak, 3 a coarse (quantised) sine. Each is a
//! table with four band limits (15, 7, 3, 1 harmonics); the voice picks the largest one whose highest harmonic stays below the
//! alias limit, and the guard counts the harmonics as a factor on the operator's speed.
//!
//! **Alias guard.** Without oversampling the guard keeps every operator's spectrum below `G = max(sr - 20 kHz, sr / 2)`, so
//! whatever folds at Nyquist lands above 20 kHz:
//! - an operator whose own frequency reaches `sr / 2` is muted;
//! - the feedback is limited per pitch to `FB_GRENZE`, measured so the feedback operator alone keeps its alias energy below
//!   20 kHz under -90 dB; when the feedback operator modulates, also so that its -80 dB tail (`FB_SCHWANZ`) stays below
//!   `G / 2`;
//! - the modulation is estimated per operator from the top down: `tempo`, the highest instantaneous frequency of its output
//!   (`f + sum I_j * tempo_j`, an exact bound), and its reach `f + sum reichweite(I_j) * tempo_j` plus the modulators'
//!   tails where an index above 1 lifts them. `reichweite(I)` bounds the highest sideband order of a sine modulator with
//!   index `I` whose tail holds -80 dB (`waechter` 0, legacy) or -60 dB (`waechter` 1, checked against Bessel functions in unit
//!   tests). Every reach must stay below `G`.
//! - If it does not, the modulation indices of the offending tree (`baeume`: operators linked directly or through others)
//!   are scaled down together: the guard finds by bisection the largest index product `q = index * velocity factor` that
//!   passes, at the top of a pitch band of +-2 % (`BAND`), and clamps `q` to it. It runs again only when the pitch leaves its
//!   band, the feedback input changes, an operator level rises or an operator ratio moves (by more than 0.3 %).
//!
//! **Oversampling** (`os` 1): the voice runs the operators at twice the sample rate (guard with `2 * sr`, so `G` is 76 kHz at
//! 48 kHz) and decimates with a 63-tap half-band FIR (passband to 20 kHz, stopband from 28 kHz, above 80 dB). The latency is
//! `OS_LATENZ` samples (about 0.3 ms at 48 kHz); the envelopes run at the base rate.
//!
//! **Real time.** `Stimme::prozess` does not allocate, lock or panic. Inputs are checked for being finite and clamped.
//! Envelopes snap to their target below 1e-6 (no subnormals); the sine is an odd polynomial on a u32 phase; the waveform
//! tables are built when the graph is translated (`Einstellung::aus_werten`).

use std::sync::OnceLock;

/// Operators per voice.
pub const OPERATOREN: usize = 6;
/// Peak modulation index (radians) of a modulator at `pegel` 1 and `index` 1.
pub const INDEX_MAX: f32 = 4.0 * std::f32::consts::PI;
/// Largest value of the `index` input (scales every modulator).
pub const INDEX_FAKTOR_MAX: f32 = 2.0;
/// Feedback (radians of phase per unit output) at `rueck` 1.
pub const FB_MAX: f32 = 1.5;
/// Highest frequency that must stay free of aliases.
pub const ALIAS_FREI_HZ: f32 = 20_000.0;
/// Largest operator ratio.
pub const VERH_MAX: f32 = 32.0;
/// Smallest operator ratio.
pub const VERH_MIN: f32 = 1.0 / 32.0;
/// Largest fine detune in cent.
pub const FEIN_MAX: f32 = 100.0;
/// Largest fixed frequency (Hz).
pub const FIX_MAX: f32 = 20_000.0;
/// Number of legacy algorithms; `algo` values from here on are the DX7 algorithms.
pub const LEGACY_ALGOS: usize = 16;
/// Corner of the DC blocker on the voice output in DX7 mode (Hz): low enough that a 33 Hz fundamental loses 0.1 dB.
pub const DC_HZ: f64 = 5.0;
/// Number of selectable algorithms (legacy plus DX7).
pub const ALGO_ANZAHL: usize = LEGACY_ALGOS + 32;

mod algorithmen;
pub use algorithmen::*;


/// Ports per operator (after `hz gate trig vel index rueck zeit`): ratio, fine, fixed frequency, level, feedback and the
/// four envelope values. Order inside an operator: `OP_PORTS`.
pub const NP: usize = 9;
/// Operator ports in all.
pub const NOP: usize = OPERATOREN * NP + 1;
/// Name and default of each operator port (`o<n>_<name>`); `ARTEN` overrides `o1_pegel` with 1 so a bare node plays a sine.
pub const OP_PORTS: [(&str, f32); NP] =
    [("verh", 1.0), ("fein", 0.0), ("fixhz", 0.0), ("pegel", 0.0), ("rueck", 0.0), ("a", 0.001), ("d", 1.0), ("s", 1.0), ("r", 0.1)];
/// The operator port names in port order (operator major); `ARTEN` lists them after the seven global inputs.
pub const OP_EIN: [&str; NOP] = ["o1_verh", "o1_fein", "o1_fixhz", "o1_pegel", "o1_rueck", "o1_a", "o1_d", "o1_s", "o1_r", "o2_verh", "o2_fein", "o2_fixhz", "o2_pegel", "o2_rueck", "o2_a", "o2_d", "o2_s", "o2_r", "o3_verh", "o3_fein", "o3_fixhz", "o3_pegel", "o3_rueck", "o3_a", "o3_d", "o3_s", "o3_r", "o4_verh", "o4_fein", "o4_fixhz", "o4_pegel", "o4_rueck", "o4_a", "o4_d", "o4_s", "o4_r", "o5_verh", "o5_fein", "o5_fixhz", "o5_pegel", "o5_rueck", "o5_a", "o5_d", "o5_s", "o5_r", "o6_verh", "o6_fein", "o6_fixhz", "o6_pegel", "o6_rueck", "o6_a", "o6_d", "o6_s", "o6_r", "algo"];
/// Per-operator values that are not ports: `o<n>_<name>` and their defaults.
pub const OP_FEST: [(&str, f32); 7] = [("welle", 0.0), ("vsens", -1.0), ("bp", 60.0), ("kl", 0.0), ("kr", 0.0), ("klk", 0.0), ("krk", 0.0)];
/// Rate scaling `o<n>_rate` (envelope speed with pitch), 0 by default.
pub const OP_RATE: (&str, f32) = ("rate", 0.0);

/// Harmonics of the four band limits of a drawn waveform.
pub const BAENDER: [usize; 4] = [15, 7, 3, 1];
const TAB_N: usize = 4096;
static TABELLEN: OnceLock<Vec<f32>> = OnceLock::new();

/// Harmonic amplitudes (index n - 1) of drawn waveform `welle` (1..3) up to `h` harmonics.
fn wellen_spektrum(welle: usize, h: usize) -> Vec<f64> {
    match welle {
        // odd harmonics 1/n
        1 => (1..=h).map(|n| if n % 2 == 1 { 1.0 / n as f64 } else { 0.0 }).collect(),
        // formant-like: a quiet fundamental and a broad peak around the fifth harmonic
        2 => (1..=h).map(|n| if n == 1 { 0.25 } else { (-((n as f64 - 5.0) / 2.2).powi(2)).exp() }).collect(),
        // coarse sine: a sine quantised to nine levels, its first h harmonics
        _ => (1..=h)
            .map(|n| {
                let mut s = 0.0;
                for k in 0..TAB_N {
                    let ph = std::f64::consts::TAU * k as f64 / TAB_N as f64;
                    let x = ((ph.sin() * 4.0).round()) / 4.0;
                    s += x * (n as f64 * ph).sin();
                }
                2.0 * s / TAB_N as f64
            })
            .collect(),
    }
}

fn tabellen() -> &'static [f32] {
    TABELLEN.get_or_init(|| {
        let mut v = Vec::with_capacity(3 * BAENDER.len() * (TAB_N + 1));
        for welle in 1..=3 {
            for &h in &BAENDER {
                let amp = wellen_spektrum(welle, h);
                let mut t: Vec<f64> = (0..TAB_N)
                    .map(|k| amp.iter().enumerate().map(|(n, a)| a * ((n + 1) as f64 * std::f64::consts::TAU * k as f64 / TAB_N as f64).sin()).sum())
                    .collect();
                let spitze = t.iter().fold(0.0f64, |m, x| m.max(x.abs())).max(1e-12);
                t.iter_mut().for_each(|x| *x /= spitze);
                v.extend(t.iter().map(|x| *x as f32));
                v.push(t[0] as f32);
            }
        }
        v
    })
}

/// One table (drawn waveform `welle` 1..3, band limit index `band`) read at u32 phase `p` with linear interpolation.
#[inline]
fn tab_wert(t: &[f32], welle: usize, band: usize, p: u32) -> f32 {
    let o = ((welle - 1) * BAENDER.len() + band) * (TAB_N + 1);
    let i = (p >> 20) as usize;
    let fr = (p & 0xF_FFFF) as f32 * (1.0 / 1_048_576.0);
    let (a, b) = (t[o + i], t[o + i + 1]);
    a + (b - a) * fr
}

/// Half-band decimator: taps of the 63-tap Kaiser FIR (stopband above 28 kHz at a 96 kHz input, above 80 dB).
pub const OS_TAPS: usize = 63;
/// Group delay of the oversampling path in output samples (31 input samples at twice the rate).
pub const OS_LATENZ: f32 = 15.5;
static HALBBAND: OnceLock<[f32; OS_TAPS]> = OnceLock::new();

fn halbband() -> &'static [f32; OS_TAPS] {
    HALBBAND.get_or_init(|| {
        let bessel_i0 = |x: f64| {
            let (mut s, mut t) = (1.0, 1.0);
            for k in 1..60 {
                t *= (x / (2.0 * k as f64)).powi(2);
                s += t;
            }
            s
        };
        let beta = 7.86;
        let m = (OS_TAPS - 1) as f64 / 2.0;
        let mut h = [0.0f64; OS_TAPS];
        for (k, hk) in h.iter_mut().enumerate() {
            let n = k as f64 - m;
            let sinc = if n == 0.0 { 0.5 } else { (std::f64::consts::PI * n / 2.0).sin() / (std::f64::consts::PI * n) };
            let r = n / m;
            let w = bessel_i0(beta * (1.0 - r * r).max(0.0).sqrt()) / bessel_i0(beta);
            *hk = sinc * w;
        }
        let summe: f64 = h.iter().sum();
        std::array::from_fn(|k| (h[k] / summe) as f32)
    })
}

/// `sin(2 pi p / 2^32)`: odd Taylor polynomial to x^11 on a quarter wave (error below 6e-8).
#[inline]
pub fn sinus(p: u32) -> f32 {
    // half turns in [-1, 1)
    let h = (p as i32) as f32 * (1.0 / 2_147_483_648.0);
    let h = if h > 0.5 { 1.0 - h } else if h < -0.5 { -1.0 - h } else { h };
    let x = std::f32::consts::PI * h;
    let x2 = x * x;
    x * (1.0 + x2 * (-1.0 / 6.0 + x2 * (1.0 / 120.0 + x2 * (-1.0 / 5040.0 + x2 * (1.0 / 362_880.0 + x2 * (-1.0 / 39_916_800.0))))))
}

/// Radians to u32 phase units (wrapping).
#[inline]
fn phase_von(rad: f32) -> u32 { ((rad * (4_294_967_296.0 / std::f32::consts::TAU)) as i64) as u32 }

/// Start phase (u32 phase units) of operator `o` on voice `nr`: 0 for voice 0, else a fixed spread over the circle (golden ratio steps per voice,
/// a different step per operator, so the operators of one voice do not start in a fixed relation to each other either).
fn startphase(nr: u32, o: usize) -> u32 {
    if nr == 0 { 0 } else { nr.wrapping_mul(0x9E37_79B9).wrapping_add((o as u32 + 1).wrapping_mul(0x7F4A_7C15).wrapping_mul(nr)) }
}

#[inline]
fn endlich(x: f32, sonst: f32) -> f32 { if x.is_finite() { x } else { sonst } }

/// Fixed values of an `fm` node.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Einstellung {
    /// 0..15 legacy algorithms, 16..47 DX7 algorithms 1..32 (`algorithmus`)
    pub algo: usize,
    /// 0..1: how much a low velocity lowers the modulator indices
    pub anschlag: f32,
    /// a trig restarts the operator phases and clears the feedback
    pub sync: bool,
    /// 2x oversampling with half-band decimation
    pub os: bool,
    /// guard level: 0 = -80 dB per link (legacy), 1 = -60 dB
    pub waechter: u8,
    /// operator waveform: 0 sine, 1 odd harmonics, 2 formant-like, 3 coarse sine
    pub welle: [u8; OPERATOREN],
    /// velocity sensitivity per operator, 0..1 (negative: off)
    pub vsens: [f32; OPERATOREN],
    /// key scaling: breakpoint note, depth left/right (-1..1), curve left/right (0 linear, 1 exponential), rate scaling
    pub bp: [f32; OPERATOREN],
    pub kl: [f32; OPERATOREN],
    pub kr: [f32; OPERATOREN],
    pub klk: [bool; OPERATOREN],
    pub krk: [bool; OPERATOREN],
    pub rate: [f32; OPERATOREN],
}

/// Checks the fixed values of an `fm` node (`w` reads a value or its default). Returns the first bad value and its rule.
pub fn pruefe(w: &dyn Fn(&str) -> f32) -> Option<(String, &'static str)> {
    let ganz = |v: f32, bis: f32| v.fract() == 0.0 && (0.0..=bis).contains(&v);
    if !ganz(w("algo"), (ALGO_ANZAHL - 1) as f32) {
        return Some(("algo".into(), "integer 0..47"));
    }
    if !ganz(w("sync"), 1.0) {
        return Some(("sync".into(), "0 or 1"));
    }
    if !ganz(w("os"), 1.0) {
        return Some(("os".into(), "0 or 1"));
    }
    if !ganz(w("waechter"), 1.0) {
        return Some(("waechter".into(), "0 or 1"));
    }
    for (n, grund, ok) in [
        ("anschlag", "0..1", (0.0..=1.0).contains(&w("anschlag"))),
        ("index", "0..2", (0.0..=INDEX_FAKTOR_MAX).contains(&w("index"))),
        ("rueck", "0..1", (0.0..=1.0).contains(&w("rueck"))),
        ("zeit", "0.05..20", (0.05..=20.0).contains(&w("zeit"))),
        ("vel", "0..1", (0.0..=1.0).contains(&w("vel"))),
    ] {
        if !ok {
            return Some((n.into(), grund));
        }
    }
    for o in 1..=OPERATOREN {
        let v = |n: &str| w(&format!("o{o}_{n}"));
        for (n, grund, ok) in [
            ("verh", "1/32..32", (VERH_MIN..=VERH_MAX).contains(&v("verh"))),
            ("fein", "-100..100 cent", (-FEIN_MAX..=FEIN_MAX).contains(&v("fein"))),
            ("fixhz", "0..20000 Hz (0: ratio mode)", (0.0..=FIX_MAX).contains(&v("fixhz"))),
            ("pegel", "0..1", (0.0..=1.0).contains(&v("pegel"))),
            ("rueck", "0..1", (0.0..=1.0).contains(&v("rueck"))),
            ("a", "0..20 s", (0.0..=20.0).contains(&v("a"))),
            ("d", "0.001..60 s", (0.001..=60.0).contains(&v("d"))),
            ("s", "0..1", (0.0..=1.0).contains(&v("s"))),
            ("r", "0.001..60 s", (0.001..=60.0).contains(&v("r"))),
            ("welle", "integer 0..3", ganz(v("welle"), 3.0)),
            ("vsens", "-1..1 (negative: off)", (-1.0..=1.0).contains(&v("vsens"))),
            ("bp", "0..127", (0.0..=127.0).contains(&v("bp"))),
            ("kl", "-1..1", (-1.0..=1.0).contains(&v("kl"))),
            ("kr", "-1..1", (-1.0..=1.0).contains(&v("kr"))),
            ("klk", "0 or 1", ganz(v("klk"), 1.0)),
            ("krk", "0 or 1", ganz(v("krk"), 1.0)),
            ("rate", "0..1", (0.0..=1.0).contains(&v("rate"))),
        ] {
            if !ok {
                return Some((format!("o{o}_{n}"), grund));
            }
        }
    }
    None
}

impl Einstellung {
    /// The setting of a node whose values `pruefe` accepted. Builds the waveform tables when an operator draws one.
    pub fn aus_werten(w: &dyn Fn(&str) -> f32) -> Einstellung {
        let v = |o: usize, n: &str| w(&format!("o{}_{n}", o + 1));
        let e = Einstellung {
            algo: w("algo") as usize,
            anschlag: w("anschlag"),
            sync: w("sync") == 1.0,
            os: w("os") == 1.0,
            waechter: w("waechter") as u8,
            welle: std::array::from_fn(|o| v(o, "welle") as u8),
            vsens: std::array::from_fn(|o| v(o, "vsens")),
            bp: std::array::from_fn(|o| v(o, "bp")),
            kl: std::array::from_fn(|o| v(o, "kl")),
            kr: std::array::from_fn(|o| v(o, "kr")),
            klk: std::array::from_fn(|o| v(o, "klk") == 1.0),
            krk: std::array::from_fn(|o| v(o, "krk") == 1.0),
            rate: std::array::from_fn(|o| v(o, "rate")),
        };
        if e.welle.iter().any(|x| *x != 0) {
            let _ = tabellen();
        }
        if e.os {
            let _ = halbband();
        }
        e
    }
}

/// The operator ports of a node from its values (what the ports carry when no edge drives them), in port order.
pub fn op_aus_werten(w: &dyn Fn(&str) -> f32) -> [f32; NOP] { std::array::from_fn(|k| w(OP_EIN[k])) }

/// Inputs of one sample.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Eingabe {
    pub hz: f32,
    pub gate: f32,
    pub trig: f32,
    pub vel: f32,
    /// factor on every modulator index, 0..2
    pub index: f32,
    /// feedback of the algorithm's own feedback position, 0..1
    pub rueck: f32,
    /// factor on every decay and release time, 0.05..20
    pub zeit: f32,
    /// operator ports in `OP_EIN` order
    pub op: [f32; NOP],
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum Phase {
    #[default]
    Ruhe,
    Attack,
    Decay,
    Release,
}

/// Envelope of one operator: attack linear from the current value, decay and release exponential (time to -60 dB), like
/// `adsr.rs`; it snaps to its target below 1e-6, so a decay to sustain 0 never runs into subnormals.
#[derive(Clone, Copy, Debug, Default)]
struct Huelle {
    phase: Phase,
    wert: f32,
}

/// Per-voice coefficients of one envelope, valid for `Stimme::zeit_alt`.
#[derive(Clone, Copy, Debug, Default)]
struct Koeff {
    a: f32,
    d: f32,
    r: f32,
}

impl Huelle {
    #[inline]
    fn prozess(&mut self, start: bool, gate: bool, k: &Koeff, s: f32) -> f32 {
        if start {
            self.phase = Phase::Attack;
        }
        if !gate && matches!(self.phase, Phase::Attack | Phase::Decay) {
            self.phase = Phase::Release;
        }
        match self.phase {
            Phase::Ruhe => self.wert = 0.0,
            Phase::Attack => {
                self.wert += k.a;
                if self.wert >= 1.0 {
                    self.wert = 1.0;
                    self.phase = Phase::Decay;
                }
            }
            Phase::Decay => {
                let neu = s + (self.wert - s) * k.d;
                // snap when the rest is tiny (no subnormals toward 0) or when f32 rounding swallows the step
                self.wert = if neu == self.wert || (neu - s).abs() < 1e-6 { s } else { neu };
            }
            Phase::Release => {
                self.wert *= k.r;
                if self.wert < 1e-6 {
                    self.wert = 0.0;
                    self.phase = Phase::Ruhe;
                }
            }
        }
        self.wert
    }
}

/// Headroom of the guard's pitch band: the scale found for `hz` holds for every pitch up to `hz * BAND` and is found again
/// only when the pitch leaves `hz / BAND ..= hz * BAND` (vibrato and glides do not run the search every sample).
pub const BAND: f32 = 1.02;
/// Steps of the feedback input the guard distinguishes.
pub const RUECK_STUFEN: f32 = 64.0;

/// The modulation trees of an algorithm: for every operator the set (bit mask) of operators it is linked with, directly or
/// through others. The guard limits each tree on its own, so a high-ratio pair does not dull an independent one.
pub fn baeume(a: &Algorithmus) -> [u8; OPERATOREN] {
    let mut m: [u8; OPERATOREN] = std::array::from_fn(|i| 1 << i);
    // links run only upward, so two passes join every chain
    for _ in 0..2 {
        for i in 0..a.ops {
            for j in i + 1..a.ops {
                if a.mods[i] & (1 << j) != 0 {
                    let v = m[i] | m[j];
                    for k in 0..a.ops {
                        if v & (1 << k) != 0 {
                            m[k] |= v;
                        }
                    }
                }
            }
        }
    }
    m
}

/// Key scaling at pitch `hz` for operator `o`: the level gain and the envelope time factor.
fn tastatur(e: &Einstellung, o: usize, hz: f32) -> (f32, f32) {
    let note = if hz > 1.0 { 12.0 * (hz / 440.0).log2() + 69.0 } else { 0.0 };
    let (tiefe, exp) = if note < e.bp[o] { (e.kl[o], e.klk[o]) } else { (e.kr[o], e.krk[o]) };
    let g = if tiefe == 0.0 {
        1.0
    } else {
        let d = ((note - e.bp[o]).abs() / 36.0).clamp(0.0, 1.0);
        let x = if exp { ((3.0 * d).exp() - 1.0) / (3.0f32.exp() - 1.0) } else { d };
        10.0f32.powf(tiefe * x * 36.0 / 20.0)
    };
    let r = if e.rate[o] == 0.0 { 1.0 } else { (-e.rate[o] * (note - 60.0) / 24.0).exp2() };
    (g, r)
}

/// Does the setting pass the alias guard? `fr`: operator frequencies at the guard pitch (Hz), `pegel` their levels, `hh` the
/// highest harmonic of each operator's waveform (1 for a sine), `q` the index products per operator (index input times
/// velocity factor, the operator's tree limit applied), `beta` the feedback per operator (index 6: the DX7 #4/#6 loop, counted
/// on the operator that receives it) and `wg` the guard level. Every operator's spectrum must end below `g` (module doc): its
/// own pitch, the spread of its modulators (`reichweite(I) * tempo`) and, where a modulator's index lifts it (I > 1), that
/// modulator's tail.
#[allow(clippy::too_many_arguments)]
fn besteht(a: &Algorithmus, fr: &[f32; OPERATOREN], pegel: &[f32; OPERATOREN], hh: &[f32; OPERATOREN], sr: f32, q: &[f32; OPERATOREN], beta: &[f32; OPERATOREN + 1], wg: u8) -> bool {
    let g = (sr - ALIAS_FREI_HZ).max(0.5 * sr);
    // per operator: highest instantaneous frequency of its output (Hz; the frequency scale it modulates with) and the
    // frequency above which its spectrum holds less than -80 dB (its tail)
    let mut tempo = [0.0f32; OPERATOREN];
    let mut schwanz = [0.0f32; OPERATOREN];
    for i in (0..a.ops).rev() {
        let f = fr[i];
        if !(f < 0.5 * sr) {
            continue; // muted
        }
        let bi = if i == a.rueck && a.quelle != a.rueck { beta[i] + beta[OPERATOREN] } else { beta[i] };
        let (mut t, mut w, mut s) = (f, f, f);
        let mut moduliert = false;
        for j in i + 1..a.ops {
            let ij = pegel[j] * INDEX_MAX * q[j];
            if a.mods[i] & (1 << j) == 0 || tempo[j] == 0.0 || !(ij > 0.0) {
                continue;
            }
            moduliert = true;
            // phase modulation by I * u_j shifts the instantaneous frequency by at most I times that of u_j
            t += ij * tempo[j];
            // the modulator's tail (below -80 dB) is lifted by the index: counted from I = 1, fully from I = 3
            let r = reichweite_w(ij, wg) * tempo[j] + (0.5 * (ij - 1.0)).clamp(0.0, 1.0) * (schwanz[j] - tempo[j]);
            w += r;
            s += r;
        }
        if bi > 0.0 {
            if !moduliert {
                tempo[i] = fb_tempo(f, bi);
                schwanz[i] = f * fb_schwanz(bi);
            } else {
                if w > g {
                    return false;
                }
                tempo[i] = fb_tempo(t, bi);
                schwanz[i] = s * fb_schwanz(bi);
            }
        } else {
            if w > g {
                return false;
            }
            tempo[i] = t;
            schwanz[i] = s;
        }
        if hh[i] != 1.0 {
            // a drawn waveform has harmonics: its content runs hh times as fast
            if w * hh[i] > g {
                return false;
            }
            tempo[i] *= hh[i];
            schwanz[i] *= hh[i];
        }
    }
    true
}

/// State of one voice.
#[derive(Clone, Copy, Debug)]
pub struct Stimme {
    phase: [u32; OPERATOREN],
    /// voice number: seeds the start phase of the fixed-frequency operators (voice 0 starts at phase 0, as every voice did before)
    nr: u32,
    inc: [u32; OPERATOREN],
    /// operator below Nyquist (otherwise muted)
    aktiv: [bool; OPERATOREN],
    huelle: [Huelle; OPERATOREN],
    koeff: [Koeff; OPERATOREN],
    koeff_ok: bool,
    /// the port values the voice last saw (raw) and what it derived from them (clamped)
    op_alt: [f32; NOP],
    faktor: [f32; OPERATOREN],
    fein_f: [f32; OPERATOREN],
    fix: [f32; OPERATOREN],
    pegel_p: [f32; OPERATOREN],
    rk_op: [f32; OPERATOREN],
    adr: [[f32; 3]; OPERATOREN],
    sus: [f32; OPERATOREN],
    /// key scaling at the current pitch band: level gain, envelope time factor; effective level (port times gain, at most 1)
    ks_g: [f32; OPERATOREN],
    ks_r: [f32; OPERATOREN],
    pegel: [f32; OPERATOREN],
    /// waveform band limit index and the highest harmonic of each operator
    band: [usize; OPERATOREN],
    hh: [f32; OPERATOREN],
    /// largest index product (index input times velocity factor) the guard allows in the current pitch band, per operator
    /// (equal within a tree)
    q_max: [f32; OPERATOREN],
    /// index product of the last sample per operator, after the guard
    q: [f32; OPERATOREN],
    /// effective feedback (radians) per operator (index 6: the DX7 #4/#6 loop) and its limit at the current pitch
    beta: [f32; OPERATOREN + 1],
    beta_grenze: [f32; OPERATOREN + 1],
    /// last two unit outputs per operator (feedback memory)
    fb: [[f32; 2]; OPERATOREN],
    gate_vorher: bool,
    /// the algorithm in use (port `algo`, rounded) and the one the guard ran for
    algo: usize,
    algo_g: usize,
    /// pitch band and feedback the guard was run for
    hz_unten: f32,
    hz_oben: f32,
    /// the feedback inputs rounded up to 1/64, as the guard used them
    rueck_stufe: [f32; OPERATOREN + 1],
    /// operator frequency key (fixed frequency or ratio) and level the guard was run for
    g_f: [f32; OPERATOREN],
    g_pegel: [f32; OPERATOREN],
    hz_alt: f32,
    zeit_alt: f32,
    /// oversampling decimator: last 64 kernel outputs
    os_buf: [f32; 64],
    os_pos: usize,
    /// DC blocker state (DX7 algorithms only): last input and output
    dc_x: f64,
    dc_y: f64,
}

impl Stimme {
    pub fn neu() -> Stimme { Stimme::mit_nr(0) }

    /// A voice with its number. A trig with `sync` restarts the operator phases; a fixed-frequency operator sounds the same on every
    /// key, so every voice would make the identical signal and a chord of such voices (noise percussion with full feedback) would add
    /// in phase (+18.1 dB for eight voices, measured 2026-12-04). So a fixed operator restarts at a phase that depends on the voice
    /// number (see `startphase`); ratio operators and voice 0 restart at 0 as before.
    pub fn mit_nr(nr: usize) -> Stimme {
        Stimme {
            nr: nr as u32,
            phase: [0; OPERATOREN],
            inc: [0; OPERATOREN],
            aktiv: [false; OPERATOREN],
            huelle: [Huelle::default(); OPERATOREN],
            koeff: [Koeff::default(); OPERATOREN],
            koeff_ok: false,
            op_alt: [f32::NAN; NOP],
            faktor: [1.0; OPERATOREN],
            fein_f: [1.0; OPERATOREN],
            fix: [0.0; OPERATOREN],
            pegel_p: [0.0; OPERATOREN],
            rk_op: [0.0; OPERATOREN],
            adr: [[0.0; 3]; OPERATOREN],
            sus: [1.0; OPERATOREN],
            ks_g: [1.0; OPERATOREN],
            ks_r: [1.0; OPERATOREN],
            pegel: [0.0; OPERATOREN],
            band: [0; OPERATOREN],
            hh: [1.0; OPERATOREN],
            q_max: [0.0; OPERATOREN],
            q: [0.0; OPERATOREN],
            beta: [0.0; OPERATOREN + 1],
            beta_grenze: [0.0; OPERATOREN + 1],
            fb: [[0.0; 2]; OPERATOREN],
            gate_vorher: false,
            hz_unten: f32::NAN,
            hz_oben: f32::NAN,
            rueck_stufe: [f32::NAN; OPERATOREN + 1],
            g_f: [f32::NAN; OPERATOREN],
            g_pegel: [f32::NAN; OPERATOREN],
            hz_alt: f32::NAN,
            zeit_alt: f32::NAN,
            os_buf: [0.0; 64],
            os_pos: 0,
            dc_x: 0.0,
            dc_y: 0.0,
            algo: 0,
            algo_g: usize::MAX,
        }
    }

    /// Effective peak index of the link from operator `j` to operator `i` (0-based) in the last sample, 0 without a link.
    pub fn index_von(&self, _e: &Einstellung, i: usize, j: usize) -> f32 {
        let a = algorithmus(self.algo);
        if i < OPERATOREN && j < a.ops && a.mods[i] & (1 << j) != 0 && self.aktiv[j] { self.pegel[j] * INDEX_MAX * self.q[j] } else { 0.0 }
    }

    /// Effective feedback in radians of the algorithm's own feedback operator (or of the loop).
    pub fn rueckkopplung(&self, _e: &Einstellung) -> f32 {
        let a = algorithmus(self.algo);
        if a.quelle != a.rueck { self.beta[OPERATOREN] } else { self.beta[a.rueck] }
    }

    /// Largest index product the guard allows at the current pitch for the tree of operator `o` (0-based).
    pub fn index_grenze(&self, o: usize) -> f32 { self.q_max[o.min(OPERATOREN - 1)] }

    /// Takes new operator port values: clamps them and derives ratio factors, levels and envelope settings.
    fn op_neu(&mut self, raw: &[f32; NOP]) {
        self.algo = (endlich(raw[NOP - 1], 0.0).round().max(0.0) as usize).min(ALGO_ANZAHL - 1);
        for o in 0..OPERATOREN {
            let v = |k: usize, sonst: f32| endlich(raw[o * NP + k], sonst);
            let verh = v(0, 1.0).clamp(VERH_MIN, VERH_MAX);
            let fein = v(1, 0.0).clamp(-FEIN_MAX, FEIN_MAX);
            if raw[o * NP + 1] != self.op_alt[o * NP + 1] || self.op_alt[o * NP + 1].is_nan() {
                self.fein_f[o] = (fein / 1200.0).exp2();
            }
            self.faktor[o] = verh * self.fein_f[o];
            self.fix[o] = v(2, 0.0).clamp(0.0, FIX_MAX);
            self.pegel_p[o] = v(3, 0.0).clamp(0.0, 1.0);
            self.rk_op[o] = v(4, 0.0).clamp(0.0, 1.0);
            let adr = [v(5, 0.001).clamp(0.0, 20.0), v(6, 1.0).clamp(0.001, 60.0), v(8, 0.1).clamp(0.001, 60.0)];
            if adr != self.adr[o] {
                self.adr[o] = adr;
                self.koeff_ok = false;
            }
            self.sus[o] = v(7, 1.0).clamp(0.0, 1.0);
            self.pegel[o] = (self.pegel_p[o] * self.ks_g[o]).min(1.0);
        }
        self.op_alt = *raw;
    }

    fn koeffizienten(&mut self, sr: f32, zeit: f32) {
        for o in 0..OPERATOREN {
            let z = &self.adr[o];
            let tf = self.ks_r[o];
            self.koeff[o] = Koeff {
                a: 1.0 / ((z[0] * tf).max(0.0005) * sr),
                d: (-6.907_755 / ((z[1] * zeit * tf).max(0.001) * sr)).exp(),
                r: (-6.907_755 / ((z[2] * zeit * tf).max(0.001) * sr)).exp(),
            };
        }
        self.koeff_ok = true;
    }

    /// Frequency key of operator `o` (the guard reruns when it moves): the fixed frequency or the ratio factor.
    #[inline]
    fn f_schluessel(&self, o: usize) -> f32 { if self.fix[o] > 0.0 { self.fix[o] * self.fein_f[o] } else { self.faktor[o] } }

    /// Frequency (Hz) of operator `o` at pitch `hz`.
    #[inline]
    fn freq(&self, o: usize, hz: f32) -> f32 { if self.fix[o] > 0.0 { self.fix[o] * self.fein_f[o] } else { hz * self.faktor[o] } }

    /// Does the guard result still hold? The pitch is inside its band, the feedbacks inside their steps, no level has risen and
    /// no ratio moved.
    fn guard_gilt(&self, a: &Algorithmus, hz: f32, rk: &[f32; OPERATOREN + 1]) -> bool {
        if self.algo != self.algo_g {
            return false;
        }
        if !(hz >= self.hz_unten && hz <= self.hz_oben) {
            return false;
        }
        for k in 0..=OPERATOREN {
            if !(rk[k] <= self.rueck_stufe[k] && rk[k] > self.rueck_stufe[k] - 1.0 / RUECK_STUFEN) {
                return false;
            }
        }
        for o in 0..a.ops {
            let s = self.f_schluessel(o);
            if !((s - self.g_f[o]).abs() <= 0.003 * self.g_f[o]) || self.pegel[o] > self.g_pegel[o] + 1.0 / 64.0 {
                return false;
            }
        }
        true
    }

    /// Phase steps, key scaling, waveform band limits, feedback limits and the guard's index limit for pitch `hz` and feedback
    /// `rk`, the latter rounded up to the next 1/64 (so a moving feedback input runs the search at most 64 times over its
    /// range) (module doc). `sr` is the kernel rate (twice the sample rate with oversampling).
    fn grenzen(&mut self, e: &Einstellung, sr: f32, hz: f32, rk: &[f32; OPERATOREN + 1]) {
        let a = algorithmus(self.algo);
        let g = (sr - ALIAS_FREI_HZ).max(0.5 * sr);
        let rk: [f32; OPERATOREN + 1] = std::array::from_fn(|k| (rk[k] * RUECK_STUFEN).ceil() / RUECK_STUFEN);
        // key scaling first: it sets the levels the guard sees and the envelope times
        for o in 0..a.ops {
            let (gain, rate) = tastatur(e, o, hz);
            if rate != self.ks_r[o] {
                self.ks_r[o] = rate;
                self.koeff_ok = false;
            }
            self.ks_g[o] = gain;
            self.pegel[o] = (self.pegel_p[o] * gain).min(1.0);
        }
        let oben = hz * BAND;
        let mut fr_oben = [0.0f32; OPERATOREN];
        for i in 0..a.ops {
            let inc = self.freq(i, hz) / sr;
            self.aktiv[i] = inc < 0.5;
            self.inc[i] = if self.aktiv[i] { (inc as f64 * 4_294_967_296.0) as u32 } else { 0 };
            fr_oben[i] = self.freq(i, oben);
            // the drawn waveforms: the largest band limit whose highest harmonic stays below Nyquist
            if e.welle[i] == 0 {
                self.hh[i] = 1.0;
            } else {
                let k = BAENDER.iter().position(|h| fr_oben[i] * (*h as f32) < 0.45 * sr).unwrap_or(BAENDER.len() - 1);
                self.band[i] = k;
                self.hh[i] = BAENDER[k] as f32;
            }
        }
        // feedback limit per operator (the guard runs at the top of the band, so it holds for every pitch in it)
        self.beta_grenze = [0.0; OPERATOREN + 1];
        for i in 0..a.ops {
            let f = fr_oben[i];
            let mut grenze = fb_grenze(f / sr);
            // a feedback operator that modulates keeps its tail in the lower half of the band, so its targets keep room
            if (0..a.ops).any(|t| a.mods[t] & (1 << i) != 0) && self.pegel[i] > 0.0 {
                grenze = grenze.min(fb_schwanz_umkehr(0.5 * g / f));
            }
            self.beta_grenze[i] = if self.aktiv[i] { grenze } else { 0.0 };
        }
        // the loop of DX7 #4/#6 runs through the chain between its two operators: held below the self-loop limit
        if a.quelle != a.rueck {
            // and by the gain of the chain it runs through (one factor `level * I` per link, at the largest index input, at least 1): a loop whose
            // chain amplifies the phase deviation a lot turns chaotic, so the loud chains get a weaker loop
            let mut kette = 1.0f32;
            let mut stelle = a.quelle;
            while stelle != a.rueck {
                let mut naechster = None;
                for m in stelle + 1..=a.rueck {
                    if a.mods[stelle] & (1 << m) != 0 {
                        naechster = Some(m);
                    }
                }
                let Some(m) = naechster else { break };
                kette *= (self.pegel[m] * INDEX_MAX * INDEX_FAKTOR_MAX).max(1.0);
                stelle = m;
            }
            self.beta_grenze[OPERATOREN] = self.beta_grenze[a.rueck].min(0.75).min(1.5 / kette);
        }
        let beta: [f32; OPERATOREN + 1] = std::array::from_fn(|k| (rk[k] * FB_MAX).min(self.beta_grenze[k]));
        // each tree on its own, the others without modulation (trees share no links, so they do not interact)
        let baum = baeume(a);
        let pegel = self.pegel;
        let hh = self.hh;
        self.q_max = [0.0; OPERATOREN];
        let mut erledigt = 0u8;
        for o in 0..a.ops {
            if erledigt & (1 << o) != 0 {
                continue;
            }
            erledigt |= baum[o];
            let mit = |q: f32| -> [f32; OPERATOREN] { std::array::from_fn(|j| if baum[o] & (1 << j) != 0 { q } else { 0.0 }) };
            let q_max = if besteht(a, &fr_oben, &pegel, &hh, sr, &mit(INDEX_FAKTOR_MAX), &beta, e.waechter) {
                INDEX_FAKTOR_MAX
            } else {
                // the guard passes at q = 0 (no modulation); bisection on the largest passing q
                let (mut lo, mut hi) = (0.0f32, INDEX_FAKTOR_MAX);
                for _ in 0..14 {
                    let mitte = 0.5 * (lo + hi);
                    if besteht(a, &fr_oben, &pegel, &hh, sr, &mit(mitte), &beta, e.waechter) { lo = mitte } else { hi = mitte }
                }
                lo
            };
            for j in 0..a.ops {
                if baum[o] & (1 << j) != 0 {
                    self.q_max[j] = q_max;
                }
            }
        }
        self.hz_unten = hz / BAND;
        self.hz_oben = hz * BAND;
        self.algo_g = self.algo;
        self.rueck_stufe = rk;
        for o in 0..a.ops {
            self.g_f[o] = self.f_schluessel(o);
            self.g_pegel[o] = self.pegel[o];
        }
    }

    /// One pass over the operators at the kernel rate, with the envelopes `env` already advanced: the carrier sum.
    #[inline]
    fn kern(&mut self, a: &Algorithmus, e: &Einstellung, env: &[f32; OPERATOREN], vf: &[f32; OPERATOREN], tab: &[f32]) -> f32 {
        let mut u = [0.0f32; OPERATOREN];
        let mut summe = 0.0f32;
        let schleife = a.quelle != a.rueck;
        for i in (0..a.ops).rev() {
            if !self.aktiv[i] {
                continue;
            }
            let mut m = 0.0f32;
            let mut maske = a.mods[i];
            while maske != 0 {
                let j = maske.trailing_zeros() as usize;
                maske &= maske - 1;
                m += self.pegel[j] * u[j];
            }
            // a target and its modulators share a tree, so the target's limit applies to all of them
            m *= INDEX_MAX * self.q[i];
            if self.beta[i] > 0.0 {
                m += self.beta[i] * 0.5 * (self.fb[i][0] + self.fb[i][1]);
            }
            if schleife && i == a.rueck && self.beta[OPERATOREN] > 0.0 {
                m += self.beta[OPERATOREN] * 0.5 * (self.fb[a.quelle][0] + self.fb[a.quelle][1]);
            }
            let p = self.phase[i].wrapping_add(phase_von(m));
            let w = if e.welle[i] == 0 || tab.is_empty() { sinus(p) } else { tab_wert(tab, e.welle[i] as usize, self.band[i], p) };
            u[i] = env[i] * vf[i] * w;
            self.fb[i] = [u[i], self.fb[i][0]];
            self.phase[i] = self.phase[i].wrapping_add(self.inc[i]);
            if a.traeger & (1 << i) != 0 {
                summe += self.pegel[i] * u[i];
            }
        }
        summe
    }

    /// Largest envelope value of the operators the algorithm uses (sleep, instrument mode): a modulator can still ring behind a
    /// carrier that is already silent, and a strike starts its attack from that value. Exactly 0 once every envelope rests.
    #[inline]
    pub fn huelle_max(&self) -> f32 {
        let ops = algorithmus(self.algo).ops;
        self.huelle[..ops].iter().fold(0.0f32, |m, h| m.max(h.wert))
    }

    /// The graph slept `n` samples: the operator phases, which run on behind closed envelopes, move on by that time at the steps of
    /// the last pitch (integer accumulators, bit for bit at a constant pitch; two steps per sample with oversampling). O(1).
    pub(crate) fn ueberspringe(&mut self, n: u64, e: &Einstellung) {
        let schritte = (n as u32).wrapping_mul(if e.os { 2 } else { 1 });
        for (p, inc) in self.phase.iter_mut().zip(self.inc) {
            *p = p.wrapping_add(inc.wrapping_mul(schritte));
        }
    }

    /// One sample of the voice: the carrier sum divided by the number of carriers.
    #[inline]
    pub fn prozess(&mut self, e: &Einstellung, sr: f32, x: Eingabe) -> f32 {
        let sr_k = if e.os { 2.0 * sr } else { sr };
        let hz = endlich(x.hz, 0.0).clamp(0.0, 0.5 * sr);
        let index = endlich(x.index, 1.0).clamp(0.0, INDEX_FAKTOR_MAX);
        let rueck = endlich(x.rueck, 0.0).clamp(0.0, 1.0);
        let vel = endlich(x.vel, 1.0).clamp(0.0, 1.0);
        let zeit = endlich(x.zeit, 1.0).clamp(0.05, 20.0);
        if x.op != self.op_alt {
            self.op_neu(&x.op);
        }
        let a = algorithmus(self.algo);
        // feedback per operator: its own port plus, at the algorithm's feedback position, the global input
        let schleife = a.quelle != a.rueck;
        let mut rk = [0.0f32; OPERATOREN + 1];
        for o in 0..a.ops {
            rk[o] = if o == a.rueck && !schleife { (self.rk_op[o] + rueck).clamp(0.0, 1.0) } else { self.rk_op[o] };
        }
        if schleife {
            rk[OPERATOREN] = rueck;
        }
        if !self.guard_gilt(a, hz, &rk) {
            self.grenzen(e, sr_k, hz, &rk);
            self.hz_alt = hz;
        } else if hz != self.hz_alt {
            // inside the band only the phase steps follow the pitch
            for i in 0..a.ops {
                let inc = self.freq(i, hz) / sr_k;
                self.inc[i] = if self.aktiv[i] { (inc as f64 * 4_294_967_296.0) as u32 } else { 0 };
            }
            self.hz_alt = hz;
        }
        if zeit != self.zeit_alt || !self.koeff_ok {
            self.zeit_alt = zeit;
            self.koeffizienten(sr, zeit);
        }
        let q = index * (1.0 - e.anschlag * (1.0 - vel));
        for (qo, max) in self.q.iter_mut().zip(&self.q_max) {
            *qo = q.min(*max);
        }
        for k in 0..=OPERATOREN {
            self.beta[k] = (rk[k] * FB_MAX).min(self.beta_grenze[k]);
        }
        let trig = x.trig > 0.5;
        let gate = endlich(x.gate, 0.0) > 0.5;
        let start = trig || (gate && !self.gate_vorher);
        self.gate_vorher = gate;
        if trig && e.sync {
            self.phase = std::array::from_fn(|o| if self.fix[o] > 0.0 { startphase(self.nr, o) } else { 0 });
            self.fb = [[0.0; 2]; OPERATOREN];
        }
        let mut env = [0.0f32; OPERATOREN];
        for i in (0..a.ops).rev() {
            env[i] = self.huelle[i].prozess(start, gate, &self.koeff[i], self.sus[i]);
        }
        let vf: [f32; OPERATOREN] = std::array::from_fn(|i| if e.vsens[i] >= 0.0 { 1.0 - e.vsens[i] * (1.0 - vel) } else { 1.0 });
        let tab: &[f32] = if e.welle.iter().any(|w| *w != 0) { tabellen() } else { &[] };
        let norm = 1.0 / a.traeger.count_ones() as f32;
        if !e.os {
            let y = self.kern(a, e, &env, &vf, tab) * norm;
            return self.dc_sperre(y, sr);
        }
        let h = halbband();
        for _ in 0..2 {
            let y = self.kern(a, e, &env, &vf, tab);
            self.os_buf[self.os_pos & 63] = y;
            self.os_pos = self.os_pos.wrapping_add(1);
        }
        // decimate: dot product with the symmetric half-band taps (odd taps are zero except the centre)
        let neu = self.os_pos.wrapping_sub(1);
        let mut s = h[31] * self.os_buf[neu.wrapping_sub(31) & 63];
        for k in (0..OS_TAPS).step_by(2) {
            s += h[k] * self.os_buf[neu.wrapping_sub(k) & 63];
        }
        self.dc_sperre(s * norm, sr)
    }

    /// One-pole DC blocker at `DC_HZ` on the voice output, for the DX7 algorithms only (the legacy ones stay bit-identical):
    /// a carrier at a multiple of its modulator's frequency puts a sideband at 0 Hz, and the DX7 itself was AC coupled.
    #[inline]
    fn dc_sperre(&mut self, y: f32, sr: f32) -> f32 {
        if self.algo < LEGACY_ALGOS {
            return y;
        }
        let r = 1.0 - std::f64::consts::TAU * DC_HZ / sr as f64;
        let mut aus = y as f64 - self.dc_x + r * self.dc_y;
        if aus.abs() < 1e-20 {
            aus = 0.0;
        }
        self.dc_x = y as f64;
        self.dc_y = aus;
        aus as f32
    }
}

#[cfg(test)]
mod tests;
