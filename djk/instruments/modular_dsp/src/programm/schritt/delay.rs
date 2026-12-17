//! Processing of the `delay` step (echo sum point), kept out of the main step match so that `programm.rs` stays under the size ceiling.
use super::{spur, Schritt};
use crate::programm::{Quelle, SpurN};

impl<const N: usize> Schritt<N> {
    /// Runs one `delay` step for the first `n` voices; every other step kind is left alone.
    pub(in crate::programm) fn delay(&mut self, n: usize, sr: f32, bps: f64, slots: &mut [SpurN<N>], vorher: &[SpurN<N>]) {
        if let Schritt::Delay { x, l, r, zeit, fb, mix, takt, zeit_beats, daempf, tief, breite, wl, wr, d } = self {
            let (x, l, r) = (spur(*x, slots, vorher), spur(*l, slots, vorher), spur(*r, slots, vorher));
            let z = if *takt > 0.0 {
                (*takt as f64 / bps / sr as f64 * 1000.0) as f32 // D9: Notenwert in ms beim aktuellen Tempo
            } else if *zeit_beats {
                // the input is a time in beats at the current tempo (clamped to max by the echo, smoothed by `glatt`)
                (spur(*zeit, slots, vorher)[0] as f64 / bps / sr as f64 * 1000.0) as f32
            } else {
                spur(*zeit, slots, vorher)[0]
            };
            let (f, m) = (spur(*fb, slots, vorher)[0], spur(*mix, slots, vorher)[0]);
            if !matches!(daempf, Quelle::Fest(_)) {
                d.setze_daempf(spur(*daempf, slots, vorher)[0]);
            }
            if !matches!(tief, Quelle::Fest(_)) {
                d.setze_tief(spur(*tief, slots, vorher)[0]);
            }
            if !matches!(breite, Quelle::Fest(_)) {
                d.setze_breite(spur(*breite, slots, vorher)[0]);
            }
            let (mut sl, mut sr_) = (0.0f32, 0.0f32);
            for v in 0..n {
                sl += x[v] + l[v];
                sr_ += x[v] + r[v];
            }
            let (a, b) = d.prozess(sl, sr_, z, f, m);
            let (mut ol, mut or) = ([0.0; N], [0.0; N]);
            ol[0] = a;
            or[0] = b;
            slots[*wl] = ol;
            slots[*wr] = or;
        }
    }
}
