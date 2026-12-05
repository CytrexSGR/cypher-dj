//! Pitch shifter (`tonhoehe`, type 62): a delay line with two (optionally four) read heads that move at `1 - ratio` samples per sample,
//! each under a raised-cosine window, so that exactly one head is fading in while another fades out. Cheap and low-latency, built for
//! feedback loops (shimmer) and per-voice detune. Not a phase vocoder: the character is that of the classic harmonizers (H910/H949).
//!
//! * Latency: the inherent window delay. The wet path is the input delayed by `fenster / 2` on average (the delay of a head sweeps
//!   0..`fenster`); the dry path and the unity path are delayed by exactly `fenster / 2`, so dry and wet stay time aligned.
//! * Unity (`st` and `cent` both exactly 0) crossfades (5 ms) to the dry path: the signal passes delayed only, without the comb that two
//!   static heads would make.
//! * De-glitch (`deglitch` 1, the idea of the H949): when a head wraps (its window is 0 at that moment) it re-enters the line at the
//!   offset within +-`SUCHE_MS` whose preceding waveform correlates best with the head that is fully open, so the next crossfade
//!   blends two waveforms that are in phase instead of two arbitrary ones.
//! * The window is the knob that moves the heads' sweep length, so it is smoothed (a two-stage glide of `FENSTER_GLEIT_MS`): turning it
//!   while sound runs no longer clicks (a 4 s sweep of the Window knob stayed at -70 to -80 dBFS above 3 kHz at block 1 and -38 dBFS at
//!   block 64 before, below -138 dBFS now). A static window is unchanged.
//! * No allocation after `neu`: the line is sized from the largest window. Non-finite input counts as 0, written values are limited to
//!   +-`GRENZE` and denormals are flushed (same guard as `leitung`), so a feedback above 1 stays bounded.
use crate::chorus::lagrange4;
use crate::leitung::{Gleit, GRENZE};

/// Smallest and largest window in ms
pub const FENSTER_MIN: f32 = 10.0;
pub const FENSTER_MAX: f32 = 200.0;
/// Search range of the splice offset (+- ms)
pub const SUCHE_MS: f64 = 2.0;
/// Length of the compared segment (ms)
const VERGLEICH_MS: f64 = 5.0;
/// Crossfade into and out of the unity path (ms)
const UNITY_MS: f64 = 5.0;
/// Glide time of the window (ms, two one-poles): a window turned while sound runs moves the read heads smoothly, it does not jump them
const FENSTER_GLEIT_MS: f64 = 60.0;
const NULL: f32 = 1e-30;

pub struct Tonhoehe {
    buf: Vec<f32>,
    maske: usize,
    pos: usize,
    sr: f64,
    koepfe: usize,
    deglitch: bool,
    /// per head: phase 0..1 (delay = phase * window + offset) and splice offset in samples
    phase: [f64; 4],
    versatz: [f64; 4],
    /// 0 = shifted path, 1 = unity (dry delayed) path
    unity: f32,
    suche: isize,
    vergleich: usize,
    max_verz: f64,
    /// glided window in ms and the coefficient of one glide stage
    fenster_gleit: Gleit,
    k_fenster: f64,
    /// head speed and unity target of the last sample (what a sleep of n samples advances by)
    rate_z: f64,
    einklang_z: bool,
    spitze: crate::spitze::Spitze,
}

impl Tonhoehe {
    /// `koepfe` 2 or 4. The line is allocated here, never in the run.
    pub fn neu(koepfe: usize, deglitch: bool, sr: f32) -> Self {
        let sr = sr as f64;
        let koepfe = if koepfe >= 4 { 4 } else { 2 };
        let suche = (SUCHE_MS * 1e-3 * sr).round() as isize;
        let vergleich = (VERGLEICH_MS * 1e-3 * sr).round() as usize;
        let max_fenster = FENSTER_MAX as f64 * 1e-3 * sr;
        let laenge = ((max_fenster as usize) + suche as usize + vergleich + 16).next_power_of_two();
        let mut phase = [0.0; 4];
        for (i, p) in phase.iter_mut().enumerate().take(koepfe) {
            *p = 0.5 + i as f64 / koepfe as f64; // head 0 fully open at the start
            if *p >= 1.0 { *p -= 1.0 }
        }
        Tonhoehe {
            buf: vec![0.0; laenge], maske: laenge - 1, pos: 0, sr, koepfe, deglitch, phase, versatz: [0.0; 4], unity: 0.0,
            suche, vergleich, max_verz: (laenge - vergleich - 8) as f64,
            fenster_gleit: Gleit::default(), k_fenster: Gleit::koeffizient(FENSTER_GLEIT_MS, sr),
            rate_z: 0.0, einklang_z: false, spitze: Default::default(),
        }
    }

    /// After a sleep of `n` samples (O(1)): the heads moved on by `n` times their last speed (they keep their spacing), the window glide
    /// and the unity crossfade stand at their targets, as in a twin that kept running through the silence
    pub fn nach_schlaf(&mut self, n: u64) {
        for i in 0..self.koepfe {
            self.phase[i] = (self.phase[i] + n as f64 * self.rate_z).rem_euclid(1.0);
        }
        self.fenster_gleit.springen();
        self.unity = if self.einklang_z { 1.0 } else { 0.0 };
    }

    pub fn zuruecksetzen(&mut self) {
        self.buf.iter_mut().for_each(|v| *v = 0.0);
        self.pos = 0;
        self.unity = 0.0;
        self.versatz = [0.0; 4];
        self.fenster_gleit.zuruecksetzen();
        for i in 0..self.koepfe {
            let p = 0.5 + i as f64 / self.koepfe as f64;
            self.phase[i] = if p >= 1.0 { p - 1.0 } else { p };
        }
    }

    /// Latency of the dry and unity path in samples for a window in ms (the wet path averages the same)
    pub fn latenz(fenster_ms: f32, sr: f32) -> f32 {
        fenster_ms.clamp(FENSTER_MIN, FENSTER_MAX) * sr / 2000.0
    }

    #[inline]
    fn lies(&self, verz: f64) -> f32 {
        let e = verz.clamp(0.0, self.max_verz);
        if e < 1.0 {
            let a = self.buf[self.pos] as f64;
            let b = self.buf[self.pos.wrapping_sub(1) & self.maske] as f64;
            (a + (b - a) * e) as f32
        } else {
            lagrange4(&self.buf, self.maske, self.pos, e)
        }
    }

    /// Picks the splice offset of head `h` that makes its preceding waveform best match the open head `bezug` (delay `d_bezug`).
    fn waehle(&mut self, h: usize, d_bezug: f64, w: f64) {
        let d_neu = self.phase[h] * w;
        let mitte = d_neu.round() as isize;
        let bezug = d_bezug.round() as isize;
        let n = self.vergleich;
        let (mut beste, mut bester_o) = (f64::NEG_INFINITY, 0isize);
        let max = self.max_verz as isize - n as isize;
        let b = |verz: isize, k: usize| self.buf[self.pos.wrapping_sub(verz as usize).wrapping_sub(k) & self.maske] as f64;
        for o in -self.suche..=self.suche {
            let c = mitte + o;
            if c < 1 || c > max || bezug < 1 || bezug > max { continue }
            let (mut s, mut e) = (0.0f64, 1e-12f64);
            let mut k = 0;
            while k < n {
                let (r, x) = (b(bezug, k), b(c, k));
                s += r * x;
                e += x * x;
                k += 2;
            }
            let wert = s / e.sqrt();
            if wert > beste {
                beste = wert;
                bester_o = o;
            }
        }
        self.versatz[h] = bester_o as f64 + (mitte as f64 - d_neu);
    }

    /// One sample. `st` semitones (-24..24), `cent` (-100..100), `fenster` ms (10..200), `mix` 0..1 (dry is the input delayed by half a window)
    #[inline]
    pub fn prozess(&mut self, x: f32, st: f32, cent: f32, fenster: f32, mix: f32) -> f32 {
        self.spitze.merke(x);
        let x = if x.is_finite() { x.clamp(-GRENZE, GRENZE) } else { 0.0 };
        let x = if x.abs() < NULL { 0.0 } else { x };
        let st = if st.is_finite() { st.clamp(-24.0, 24.0) } else { 0.0 };
        let cent = if cent.is_finite() { cent.clamp(-100.0, 100.0) } else { 0.0 };
        let fenster = if fenster.is_finite() { fenster.clamp(FENSTER_MIN, FENSTER_MAX) } else { 50.0 };
        let mix = if mix.is_finite() { mix.clamp(0.0, 1.0) } else { 1.0 };
        self.pos = (self.pos + 1) & self.maske;
        self.buf[self.pos] = x;

        let halbtoene = st as f64 + cent as f64 / 100.0;
        let ratio = (halbtoene / 12.0).exp2();
        let einklang = halbtoene == 0.0;
        let fenster = self.fenster_gleit.schritt(fenster as f64, self.k_fenster);
        let w = fenster * 1e-3 * self.sr;
        let rate = (1.0 - ratio) / w;
        (self.rate_z, self.einklang_z) = (rate, einklang);
        // advance; a head that wrapped is re-aimed at the end of the loop below
        let mut umbruch = [false; 4];
        for i in 0..self.koepfe {
            let mut p = self.phase[i] + rate;
            if p >= 1.0 { p -= p.floor(); umbruch[i] = true } else if p < 0.0 { p -= p.floor(); umbruch[i] = true }
            self.phase[i] = p;
        }
        if self.deglitch {
            for i in 0..self.koepfe {
                if !umbruch[i] { continue }
                // the open head: the one whose phase is nearest the window peak among the heads that did not wrap
                let mut bezug = None;
                let mut abstand = f64::MAX;
                for j in 0..self.koepfe {
                    if j == i || umbruch[j] { continue }
                    let a = (self.phase[j] - 0.5).abs();
                    if a < abstand { abstand = a; bezug = Some(j) }
                }
                if let Some(j) = bezug {
                    let d = self.phase[j] * w + self.versatz[j];
                    self.waehle(i, d, w);
                }
            }
        } else {
            for i in 0..self.koepfe {
                if umbruch[i] { self.versatz[i] = 0.0 }
            }
        }

        let mut nass = 0.0f64;
        for i in 0..self.koepfe {
            let p = self.phase[i];
            let fenster_gew = 0.5 - 0.5 * (std::f64::consts::TAU * p).cos();
            nass += fenster_gew * self.lies(p * w + self.versatz[i]) as f64;
        }
        let nass = (nass * 2.0 / self.koepfe as f64) as f32;
        let trocken = self.lies(w * 0.5);

        let schritt = (1.0 / (UNITY_MS * 1e-3 * self.sr)) as f32;
        self.unity = if einklang { (self.unity + schritt).min(1.0) } else { (self.unity - schritt).max(0.0) };
        let wirk = if self.unity >= 1.0 { trocken } else { nass + (trocken - nass) * self.unity };
        let y = trocken + (wirk - trocken) * mix;
        if y.is_finite() { if y.abs() < NULL { 0.0 } else { y } } else { 0.0 }
    }
}

impl crate::spitze::Gedaechtnis for Tonhoehe {
    fn spitze_nehmen(&mut self) -> f32 { self.spitze.nehmen() }
    fn spitze_zaehle(&mut self, ja: bool) { self.spitze.zaehle(ja) }
    fn spitze_schalte(&mut self, an: bool) { self.spitze.schalte(an) }
}
