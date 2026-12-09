//! `subpumpe` block: sub oscillator as a diode pump: an edge-triggered divider (one octave down) from the square wave `x`; with `doppel`
//! on, the edge fires twice below the threshold frequency and the sub follows the main oscillator. `pegel` is the level and also the
//! corner of a low-pass that rises with it.
//!
//! The divider is a toggle flip-flop behind a Schmitt trigger on `x`, so a band-limited square (ripple, overshoot) fires once per edge.
//! Normal mode toggles on the rising edge only (half the input frequency). In double mode below `SCHWELLE_DT` it toggles on both edges, so
//! the output repeats the input. The mode follows the frequency measured between two rising edges, with a hysteresis of
//! +-`HYSTERESE_DT`, and so changes at most once per input period. The flip-flop output (+-1) passes a one-pole low-pass whose corner
//! rises exponentially with `pegel` from `TIEFPASS_NIEDRIG` to `TIEFPASS_HOCH`, then is scaled by `pegel` (0 = silent).
//! An input without a transition for `STILL_S` seconds counts as stopped: the output decays to 0 instead of holding a DC level.

/// Low-pass corner at `pegel` 0 in Hz. default [D11], not measured at a device
pub const TIEFPASS_NIEDRIG: f32 = 60.0;
/// Low-pass corner at `pegel` 1 in Hz. default [D11], not measured at a device
pub const TIEFPASS_HOCH: f32 = 400.0;
/// Input frequency below which the faithful mode fires the edge twice, in Hz. default [D15], not measured at a device
pub const SCHWELLE_DT: f32 = 40.0;
/// Half width of the hysteresis around `SCHWELLE_DT`, in Hz. default [D15], not measured at a device
pub const HYSTERESE_DT: f32 = 2.0;
/// Trigger level of the Schmitt trigger on `x` (a unit square has +-1). Engineering choice, no [Dn]
const SCHMITT: f32 = 0.1;
/// Seconds without a transition after which the input counts as stopped. Engineering choice, no [Dn]
const STILL_S: f64 = 0.5;

/// Corner of the output low-pass in Hz for `pegel` 0..1: exponential from `TIEFPASS_NIEDRIG` to `TIEFPASS_HOCH` [D11].
pub fn tiefpass_hz(pegel: f32) -> f32 {
    let p = if pegel.is_finite() { pegel.clamp(0.0, 1.0) } else { 0.0 };
    TIEFPASS_NIEDRIG * (TIEFPASS_HOCH / TIEFPASS_NIEDRIG).powf(p)
}

#[derive(Clone, Debug)]
pub struct SubPumpe {
    sr: f64,
    doppel: bool,
    /// Schmitt trigger state of `x`
    ein_hoch: bool,
    /// flip-flop state
    aus_hoch: bool,
    /// no edge seen since the start, the reset or the input stopping: the target is 0
    stumm: bool,
    /// double trigger active (only ever true with `doppel`)
    zweifach: bool,
    /// samples since the last rising edge, and whether that edge exists (a period can be measured)
    seit_anstieg: u64,
    anstieg_da: bool,
    /// samples since the last transition in either direction
    seit_wechsel: u64,
    /// low-pass state and the coefficient cached for `pegel_vorher`
    tp: f64,
    koeff: f64,
    pegel_vorher: f32,
}

impl SubPumpe {
    pub fn neu(sr: f32, doppel: bool) -> Self {
        SubPumpe {
            sr: sr as f64,
            doppel,
            ein_hoch: false,
            aus_hoch: false,
            stumm: true,
            zweifach: false,
            seit_anstieg: 0,
            anstieg_da: false,
            seit_wechsel: 0,
            tp: 0.0,
            koeff: 0.0,
            pegel_vorher: f32::NAN,
        }
    }

    /// Coefficient of the one-pole low-pass for `pegel`, recomputed only when `pegel` changes.
    fn koeffizient(&mut self, pegel: f32) -> f64 {
        // `!=` is true for NaN, but `pegel` is clamped to a number before
        if pegel != self.pegel_vorher {
            self.pegel_vorher = pegel;
            self.koeff = 1.0 - (-2.0 * std::f64::consts::PI * tiefpass_hz(pegel) as f64 / self.sr).exp();
        }
        self.koeff
    }

    /// The faithful mode follows the measured input frequency with a hysteresis around the threshold.
    fn modus_nachfuehren(&mut self, hz: f64) {
        if !self.doppel {
            return;
        }
        let (unten, oben) = ((SCHWELLE_DT - HYSTERESE_DT) as f64, (SCHWELLE_DT + HYSTERESE_DT) as f64);
        if self.zweifach && hz > oben {
            self.zweifach = false;
        } else if !self.zweifach && hz < unten {
            self.zweifach = true;
        }
    }

    /// One sample. `x` is the square wave, `pegel` the level 0..1.
    #[inline]
    pub fn schritt(&mut self, x: f32, pegel: f32) -> f32 {
        let x = if x.is_finite() { x } else { 0.0 };
        let pegel = if pegel.is_finite() { pegel.clamp(0.0, 1.0) } else { 0.0 };
        self.seit_anstieg = self.seit_anstieg.saturating_add(1);
        self.seit_wechsel = self.seit_wechsel.saturating_add(1);
        if !self.ein_hoch && x > SCHMITT {
            self.ein_hoch = true;
            self.seit_wechsel = 0;
            if self.anstieg_da {
                let hz = self.sr / self.seit_anstieg as f64;
                self.modus_nachfuehren(hz);
            }
            self.anstieg_da = true;
            self.seit_anstieg = 0;
            self.aus_hoch = if self.stumm { true } else { !self.aus_hoch };
            self.stumm = false;
        } else if self.ein_hoch && x < -SCHMITT {
            self.ein_hoch = false;
            self.seit_wechsel = 0;
            if self.zweifach && !self.stumm {
                self.aus_hoch = !self.aus_hoch;
            }
        } else if self.seit_wechsel as f64 > STILL_S * self.sr {
            // stopped: forget the period and the mode, the output falls to 0
            self.stumm = true;
            self.anstieg_da = false;
            self.zweifach = false;
        }
        let ziel = if self.stumm {
            0.0
        } else if self.aus_hoch {
            1.0
        } else {
            -1.0
        };
        let a = self.koeffizient(pegel);
        self.tp += a * (ziel - self.tp);
        (pegel as f64 * self.tp) as f32
    }

    pub fn zuruecksetzen(&mut self) {
        *self = SubPumpe::neu(self.sr as f32, self.doppel);
    }
}
