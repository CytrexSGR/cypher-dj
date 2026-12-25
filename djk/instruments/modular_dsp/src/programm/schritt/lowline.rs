//! Processing of the LOWLINE blocks (state-variable filter, RC envelope, sub pump, clamp) and of the extended `lfo` and `glatt` steps,
//! kept out of the main step match so that `programm.rs` stays under the size ceiling.
use super::{spur, Quelle, Schritt};
use crate::lfo::{form_aus, phase_bruch, TaktLage};
use crate::programm::SpurN;

/// One-pole coefficient of the `glatt` step for a time of `t` seconds (`t` <= 0 or NaN: no glide, coefficient 1). The expression is the one
/// the step used before `zeit` was an input, so a graph without an edge on `zeit` renders bit for bit as it did.
#[inline]
pub(crate) fn glatt_k_s(t: f32, sr: f32) -> f32 {
    if t > 0.0 { 1.0 - (-1.0 / (t * sr)).exp() } else { 1.0 }
}

/// The same for a time of `t` beats at the host tempo `bps` (beats per sample), the conversion of the `delay` block's note value.
#[inline]
pub(crate) fn glatt_k_beats(t: f32, bps: f64) -> f32 {
    let samples = t as f64 / bps;
    if samples > 0.0 { (1.0 - (-1.0 / samples).exp()) as f32 } else { 1.0 }
}

impl<const N: usize> Schritt<N> {
    /// Runs one LOWLINE step for the first `n` voices; every other step kind is left alone.
    pub(in crate::programm) fn lowline(&mut self, n: usize, sr: f32, (beat, bps): (f64, f64), slots: &mut [SpurN<N>], vorher: &[SpurN<N>]) {
        match self {
            Schritt::Stromsvf { x, pos, reso, modus, aus, tp, bp, f } => {
                let (x, p) = (spur(*x, slots, vorher), spur(*pos, slots, vorher));
                let (r, m) = (spur(*reso, slots, vorher), spur(*modus, slots, vorher));
                let (mut a, mut t, mut b) = ([0.0; N], [0.0; N], [0.0; N]);
                for i in 0..n {
                    (t[i], b[i]) = f[i].schritt(x[i], p[i], r[i]);
                    a[i] = f[i].mische(m[i], t[i], b[i]);
                }
                slots[*aus] = a;
                slots[*tp] = t;
                slots[*bp] = b;
            }
            Schritt::Rchuelle { gate, trig, tau, aus, legato, e } => {
                let (g, t, u) = (spur(*gate, slots, vorher), spur(*trig, slots, vorher), spur(*tau, slots, vorher));
                let (mut a, mut l) = ([0.0; N], [0.0; N]);
                for i in 0..n {
                    (a[i], l[i]) = e[i].schritt(g[i], t[i], u[i]);
                }
                slots[*aus] = a;
                slots[*legato] = l;
            }
            Schritt::Subpumpe { x, pegel, aus, p } => {
                let (x, g) = (spur(*x, slots, vorher), spur(*pegel, slots, vorher));
                let mut o = [0.0; N];
                for i in 0..n {
                    o[i] = p[i].schritt(x[i], g[i]);
                }
                slots[*aus] = o;
            }
            Schritt::Klemme { x, mix, aus, roh, k } => {
                let (x, m) = (spur(*x, slots, vorher), spur(*mix, slots, vorher));
                let (mut a, mut r) = ([0.0; N], [0.0; N]);
                for i in 0..n {
                    (a[i], r[i]) = k[i].schritt(x[i], m[i]);
                }
                slots[*aus] = a;
                slots[*roh] = r;
            }
            Schritt::Lfo { rate, trig: t, form, takt, phase, spiegel, aus, neustart, taktneustart, bl, versatz, einmal, l } => {
                let (r, t) = (spur(*rate, slots, vorher), spur(*t, slots, vorher));
                let (fo, tk, ph) = (spur(*form, slots, vorher), spur(*takt, slots, vorher), spur(*phase, slots, vorher));
                let sp = spur(*spiegel, slots, vorher);
                let mut o = [0.0; N];
                for i in 0..n {
                    let (f, p) = (form_aus(fo[i]), phase_bruch(ph[i]));
                    if tk[i] > 0.0 {
                        // D8: Phase aus dem Host-Beat, alle Stimmen gleich; rate und neustart wirken nicht.
                        // S21: the phase origin sits at beat `versatz`; with `einmal` the phase is clamped to 0..1, so the
                        // wave holds its start value before the origin and its end value after one period. With the
                        // defaults (versatz 0, einmal off, phase 0, no taktneustart) this is the old arithmetic.
                        let a = TaktLage { beat, takt: tk[i], versatz: *versatz, einmal: *einmal, phase: p, neustart: *taktneustart && t[i] > 0.5 };
                        let ph = l[i].takt_phase(&a);
                        o[i] = l[i].bei_phase_sp(ph, f, *bl, sp[i] > 0.5);
                    } else {
                        o[i] = l[i].sample_sp(r[i], f, *neustart && t[i] > 0.5, p, *bl, sp[i] > 0.5, sr);
                    }
                }
                slots[*aus] = o;
            }
            Schritt::Glatt { x, setzen, aus, zeit, takt, z, springen } => {
                let (x, s) = (spur(*x, slots, vorher), spur(*setzen, slots, vorher));
                let sprung = std::mem::take(springen);
                match *zeit {
                    // no edge on `zeit`, seconds: one coefficient per block, the arithmetic of the glide before `zeit` was an input
                    Quelle::Fest(t) if !*takt => {
                        let k = glatt_k_s(t, sr);
                        for i in 0..n {
                            if sprung || s[i] >= 0.5 { z[i] = x[i] } else { z[i] += (x[i] - z[i]) * k }
                        }
                    }
                    // no edge, beats: the time in samples follows the host tempo of this sample
                    Quelle::Fest(t) => {
                        let k = glatt_k_beats(t, bps);
                        for i in 0..n {
                            if sprung || s[i] >= 0.5 { z[i] = x[i] } else { z[i] += (x[i] - z[i]) * k }
                        }
                    }
                    // wired: the time of every voice, every sample
                    q => {
                        let t = spur(q, slots, vorher);
                        for i in 0..n {
                            if sprung || s[i] >= 0.5 {
                                z[i] = x[i];
                            } else {
                                let k = if *takt { glatt_k_beats(t[i], bps) } else { glatt_k_s(t[i], sr) };
                                z[i] += (x[i] - z[i]) * k;
                            }
                        }
                    }
                }
                slots[*aus] = *z;
            }
            _ => {}
        }
    }
}
