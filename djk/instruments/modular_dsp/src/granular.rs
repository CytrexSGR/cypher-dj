//! Granular engine (type 36, `granular`): short windowed grains of a generated source or a sample file, per voice.
//!
//! **Sources** (`quelle`):
//! - 0 `wavetable`: the band-limited tables of the wavetable oscillator (`wavetable::Tabelle`, value `tabelle`). A grain
//!   plays one frame position (`pos` morphs over the frames) at `hz * pitch` from a random start phase, at the mip level
//!   its own frequency needs, so it is as alias free as the oscillator.
//! - 1 `puffer`: a ring buffer of `puffer` seconds that records the input `x` (summed over the voices, like a sum point).
//!   `pos` 0 is the newest sample, 1 the oldest (until the buffer is full: the oldest recorded so far). A grain reads at
//!   the rate `hz / grund * pitch` (4-point Hermite).
//! - 2 `rauschen`: the same ring buffer, written by an internal white noise generator (seeded by `saat`) instead of `x`.
//! - 3 `datei`: a sample file of the sample root (node field `datei`, stereo float32, mixed to mono), `pos` 0..1 over the whole file.
//!   The file is held in `DATEI_STUFEN` levels, each a Kaiser half-band decimation of the one before; a grain reads the finest
//!   level whose stop band edge, moved up by the read rate, stays at or below 28 kHz at 48 kHz (`Datei::stufe_fuer`; 4-point Hermite,
//!   zero guards), so every image folds to 20 kHz or above and nothing below the output Nyquist is cut except the filter's transition band.
//!   A grain starts no later than where its window still ends inside the file (a file shorter than the grain starts at 0).
//! - Input `quelle` connected: every source is allocated and each grain picks one (source 3 without a file falls back to the wavetable).
//!
//! **Grains.** Each voice owns a fixed pool of `MAX_KOERNER` grains (no allocation). A grain is started every
//! `1 / dichte` seconds while `gate` is high and `hz > 0`; `streuung` (0..1) spreads the interval by up to +-100 % with a
//! uniform factor of mean 1, so the count still matches the density. A start finds a free grain or is dropped
//! (`verworfen`): a sounding grain is never cut, so a full pool cannot click. A rising `trig` starts a grain at once.
//! At its start a grain fixes its length (`groesse` ms), position (`pos + pos_zufall * u`), pitch (`tonhoehe` semitones
//! plus `ton_zufall * u` cent), pan (`breite * u`, equal power, centre gain 1 on both sides) and gain
//! `1 / sqrt(max(1, dichte * groesse))`, so dense clouds of incoherent grains keep the level of one grain stream; `u` are
//! uniform in -1..1 from a xorshift32 per voice, seeded by `saat` and the voice number (the same graph always plays the
//! same).
//!
//! **Window.** A Tukey window: raised cosine edges of `rand = (0.5 - 0.45 * fenster) * length` samples each (at least
//! 1 ms or half the grain), flat in between. `fenster` 0 is a Hann window, 1 a nearly rectangular grain with 5 % edges.
//! The first sample of a grain is exactly 0 and the edges have no jump in value or slope.
//!
//! **Window shapes** (`fenster_form`): 0 Tukey (above), 1 trapezoid (linear edges of the same length), 2 raised cosine over the whole
//! grain, narrowed by `fenster` (w, w^2, w^3 blend). **Grain budget** (`Eingabe::erlaubt`, set per voice by the program from
//! `kornbudget` and the number of playing voices): a hard cap on the sounding grains, and the density scales so the overlap stays
//! under 95 % of the cap. The total is a soft limit: when a voice joins, the others keep their sounding grains (never cut) until
//! those end, so the sum can exceed the budget for up to one grain length.
//!
//! **Freeze** (`frieren` > 0.5): the ring buffer stops being written (sources 1 and 2, read from voice 0 like a sum
//! point), so the grains keep reading the frozen content; for the wavetable source each voice holds the position it had
//! when the freeze began.
//!
//! **Shadow ring** (value `shadow` 1, source 1): a second ring records along and keeps recording while the buffer is frozen.
//! When the freeze ends the two change places, so the buffer that takes over holds what really ran up to now, and the next
//! freeze catches the new moment even right after the last one. Grains already sounding stay on the ring they started on.
//!
//! **Buffer seams.** A grain's start offset is clamped so that it neither overtakes the write head (pitch above 1) nor
//! falls behind the oldest sample (pitch below 1) during its whole length. A freeze stops the head under grains that were
//! started on the running buffer: such a grain turns at the head and reads backwards, so it never runs into what lies beyond.
//! When the recording starts again, the input is blended in from the last stored sample over `NAHT` samples, so the
//! buffer holds no step for later grains to cross.
//!
//! **Reverse.** `reverse` (0..1) is the share of the grains of a ring buffer (sources 1 and 2) that are read backwards,
//! at the same rate. Their random draw is made only while the value is above 0, so a graph without it plays as before.
//!
//! **Real time.** `Stimme::prozess` and `Material::schreibe` do not allocate, lock or panic (ring indices are masked,
//! pool indices are bounded); every input is checked for being finite and clamped; recorded samples below 1e-30 are
//! written as 0, and no state decays toward zero, so no subnormals arise.
use crate::wavetable::Tabelle;

/// Grains per voice.
pub const MAX_KOERNER: usize = 16;
/// Names of the sources, index = value `quelle`.
pub const QUELLEN: [&str; 4] = ["wavetable", "puffer", "rauschen", "datei"];
/// Names of the window shapes, index = input `fenster_form`.
pub const FORMEN: [&str; 3] = ["tukey", "trapez", "cosinus"];
/// Mip levels of a file source: level `k` holds the file band limited and decimated by `2^k` (read rate up to 16 = level 4).
pub const DATEI_STUFEN: usize = 5;
/// Zero guard samples on both sides of every level (the Hermite read needs n - 1 ..= n + 2).
const RAND_NULL: usize = 4;
/// Taps of the half-band decimator (odd; Kaiser beta 8, about -80 dB stop band, pass band to 0.2 and stop band from 0.25 of its input rate).
const HB_TAPS: usize = 101;
/// Grain length range in ms.
pub const GROESSE_MIN_MS: f32 = 1.0;
pub const GROESSE_MAX_MS: f32 = 2000.0;
/// Highest density in grains per second.
pub const MAX_DICHTE: f32 = 1000.0;
/// Pitch range in semitones and largest pitch jitter in cent.
pub const MAX_TONHOEHE: f32 = 48.0;
pub const MAX_TON_ZUFALL: f32 = 1200.0;
/// Ring buffer length range in seconds.
pub const PUFFER_MIN_S: f32 = 0.05;
pub const PUFFER_MAX_S: f32 = 10.0;
/// Highest read rate of the buffer sources (4 octaves up).
pub const MAX_RATE: f64 = 16.0;
/// Level choice of the file source (fractions of the sample rate): highest content of level 0 and highest tolerated moved edge
/// (22 kHz and 28 kHz at 48 kHz; an image of content at `f` folds to `sr - f`, so 28 kHz folds to 20 kHz).
const KANTE_STUFE_0: f64 = 22.0 / 48.0;
const BILD_GRENZE: f64 = 28.0 / 48.0;
/// Shortest window edge: 1 ms (or half the grain).
const RAND_MIN_S: f32 = 0.001;
/// Distance kept from the write head and from the oldest sample (the Hermite read needs n - 1 ..= n + 2).
const ABSTAND: f64 = 4.0;
const RAMPE_N: usize = 1024;
/// Samples over which the input is blended back into the ring buffer after a freeze (about 5 ms).
const NAHT: u32 = 256;

/// Fixed values of a granular node.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Einstellung {
    /// 0 wavetable, 1 puffer, 2 rauschen
    pub quelle: usize,
    /// reference pitch of the buffer sources: `hz == grund` reads at rate 1
    pub grund: f32,
    /// spread of the start interval, 0..1
    pub streuung: f32,
    pub saat: u32,
    /// every source is available and the input `quelle` picks one per grain (set when that input is connected)
    pub mehr: bool,
}

/// Inputs of one voice for one sample.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Eingabe {
    pub hz: f32,
    pub trig: f32,
    pub gate: f32,
    /// grain length in ms
    pub groesse: f32,
    /// grains per second
    pub dichte: f32,
    /// 0..1
    pub pos: f32,
    /// 0..1
    pub pos_zufall: f32,
    /// semitones
    pub tonhoehe: f32,
    /// cent
    pub ton_zufall: f32,
    /// 0..1
    pub breite: f32,
    /// 0 Hann .. 1 nearly rectangular
    pub fenster: f32,
    pub frieren: f32,
    /// spread of the start interval, 0..1
    pub streuung: f32,
    /// source of a grain (0 wavetable, 1 puffer, 2 rauschen, 3 datei), read when `Einstellung::mehr` is set
    pub quelle: f32,
    /// window shape, 0 tukey, 1 trapezoid, 2 raised cosine
    pub form: f32,
    /// most grains this voice may sound at once (the voice's share of the grain budget); 0 = no budget
    pub erlaubt: f32,
    /// share 0..1 of the grains of a ring buffer that play backwards
    pub reverse: f32,
}

impl Default for Eingabe {
    fn default() -> Self {
        Eingabe { hz: 261.6256, trig: 0.0, gate: 1.0, groesse: 80.0, dichte: 20.0, pos: 0.0, pos_zufall: 0.0, tonhoehe: 0.0, ton_zufall: 0.0, breite: 0.0, fenster: 0.0, frieren: 0.0,
                  streuung: 0.0, quelle: 0.0, form: 0.0, erlaubt: 0.0, reverse: 0.0 }
    }
}

/// A sample file as grain source: mono mix of the stereo file in `DATEI_STUFEN` band limited mip levels.
pub struct Datei {
    stufen: Vec<Box<[f32]>>,
    /// frames of level 0
    frames: usize,
}

impl Datei {
    /// Builds the levels from interleaved stereo frames. Allocates; translation only. Level 0 is the mono mix (L + R) / 2, level `k + 1`
    /// is level `k` through a linear phase half-band low pass (Kaiser, stop band from a quarter of the level's rate) decimated by 2, aligned so that
    /// sample `i` of level `k` is at the time of sample `i * 2^k` of level 0. Level choice per grain: see `stufe_fuer`.
    pub fn neu(stereo: &[f32]) -> Datei {
        let frames = stereo.len() / 2;
        let mut stufe0: Vec<f32> = vec![0.0; frames + 2 * RAND_NULL];
        for (i, f) in stereo.chunks_exact(2).enumerate() {
            stufe0[RAND_NULL + i] = 0.5 * (f[0] + f[1]);
        }
        // Kaiser windowed sinc, cut-off 0.225 of the input rate, half of it stored (symmetric)
        let c = HB_TAPS / 2;
        let i0 = |x: f64| { let (mut s, mut t) = (1.0f64, 1.0f64); for k in 1..40 { t *= (x / (2.0 * k as f64)).powi(2); s += t; } s };
        let beta = 8.0f64;
        let mut h: Vec<f64> = (0..=c).map(|j| {
            let j = j as f64;
            let sinc = if j == 0.0 { 2.0 * 0.225 } else { (2.0 * std::f64::consts::PI * 0.225 * j).sin() / (std::f64::consts::PI * j) };
            let u = j / c as f64;
            sinc * i0(beta * (1.0 - u * u).max(0.0).sqrt()) / i0(beta)
        }).collect();
        let summe: f64 = h[0] + 2.0 * h[1..].iter().sum::<f64>();
        h.iter_mut().for_each(|v| *v /= summe);
        let mut stufen = vec![stufe0.into_boxed_slice()];
        let mut n = frames;
        for _ in 1..DATEI_STUFEN {
            let vor = &stufen[stufen.len() - 1];
            let n2 = (n + 1) / 2;
            let mut aus = vec![0.0f32; n2 + 2 * RAND_NULL];
            let at = |k: isize| -> f64 { if k < 0 || k >= n as isize { 0.0 } else { vor[RAND_NULL + k as usize] as f64 } };
            for i in 0..n2 {
                let m = 2 * i as isize;
                let mut a = h[0] * at(m);
                for (j, hj) in h.iter().enumerate().skip(1) {
                    a += hj * (at(m - j as isize) + at(m + j as isize));
                }
                aus[RAND_NULL + i] = a as f32;
            }
            stufen.push(aus.into_boxed_slice());
            n = n2;
        }
        Datei { stufen, frames }
    }

    /// Frames of the file.
    pub fn frames(&self) -> usize { self.frames }

    /// Bytes held by all levels.
    pub fn bytes(&self) -> usize { self.stufen.iter().map(|s| s.len() * 4).sum() }

    /// Level 0..`DATEI_STUFEN` - 1 for a read rate: the finest level `k` whose stop band edge `e_k`, moved up by the rate, stays at or
    /// below 28 kHz at 48 kHz (`BILD_GRENZE` of the rate), so every image that folds back lands at 20 kHz or above and is inaudible.
    /// `e_0` is 22 kHz (the usual top of a recorded file), `e_k` is `sr / 2^(k+1)` for `k >= 1` (the half-band stops above it with
    /// about -80 dB). Consequences: rates up to about 1.27 (+4 semitones) and everything below 1 read level 0 with the full band;
    /// each higher level serves rates up to 1.17 times its power of two and keeps its whole pass band (0.225 sr / 2^(k-1)), so
    /// nothing is cut that the output could still carry except the transition band of the half-band filter. The last level
    /// takes whatever is left.
    #[inline]
    fn stufe_fuer(rate: f64) -> usize {
        let mut k = 0;
        while k + 1 < DATEI_STUFEN {
            let kante = if k == 0 { KANTE_STUFE_0 } else { 0.5 / (1usize << k) as f64 };
            if kante * rate <= BILD_GRENZE { break; }
            k += 1;
        }
        k
    }

    /// Samples of level `k`.
    #[inline]
    fn stufe_laenge(&self, k: usize) -> usize { self.stufen[k].len() - 2 * RAND_NULL }

    /// Level `k` at the position `p` (samples of that level), 4-point Hermite; 0 outside the file.
    #[inline]
    fn lese(&self, k: usize, p: f64) -> f32 {
        let d = &self.stufen[k];
        let n = d.len() - 2 * RAND_NULL;
        if !(p >= 0.0 && p < (n.saturating_sub(1)) as f64) {
            return 0.0;
        }
        let i = p as usize;
        let f = (p - i as f64) as f32;
        let o = i + RAND_NULL;
        let (y0, y1, y2, y3) = (d[o - 1], d[o], d[o + 1], d[o + 2]);
        let c1 = 0.5 * (y2 - y0);
        let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
        let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
        ((c3 * f + c2) * f + c1) * f + y1
    }
}

/// What the grains of a node read: the wavetable, or the ring buffer (recorded input or noise). Shared by all voices.
pub struct Material {
    quelle: usize,
    /// all sources available, picked per grain by the input `quelle`
    mehr: bool,
    /// static noise (source 2 in `mehr` mode; in single source mode the noise lives in the ring buffer), file (source 3)
    rausch: Box<[f32]>,
    datei: Option<Datei>,
    tabelle: Option<std::sync::Arc<Tabelle>>,
    puffer: Box<[f32]>,
    maske: usize,
    /// usable length in samples (the requested `puffer` seconds, at most the ring length)
    nutzbar: f64,
    /// samples written; the newest sample sits at `kopf - 1`
    kopf: u64,
    gefroren: bool,
    /// the shadow ring, its head and which of the two physical rings is the live one (a grain remembers its own)
    shadow: Option<Box<[f32]>>,
    shadow_head: u64,
    side: u8,
    /// shadow position minus live position of the same moment, taken when the freeze began; and the live position from which
    /// both rings hold the same samples
    freeze_offset: f64,
    common_from: f64,
    /// samples left of the blend after a freeze, and the stored sample it starts from
    naht: u32,
    naht_wert: f32,
    rauschen: u32,
    rauschen_start: u32,
    /// raised cosine 0..1 over RAMPE_N steps, plus one guard entry
    rampe: [f32; RAMPE_N + 2],
}

#[inline]
fn endlich(x: f32, sonst: f32) -> f32 { if x.is_finite() { x } else { sonst } }

#[inline]
fn xorshift(z: &mut u32) -> u32 {
    let mut x = *z;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *z = x;
    x
}

/// Uniform in -1..1.
#[inline]
fn bipolar(z: u32) -> f32 { (z >> 8) as f32 * (2.0 / 16_777_216.0) - 1.0 }

/// Ring buffer `d` (power of two length, `maske` = length - 1) at the absolute position `p`, 4-point Hermite.
#[inline]
fn lese_ring(d: &[f32], maske: usize, p: f64) -> f32 {
    let i = p.floor();
    let f = (p - i) as f32;
    let i = i as i64;
    let m = maske;
    let y0 = d[(i.wrapping_sub(1) as usize) & m];
    let y1 = d[(i as usize) & m];
    let y2 = d[(i.wrapping_add(1) as usize) & m];
    let y3 = d[(i.wrapping_add(2) as usize) & m];
    let c1 = 0.5 * (y2 - y0);
    let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    ((c3 * f + c2) * f + c1) * f + y1
}

impl Material {
    /// Builds the source of a node. Allocates (table or ring buffer); call it at translation, never in the audio path.
    pub fn neu(e: &Einstellung, tabelle: usize, puffer_s: f32, sr: f32) -> Material { Self::neu_mit(e, tabelle, puffer_s, sr, None) }

    /// Like `neu`, with the interleaved stereo frames of a sample file (source 3; in `mehr` mode optional: without it source 3 plays the wavetable).
    pub fn neu_mit(e: &Einstellung, tabelle: usize, puffer_s: f32, sr: f32, datei: Option<&[f32]>) -> Material {
        let quelle = if e.mehr { 1 } else { e.quelle.min(QUELLEN.len() - 1) };
        let ring = |puffer_s: f32| {
            let n = (puffer_s.clamp(PUFFER_MIN_S, PUFFER_MAX_S) * sr).ceil().max(16.0) as usize;
            (vec![0.0f32; (n + 8).next_power_of_two()].into_boxed_slice(), n as f64)
        };
        let (tabelle, puffer, nutzbar) = if e.mehr {
            let (p, n) = ring(puffer_s);
            (Some(crate::wavetable::tabelle_eingebaut(tabelle)), p, n)
        } else if quelle == 0 {
            (Some(crate::wavetable::tabelle_eingebaut(tabelle)), vec![0.0f32; 1].into_boxed_slice(), 1.0)
        } else if quelle == 3 {
            (None, vec![0.0f32; 1].into_boxed_slice(), 1.0)
        } else {
            let (p, n) = ring(puffer_s);
            (None, p, n)
        };
        let datei = if quelle == 3 || e.mehr { datei.map(Datei::neu) } else { None };
        let rausch = if e.mehr {
            let (mut r, _) = ring(puffer_s);
            let mut z = (0x3C6E_F372u32 ^ e.saat.wrapping_mul(0x9E37_79B9)).max(1);
            r.iter_mut().for_each(|v| *v = bipolar(xorshift(&mut z)));
            r
        } else {
            vec![0.0f32; 0].into_boxed_slice()
        };
        let s = 0x6A09_E667u32 ^ e.saat.wrapping_mul(0x9E37_79B9);
        let start = if s == 0 { 0x2545_F491 } else { s };
        let mut m = Material {
            quelle,
            mehr: e.mehr,
            rausch,
            datei,
            tabelle,
            maske: puffer.len() - 1,
            puffer,
            nutzbar,
            kopf: 0,
            gefroren: false,
            shadow: None,
            shadow_head: 0,
            side: 0,
            freeze_offset: 0.0,
            common_from: 0.0,
            naht: 0,
            naht_wert: 0.0,
            rauschen: start,
            rauschen_start: start,
            rampe: std::array::from_fn(|j| {
                let u = (j.min(RAMPE_N) as f64) / RAMPE_N as f64;
                (0.5 - 0.5 * (std::f64::consts::PI * u).cos()) as f32
            }),
        };
        m.zuruecksetzen();
        m
    }

    /// Gives a recording buffer (source 1) its shadow ring. Allocates; translation only.
    pub fn add_shadow(&mut self) {
        if self.quelle == 1 {
            self.shadow = Some(vec![0.0f32; self.puffer.len()].into_boxed_slice());
        }
    }

    /// Back to the state after `neu`: buffer empty (or filled with the same noise), head at 0. Does not allocate.
    pub fn zuruecksetzen(&mut self) {
        if let Some(s) = self.shadow.as_mut() {
            s.iter_mut().for_each(|v| *v = 0.0);
        }
        self.shadow_head = 0;
        self.side = 0;
        self.freeze_offset = 0.0;
        self.common_from = 0.0;
        self.kopf = 0;
        self.gefroren = false;
        self.naht = 0;
        self.rauschen = self.rauschen_start;
        if self.quelle == 2 {
            // filled from the start, so grains find noise at every position from the first note on
            for v in self.puffer.iter_mut() {
                *v = bipolar(xorshift(&mut self.rauschen));
            }
        } else {
            self.puffer.iter_mut().for_each(|v| *v = 0.0);
        }
    }

    pub fn quelle(&self) -> usize { self.quelle }

    /// Bytes held by the table or the ring buffer.
    pub fn bytes(&self) -> usize { self.shadow.as_ref().map_or(0, |s| s.len() * 4) + self.puffer.len() * 4 + self.rausch.len() * 4 +self.datei.as_ref().map_or(0, |d| d.bytes()) + self.tabelle.as_ref().map_or(0, |t| t.bytes()) }

    /// Frames of the sample file of this node (0 without one).
    pub fn datei_frames(&self) -> usize { self.datei.as_ref().map_or(0, |d| d.frames()) }

    /// One sample of the node's input (sum over the voices) and the freeze state; runs once per sample before the voices.
    #[inline]
    pub fn schreibe(&mut self, x: f32, frieren: bool) {
        if self.gefroren && !frieren && self.quelle == 1 && self.kopf > 0 {
            // with a shadow ring the two change places: the shadow ran all along, the frozen one records on from its last sample
            if let Some(s) = self.shadow.as_mut() {
                std::mem::swap(s, &mut self.puffer);
                std::mem::swap(&mut self.shadow_head, &mut self.kopf);
                self.side ^= 1;
                self.naht = NAHT;
                self.naht_wert = s[(self.shadow_head.wrapping_sub(1) as usize) & self.maske];
                self.common_from = self.kopf as f64 + NAHT as f64;
            } else {
                self.naht = NAHT;
                self.naht_wert = self.puffer[(self.kopf as usize - 1) & self.maske];
            }
        }
        if frieren && !self.gefroren {
            self.freeze_offset = self.shadow_head as f64 - self.kopf as f64;
        }
        self.gefroren = frieren;
        if self.quelle == 0 || self.quelle == 3 {
            return;
        }
        if let Some(s) = self.shadow.as_mut() {
            // the seam belongs to the ring that was frozen: that is the shadow after the change
            let mut v = endlich(x, 0.0).clamp(-8.0, 8.0);
            if self.naht > 0 {
                v += (self.naht_wert - v) * (self.naht as f32 / NAHT as f32);
                self.naht -= 1;
            }
            s[(self.shadow_head as usize) & self.maske] = if v.abs() < 1e-30 { 0.0 } else { v };
            self.shadow_head = self.shadow_head.wrapping_add(1);
        }
        if frieren {
            return;
        }
        let v = if self.quelle == 2 {
            bipolar(xorshift(&mut self.rauschen))
        } else {
            let mut x = endlich(x, 0.0).clamp(-8.0, 8.0);
            if self.naht > 0 && self.shadow.is_none() {
                x += (self.naht_wert - x) * (self.naht as f32 / NAHT as f32);
                self.naht -= 1;
            }
            if x.abs() < 1e-30 { 0.0 } else { x }
        };
        self.puffer[(self.kopf as usize) & self.maske] = v;
        self.kopf = self.kopf.wrapping_add(1);
    }

    /// Ring buffer at the absolute position `p` (samples since the start; may be negative early on), 4-point Hermite.
    #[cfg(test)]
    fn lese_puffer(&self, p: f64) -> f32 { lese_ring(&self.puffer, self.maske, p) }

    /// The ring a grain of `side` reads: its samples, its head and whether that head stands still.
    #[inline]
    fn ring(&self, side: u8) -> (&[f32], u64, bool) {
        match &self.shadow {
            Some(s) if side != self.side => (s, self.shadow_head, false),
            _ => (&self.puffer, self.kopf, self.gefroren),
        }
    }

    /// Raised cosine at `u` in 0..1 (linear between table entries).
    #[inline]
    fn rampe(&self, u: f32) -> f32 {
        let x = u.clamp(0.0, 1.0) * RAMPE_N as f32;
        let i = (x as usize).min(RAMPE_N);
        let a = self.rampe[i];
        a + (self.rampe[i + 1] - a) * (x - i as f32)
    }
}

/// One grain. `rest == 0` marks a free slot.
#[derive(Clone, Copy, Debug, Default)]
struct Korn {
    rest: u32,
    alter: u32,
    laenge: u32,
    rand: f32,
    inv_rand: f32,
    gl: f32,
    gr: f32,
    // wavetable source
    phase: u32,
    inc: u32,
    stufe: usize,
    frame: f32,
    // buffer sources
    lese: f64,
    rate: f64,
    /// reading path: 0 wavetable, 1 ring buffer, 2 static noise, 3 file (level `stufe`)
    art: u8,
    /// which physical ring it was started on (`Material::side`)
    side: u8,
    /// window shape and the shaping power of the raised cosine (0..2)
    form: u8,
    pot: f32,
}

impl Korn {
    /// Window value of the current sample.
    #[inline]
    fn fenster(&self, m: &Material) -> f32 {
        let a = self.alter as f32;
        let b = (self.laenge - self.alter) as f32;
        let (e, kante) = if a < self.rand { (a * self.inv_rand, true) } else if b < self.rand { (b * self.inv_rand, true) } else { (1.0, false) };
        match self.form {
            // Tukey: raised cosine edges, flat between
            0 => if kante { m.rampe(e) } else { 1.0 },
            // trapezoid: linear edges
            1 => e,
            // raised cosine over the whole grain (the edges are half the grain), narrowed by `pot` 0..2: w, w^2, w^3
            _ => {
                let w = if kante { m.rampe(e) } else { 1.0 };
                let w2 = w * w;
                if self.pot < 1.0 { w + (w2 - w) * self.pot } else { w2 + (w2 * w - w2) * (self.pot - 1.0) }
            }
        }
    }
}

/// State of one voice: its grain pool and start clock.
#[derive(Clone, Copy, Debug)]
pub struct Stimme {
    k: [Korn; MAX_KOERNER],
    /// start clock: grows by `dichte / sr` per sample, a grain starts when it reaches `ziel`
    takt: f64,
    ziel: f64,
    zufall: u32,
    pos_halt: f32,
    gefroren: bool,
    /// `trig` was high on the previous sample (edge detection)
    trig_vorher: bool,
    /// grains started and grains dropped for want of a free slot (diagnosis, tests)
    pub gestartet: u64,
    pub verworfen: u64,
}

impl Stimme {
    /// Fresh voice `stimme` of a node with seed `e.saat`.
    pub fn neu(stimme: usize, e: &Einstellung) -> Stimme {
        let s = 0x9E37_79B9u32 ^ (stimme as u32 + 1).wrapping_mul(0x85EB_CA6B) ^ e.saat.wrapping_mul(0xC2B2_AE35);
        Stimme {
            k: [Korn::default(); MAX_KOERNER],
            takt: 1.0,
            ziel: 1.0,
            zufall: if s == 0 { 0x2545_F491 } else { s },
            pos_halt: 0.0,
            gefroren: false,
            trig_vorher: false,
            gestartet: 0,
            verworfen: 0,
        }
    }

    /// Grains sounding now.
    pub fn aktive(&self) -> usize { self.k.iter().filter(|g| g.rest > 0).count() }

    #[inline]
    fn zahl(&mut self) -> u32 { xorshift(&mut self.zufall) }

    /// Starts a grain (or drops it when the pool is full). The random numbers are drawn first, so the sequence does not
    /// depend on the pool state.
    #[inline]
    fn starte(&mut self, m: &Material, e: &Einstellung, sr: f32, x: &Eingabe, pos: f32) {
        let (u_pos, u_ton, u_pan, phase) = (bipolar(self.zahl()), bipolar(self.zahl()), bipolar(self.zahl()), self.zahl());
        // drawn only when asked for, so the random sequence of a graph without `reverse` stays as it was
        let anteil = endlich(x.reverse, 0.0).clamp(0.0, 1.0);
        let rueck = anteil > 0.0 && 0.5 * bipolar(self.zahl()) + 0.5 < anteil;
        // the voice's share of the grain budget is a hard cap too: a start above it is dropped, a sounding grain is never cut
        let cap = if x.erlaubt > 0.0 { (x.erlaubt as usize).min(MAX_KOERNER) } else { MAX_KOERNER };
        if self.aktive() >= cap {
            self.verworfen += 1;
            return;
        }
        let Some(g) = self.k.iter_mut().find(|g| g.rest == 0) else {
            self.verworfen += 1;
            return;
        };
        self.gestartet += 1;
        let groesse = endlich(x.groesse, GROESSE_MIN_MS).clamp(GROESSE_MIN_MS, GROESSE_MAX_MS);
        let laenge = ((groesse * 0.001 * sr).round() as u32).max(2);
        let fenster = endlich(x.fenster, 0.0).clamp(0.0, 1.0);
        let form = (endlich(x.form, 0.0).round().clamp(0.0, (FORMEN.len() - 1) as f32)) as u8;
        let halb = 0.5 * laenge as f32;
        let rand = if form == 2 { halb } else { ((0.5 - 0.45 * fenster) * laenge as f32).max((RAND_MIN_S * sr).min(halb)).min(halb) };
        let cent = endlich(x.tonhoehe, 0.0).clamp(-MAX_TONHOEHE, MAX_TONHOEHE) as f64 * 100.0
            + (endlich(x.ton_zufall, 0.0).clamp(0.0, MAX_TON_ZUFALL) * u_ton) as f64;
        let verhaeltnis = (cent / 1200.0).exp2();
        let pan = endlich(x.breite, 0.0).clamp(0.0, 1.0) * u_pan;
        let w = std::f32::consts::FRAC_PI_4 * (1.0 + pan);
        let dichte = endlich(x.dichte, 0.0).clamp(0.0, MAX_DICHTE);
        let pegel = 1.0 / (dichte * groesse * 0.001).max(1.0).sqrt();
        let p = (pos + endlich(x.pos_zufall, 0.0).clamp(0.0, 1.0) * u_pos).clamp(0.0, 1.0);
        let hz = x.hz as f64;
        // reading path: one source in single source mode, the input `quelle` in `mehr` mode (3 without a file falls back to the wavetable)
        let art: u8 = if m.mehr {
            match (endlich(x.quelle, 0.0).round().clamp(0.0, 3.0)) as u8 {
                0 => 0,
                1 => 1,
                2 => 2,
                _ => if m.datei.is_some() { 3 } else { 0 },
            }
        } else if m.quelle == 3 {
            3
        } else if m.tabelle.is_some() {
            0
        } else {
            1
        };
        *g = Korn {
            rest: laenge,
            alter: 0,
            laenge,
            rand,
            inv_rand: 1.0 / rand,
            gl: std::f32::consts::SQRT_2 * w.cos() * pegel,
            gr: std::f32::consts::SQRT_2 * w.sin() * pegel,
            art,
            side: m.side,
            form,
            pot: 2.0 * fenster,
            ..Korn::default()
        };
        match art {
            0 => {
                let t = m.tabelle.as_ref().expect("wavetable source without a table");
                let inc = (hz * verhaeltnis / sr as f64).clamp(0.0, 0.5);
                g.inc = (inc * 4_294_967_296.0) as u32;
                g.stufe = t.stufe(inc as f32, sr);
                g.phase = phase;
                g.frame = p * (t.frames - 1) as f32;
            }
            3 => {
                let Some(d) = m.datei.as_ref() else {
                    // no file: this grain is silent
                    g.rest = 0;
                    return;
                };
                let r = (hz / e.grund as f64 * verhaeltnis).clamp(0.0, MAX_RATE);
                let k = Datei::stufe_fuer(r);
                let s = (1usize << k) as f64;
                g.stufe = k;
                g.rate = r / s;
                // the whole grain stays inside the file: the latest start leaves `rate * length` samples before the last one, so
                // the read never jumps to the zero past the end in the middle of the window (a file shorter than the grain starts at 0)
                let letzte = (d.stufe_laenge(k).saturating_sub(2)) as f64;
                let spaet = (letzte - g.rate * laenge as f64).max(0.0);
                g.lese = ((p as f64 * (d.frames.saturating_sub(1)) as f64) / s).min(spaet);
            }
            _ => {
                let r = (hz / e.grund as f64 * verhaeltnis).clamp(0.0, MAX_RATE);
                let l = laenge as f64;
                // a recording buffer that is not full yet spans what was recorded so far: pos 1 is the oldest recorded sample
                let (kopf, n, frozen) = if art == 2 {
                    // static noise buffer of `mehr` mode: read like a frozen buffer that is full
                    (m.rausch.len() as f64, m.nutzbar, true)
                } else {
                    (m.kopf as f64, if m.quelle == 1 { m.nutzbar.min(m.kopf as f64) } else { m.nutzbar }, m.gefroren)
                };
                // offset behind the newest sample over the grain: d(t) = d0 + (1 - r) t live, d0 - r t frozen (backwards: d0 + (1 + r) t
                // and d0 + r t); keep it in ABSTAND ..= n - ABSTAND for the whole grain
                let (unten, oben) = match (rueck, frozen) {
                    (false, true) => (ABSTAND + r * l, n - ABSTAND),
                    (false, false) => (ABSTAND + ((r - 1.0) * l).max(0.0), n - ABSTAND - ((1.0 - r) * l).max(0.0)),
                    (true, true) => (ABSTAND, n - ABSTAND - r * l),
                    (true, false) => (ABSTAND, n - ABSTAND - (1.0 + r) * l),
                };
                let d0 = if unten > oben { unten.min(n - ABSTAND) } else { (p as f64 * n).clamp(unten, oben) };
                g.lese = kopf - 1.0 - d0;
                g.rate = if rueck { -r } else { r };
            }
        }
    }

    /// One sample of this voice: (left, right).
    #[inline]
    pub fn prozess(&mut self, m: &Material, e: &Einstellung, sr: f32, x: Eingabe) -> (f32, f32) {
        let pos_ein = endlich(x.pos, 0.0).clamp(0.0, 1.0);
        let frieren = x.frieren > 0.5;
        if frieren && !self.gefroren {
            self.pos_halt = pos_ein;
        }
        self.gefroren = frieren;
        // the wavetable and file sources hold their position while frozen; the buffer sources freeze their content instead
        let pos = if frieren && (m.quelle == 0 || m.quelle == 3 || m.mehr) { self.pos_halt } else { pos_ein };
        // a rising edge starts a grain at once; a held level is one edge, not a start per sample
        let hoch = x.trig > 0.5;
        if hoch && !self.trig_vorher {
            self.takt = self.ziel;
        }
        self.trig_vorher = hoch;
        let mut dichte = endlich(x.dichte, 0.0).clamp(0.0, MAX_DICHTE);
        // grain budget: the voice's share caps the overlap (density x length); the density scales down to 95 % of the cap so the
        // level stays (the grain gain follows the scaled density) and the hard cap in `starte` only catches the jitter
        let mut x = x;
        if x.erlaubt > 0.0 {
            let ueb = dichte * endlich(x.groesse, GROESSE_MIN_MS).clamp(GROESSE_MIN_MS, GROESSE_MAX_MS) * 0.001;
            let ziel_ueb = x.erlaubt.min(MAX_KOERNER as f32) * 0.95;
            if ueb > ziel_ueb {
                dichte *= ziel_ueb / ueb;
            }
            x.dichte = dichte;
        }
        if x.gate > 0.5 && x.hz > 0.0 && x.hz.is_finite() && dichte > 0.0 {
            if self.takt >= self.ziel {
                self.takt -= self.ziel;
                self.ziel = 1.0 + (endlich(x.streuung, 0.0).clamp(0.0, 1.0) * bipolar(self.zahl())) as f64;
                self.starte(m, e, sr, &x, pos);
            }
            self.takt += dichte as f64 / sr as f64;
        } else {
            // the next grain starts as soon as the voice is active again
            self.takt = self.ziel;
        }
        let (mut l, mut r) = (0.0f32, 0.0f32);
        for g in self.k.iter_mut().filter(|g| g.rest > 0) {
            let y = match g.art {
                0 => {
                    let t = m.tabelle.as_ref().expect("wavetable grain without a table");
                    let y = t.lese(g.stufe, g.phase, g.frame);
                    g.phase = g.phase.wrapping_add(g.inc);
                    y * g.fenster(m)
                }
                3 => {
                    let y = m.datei.as_ref().map_or(0.0, |d| d.lese(g.stufe, g.lese));
                    g.lese += g.rate;
                    y * g.fenster(m)
                }
                2 => {
                    let y = lese_ring(&m.rausch, m.rausch.len() - 1, g.lese);
                    g.lese += g.rate;
                    y * g.fenster(m)
                }
                _ => {
                    // a grain that would run into the head that stands carries on in the shadow ring, which holds the same
                    // samples and goes on recording: nothing to hear
                    if m.shadow.is_some() && g.side == m.side && m.gefroren && g.lese >= m.common_from && g.lese + g.rate > m.kopf as f64 - 3.0 {
                        g.side ^= 1;
                        g.lese += m.freeze_offset;
                    }
                    let (ring, head, still) = m.ring(g.side);
                    let y = lese_ring(ring, m.maske, g.lese);
                    // without that, a grain started on the running buffer turns at the head when the recording stops (the Hermite
                    // read needs two samples beyond its position); a grain started frozen never gets there. A grain left on the
                    // other ring turns at that ring's head
                    if (still || g.side != m.side) && g.lese + g.rate > head as f64 - 3.0 {
                        g.rate = -g.rate;
                    }
                    g.lese += g.rate;
                    y * g.fenster(m)
                }
            };
            g.alter += 1;
            g.rest -= 1;
            l += y * g.gl;
            r += y * g.gr;
        }
        (l, r)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f32 = 48_000.0;

    fn einstellung(quelle: usize) -> Einstellung { Einstellung { quelle, grund: 261.6256, streuung: 0.0, saat: 0, mehr: false } }

    /// Runs one voice for `n` samples and returns (started, dropped, largest number of sounding grains).
    fn zaehle(quelle: usize, sr: f32, x: Eingabe, streuung: f32, n: usize) -> (u64, u64, usize) {
        let e = einstellung(quelle);
        let x = Eingabe { streuung, ..x };
        let mut m = Material::neu(&e, 3, 1.0, sr);
        let mut v = Stimme::neu(0, &e);
        let mut spitze = 0;
        for _ in 0..n {
            m.schreibe(0.0, false);
            v.prozess(&m, &e, sr, x);
            spitze = spitze.max(v.aktive());
        }
        (v.gestartet, v.verworfen, spitze)
    }

    #[test]
    fn kornzahl_folgt_der_dichte() {
        // regular starts: in n samples exactly floor((n - 1) * dichte / sr) + 1 starts (the first at sample 0); with an
        // overlap below the pool none is dropped
        for (sr, dichte, groesse) in [(48_000.0, 20.0, 80.0), (44_100.0, 1000.0, 5.0), (48_000.0, 7.3, 1000.0), (96_000.0, 333.0, 30.0), (44_100.0, 0.5, 100.0)] {
            let n = 3 * sr as usize;
            let x = Eingabe { dichte, groesse, ..Eingabe::default() };
            let (start, weg, spitze) = zaehle(1, sr, x, 0.0, n);
            let soll = ((n - 1) as f64 * dichte as f64 / sr as f64).floor() as u64 + 1;
            println!("MESS grain count sr {sr} density {dichte}/s size {groesse} ms over 3 s: {start} started (expected {soll}), {weg} dropped, peak {spitze} sounding");
            assert_eq!(start + weg, soll, "sr {sr} density {dichte}");
            assert_eq!(weg, 0, "overlap {} below the pool, nothing may be dropped", dichte * groesse / 1000.0);
            assert!(spitze <= (dichte * groesse / 1000.0).ceil() as usize + 1);
        }
    }

    #[test]
    fn gehaltener_trig_startet_nur_ein_korn_an_der_flanke() {
        // a held trig is one rising edge, not a start per sample: over 4000 samples at 20/s the density clock starts 2 grains (samples 0 and 2400),
        // the edge at sample 0 adds none (the clock starts one there anyway). Before the fix every high sample started a grain: 32 started, 3968 dropped.
        let e = einstellung(0);
        let mut m = Material::neu(&e, 3, 1.0, SR);
        let mut v = Stimme::neu(0, &e);
        let mut lauf = |v: &mut Stimme, trig: f32, n: usize| {
            for _ in 0..n {
                m.schreibe(0.0, false);
                v.prozess(&m, &e, SR, Eingabe { trig, ..Eingabe::default() });
            }
        };
        lauf(&mut v, 1.0, 4000);
        println!("MESS held trig over 4000 samples: {} started, {} dropped, {} sounding", v.gestartet, v.verworfen, v.aktive());
        assert_eq!((v.gestartet, v.verworfen), (2, 0));
        // released, then a one-sample pulse: exactly one more grain at once (the trig restarts the clock, so the next clock start is at 4100 + 2400 = 6500)
        lauf(&mut v, 0.0, 100);
        assert_eq!(v.gestartet, 2);
        lauf(&mut v, 1.0, 1);
        assert_eq!((v.gestartet, v.verworfen), (3, 0));
        lauf(&mut v, 0.0, 100);
        assert_eq!(v.gestartet, 3);
        // a second held phase is a second edge: one grain at its first sample, none after
        lauf(&mut v, 1.0, 300);
        assert_eq!((v.gestartet, v.verworfen), (4, 0));
    }

    #[test]
    fn kornzahl_mit_streuung_im_mittel() {
        // spread intervals keep the mean: 50/s over 20 s with streuung 0.8 gives 1000 starts within 5 %
        let x = Eingabe { dichte: 50.0, groesse: 20.0, ..Eingabe::default() };
        let (start, weg, _) = zaehle(2, SR, x, 0.8, 20 * SR as usize);
        println!("MESS grain count with streuung 0.8, 50/s over 20 s: {}", start + weg);
        assert!(((start + weg) as f64 - 1000.0).abs() <= 50.0, "{} starts, expected 1000 +- 50", start + weg);
    }

    #[test]
    fn voller_pool_verwirft_und_bleibt_begrenzt() {
        // overlap 400/s * 0.1 s = 40 > 16: the pool is full all the time, every start is either a grain or a drop
        let x = Eingabe { dichte: 400.0, groesse: 100.0, ..Eingabe::default() };
        let n = 2 * SR as usize;
        let (start, weg, spitze) = zaehle(0, SR, x, 0.0, n);
        let soll = ((n - 1) as f64 * 400.0 / SR as f64).floor() as u64 + 1;
        println!("MESS full pool: {start} started, {weg} dropped of {soll}, peak {spitze}");
        assert_eq!(start + weg, soll);
        assert_eq!(spitze, MAX_KOERNER);
        assert!(weg > 0);
    }

    #[test]
    fn fenster_beginnt_bei_null_und_ist_symmetrisch() {
        let e = einstellung(0);
        let m = Material::neu(&e, 3, 1.0, SR);
        for (laenge, rand) in [(4800u32, 2400.0f32), (4800, 240.0), (96, 48.0)] {
            let mut g = Korn { laenge, rest: laenge, rand, inv_rand: 1.0 / rand, ..Korn::default() };
            let w: Vec<f32> = (0..laenge).map(|a| { g.alter = a; g.fenster(&m) }).collect();
            assert_eq!(w[0], 0.0, "first sample must be 0");
            for a in 1..laenge as usize {
                // w(a) = w(laenge - a): the window is symmetric around laenge / 2
                assert!((w[a] - w[laenge as usize - a]).abs() < 1e-6, "asymmetric at {a}");
            }
            let mitte = w[laenge as usize / 2];
            assert!((mitte - 1.0).abs() < 1e-6, "centre {mitte}");
            // the raised cosine of the table against the formula
            for a in 0..rand as usize {
                let soll = 0.5 - 0.5 * (std::f64::consts::PI * a as f64 / rand as f64).cos();
                assert!((w[a] as f64 - soll).abs() < 3e-6, "edge sample {a}: {} vs {soll}", w[a]);
            }
        }
    }

    #[test]
    fn rauschen_und_puffer_ohne_subnormale() {
        let e = einstellung(1);
        let mut m = Material::neu(&e, 0, 0.1, SR);
        // 1e-39 is a subnormal f32, 1e-33 a normal value below the flush threshold
        for i in 0..10_000 {
            m.schreibe([1e-39, -1e-39, 1e-33, 0.0][i % 4], false);
        }
        assert!(m.puffer.iter().all(|v| *v == 0.0 || v.is_normal()), "a subnormal was recorded");
        m.schreibe(f32::NAN, false);
        m.schreibe(f32::INFINITY, false);
        assert!(m.puffer.iter().all(|v| v.is_finite() && v.abs() <= 8.0));
    }

    #[test]
    fn hermite_zwischen_den_stuetzstellen() {
        // a 2 kHz sine read at fractional positions: Catmull-Rom is off by at most 2.9e-4 there (linear: 8.5e-3)
        let e = einstellung(1);
        let mut m = Material::neu(&e, 0, 0.1, SR);
        let w = 2.0 * std::f64::consts::PI * 2000.0 / SR as f64;
        for i in 0..1000 {
            m.schreibe((w * i as f64).sin() as f32, false);
        }
        let mut schlimmst = 0.0f64;
        for k in 10..990 {
            let p = k as f64 + (k as f64 * 0.618_034).fract();
            schlimmst = schlimmst.max((m.lese_puffer(p) as f64 - (w * p).sin()).abs());
        }
        println!("MESS Hermite read of a 2 kHz sine between samples: largest error {schlimmst:.2e}");
        assert!(schlimmst < 5e-4, "interpolation error {schlimmst}");
    }

    #[test]
    fn hermite_trifft_stuetzstellen() {
        let e = einstellung(1);
        let mut m = Material::neu(&e, 0, 0.1, SR);
        for i in 0..1000 {
            m.schreibe((i as f32 * 0.01).sin(), false);
        }
        for i in 10..990 {
            assert_eq!(m.lese_puffer(i as f64), (i as f32 * 0.01).sin());
        }
    }
}
