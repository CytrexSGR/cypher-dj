//! 303-Stimme: Oszillator → Ladder → VCA. Accent = Velocity ≥ ACCENT_AB: mehr Filterhub, mehr Pegel, kürzester Abfall,
//! Sweep-Schaltung (Aufbau über aufeinanderfolgende Accents), schnellerer VCA-Anstieg.
//! Slide (Task 3.2): Tonhöhe gleitet, Hüllkurven laufen weiter.
use crate::{filter::ausgleich, huellkurve::{Abfall, Gate}, parameter::DECAY_MIN_S, Ladder, Osz};

/// 120/127: Strudels Vorgabe-Velocity 0,9 (= 114) ist KEIN Akzent, `.velocity(1)` (= 127) ist einer.
pub const ACCENT_AB: f32 = 120.0 / 127.0;

/// Slide: exponential slew of the pitch CV (RC), time constant 60 ms, independent of the size of the step (Whittle 1999).
pub const SLIDE_S: f32 = 0.06;
/// Accent sweep circuit (147 k + 1 uF charging, 100 k discharging; klangpruefstand section 5, A4): the capacitor voltage
/// rises toward 1 with tau = 147 ms while an accented note is held and falls toward 0 with tau = 100 ms otherwise, so
/// accents in quick succession build the cutoff up and a pause of a few 100 ms lets it drain.
pub const SWEEP_LADEN_S: f32 = 0.147;
pub const SWEEP_ENTLADEN_S: f32 = 0.100;
/// Cutoff boost of a fully charged sweep capacitor at accent knob 1.0, in octaves (taste value; the knob scales it linearly).
pub const SWEEP_OKTAVEN: f32 = 2.0;

#[derive(Clone, Copy)]
pub struct StimmParams {
    pub rechteck: bool,
    pub cutoff: f32,   // Hz
    pub resonanz: f32, // 0..1
    pub env_mod: f32,  // 0..1
    pub decay_s: f32,
    pub accent: f32,   // 0..1
    /// TUNE: per-unit transpose in whole semitones (-12..+12), added to the pitch of every note; 0 leaves the pitch bit-identical.
    pub tune: f32,
}

impl Default for StimmParams {
    fn default() -> Self {
        Self { rechteck: false, cutoff: 800.0, resonanz: 0.3, env_mod: 0.4, decay_s: 0.6, accent: 0.6, tune: 0.0 }
    }
}

#[derive(Default)]
pub struct Stimme {
    osz: Osz,
    filter: Ladder,
    fenv: Abfall,
    gate: Gate,
    an: bool,
    /// Pitch as a (fractional) MIDI note: the slide slews in semitones (= the CV), not in Hz.
    ziel_note: f32,
    ist_note: f32,
    ist_hz: f32,
    /// the TUNE (semitones) that `ist_hz` was computed with
    tune_ist: f32,
    sweep: f32,
    akzent: bool,
    glide: bool,
    cutoff_ist: f32,
}

fn hz(note: f32) -> f32 { 440.0 * ((note - 69.0) / 12.0).exp2() }

impl Stimme {
    /// Anschlag. `slide`: Tonhöhe gleitet vom Ist-Ton, keine neue Hüllkurve.
    pub fn an(&mut self, note: u8, velocity: f32, slide: bool) {
        self.ziel_note = note as f32;
        if slide && self.an {
            self.glide = true;
        } else {
            self.ist_note = self.ziel_note;
            self.ist_hz = hz(self.ist_note + self.tune_ist);
            self.glide = false;
            self.akzent = velocity >= ACCENT_AB;
            self.fenv.start();
            self.gate.anschlag(self.akzent);
        }
        self.an = true;
    }

    pub fn aus(&mut self) { self.an = false; }

    pub fn klingt(&self) -> bool { self.an || self.gate.wert > 0.0 }

    /// Cutoff des letzten Samples in Hz (für Messungen).
    pub fn cutoff_ist(&self) -> f32 { self.cutoff_ist }

    /// Aktuelle Oszillatorfrequenz in Hz (für Messungen).
    pub fn tonhoehe_hz(&self) -> f32 { self.ist_hz }

    /// VCA-Hüllkurve des letzten Samples, 0..1 (für Messungen).
    pub fn vca_ist(&self) -> f32 { self.gate.wert }

    /// Spannung der Accent-Sweep-Schaltung, 0..1 (für Messungen).
    pub fn sweep_ist(&self) -> f32 { self.sweep }

    #[inline]
    pub fn prozess(&mut self, p: &StimmParams, sr: f32) -> f32 {
        if p.tune != self.tune_ist {
            self.tune_ist = p.tune;
            self.ist_hz = hz(self.ist_note + self.tune_ist);
        }
        if self.glide {
            let k = 1.0 - (-1.0 / (SLIDE_S * sr)).exp();
            self.ist_note += (self.ziel_note - self.ist_note) * k;
            if (self.ziel_note - self.ist_note).abs() < 1e-4 { self.ist_note = self.ziel_note; self.glide = false; }
            self.ist_hz = hz(self.ist_note + self.tune_ist);
        }
        let inc = self.ist_hz / sr;
        let roh = if p.rechteck { self.osz.rechteck(inc) } else { self.osz.saege(inc) };
        // Accent forces the filter envelope to the shortest decay of the decay knob, whatever the knob says.
        let decay = if self.akzent { DECAY_MIN_S } else { p.decay_s };
        let env = self.fenv.prozess(decay, sr);
        let hub = p.env_mod * if self.akzent { 1.0 + p.accent } else { 1.0 };
        let (ziel, tau) = if self.an && self.akzent { (1.0, SWEEP_LADEN_S) } else { (0.0, SWEEP_ENTLADEN_S) };
        self.sweep += (ziel - self.sweep) * (1.0 - (-1.0 / (tau * sr)).exp());
        let cutoff = p.cutoff * (hub * 4.0 * env + SWEEP_OKTAVEN * p.accent * self.sweep).exp2();
        self.cutoff_ist = cutoff;
        // makeup sqrt(1 + k) after the filter: half of the 303's resonance bass loss stays, the level follows the old ladder
        let gefiltert = self.filter.prozess(roh * 0.5, cutoff, p.resonanz, sr) * ausgleich(p.resonanz);
        let pegel = if self.akzent { 1.0 + 0.6 * p.accent } else { 0.75 };
        let g = self.gate.prozess(self.an, sr);
        gefiltert * g * pegel
    }
}
