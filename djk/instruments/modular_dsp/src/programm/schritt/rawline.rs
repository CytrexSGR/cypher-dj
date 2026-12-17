//! Processing of the RAWLINE blocks (accent circuit, saw swarm, three-band drive, density), kept out of the main step match so that
//! `programm.rs` stays under the size ceiling.
use super::{in_stimme0, spur, summe_lr, Schritt};
use crate::programm::SpurN;

impl<const N: usize> Schritt<N> {
    /// Runs one RAWLINE step for the first `n` voices; every other step kind is left alone.
    pub(in crate::programm) fn rawline(&mut self, n: usize, sr: f32, bps: f64, slots: &mut [SpurN<N>], vorher: &[SpurN<N>]) {
        match self {
            Schritt::Akzentkreis { gate, trig, p, slide_ext, takt, aus, e } => {
                let (g, t) = (spur(*gate, slots, vorher), spur(*trig, slots, vorher));
                let p = p.map(|q| spur(q, slots, vorher));
                let mut o = [[0.0; N]; 5];
                for i in 0..n {
                    // the block takes the gate time in seconds; with `takt` the input is in beats at the host tempo (`bps` = beats per sample)
                    let tor = if !*takt { p[5][i] } else { (p[5][i] as f64 / bps.max(1e-12) / sr as f64) as f32 };
                    // (a host tempo is always set, so `bps` is never 0; the floor only keeps the division finite)
                    // `slide` only counts when something drives it; unwired the block keeps the legato of every trigger on a held gate
                    let r = e[i].schritt_slide(g[i], t[i], p[0][i], p[1][i], p[2][i], p[3][i], p[4][i], tor, slide_ext.then_some(p[6][i]));
                    (o[0][i], o[1][i], o[2][i], o[3][i], o[4][i]) = r;
                }
                for (s, v) in aus.iter().zip(o) {
                    slots[*s] = v;
                }
            }
            Schritt::Schwarm { hz, trig, p, l, r, s } => {
                let (h, t) = (spur(*hz, slots, vorher), spur(*trig, slots, vorher));
                let p = p.map(|q| spur(q, slots, vorher));
                let (mut a, mut b) = ([0.0; N], [0.0; N]);
                for i in 0..n {
                    (a[i], b[i]) = s[i].schritt(h[i], t[i], p[0][i], p[1][i], p[2][i], p[3][i]);
                }
                slots[*l] = a;
                slots[*r] = b;
            }
            Schritt::Dreiband { x, l, r, p, wl, wr, bp, d } => {
                let (a, b) = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                // the parameters are read from voice 0
                let mut w = [0.0f32; crate::dreiband::PARAMETER];
                for (k, q) in p.iter().enumerate() {
                    w[k] = spur(*q, slots, vorher)[0];
                }
                let (ol, or, p1, p2, p3) = d.schritt(a, b, &w);
                in_stimme0(slots, *wl, *wr, (ol, or));
                for (s, v) in bp.iter().zip([p1, p2, p3]) {
                    let mut o = [0.0; N];
                    o[0] = v;
                    slots[*s] = o;
                }
            }
            Schritt::Dichte { x, l, r, menge, wl, wr, d } => {
                let (a, b) = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                let m = spur(*menge, slots, vorher)[0];
                in_stimme0(slots, *wl, *wr, d.schritt(a, b, m));
            }
            _ => {}
        }
    }
}
