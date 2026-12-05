//! `rueckwaerts` block: reverse delay with feedback, one stereo sum point (spec docs/superpowers/specs/2026-12-04-baukasten-nodes.md).
//!
//! Per side a ring buffer is written forward. Two read heads, half a segment apart, each play the last completed segment of `zeit`
//! backward (read index `S - 1 - t` while the write index is `S + t`, so the delay grows by 2 per sample: up to `2 * zeit`, which is why the
//! buffer holds `2 * max`). Each head runs under a raised-cosine window (`fenster`); two windows half a segment apart sum to 1, so the
//! segment joins do not click (the weights are normalised by their sum, which is 1 while `zeit` stays put).
//! `zeit` is latched when a head starts a segment, so moving the knob never tears a running segment. The reversed
//! output times `fb` is added to the write input (reversed twice plays forward again). Segments are whole samples (even, so the half segment
//! is a whole number), the reads are therefore exact and need no interpolation. Dry is the summed input, undelayed: at `mix <= 0` the input
//! passes bit-exactly. All memory is allocated in `neu`; `prozess` and `zuruecksetzen` allocate nothing.
use crate::leitung::GRENZE;

/// Largest `max` (ms) a buffer can be sized for
pub const MAX_MS_GRENZE: f32 = 8000.0;
/// Shortest segment in ms
pub const ZEIT_MIN_MS: f32 = 20.0;
/// Feedback limit (as `echo::FB_MAX`, a little below it)
pub const FB_MAX: f32 = 0.95;
/// smaller than that is written as 0 (denormals)
const NULL: f32 = 1e-30;

/// Continuous inputs of the node (the graph reads them from voice 0 per sample)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RueckParam {
    /// segment length in ms, 20..max (latched at each segment start)
    pub zeit: f32,
    /// feedback of the reversed output, 0..0.95
    pub fb: f32,
    /// 0..1, 0 passes the summed input through bit-exactly
    pub mix: f32,
}

impl Default for RueckParam {
    fn default() -> Self {
        RueckParam { zeit: 500.0, fb: 0.3, mix: 0.5 }
    }
}

/// Raised-cosine window at position `t` of a segment of `l` samples; `fenster(t, l) + fenster((t + l / 2) % l, l) = 1` for even `l`.
#[inline]
pub fn fenster(t: usize, l: usize) -> f32 {
    (0.5 * (1.0 - (2.0 * std::f64::consts::PI * t as f64 / l as f64).cos())) as f32
}

/// One read head: `l` is the length of its current segment, `t` the position in it (`t >= l` = the segment is over)
#[derive(Clone, Copy)]
struct Kopf {
    l: usize,
    t: usize,
}

pub struct RueckBlock {
    sr: f32,
    /// longest segment in samples
    max: usize,
    buf: [Vec<f32>; 2],
    maske: usize,
    pos: usize,
    kopf: [Kopf; 2],
    /// reversed output of the last sample, fed back
    nass: [f32; 2],
    spitze: crate::spitze::Spitze,
}

fn sauber(v: f32, lo: f32, hi: f32, vor: f32) -> f32 {
    if v.is_finite() { v.clamp(lo, hi) } else { vor }
}

impl RueckBlock {
    /// `max_ms` is clamped to 20..8000 ms
    pub fn neu(sr: f32, max_ms: f32) -> Self {
        let max_ms = sauber(max_ms, ZEIT_MIN_MS, MAX_MS_GRENZE, 4000.0);
        let max = Self::segment(sr, max_ms, max_ms);
        let kapazitaet = (2 * max + 4).next_power_of_two();
        let mut b = RueckBlock {
            sr,
            max,
            buf: [vec![0.0; kapazitaet], vec![0.0; kapazitaet]],
            maske: kapazitaet - 1,
            pos: 0,
            kopf: [Kopf { l: 0, t: 0 }; 2],
            nass: [0.0; 2],
            spitze: Default::default(),
        };
        b.zuruecksetzen();
        b
    }

    /// segment length in whole, even samples for `zeit_ms`, within 20 ms ..= `max_ms`
    fn segment(sr: f32, zeit_ms: f32, max_ms: f32) -> usize {
        let ms = sauber(zeit_ms, ZEIT_MIN_MS, max_ms.max(ZEIT_MIN_MS), 500.0).min(max_ms.max(ZEIT_MIN_MS));
        (((ms * sr * 0.001) as usize) & !1).max(2)
    }

    /// capacity of one side's ring buffer in samples (for the memory bound test)
    pub fn speicher_samples(&self) -> usize {
        self.buf[0].len()
    }

    pub fn zuruecksetzen(&mut self) {
        self.buf.iter_mut().for_each(|b| b.iter_mut().for_each(|v| *v = 0.0));
        self.pos = 0;
        self.nass = [0.0; 2];
        // both heads are over: the first starts a segment at the first sample (it latches the live `zeit`), the second half a segment later
        self.kopf = [Kopf { l: 0, t: 0 }; 2];
    }

    /// One sample: (left, right) = dry, or dry and the reversed signal crossfaded by `mix`
    pub fn prozess(&mut self, l: f32, r: f32, p: &RueckParam) -> (f32, f32) {
        let fb = sauber(p.fb, 0.0, FB_MAX, 0.0);
        let mix = sauber(p.mix, 0.0, 1.0, 0.0);
        let zeit = self.segment_neu(p.zeit);
        // A head starts its next segment (and latches `zeit`) once its own is over and the other head is past the half of its segment.
        // With a constant `zeit` that is exactly half a segment apart; after a `zeit` move the heads keep this order, the windows
        // then differ in length and the weights are normalised below, so the mix never swells or drops out.
        for k in 0..2 {
            let (me, other) = (self.kopf[k], self.kopf[1 - k]);
            if me.t >= me.l && other.t >= other.l / 2 {
                self.kopf[k] = Kopf { l: zeit, t: 0 };
            }
        }
        let gew: [f32; 2] = std::array::from_fn(|k| if self.kopf[k].t < self.kopf[k].l { fenster(self.kopf[k].t, self.kopf[k].l) } else { 0.0 });
        let summe = gew[0] + gew[1];
        let gew = if summe > 1e-9 { [gew[0] / summe, gew[1] / summe] } else { [0.0; 2] };
        self.pos = (self.pos + 1) & self.maske;
        let (pos, maske) = (self.pos, self.maske);
        let mut nass = [0.0f32; 2];
        for (s, (&ein, buf)) in [l, r].iter().zip(self.buf.iter_mut()).enumerate() {
            let w = ein + fb * self.nass[s];
            self.spitze.merke(w);
            let w = if w.is_finite() { w.clamp(-GRENZE, GRENZE) } else { 0.0 };
            buf[pos] = if w.abs() < NULL { 0.0 } else { w };
            for (k, kopf) in self.kopf.iter().enumerate() {
                if gew[k] != 0.0 {
                    nass[s] += gew[k] * buf[pos.wrapping_sub(2 * kopf.t + 1) & maske];
                }
            }
        }
        self.nass = nass;
        for k in self.kopf.iter_mut() {
            k.t = (k.t + 1).min(k.l);
        }
        if mix <= 0.0 {
            (l, r)
        } else {
            (l * (1.0 - mix) + nass[0] * mix, r * (1.0 - mix) + nass[1] * mix)
        }
    }

    /// The device slept `n` samples (V3): each head moves on by `n` samples inside its segment (the heads stay half a segment apart); the
    /// buffers hold silence (the stage fed zeros for longer than the ring), so only the position matters.
    pub fn nach_schlaf(&mut self, n: u64) {
        for k in self.kopf.iter_mut() {
            if k.l > 0 {
                k.t = ((k.t.min(k.l) as u64 + n) % k.l as u64) as usize;
            }
        }
    }

    fn segment_neu(&self, zeit_ms: f32) -> usize {
        let ms_max = self.max as f32 * 1000.0 / self.sr;
        Self::segment(self.sr, zeit_ms, ms_max).min(self.max)
    }
}

impl crate::spitze::Gedaechtnis for RueckBlock {
    fn spitze_nehmen(&mut self) -> f32 { self.spitze.nehmen() }
    fn spitze_zaehle(&mut self, ja: bool) { self.spitze.zaehle(ja) }
    fn spitze_schalte(&mut self, an: bool) { self.spitze.schalte(an) }
}
