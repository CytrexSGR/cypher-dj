//! LFO je Stimme, −1..1, Rate in Hz. Formen: 0 Sinus, 1 Dreieck, 2 Säge steigend, 3 Rechteck, 4 Zufall (neuer Wert je
//! Periode). Nicht bandbegrenzt, gedacht für langsame Modulation. Ohne `neustart` laufen alle Stimmen phasengleich
//! (gleicher Start, gleiche Rate); mit `neustart` = 1 beginnt die Periode bei jedem Anschlag der Stimme neu.
//! Taktsynchron mit dem Wert `takt` (Beats je Periode, S3c): die Phase kommt dann aus dem Host-Beat (`Programm::setze_takt`).
//! S21: `takt` reaches 256 beats; `versatz` shifts the phase origin to a beat, `einmal` = 1 runs the phase 0..1 once and then
//! holds the end value (an arrangement-length ramp). Both need `takt` > 0 and make the output a pure function of the beat.
//!
//! LOWLINE extension (everything below is off or absent in an old graph, which renders bit for bit as before):
//!  * forms 5..9: 5 `fall` (falling saw, 1 - 2t), 6 `fall3` (three falling saws per period, start +1), 7 `mix3` (saw, saw, triangle,
//!    a third of the period each, start +1), 8 `rise3` (three rising ramps, start -1), 9 `noise` (a new value per sample from the
//!    LFO's own stream). All -1..1. A skipped branch (`phase_nur`, `weiter`) leaves the noise stream alone: it has no phase memory.
//!  * `phase` (period fraction) shifts the origin in free run and in beat mode, `taktneustart` puts the beat origin at the beat of the last
//!    rising edge of the voice's trigger (a held gate restarts once; the free-run `neustart` stays level-driven as before), `bl` band-limits the edge forms with a table BLEP of their own (`blep_lfo`) and a two-point BLAMP for
//!    the kinks of `mix3`. In free run the random value of form 4 still follows the accumulator's wrap, not the shifted one.
//!
//! RAWLINE extension (forms 10..14 and the input `spiegel`; old graphs never reach it):
//!  * 10 `duck` (a quadratic swell from -1 to +1 over the first half, then +1; a jump to -1 at phase 0), 11 `duck_weich` (the same, but the
//!    start is a half cosine over the first 2 % of the period, no click), 12 `chop4` (+1 while frac(4 phi) < 0.5, else -1), 13 `chop4_fall`
//!    (1 - 2 frac(4 phi)), 14 `kurve` (-1 + 2 phi^2). "4" counts per LFO period. The edges of 12 and 13 are linear ramps of 1 ms
//!    (`RAMPE_N` samples, 48 kHz), laid after the edge and cut to a quarter of a chop at most; they need the step of the phase per sample.
//!    Known limit: `RAMPE_N` is a constant, not computed from the sample rate, because `bei_phase*` (beat mode) and `welle` carry no sample rate;
//!    the plumbing would touch every caller. The device runs at 48 kHz. With a step of 0 (rate 0, a standing clock) the edges are hard.
//!  * `spiegel` runs the shape as 1 - phi (time reversed). The band limit mirrors with it: a symmetric filter commutes with the reversal.
//!
//! The table BLEP is not the one of `osz.rs`: that one (cut-off 0.38, support +-4) leaves an alias line of -47 dBFS for a saw at
//! 2 kHz and 48 kHz, an LFO at audio rate (FM) needs < -60. Here: cut-off 0.32 of the sample rate, support +-6 samples, Kaiser
//! beta 6; measured -88 dBFS at 2 kHz with the fundamental within 0.02 dB (`tests/lfo_formen.rs`). The edge of the filter lies
//! above 15 kHz, a modulator needs nothing above it.
use crate::osz::{blamp, Rauschen};

const BL_H: usize = 6;
const BL_PPU: usize = 64;
const BL_FC: f64 = 0.32;
const BL_BETA: f64 = 6.0;

/// Residual `2 (Phi(x) - u(x))` of the band-limited step against the ideal one (see `osz.rs`): `nach` for x in [0, H] samples after
/// the edge, `vor` for x in [-H, 0]; index |x| * PPU, one guard point at the end.
struct BlTabelle {
    nach: [f32; BL_H * BL_PPU + 2],
    vor: [f32; BL_H * BL_PPU + 2],
}

fn bessel_i0(x: f64) -> f64 {
    let (mut term, mut sum) = (1.0f64, 1.0f64);
    for k in 1..60 {
        term *= (x / (2.0 * k as f64)).powi(2);
        sum += term;
    }
    sum
}

fn baue_bl_tabelle() -> BlTabelle {
    let n = BL_H * BL_PPU;
    let h: Vec<f64> = (0..=2 * n)
        .map(|i| {
            let x = (i as f64 - n as f64) / BL_PPU as f64;
            let w = bessel_i0(BL_BETA * (1.0 - (x / BL_H as f64).powi(2)).max(0.0).sqrt()) / bessel_i0(BL_BETA);
            let a = 2.0 * BL_FC * x;
            let sinc = if a == 0.0 { 1.0 } else { (std::f64::consts::PI * a).sin() / (std::f64::consts::PI * a) };
            2.0 * BL_FC * sinc * w
        })
        .collect();
    let summe: f64 = h.iter().sum::<f64>() - 0.5 * (h[0] + h[2 * n]);
    let mut phi = vec![0.0f64; 2 * n + 1];
    for i in 1..=2 * n {
        phi[i] = phi[i - 1] + 0.5 * (h[i - 1] + h[i]) / summe;
    }
    let mut t = BlTabelle { nach: [0.0; BL_H * BL_PPU + 2], vor: [0.0; BL_H * BL_PPU + 2] };
    for j in 0..=n {
        t.nach[j] = (2.0 * (phi[n + j] - 1.0)) as f32;
        t.vor[j] = (2.0 * phi[n - j]) as f32;
    }
    t
}

fn blep_tabelle() -> &'static BlTabelle {
    static T: std::sync::OnceLock<BlTabelle> = std::sync::OnceLock::new();
    T.get_or_init(baue_bl_tabelle)
}

#[inline]
fn tab(t: &[f32], x: f32) -> f32 {
    let p = x * BL_PPU as f32;
    let i = p as usize;
    let f = p - i as f32;
    t[i] + (t[i + 1] - t[i]) * f
}

/// Band-limited residual of a jump of -2 at phase 0/1 (same sign convention as `blep` in `osz.rs`), summed over the edges of every
/// period that reach the sample within +-`BL_H` samples. Stateless: it reads the phase `t` and the increment `dt` only.
#[inline]
fn blep_lfo(t: f32, dt: f32) -> f32 {
    let h = BL_H as f32;
    if !(dt > 0.0) || !(t < h * dt || t > 1.0 - h * dt) {
        return 0.0;
    }
    let tb = blep_tabelle();
    let inv = 1.0 / dt;
    let mut r = 0.0f32;
    // edges before the sample (x samples after the edge)
    let mut x = t * inv;
    for _ in 0..BL_H {
        if x >= h { break; }
        r += tab(&tb.nach, x);
        x += inv;
    }
    // edges ahead (x samples before the edge)
    let mut x = (1.0 - t) * inv;
    for _ in 0..BL_H {
        if x >= h { break; }
        r += tab(&tb.vor, x);
        x += inv;
    }
    r
}

/// Number of forms; form 14 is the last.
pub const FORMEN: u8 = 15;

/// Ramp of the chop forms: 1 ms at 48 kHz, in samples; default [D9], not measured at a device.
const RAMPE_N: f32 = 48.0;

/// A host clock this many beats behind the restart origin has gone back (rounding of the beat from block to block stays far below).
const ZURUECK: f64 = 0.001;
/// replay of a glide over an LFO (`Lfo::gleiten_ueber`): step in samples and most steps
const GLEIT_SCHRITT: u64 = 64;
/// quadrature points of `mittel`
const MITTEL_PUNKTE: u32 = 64;
const GLEIT_PUNKTE: u64 = 4096;

/// A form number from a runtime value: rounded, clamped to 0..14 (a NaN gives 0).
#[inline]
pub fn form_aus(w: f32) -> u8 { w.round().clamp(0.0, f32::from(FORMEN - 1)) as u8 }

/// A phase shift from a runtime value: the fraction of a period, wrapped into 0..1 (a NaN or infinity gives 0).
#[inline]
pub fn phase_bruch(w: f32) -> f32 { if w.is_finite() { w - w.floor() } else { 0.0 } }

/// The phase of the mirrored shape, 1 - t, kept in 0..1 (t = 0 stays 0).
#[inline]
fn spiegeln(t: f32) -> f32 {
    let m = 1.0 - t;
    if m >= 1.0 { 0.0 } else { m }
}

/// Everything the beat mode needs besides the voice's own state (see `Lfo::takt_phase`).
#[derive(Clone, Copy)]
pub struct TaktLage {
    /// host beat of this sample
    pub beat: f64,
    /// beats per period, > 0
    pub takt: f32,
    /// phase origin in beats
    pub versatz: f64,
    /// run the phase 0..1 once and hold
    pub einmal: bool,
    /// period fraction added to the phase (`phase` input)
    pub phase: f32,
    /// the voice's trigger is high and `taktneustart` is on: the origin moves to this beat when the trigger rises (a held gate restarts once)
    pub neustart: bool,
}

#[derive(Clone, Copy)]
pub struct Lfo {
    phase: f64, // f64 like drift.rs: an f32 sum rounds a small increment to whole ulps (slow rates run off-speed, below ~0.0014 Hz the phase stalls)
    halt: f32,
    zufall: Rauschen,
    /// last free-run increment per sample (rate / sr), for `weiter`
    schritt: f64,
    /// `schritt` was set by a sample: before that the rate is unknown
    bekannt: bool,
    /// samples slept before the first sample ever ran (a reset device that slept at once): moved on by the first rate that comes
    offen: u64,
    /// beat of the last trigger with `taktneustart` (0 = none yet: the origin is `versatz` alone)
    ursprung: f64,
    /// the trigger of the last beat-mode sample was high (`taktneustart` answers the rising edge, not the level)
    trig_hoch: bool,
}

impl Lfo {
    pub fn neu(stimme: usize) -> Self {
        let mut zufall = Rauschen::neu(stimme + 101);
        let _ = blep_tabelle(); // built here, at translation, so that the audio path never allocates (`bl` reads it)
        Self { phase: 0.0, halt: zufall.sample(), zufall, schritt: 0.0, bekannt: false, offen: 0, ursprung: 0.0, trig_hoch: false }
    }

    /// The wave at phase `t`. `dt` (phase step per sample, 0..0.5) and `bl` matter only for the edge forms: with `bl` the jumps (and the
    /// kinks of `mix3`) get their band-limiting residuals. With `bl` off nothing here reads `dt`.
    #[inline]
    fn welle(&mut self, t: f32, form: u8, dt: f32, bl: bool) -> f32 {
        match form {
            0 => (std::f32::consts::TAU * t).sin(),
            1 => 1.0 - 4.0 * (t - 0.5).abs(),
            2 => if bl { 2.0 * t - 1.0 - blep_lfo(t, dt) } else { 2.0 * t - 1.0 },
            3 => {
                let y = if t < 0.5 { 1.0 } else { -1.0 };
                // rising edge at 0, falling edge at 0.5
                if bl { y + blep_lfo(t, dt) - blep_lfo(if t >= 0.5 { t - 0.5 } else { t + 0.5 }, dt) } else { y }
            }
            5 => if bl { 1.0 - 2.0 * t + blep_lfo(t, dt) } else { 1.0 - 2.0 * t },
            6 | 7 | 8 => self.drei(t, form, dt, bl),
            9 => self.zufall.sample(),
            10..=14 => Self::rawline_welle(t, form, dt, bl),
            _ => self.halt,
        }
    }

    /// Forms 10..14 (RAWLINE). The jumps of 10 and 14 (-2 at phase 0, like the rising saw) get the table BLEP and the kink there the BLAMP with `bl`; the chop
    /// forms
    /// carry their 1 ms ramps and the soft duck has no edge, so `bl` changes nothing there.
    #[inline]
    fn rawline_welle(t: f32, form: u8, dt: f32, bl: bool) -> f32 {
        let duck = |t: f32| if t < 0.5 { 1.0 - 2.0 * (1.0 - 2.0 * t) * (1.0 - 2.0 * t) } else { 1.0 };
        match form {
            // kink at phase 0: the slope goes from 0 to 8 per phase unit
            10 => if bl { duck(t) - blep_lfo(t, dt) + dt * 8.0 * blamp(t, dt) } else { duck(t) },
            11 => {
                const T0: f32 = 0.02;
                if t < T0 {
                    let v = duck(T0);
                    1.0 + (v - 1.0) * 0.5 * (1.0 - (std::f32::consts::PI * t / T0).cos())
                } else {
                    duck(t)
                }
            }
            12 => {
                let u = (4.0 * t).fract();
                // NaN counts as no ramp; dt = 0 (rate 0, a standing clock) gives the plain formula with hard edges
                let w = (4.0 * dt * RAMPE_N).min(0.25);
                let w = if w > 0.0 { w } else { 0.0 };
                if w == 0.0 { if u < 0.5 { 1.0 } else { -1.0 } }
                else if u >= w && u < 0.5 { 1.0 }
                else if u < w { -1.0 + 2.0 * u / w }
                else if u < 0.5 + w { 1.0 - 2.0 * (u - 0.5) / w }
                else { -1.0 }
            }
            13 => {
                let u = (4.0 * t).fract();
                let w = (4.0 * dt * RAMPE_N).min(0.25);
                if w > 0.0 && u < w { -1.0 + (2.0 - 2.0 * w) * u / w } else { 1.0 - 2.0 * u }
            }
            _ => {
                let y = -1.0 + 2.0 * t * t;
                // slope 4 before the wrap, 0 after: -4 at phase 0
                if bl { y - blep_lfo(t, dt) - dt * 4.0 * blamp(t, dt) } else { y }
            }
        }
    }

    /// Forms 6, 7, 8: three teeth per period. The segment is cut in f64 so that a phase on a third does not flip with f32 rounding.
    #[inline]
    fn drei(&self, t: f32, form: u8, dt: f32, bl: bool) -> f32 {
        let s = f64::from(t) * 3.0;
        let seg = s.floor();
        let u = (s - seg) as f32;
        let (u, dt3) = (u.clamp(0.0, 1.0), (dt * 3.0).min(0.5));
        match form {
            6 => if bl { 1.0 - 2.0 * u + blep_lfo(u, dt3) } else { 1.0 - 2.0 * u },
            8 => if bl { 2.0 * u - 1.0 - blep_lfo(u, dt3) } else { 2.0 * u - 1.0 },
            _ => {
                // 7: saw falling, saw falling, triangle of form 1
                let y = if seg < 2.0 { 1.0 - 2.0 * u } else { 1.0 - 4.0 * (u - 0.5).abs() };
                if !bl { return y; }
                // jumps of +2 at 0 and 1/3; kinks (slope change per phase unit): +6 at 0, +18 at 2/3, -24 at 5/6
                let von = |p: f32| { let r = t - p; if r < 0.0 { r + 1.0 } else { r } };
                y + blep_lfo(t, dt) + blep_lfo(von(1.0 / 3.0), dt)
                    + dt * (6.0 * blamp(t, dt) + 18.0 * blamp(von(2.0 / 3.0), dt) - 24.0 * blamp(von(5.0 / 6.0), dt))
            }
        }
    }

    #[inline]
    pub fn sample(&mut self, rate_hz: f32, form: u8, neu: bool, sr: f32) -> f32 {
        self.sample_ex(rate_hz, form, neu, 0.0, false, sr)
    }

    /// `sample` with a phase shift `ph` (period fraction 0..1, see `phase_bruch`) and the band limit `bl`. With `ph` 0 and `bl` off this is
    /// exactly `sample`.
    #[inline]
    pub fn sample_ex(&mut self, rate_hz: f32, form: u8, neu: bool, ph: f32, bl: bool, sr: f32) -> f32 {
        self.sample_sp(rate_hz, form, neu, ph, bl, false, sr)
    }

    /// `sample_ex` with the mirror `spiegel` (RAWLINE): the wave is read at 1 - phase. With `spiegel` off this is exactly `sample_ex`.
    #[inline]
    #[allow(clippy::too_many_arguments)]
    pub fn sample_sp(&mut self, rate_hz: f32, form: u8, neu: bool, ph: f32, bl: bool, spiegel: bool, sr: f32) -> f32 {
        if neu {
            self.phase = 0.0;
        }
        if self.offen != 0 { self.nachholen(rate_hz, sr); }
        let t = if ph == 0.0 { self.phase as f32 } else { (self.phase + f64::from(ph)).rem_euclid(1.0) as f32 };
        let dt = (rate_hz / sr).clamp(0.0, 0.5);
        let y = self.welle(if spiegel { spiegeln(t) } else { t }, form, dt, bl);
        self.schritt = f64::from(dt);
        self.bekannt = true;
        self.phase += self.schritt;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
            self.halt = self.zufall.sample();
        }
        y
    }

    /// Phase only (a skipped branch, zweige.rs): what `sample` does to the phase and the random value, without the wave.
    #[inline]
    pub fn phase_nur(&mut self, rate_hz: f32, neu: bool, sr: f32) {
        if neu {
            self.phase = 0.0;
        }
        if self.offen != 0 { self.nachholen(rate_hz, sr); }
        self.schritt = f64::from((rate_hz / sr).clamp(0.0, 0.5));
        self.bekannt = true;
        self.phase += self.schritt;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
            self.halt = self.zufall.sample();
        }
    }

    /// The device slept `n` samples (V3): a free-running phase moves on by `n` times the last increment, and the random stream by
    /// one value per period passed, as the running LFO draws it. Work does not grow with `n`. Beat-synchronous LFOs need nothing (the
    /// phase comes from the host beat).
    pub fn weiter(&mut self, n: u64) {
        if !self.bekannt {
            self.offen = self.offen.saturating_add(n);
            return;
        }
        let neu = self.phase + n as f64 * self.schritt;
        if neu >= 1.0 {
            self.zufall.ueberspringe(neu.floor() as u64 - 1);
            self.halt = self.zufall.sample();
        }
        self.phase = neu.rem_euclid(1.0);
    }

    /// The state of a one-pole glide (coefficient `k` per sample) over this LFO's wave after `n` slept samples, from its state `z`
    /// at the start of the sleep. The LFO stands at the wake (`weiter` done, or `phase_nur_takt`); `schritt` is its phase step per
    /// sample. The wave is a function of the phase, so the glide is replayed over its own memory (at most about ten time constants)
    /// in steps of up to `GLEIT_SCHRITT` samples: bounded work, no allocation. None for a random form (the glide keeps `z`).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn gleiten_ueber(&self, z: f32, n: u64, k: f32, schritt: f64, form: u8, ph: f32, bl: bool, spiegel: bool) -> Option<f32> {
        if matches!(form, 4 | 9) || !(k > 0.0 && k < 1.0) {
            return None;
        }
        let zurueck = (-9.0 / f64::from(1.0 - k).ln()).ceil().max(1.0) as u64;
        let lauf = n.min(zurueck);
        let zahl = lauf.div_ceil(GLEIT_SCHRITT).min(GLEIT_PUNKTE);
        if zahl == 0 {
            return Some(z);
        }
        let d = lauf as f64 / zahl as f64;
        let rest = f64::from(1.0 - k).powf(d);
        let dt = (schritt as f32).clamp(0.0, 0.5);
        let mut probe = *self;
        let mut wert = |alter: f64| {
            let t = (self.phase + f64::from(ph) - alter * schritt).rem_euclid(1.0) as f32;
            f64::from(probe.welle(if spiegel { spiegeln(t) } else { t }, form, dt, bl))
        };
        // older than the memory of the glide: it has arrived at the wave there
        let mut y = if n > zurueck { wert(lauf as f64) } else { f64::from(z) };
        for i in (0..zahl).rev() {
            y = y * rest + wert((i as f64 + 0.5) * d) * (1.0 - rest);
        }
        Some(y as f32)
    }

    /// Where the wave stands: phase and step per sample
    pub(crate) fn stand(&self) -> (f64, f64) { (self.phase, self.schritt) }

    /// Mean of the wave over the `n` samples that end at the current phase, at the current step: what a pitch moved by this LFO
    /// averaged over a slept stretch. Whole periods count with the mean of one period, the rest by quadrature; bounded work. None
    /// for a random form.
    pub(crate) fn mittel(&self, n: u64, form: u8, ph: f32, spiegel: bool) -> Option<f32> {
        if matches!(form, 4 | 9) {
            return None;
        }
        let mut probe = *self;
        let mut wert = |p: f64| {
            let t = p.rem_euclid(1.0) as f32;
            f64::from(probe.welle(if spiegel { spiegeln(t) } else { t }, form, 0.0, false))
        };
        let ende = self.phase + f64::from(ph);
        let spanne = n as f64 * self.schritt;
        if !(spanne > 0.0) {
            return Some(wert(ende) as f32);
        }
        let mut teil = |ab: f64, laenge: f64| (0..MITTEL_PUNKTE).map(|i| wert(ab + (f64::from(i) + 0.5) / f64::from(MITTEL_PUNKTE) * laenge)).sum::<f64>()
            / f64::from(MITTEL_PUNKTE);
        let ganze = spanne.floor();
        let rest = spanne - ganze;
        let eine = if ganze > 0.0 { teil(0.0, 1.0) } else { 0.0 };
        Some(((ganze * eine + rest * teil(ende - rest, rest)) / spanne) as f32)
    }

    /// As `weiter`, with the rate the knob has at the wake when that value is at hand (`Some`, in Hz): the slept samples count at that
    /// rate, also when no sample ever ran. `None` (the rate is not known without running the graph) leaves the last increment.
    pub fn weiter_mit(&mut self, n: u64, rate_hz: Option<f32>, sr: f32) {
        if let Some(r) = rate_hz.filter(|r| r.is_finite()) {
            let n = n.saturating_add(std::mem::take(&mut self.offen));
            self.schritt = f64::from((r / sr).clamp(0.0, 0.5));
            self.bekannt = true;
            self.weiter(n);
        } else {
            self.weiter(n);
        }
    }

    /// The first rate after a sleep that began before any sample ran: the slept samples count at that rate (a constant rate gives
    /// exactly what the twin that ran through them has).
    #[cold]
    fn nachholen(&mut self, rate_hz: f32, sr: f32) {
        let n = std::mem::take(&mut self.offen);
        self.schritt = f64::from((rate_hz / sr).clamp(0.0, 0.5));
        self.bekannt = true;
        self.weiter(n);
    }

    /// Phase only, beat-synchronous: what `bei_phase` does to the state, without the wave.
    #[inline]
    pub fn phase_nur_takt(&mut self, t: f32) {
        if f64::from(t) < self.phase {
            self.halt = self.zufall.sample();
        }
        self.phase = f64::from(t);
    }

    /// Taktsynchron (S3c, D8): Phase 0..1 vom Host-Beat; Zufall zieht beim Umlauf (Phase fällt) einen neuen Wert
    #[inline]
    pub fn bei_phase(&mut self, t: f32, form: u8) -> f32 {
        self.bei_phase_ex(t, form, false)
    }

    /// `bei_phase` with the band limit `bl`: the step of the phase per sample (for the BLEP) is the distance to the last phase.
    #[inline]
    pub fn bei_phase_ex(&mut self, t: f32, form: u8, bl: bool) -> f32 {
        self.bei_phase_sp(t, form, bl, false)
    }

    /// `bei_phase_ex` with the mirror `spiegel` (RAWLINE). The step of the phase is also read for the ramps of the chop forms (12, 13).
    #[inline]
    pub fn bei_phase_sp(&mut self, t: f32, form: u8, bl: bool, spiegel: bool) -> f32 {
        let dt = if bl || matches!(form, 12 | 13) {
            let d = (f64::from(t) - self.phase).rem_euclid(1.0);
            (if d > 0.5 { 1.0 - d } else { d }) as f32
        } else {
            0.0
        };
        if f64::from(t) < self.phase {
            self.halt = self.zufall.sample();
        }
        self.phase = f64::from(t);
        self.welle(if spiegel { spiegeln(t) } else { t }, form, dt, bl)
    }

    /// The beat-mode phase of this sample, 0..1: the beat since the origin over the period, plus the phase shift. The origin is `versatz`,
    /// and with `neustart` the beat of the rising edge of the trigger (`taktneustart`) is remembered and from then on added to it. With
    /// `einmal` the phase is clamped instead of wrapped. For an old graph (no restart, no shift) this is `(beat - versatz) / takt`.
    /// A one-shot whose trigger stays high while the host clock goes back behind that origin (the transport starts, a loop wraps) starts
    /// again at the beat it lands on; without this it would stand at 0 until the clock reaches the old origin again.
    #[inline]
    pub fn takt_phase(&mut self, a: &TaktLage) -> f32 {
        if a.neustart && (!self.trig_hoch || (a.einmal && a.beat < self.ursprung - ZURUECK)) {
            self.ursprung = a.beat;
        }
        self.trig_hoch = a.neustart;
        let rel = (a.beat - a.versatz - self.ursprung) / a.takt as f64 + f64::from(a.phase);
        (if a.einmal { rel.clamp(0.0, 1.0) } else { rel.rem_euclid(1.0) }) as f32
    }
}
