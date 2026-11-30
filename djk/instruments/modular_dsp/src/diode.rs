//! Diode-ladder low-pass of the TB-303: the exact transfer function of Stinchcombe ("Analysis of the Moog Transistor Ladder
//! and Derivative Filters", 2008, TB-303 configuration), computed in f64 as a zero-delay-feedback (TPT) realisation:
//!
//!   H_tb(s) = 1 / (s^4 + 6.727 s^3 + 14.142 s^2 + 9.514 s + 1 + k),   s in units of the ladder frequency omega_c.
//!
//! H_tb = G / (1 + k G) with G(s) = 1 / P(s). P has four real roots (`rb_dsp::filter::POLE`), so G is a cascade of four
//! one-pole low-passes with different corners (the diode coupling shows up as spread-out poles, unlike the Moog ladder
//! `rb_dsp::MoogLadder` with four equal ones) and the resonance is a plain feedback of the output to the input with gain k.
//! The four TPT one-poles are linear in their input, so the delay-free loop is solved in closed form per sample (no unit
//! delay), and `cutoff` may change every sample (filter FM, fast envelopes). The same structure, constants and self-oscillation
//! edge as `rb_dsp::Ladder` (the filter of the RB-338): k_self = 17.00, edge frequency 1.189 omega_c. Saturation sits at the
//! input (`tanh`, drive) and in the feedback branch (`k tanh(y)`, with y estimated without delay), so the self-oscillation
//! is limited in level. With bounded input and bounded feedback the cascade is stable for any `g` (TPT one-poles), so the
//! output has a fixed upper bound.
//!
//! `reso` 1 is k = 17.00 * 1.02 = 17.34, two percent past the edge: the top of the knob sings by itself (as a 303 at full
//! resonance does). `cutoff` keeps the meaning it had before the exact H_tb: the -3 dB corner at `reso` 0 sits at 0.1007 of it
//! (in the warped frequency tan(pi f / sr)), so graphs keep their brightness; the ladder frequency omega_c follows as
//! 0.802 * cutoff. The resonance peak at the edge of oscillation lies at 1.189 omega_c = 0.954 * cutoff and moves down as the
//! resonance falls. The DC gain falls with resonance to 1/(1+k) (the 303 bass loss); `bass` gives part of it back.

use rb_dsp::filter::{C_MINUS_3DB, K_MAX as K_MAX_RB, POLE};

/// Feedback at `reso` = 1: 2 % past the edge of self-oscillation (k_self = 17.0008 of the polynomial H_tb).
pub const K_MAX: f64 = K_MAX_RB;
/// The -3 dB corner of the block at `reso` 0 in units of `cutoff` (warped): the value of the chain this block had before the
/// exact H_tb (four poles 0.12 / 1.0 / 2.35 / 3.53, corner 0.1185 stage units at the stage factor 1.1765).
const ECKE_JE_CUTOFF: f64 = 0.100_714_303_180_009_03;
/// Ladder frequency omega_c per `cutoff` (warped): the corner of H_tb at k = 0 (0.12559 omega_c) is put on `ECKE_JE_CUTOFF`.
const OMEGA_C_JE_CUTOFF: f64 = ECKE_JE_CUTOFF / C_MINUS_3DB;
/// States below this magnitude are flushed to 0 (same floor as `allpass.rs`).
const BODEN: f64 = 1e-20;

#[derive(Default, Clone, Copy)]
pub struct Diode {
    s: [f64; 4],
}

impl Diode {
    /// `x` input, `cutoff` in Hz, `reso` 0..1, `antrieb` in dB (input saturation), `bass` 0..1 (share of the
    /// resonance bass loss that is compensated).
    #[inline]
    pub fn prozess(&mut self, x: f32, cutoff: f32, reso: f32, antrieb: f32, bass: f32, sr: f32) -> f32 {
        let fc = (cutoff as f64).clamp(20.0, sr as f64 * 0.45);
        let gc = (std::f64::consts::PI * fc / sr as f64).tan() * OMEGA_C_JE_CUTOFF;
        let k = K_MAX * (reso as f64).clamp(0.0, 1.0);
        let drive = 10f64.powf((antrieb as f64).clamp(-40.0, 60.0) / 20.0);
        let ausgleich = 1.0 + (bass as f64).clamp(0.0, 1.0) * k;
        let u = (x as f64 * drive).tanh() * ausgleich;

        // Each section is y = G (in - s) + s with G = g / (1 + g), g = pole * gc. Cascade at zero input: `offset`; gain: `gt`.
        let mut gg = [0.0f64; 4];
        let (mut gt, mut offset) = (1.0f64, 0.0f64);
        for i in 0..4 {
            let g = POLE[i] * gc;
            gg[i] = g / (1.0 + g);
            offset = gg[i] * offset + (1.0 - gg[i]) * self.s[i];
            gt *= gg[i];
        }
        // y estimated without delay (linear loop), saturated into the feedback; the small-signal response is exactly H_tb
        let y_schaetz = (gt * u + offset) / (1.0 + k * gt);
        let mut v = u - k * y_schaetz.tanh();
        for i in 0..4 {
            let w = gg[i] * (v - self.s[i]);
            let y = w + self.s[i];
            let neu = y + w;
            // flush a decayed state (-400 dB) so that silence does not run through the subnormal range (audit U38)
            self.s[i] = if neu.abs() < BODEN { 0.0 } else { neu };
            v = y;
        }
        if !(v.is_finite() && self.s.iter().all(|s| s.is_finite())) {
            *self = Diode::default();
            return 0.0;
        }
        v as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// audit U38: after the input falls silent the states decay exponentially and used to run through the subnormal range
    /// (a few hundred cycles per operation on x86) for tens of thousands of samples per stage. They must be flushed to 0.
    #[test]
    fn states_do_not_linger_in_the_subnormal_range() {
        let mut d = Diode::default();
        for i in 0..64 {
            d.prozess(if i < 32 { 0.5 } else { -0.5 }, 2000.0, 0.3, 0.0, 0.0, 48_000.0);
        }
        let mut subnormal = 0usize;
        for _ in 0..400_000 {
            d.prozess(0.0, 2000.0, 0.3, 0.0, 0.0, 48_000.0);
            if d.s.iter().any(|v| v.is_subnormal()) {
                subnormal += 1;
            }
        }
        println!("samples with a subnormal state: {subnormal}");
        assert_eq!(subnormal, 0);
        assert!(d.s.iter().all(|v| *v == 0.0), "states after 400000 silent samples: {:?}", d.s);
    }
}
