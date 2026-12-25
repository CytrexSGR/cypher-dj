//! Processing of the `buildup` step (build to a drop, a sum point), kept out of the main step match like `mangler`.
use super::{lese_spur, Schritt};
use crate::buildup::Params;
use crate::programm::SpurN;

impl<const N: usize> Schritt<N> {
    /// Runs one `buildup` step for the first `n` voices; every other step kind is left alone.
    pub(in crate::programm) fn buildup(&mut self, n: usize, beat: f64, bps: f64, slots: &mut [SpurN<N>], vorher: &[SpurN<N>]) {
        if let Schritt::BuildUp { ein, wl, wr, b } = self {
            // the audio is summed over the voices, every control is read from voice 0
            let at = |i: usize, v: usize| lese_spur(ein[i], slots, vorher).bei(v);
            let (mut l, mut r) = (0.0f32, 0.0f32);
            for v in 0..n {
                l += at(0, v) + at(1, v);
                r += at(0, v) + at(2, v);
            }
            let knob = |i: usize| at(i, 0);
            let p = Params {
                fire: knob(3), bars: knob(4), filter: knob(5), riser: knob(6), roll: knob(7), space: knob(8), gap: knob(9), mix: knob(10),
                curve: knob(11), tone: knob(12),
            };
            let (l, r) = b.process(l, r, &p, beat, bps);
            let (mut ol, mut or) = ([0.0; N], [0.0; N]);
            ol[0] = l;
            or[0] = r;
            slots[*wl] = ol;
            slots[*wr] = or;
        }
    }
}
