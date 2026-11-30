//! Hüllkurven der 303-Stimme: Abfall (Filter, Neustart bei Anschlag) und Gate (VCA: TB-303 timing, see `Gate`).

#[derive(Default, Clone, Copy)]
pub struct Abfall { pub wert: f32 }

impl Abfall {
    #[inline] pub fn start(&mut self) { self.wert = 1.0; }
    /// `zeit_s` = Zeit bis −60 dB.
    #[inline]
    pub fn prozess(&mut self, zeit_s: f32, sr: f32) -> f32 {
        let k = (-6.907_755 / (zeit_s.max(0.01) * sr)).exp();
        self.wert *= k;
        self.wert
    }
}

/// VCA envelope of the 303 (Whittle 1999 / Devil Fish manual, klangpruefstand section 5):
/// - normal note: a 3 ms attack (linear ramp). The original adds a 4 ms delay before it (the gate reaches the VCA late); we leave it
///   out on purpose: in a grid studio every RB-338 note would land 4 ms behind every other instrument, and the core pins
///   sample-accurate note starts (test_kern_live, test_arr_rb_senke, test_kern_arr_rb). Deliberate deviation, measured in
///   tests/pruefstand_303.rs.
/// - accented note: the MEG voltage drives the VCA current through 47 k / 0.033 uF, an RC rise with tau = 1.55 ms (no delay),
/// - release: 8 ms exponential (unchanged).
pub const VCA_VERZOEGERUNG_S: f32 = 0.0;
pub const VCA_ANSTIEG_S: f32 = 0.003;
pub const VCA_AKZENT_TAU_S: f32 = 0.00155;
pub const VCA_RELEASE_S: f32 = 0.008;

#[derive(Default, Clone, Copy)]
pub struct Gate {
    pub wert: f32,
    /// Seconds since the last attack started (the delay counts down in it).
    seit_anschlag: f32,
    akzent: bool,
}

impl Gate {
    /// New note on: restarts the delay + attack when the VCA is (nearly) closed; an already open VCA just keeps going.
    #[inline]
    pub fn anschlag(&mut self, akzent: bool) {
        self.akzent = akzent;
        if self.wert < 1e-3 { self.seit_anschlag = 0.0; self.wert = 0.0; } else { self.seit_anschlag = f32::MAX; }
    }

    #[inline]
    pub fn prozess(&mut self, an: bool, sr: f32) -> f32 {
        if an {
            if self.akzent {
                let k = 1.0 - (-1.0 / (VCA_AKZENT_TAU_S * sr)).exp();
                self.wert += (1.0 - self.wert) * k;
            } else {
                // linear ramp over VCA_ANSTIEG_S after the delay; the time counts in samples-worth of seconds
                if self.seit_anschlag < VCA_VERZOEGERUNG_S {
                    self.seit_anschlag += 1.0 / sr;
                } else {
                    self.wert = (self.wert + 1.0 / (VCA_ANSTIEG_S * sr)).min(1.0);
                }
            }
        } else {
            let k = 1.0 - (-1.0 / (VCA_RELEASE_S * sr)).exp();
            self.wert -= self.wert * k;
            if self.wert < 1e-7 { self.wert = 0.0; }
        }
        self.wert
    }
}
