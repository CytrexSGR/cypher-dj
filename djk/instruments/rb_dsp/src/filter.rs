//! Filters of the RB-338.
//!
//! `Ladder`: the 303 diode ladder as a zero-delay-feedback (TPT) realisation of the transfer function of Stinchcombe 2008
//! ("Analysis of the Moog Transistor Ladder and Derivative Filters", TB-303 configuration):
//!
//!   H_tb(s) = 1 / (s^4 + 6.727 s^3 + 14.142 s^2 + 9.514 s + 1 + k),   s normalised to the ladder frequency omega_c.
//!
//! H_tb = G / (1 + k G) with the open loop G(s) = 1 / P(s), P(s) = s^4 + 6.727 s^3 + 14.142 s^2 + 9.514 s + 1. P has four real
//! roots (`POLE`), so G is a cascade of four one-pole low-passes with different corner frequencies (p_i * omega_c, unity DC gain)
//! and the resonance is a plain feedback of the output to the input with gain k. The four TPT one-poles are linear in their input,
//! so the delay-free feedback loop is solved in closed form (no unit delay in the loop). tanh sits at the input as in the W1 filter.
//!
//! The cutoff value (Hz) is mapped so that the -3 dB point at k = 0 sits where the old Moog ladder had it (0.435 * cutoff).
//!
//! `MoogLadder`: the W1 Moog-type ladder (four equal one-poles), kept bit-identical for `modular_dsp`'s "ladder" block.

/// Coefficients of P(s) (Stinchcombe 2008, TB-303 configuration), highest power first, without the constant term 1.
pub const A3: f64 = 6.727;
pub const A2: f64 = 14.142;
pub const A1: f64 = 9.514;

/// Corner frequencies of the four one-pole sections in units of omega_c: the magnitudes of the roots of P(s), ascending.
/// (numpy.roots([1, 6.727, 14.142, 9.514, 1]); all four are real and negative.) tests/pruefstand_303.rs rebuilds the polynomial from them.
pub const POLE: [f64; 4] = [0.12801149044142093, 1.0383192542810595, 2.3256292828219993, 3.2350399724555166];

/// Resonance at the stability limit (Routh-Hurwitz: a0 < a1 (a3 a2 - a1) / a3^2 with a0 = 1 + k) = 17.0008 (report A1).
pub const K_SELBST: f64 = A1 * (A3 * A2 - A1) / (A3 * A3) - 1.0;

/// The resonance knob 1.0 is 2 % past the edge of self-oscillation, so that the top of the knob still sings.
pub const K_MAX: f64 = K_SELBST * 1.02;

/// The -3 dB point of |H_tb| at k = 0 in units of omega_c (solved numerically from |H_tb(j w)|^2 = 1/2; report A1: 0.126).
pub const C_MINUS_3DB: f64 = 0.125_586_655_397_935_34;

/// The -3 dB point of the old Moog ladder (four equal one-poles at the cutoff value): sqrt(2^(1/4) - 1) = 0.43498 times the cutoff.
/// The cutoff value of the voice keeps this meaning, so presets keep their brightness: the -3 dB point of the 303 ladder at
/// k = 0 sits at MOOG_MINUS_3DB * cutoff (in the warped frequency tan(pi f / sr), i.e. exactly where the old digital ladder had it).
pub const MOOG_MINUS_3DB: f64 = 0.434_979_442_046_082_24;

/// Ladder frequency omega_c (in Hz) per cutoff value: omega_c = cutoff * MOOG_MINUS_3DB / C_MINUS_3DB = 3.4636 * cutoff.
pub const OMEGA_C_JE_CUTOFF: f64 = MOOG_MINUS_3DB / C_MINUS_3DB;

/// Highest cutoff value (Hz) before the filter stops opening: omega_c stays below 0.49 sr (6790.7 Hz at 48 kHz).
pub fn cutoff_max(sr: f32) -> f32 { (0.49 * sr as f64 / OMEGA_C_JE_CUTOFF) as f32 }

/// Resonance knob 0..1 -> feedback k = 0 .. K_MAX (NaN counts as 0).
#[inline]
pub fn k_von_reso(reso: f32) -> f64 { if reso.is_nan() { 0.0 } else { reso.clamp(0.0, 1.0) as f64 * K_MAX } }

/// Makeup gain sqrt(1 + k) after the filter (applied by the voice, not by `Ladder`, which stays the pure H_tb). It halves the
/// 303's bass loss (DC gain 1/(1+k)) and gives about the level profile of the old Moog ladder (loss 1/(1+4 reso)).
#[inline]
pub fn ausgleich(reso: f32) -> f32 { (1.0 + k_von_reso(reso)).sqrt() as f32 }

/// Lowest cutoff (-3 dB point at k = 0) in Hz.
const CUTOFF_MIN: f32 = 20.0;

#[derive(Clone, Copy)]
pub struct Ladder {
    s: [f64; 4],
    /// Cutoff the cached coefficients belong to (NaN = none yet).
    cutoff_alt: f32,
    sr_alt: f32,
    /// TPT gains G_i = g_i / (1 + g_i) of the four sections.
    gg: [f64; 4],
}

impl Default for Ladder {
    fn default() -> Self { Self { s: [0.0; 4], cutoff_alt: f32::NAN, sr_alt: 0.0, gg: [0.0; 4] } }
}

impl Ladder {
    /// `reso` 0..1 -> k = 0 .. K_MAX (1 = just past the self-oscillation edge k = 17.0); `cutoff` as for the old ladder: the
    /// -3 dB point at k = 0 is MOOG_MINUS_3DB * cutoff.
    #[inline]
    pub fn prozess(&mut self, x: f32, cutoff: f32, reso: f32, sr: f32) -> f32 {
        // Section corner g_i = p_i * g_c with g_c = tan(pi cutoff / sr) * OMEGA_C_JE_CUTOFF: the analogue response in the warped
        // frequency tan(pi f / sr); the -3 dB point at k = 0 lands at tan(pi f / sr) = MOOG_MINUS_3DB * tan(pi cutoff / sr),
        // exactly the old digital ladder's. omega_c stays below 0.49 sr (prewarp limit) via the cutoff clamp.
        let cutoff = if cutoff.is_nan() { CUTOFF_MIN } else { cutoff.clamp(CUTOFF_MIN, cutoff_max(sr)) };
        if cutoff != self.cutoff_alt || sr != self.sr_alt {
            let gc = (std::f64::consts::PI * cutoff as f64 / sr as f64).tan() * OMEGA_C_JE_CUTOFF;
            for (g, p) in self.gg.iter_mut().zip(POLE) {
                let gi = p * gc;
                *g = gi / (1.0 + gi);
            }
            self.cutoff_alt = cutoff;
            self.sr_alt = sr;
        }
        let k = k_von_reso(reso);
        // Each section is y = G (in - s) + s = G in + (1 - G) s. Cascade at zero input: S; at unit input: gain gt.
        let mut gt = 1.0f64;
        let mut offset = 0.0f64;
        for i in 0..4 {
            let g = self.gg[i];
            offset = g * offset + (1.0 - g) * self.s[i];
            gt *= g;
        }
        // Delay-free loop: u = x - k y, y = gt u + offset  =>  u = (x - k offset) / (1 + k gt)
        let u = ((x as f64 - k * offset) / (1.0 + k * gt)).tanh();
        let mut v = u;
        for i in 0..4 {
            let w = self.gg[i] * (v - self.s[i]);
            let y = w + self.s[i];
            self.s[i] = y + w;
            v = y;
        }
        if !v.is_finite() {
            self.s = [0.0; 4];
            return 0.0;
        }
        v as f32
    }
}

#[derive(Default, Clone, Copy)]
pub struct MoogLadder {
    s: [f32; 4],
}

impl MoogLadder {
    /// `reso` 0..1 (1 = Selbstoszillation), `cutoff` in Hz.
    #[inline]
    pub fn prozess(&mut self, x: f32, cutoff: f32, reso: f32, sr: f32) -> f32 {
        let fc = cutoff.clamp(20.0, sr * 0.45);
        let g = (std::f32::consts::PI * fc / sr).tan();
        let gg = g / (1.0 + g);
        let k = 4.0 * reso.clamp(0.0, 1.0);
        // Rückkopplungsschätzung aus den Zuständen (geschlossene Form der linearen Kaskade)
        let g2 = gg * gg;
        let sigma = gg * g2 * self.s[0] / (1.0 + g) + g2 * self.s[1] / (1.0 + g) + gg * self.s[2] / (1.0 + g) + self.s[3] / (1.0 + g);
        let u = ((x - k * sigma) / (1.0 + k * g2 * g2)).tanh();
        let mut v = u;
        for s in self.s.iter_mut() {
            let w = gg * (v - *s);
            let y = w + *s;
            *s = y + w;
            v = y;
        }
        if !v.is_finite() { self.s = [0.0; 4]; return 0.0; }
        v
    }
}
