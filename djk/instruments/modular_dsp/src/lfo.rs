//! LFO je Stimme, −1..1, Rate in Hz. Formen: 0 Sinus, 1 Dreieck, 2 Säge steigend, 3 Rechteck, 4 Zufall (neuer Wert je
//! Periode). Nicht bandbegrenzt, gedacht für langsame Modulation. Ohne `neustart` laufen alle Stimmen phasengleich
//! (gleicher Start, gleiche Rate); mit `neustart` = 1 beginnt die Periode bei jedem Anschlag der Stimme neu.
//! Taktsynchron mit dem Wert `takt` (Beats je Periode, S3c): die Phase kommt dann aus dem Host-Beat (`Programm::setze_takt`).
//! S21: `takt` reaches 256 beats; `versatz` shifts the phase origin to a beat, `einmal` = 1 runs the phase 0..1 once and then
//! holds the end value (an arrangement-length ramp). Both need `takt` > 0 and make the output a pure function of the beat.
use crate::osz::Rauschen;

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
}

impl Lfo {
    pub fn neu(stimme: usize) -> Self {
        let mut zufall = Rauschen::neu(stimme + 101);
        Self { phase: 0.0, halt: zufall.sample(), zufall, schritt: 0.0, bekannt: false, offen: 0 }
    }

    #[inline]
    fn welle(&self, t: f32, form: u8) -> f32 {
        match form {
            0 => (std::f32::consts::TAU * t).sin(),
            1 => 1.0 - 4.0 * (t - 0.5).abs(),
            2 => 2.0 * t - 1.0,
            3 => if t < 0.5 { 1.0 } else { -1.0 },
            _ => self.halt,
        }
    }

    #[inline]
    pub fn sample(&mut self, rate_hz: f32, form: u8, neu: bool, sr: f32) -> f32 {
        if neu {
            self.phase = 0.0;
        }
        if self.offen != 0 { self.nachholen(rate_hz, sr); }
        let y = self.welle(self.phase as f32, form);
        self.schritt = f64::from((rate_hz / sr).clamp(0.0, 0.5));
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

    /// The device slept `n` samples (V3): a free-running phase moves on by `n` times the last increment (O(1)); one random value is
    /// drawn when the phase wrapped. Beat-synchronous LFOs need nothing (the phase comes from the host beat).
    pub fn weiter(&mut self, n: u64) {
        if !self.bekannt {
            self.offen = self.offen.saturating_add(n);
            return;
        }
        let neu = self.phase + n as f64 * self.schritt;
        if neu >= 1.0 {
            self.halt = self.zufall.sample();
        }
        self.phase = neu.rem_euclid(1.0);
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
        if f64::from(t) < self.phase {
            self.halt = self.zufall.sample();
        }
        self.phase = f64::from(t);
        self.welle(t, form)
    }
}
