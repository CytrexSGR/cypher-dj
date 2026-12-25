//! Processing of the `mangler` step (beat mangler, a sum point), kept out of the main step match like `delay`.
use super::{lese_spur, Schritt};
use crate::mangler::Params;
use crate::programm::SpurN;

impl<const N: usize> Schritt<N> {
    /// Runs one `mangler` step for the first `n` voices; every other step kind is left alone.
    pub(in crate::programm) fn mangler(&mut self, n: usize, beat: f64, bps: f64, slots: &mut [SpurN<N>], vorher: &[SpurN<N>]) {
        if let Schritt::Mangler { ein, wl, wr, m } = self {
            // the audio is summed over the voices, every parameter is read from voice 0
            let at = |i: usize, v: usize| lese_spur(ein[i], slots, vorher).bei(v);
            let (mut a, mut b) = (0.0f32, 0.0f32);
            for v in 0..n {
                a += at(0, v) + at(1, v);
                b += at(0, v) + at(2, v);
            }
            let knob = |i: usize| at(i, 0);
            let p = Params {
                action: knob(3), size: knob(4), pitch: knob(5), decay: knob(6), chance: knob(7), filter: knob(8), mix: knob(9), pattern: knob(10),
                speed: knob(11), lane: knob(12), hold: std::array::from_fn(|i| knob(13 + i)), step: std::array::from_fn(|i| knob(19 + i)),
            };
            let (a, b) = m.process(a, b, &p, beat, bps);
            let (mut ol, mut or) = ([0.0; N], [0.0; N]);
            ol[0] = a;
            or[0] = b;
            slots[*wl] = ol;
            slots[*wr] = or;
        }
    }
}
