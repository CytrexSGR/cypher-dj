//! `fdn` block: an open feedback delay network reverb as one stereo sum point (spec docs/superpowers/specs/2026-12-04-baukasten-nodes.md).
//!
//! Eight delay lines (`Leitung`, base lengths mutually prime, 29.7 .. 97 ms at `groesse` 1) are fed back through an 8x8 Hadamard matrix
//! (fast butterfly, scaled by 1/sqrt(8), so the matrix is orthogonal and any per line gain below 1 is stable). Per line: a gain for the
//! RT60 `decay`, a first order low shelf (the low band decays in `decay * tief`) and a one pole low-pass at `hoch`. The input goes through a
//! pre-delay and a chain of four Schroeder allpasses (`diffusor::Kette`), left into the even lines, right into the odd lines. Every line
//! read time moves by up to +-0.5 ms times `modul` under its own slow sine, which breaks up metallic ringing. Even lines make the left
//! output, odd lines the right one; `breite` 0 sums them to mono.
//!
//! `freeze`: line gains exactly 1, damping off, delays rounded to whole samples and not modulated, input muted. The loop is then lossless
//! (orthogonal matrix, exact integer reads), so the tail holds.
//!
//! Continuous values are sanitised and smoothed with a 100 ms one pole (size and pre-delay therefore glide). The line gains are recomputed
//! every `STEUER` samples. All memory is allocated in `neu`; `prozess` and `zuruecksetzen` allocate nothing.
use crate::diffusor::Kette;
use crate::leitung::Leitung;

const LINIEN: usize = 8;
/// Base lengths in samples at 48 kHz (primes, 29.7 ms .. 97.0 ms), scaled by `sr / 48000`
pub(crate) const BASIS: [f32; LINIEN] = [1427.0, 1783.0, 1973.0, 2153.0, 2539.0, 2927.0, 3433.0, 4657.0];
/// Largest `groesse` the buffers can ever be sized for
pub const MAX_GROESSE: f32 = 4.0;
/// Modulation depth at `modul` 1, in ms
pub(crate) const MOD_MS: f32 = 0.5;
/// Pre-delay limit in ms
pub const PRE_MAX: f32 = 500.0;
/// Corner between the low and the high decay band, Hz
const TIEF_ECKE: f32 = 300.0;
/// Samples between two recomputations of the line gains
const STEUER: u32 = 16;
/// Level of the diffused input into a line, and of the lines into an output
const EIN_PEGEL: f32 = 0.5;
const AUS_PEGEL: f32 = 0.5;
/// Signs that spread the one input over the four lines of a side
const VORZEICHEN: [[f32; 4]; 2] = [[1.0, 1.0, -1.0, -1.0], [1.0, -1.0, 1.0, -1.0]];

/// Continuous inputs of the node (the graph reads them from voice 0 per sample)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FdnParam {
    /// 0..1, 0 passes the summed input through bit-exactly
    pub mix: f32,
    /// RT60 in seconds, 0.1..60
    pub decay: f32,
    /// line length factor, 0.25..`max_groesse`
    pub groesse: f32,
    /// damping corner in Hz, 500..20000
    pub hoch: f32,
    /// low-band decay factor, 0.25..2
    pub tief: f32,
    /// line modulation depth 0..1
    pub modul: f32,
    /// pre-delay in ms, 0..500
    pub pre: f32,
}

impl Default for FdnParam {
    fn default() -> Self {
        FdnParam { mix: 0.3, decay: 3.0, groesse: 1.0, hoch: 6000.0, tief: 1.0, modul: 0.3, pre: 10.0 }
    }
}

fn sauber(v: f32, lo: f32, hi: f32, vorgabe: f32) -> f32 {
    if v.is_finite() { v.clamp(lo, hi) } else { vorgabe }
}

pub struct FdnBlock {
    sr: f32,
    max_groesse: f32,
    /// the tail holds (set at translation; a test may flip it at run time)
    pub freeze: bool,
    breite: f32,
    linien: [Leitung; LINIEN],
    vor: [Leitung; 2],
    dif: [Kette<4>; 2],
    basis: [f32; LINIEN],
    laengst: [f32; LINIEN],
    /// filtered line outputs of the previous sample (the feedback state)
    z: [f32; LINIEN],
    tief_zustand: [f32; LINIEN],
    dampf_zustand: [f32; LINIEN],
    phase: [f32; LINIEN],
    phase_schritt: [f32; LINIEN],
    g: [f32; LINIEN],
    g_tief: [f32; LINIEN],
    dampf_c: f32,
    tief_a: f32,
    glatt_a: f32,
    /// smoothed decay, groesse, hoch, tief, pre
    s: [f32; 5],
    gestartet: bool,
    zaehler: u32,
}

impl crate::spitze::Gedaechtnis for FdnBlock {
    fn spitze_nehmen(&mut self) -> f32 {
        let mut m = 0.0f32;
        for l in self.linien.iter_mut().chain(self.vor.iter_mut()) {
            m = crate::spitze::groesser(m, l.spitze_nehmen());
        }
        m
    }
    fn spitze_zaehle(&mut self, ja: bool) {
        self.linien.iter_mut().chain(self.vor.iter_mut()).for_each(|l| l.spitze_zaehle(ja));
    }
    fn spitze_schalte(&mut self, an: bool) {
        self.linien.iter_mut().chain(self.vor.iter_mut()).for_each(|l| l.spitze_schalte(an));
    }
}

impl FdnBlock {
    /// `max_groesse` is clamped to 0.25..4 and sizes the line buffers; `breite` 0..1
    pub fn neu(sr: f32, max_groesse: f32, freeze: bool, breite: f32) -> Self {
        let max_groesse = sauber(max_groesse, 0.25, MAX_GROESSE, MAX_GROESSE);
        let k = sr / 48_000.0;
        let basis: [f32; LINIEN] = std::array::from_fn(|i| (BASIS[i] * k).round().max(8.0));
        let mod_max = MOD_MS * 0.001 * sr;
        let laengst: [f32; LINIEN] = std::array::from_fn(|i| (basis[i] * max_groesse).ceil() + mod_max.ceil() + 2.0);
        let vor_max = (PRE_MAX * 0.001 * sr).ceil() as usize;
        let d = |a: f32| (a * k).round().max(1.0) as usize;
        let ketten = || Kette::neu([d(142.0), d(107.0), d(379.0), d(277.0)], [0.75, 0.7, 0.65, 0.6]);
        FdnBlock {
            sr,
            max_groesse,
            freeze,
            breite: sauber(breite, 0.0, 1.0, 1.0),
            linien: std::array::from_fn(|i| Leitung::neu(laengst[i] as usize)),
            vor: [Leitung::neu(vor_max), Leitung::neu(vor_max)],
            dif: [ketten(), ketten()],
            basis,
            laengst,
            z: [0.0; LINIEN],
            tief_zustand: [0.0; LINIEN],
            dampf_zustand: [0.0; LINIEN],
            phase: std::array::from_fn(Self::start_phase),
            phase_schritt: std::array::from_fn(|i| std::f32::consts::TAU * (0.1 + 0.8 * i as f32 / 7.0) / sr),
            g: [0.0; LINIEN],
            g_tief: [0.0; LINIEN],
            dampf_c: 1.0,
            tief_a: 1.0 - (-std::f32::consts::TAU * TIEF_ECKE / sr).exp(),
            glatt_a: 1.0 - (-1.0 / (0.1 * sr)).exp(),
            s: [3.0, 1.0, 6000.0, 1.0, 10.0],
            gestartet: false,
            zaehler: 0,
        }
    }

    /// Fixed start phases, spread over the circle
    fn start_phase(i: usize) -> f32 {
        std::f32::consts::TAU * ((i as f32 * 0.381_966) % 1.0)
    }

    /// The device slept `n` samples (V3): the free line-modulation phases move on, the smoothed values jump to their targets at the next
    /// sample (`gestartet` false), the lines hold their content (nothing was playing).
    pub fn nach_schlaf(&mut self, n: u64) {
        for i in 0..LINIEN {
            let w = (self.phase[i] as f64 + n as f64 * self.phase_schritt[i] as f64).rem_euclid(std::f64::consts::TAU);
            self.phase[i] = w as f32;
        }
        self.gestartet = false;
    }

    pub fn zuruecksetzen(&mut self) {
        self.linien.iter_mut().for_each(Leitung::zuruecksetzen);
        self.vor.iter_mut().for_each(Leitung::zuruecksetzen);
        self.dif.iter_mut().for_each(Kette::zuruecksetzen);
        self.z = [0.0; LINIEN];
        self.tief_zustand = [0.0; LINIEN];
        self.dampf_zustand = [0.0; LINIEN];
        self.phase = std::array::from_fn(Self::start_phase);
        self.gestartet = false;
        self.zaehler = 0;
    }

    /// Line gains and the damping coefficient from the smoothed values
    fn steuern(&mut self) {
        let (decay, groesse, hoch, tief) = (self.s[0], self.s[1], self.s[2], self.s[3]);
        const LOG2_ZEHN: f32 = std::f32::consts::LOG2_10;
        for i in 0..LINIEN {
            let d = self.basis[i] * groesse;
            self.g[i] = if self.freeze { 1.0 } else { (-3.0 * d / (decay * self.sr) * LOG2_ZEHN).exp2() };
            self.g_tief[i] = if self.freeze { 1.0 } else { (-3.0 * d / (decay * tief * self.sr) * LOG2_ZEHN).exp2() };
        }
        self.dampf_c = 1.0 - (-std::f32::consts::TAU * hoch.min(0.45 * self.sr) / self.sr).exp();
    }

    /// One stereo sample: `l` and `r` are the summed inputs; returns the left and right output
    #[inline]
    pub fn prozess(&mut self, l: f32, r: f32, p: &FdnParam) -> (f32, f32) {
        let (l, r) = (if l.is_finite() { l } else { 0.0 }, if r.is_finite() { r } else { 0.0 });
        let mix = sauber(p.mix, 0.0, 1.0, 0.3);
        let modul = sauber(p.modul, 0.0, 1.0, 0.3);
        let ziel = [
            sauber(p.decay, 0.1, 60.0, 3.0),
            sauber(p.groesse, 0.25, self.max_groesse, 1.0),
            sauber(p.hoch, 500.0, 20_000.0, 6000.0),
            sauber(p.tief, 0.25, 2.0, 1.0),
            sauber(p.pre, 0.0, PRE_MAX, 10.0),
        ];
        if !self.gestartet {
            self.s = ziel;
            self.gestartet = true;
            self.steuern();
        } else {
            for k in 0..5 {
                self.s[k] += self.glatt_a * (ziel[k] - self.s[k]);
            }
            if self.zaehler % STEUER == 0 {
                self.steuern();
            }
        }
        self.zaehler = self.zaehler.wrapping_add(1);

        // input: pre-delay, diffusion, muted while frozen
        let pre = (self.s[4] * 0.001 * self.sr) as f64;
        let (el, er) = (self.vor[0].prozess(l, pre), self.vor[1].prozess(r, pre));
        let (el, er) = if self.freeze { (0.0, 0.0) } else { (el, er) };
        let (el, er) = (self.dif[0].prozess(el.clamp(-4.0, 4.0)), self.dif[1].prozess(er.clamp(-4.0, 4.0)));

        // feedback: Hadamard butterfly on the filtered outputs of the last sample
        let mut f = self.z;
        for h in [1usize, 2, 4] {
            for blk in (0..LINIEN).step_by(2 * h) {
                for j in blk..blk + h {
                    let (a, b) = (f[j], f[j + h]);
                    f[j] = a + b;
                    f[j + h] = a - b;
                }
            }
        }
        const NORM: f32 = 0.353_553_4; // 1 / sqrt(8)
        let mut y = [0.0f32; LINIEN];
        for i in 0..LINIEN {
            let (seite, k) = (i & 1, i >> 1);
            let ein = if seite == 0 { el } else { er } * VORZEICHEN[seite][k] * EIN_PEGEL;
            let mut d = self.basis[i] * self.s[1];
            if self.freeze {
                d = d.round();
            } else if modul > 0.0 {
                d += MOD_MS * 0.001 * self.sr * modul * self.phase[i].sin();
            }
            self.phase[i] += self.phase_schritt[i];
            if self.phase[i] >= std::f32::consts::TAU {
                self.phase[i] -= std::f32::consts::TAU;
            }
            y[i] = self.linien[i].prozess(f[i] * NORM + ein, d.clamp(2.0, self.laengst[i]) as f64);
        }

        // per line decay gain (low shelf at the corner), then damping
        for i in 0..LINIEN {
            self.z[i] = if self.freeze {
                y[i]
            } else {
                self.tief_zustand[i] += self.tief_a * (y[i] - self.tief_zustand[i]);
                let v = (y[i] - self.tief_zustand[i]) * self.g[i] + self.tief_zustand[i] * self.g_tief[i];
                self.dampf_zustand[i] += self.dampf_c * (v - self.dampf_zustand[i]);
                self.dampf_zustand[i]
            };
        }

        let (mut nl, mut nr) = (0.0f32, 0.0f32);
        for i in 0..LINIEN {
            if i & 1 == 0 { nl += y[i] } else { nr += y[i] }
        }
        let (mut nl, mut nr) = ((nl * AUS_PEGEL).clamp(-4.0, 4.0), (nr * AUS_PEGEL).clamp(-4.0, 4.0));
        if self.breite < 1.0 {
            let m = 0.5 * (nl + nr);
            nl = m + self.breite * (nl - m);
            nr = m + self.breite * (nr - m);
        }
        if mix <= 0.0 {
            (l, r)
        } else {
            (l * (1.0 - mix) + nl * mix, r * (1.0 - mix) + nr * mix)
        }
    }
}
