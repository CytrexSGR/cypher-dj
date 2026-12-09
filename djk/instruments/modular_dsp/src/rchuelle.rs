//! `rchuelle` block: one-pole RC envelope (target 1, decay e^(-t/tau), attack one sample) with legato detection: a `trig` while `gate`
//! was already high gives no new attack. `modus` 0 = ASR (VCA), 1 = decay only (filter). Output `legato` is 1 while the current note
//! was connected legato and its gate is high or its tail still sounds.
//!
//! * ASR (`modus` 0): the output sits at 1 while `gate` is high, with `gate` low it falls with `tau`. `tau` >= `RC_HALTEN` holds the
//!   output for ever (drone).
//! * Decay (`modus` 1): an attack sets the output to 1, it then falls with `tau` whatever `gate` does; a legato `trig` does not
//!   start it again.
//! * Attack: a `trig` or a rising `gate` with `gate_vorher` low. A `trig` on a gate that was high in the previous sample is legato.
//!   A single low `gate` sample between two notes makes the second one a new attack.
//! * Rest: the output snaps to exactly 0 below `RC_SCHNITT` (a bare one-pole never reaches 0 and would keep a sleeping device awake
//!   for ever, ruhe.rs `STIMMGEBUNDEN`). With the gate low `legato` falls to 0 with it; with the gate high it stays 1 (a held note).
//!
//! The state is f64 (a coefficient of 1 - 1.5e-5 at the long end of `tau` is too coarse in f32). The coefficient `exp(-1/(tau sr))`
//! is recomputed only when `tau` changes. O(1) per sample, no oversampling, no allocation, no panic.

/// Holding time: `tau` at or above it (seconds) keeps the envelope for ever. // structural, not measured at a device
pub const RC_HALTEN: f32 = 1.0e6;

/// Below this the envelope snaps to exactly 0 (the same floor as `adsr`). // structural, not measured at a device
pub const RC_SCHNITT: f64 = 1.0e-6;

#[derive(Clone, Debug)]
pub struct RcHuelle {
    sr: f64,
    /// 0 = ASR (VCA), 1 = decay only (filter)
    modus: u8,
    /// envelope, 0..1
    wert: f64,
    /// `gate` of the previous sample (legato detection)
    gate_vorher: bool,
    /// the current note was connected legato
    legato: bool,
    /// `tau` of the cached coefficient (NaN: none yet) and the coefficient itself
    tau_vorher: f32,
    koeff: f64,
}

impl RcHuelle {
    pub fn neu(sr: f32, modus: u8) -> Self {
        RcHuelle { sr: sr as f64, modus: modus.min(1), wert: 0.0, gate_vorher: false, legato: false, tau_vorher: f32::NAN, koeff: 0.0 }
    }

    /// Decay factor per sample of `tau` seconds; `tau` >= `RC_HALTEN` holds (1). A non-positive or non-finite `tau` counts as the shortest
    /// one (a single sample), so a bad input never produces NaN.
    fn koeffizient(&mut self, tau: f32) -> f64 {
        // `!=` is true for NaN, so a NaN `tau` recomputes every sample: cheap, and it lands on the shortest `tau`
        if tau != self.tau_vorher {
            self.tau_vorher = tau;
            self.koeff = if tau >= RC_HALTEN {
                1.0
            } else {
                let t = if tau > 0.0 { tau as f64 } else { 0.0 };
                (-1.0 / (t * self.sr).max(1.0)).exp()
            };
        }
        self.koeff
    }

    /// One sample: (`aus`, `legato`).
    #[inline]
    pub fn schritt(&mut self, gate: f32, trig: f32, tau: f32) -> (f32, f32) {
        let hoch = gate > 0.5;
        let anschlag = trig > 0.5;
        let k = self.koeffizient(tau);
        // a trigger on a gate that was already high is legato: the envelope runs on
        let neu_angeschlagen = (anschlag || hoch) && !self.gate_vorher;
        if neu_angeschlagen {
            self.legato = false;
            self.wert = 1.0;
        } else if anschlag {
            self.legato = true;
        }
        self.gate_vorher = hoch;
        if neu_angeschlagen {
            // attack: the output is 1 at this sample
        } else if self.modus == 0 && hoch {
            self.wert = 1.0;
        } else {
            self.wert *= k;
            if self.wert < RC_SCHNITT {
                self.wert = 0.0;
            }
        }
        // a held gate is a held note whatever the envelope value (a spent decay stays legato); once the gate falls only a sounding tail counts
        let klingt = hoch || self.wert > 0.0;
        (self.wert as f32, if self.legato && klingt { 1.0 } else { 0.0 })
    }

    pub fn zuruecksetzen(&mut self) {
        self.wert = 0.0;
        self.gate_vorher = false;
        self.legato = false;
        self.tau_vorher = f32::NAN;
    }
}
