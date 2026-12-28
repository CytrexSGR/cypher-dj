//! The catch-up after a skipped stretch (`ruhe.rs`): everything that counts time is moved on in one step, so the waking block costs
//! a normal block. An effect graph keeps the rules of the stage sleep (smoothers jump to their targets). An instrument graph is left
//! as the twin that ran through the silence has it, as far as a closed form allows: tone phases, glides towards a note or over an
//! LFO, LFO and drift positions. Frequencies and rates are those of the last computed sample, read from its slots. No allocation.
use super::schritt::{glatt_k_beats, glatt_k_s, spur, Schritt};
use super::{Programm, Quelle};
use crate::lfo::{form_aus, phase_bruch, Lfo, TaktLage};

/// What a glide over an LFO needs of it: per voice the LFO, its phase step per sample, form, phase shift and mirror, and the band limit
type LfoStand<const N: usize> = ([Lfo; N], [f64; N], [u8; N], [f32; N], [bool; N], bool);

/// What a modulation step reads besides slots: note, gate and velocity of every voice, the knobs and the host beat
type Spielstand<'a, const N: usize> = (&'a [f32; N], &'a [f32; N], &'a [f32; N], &'a [f32; super::REGLER], f64);

/// The arithmetic steps, selectors and modulations once more in program order, on the slots as they stand: what is computed from the
/// movers' means (a pitch chain) follows them. Nothing keeps state here (a selector runs on a copy of its state), and every slot is
/// computed again at the next sample anyway. `ruhe.rs` keeps a graph awake whose pitch passes through any other step after a mover.
fn rechne_neu<const N: usize>(schritte: &[Schritt<N>], slots: &mut [[f32; N]], vorher: &[[f32; N]], n: usize, spiel: Spielstand<N>) {
    for s in schritte {
        match *s {
            Schritt::Mod { ref z } => z.vorschau(n, slots, vorher, spiel.0, spiel.1, spiel.2, spiel.3, spiel.4),
            // a glide passes a mean on unchanged; its own state follows in `gleiten_nachholen`
            Schritt::Glatt { x, aus, .. } => slots[aus] = spur(x, slots, vorher),
            Schritt::Wahl { ref ein, wahl, aus, ref e, ref v } => {
                let w = spur(wahl, slots, vorher);
                let x = ein.map(|q| spur(q, slots, vorher));
                for i in 0..n {
                    let mut stimme = v[i];
                    slots[aus][i] = stimme.prozess(e, &std::array::from_fn(|k| x[k][i]), w[i]);
                }
            }
            Schritt::WahlMisch { vor, ref ein, aus } => {
                if let Schritt::WahlVor { wahl, ref e, ref v, .. } = schritte[vor] {
                    let w = spur(wahl, slots, vorher);
                    let x = ein.map(|q| spur(q, slots, vorher));
                    for i in 0..n {
                        slots[aus][i] = v[i].eingerastet(e, w[i]).mische(e, &std::array::from_fn(|k| x[k][i]));
                    }
                }
            }
            Schritt::Mul { a, b, aus } => {
                let (a, b) = (spur(a, slots, vorher), spur(b, slots, vorher));
                slots[aus] = std::array::from_fn(|v| if v < n { a[v] * b[v] } else { 0.0 });
            }
            Schritt::Add { a, b, c, d, aus } => {
                let (a, b, c, d) = (spur(a, slots, vorher), spur(b, slots, vorher), spur(c, slots, vorher), spur(d, slots, vorher));
                slots[aus] = std::array::from_fn(|v| if v < n { a[v] + b[v] + c[v] + d[v] } else { 0.0 });
            }
            Schritt::Transponiere { hz, st, cent, aus } => {
                let (f, s, c) = (spur(hz, slots, vorher), spur(st, slots, vorher), spur(cent, slots, vorher));
                slots[aus] = std::array::from_fn(|v| if v < n { f[v] * ((s[v] + c[v] * 0.01) / 12.0).exp2() } else { 0.0 });
            }
            _ => {}
        }
    }
}

impl<const N: usize> Programm<N> {
    /// The host skips a block of `n` samples of an instrument at rest: the heard `chaos` sources walk on alone, sample for sample as in
    /// a computed block (rate and factors stand still while no voice is held). Everything else waits for `schlaf_vorbei`. No allocation.
    pub fn rest_block(&mut self, n: usize) {
        let (sr, stimmen, aktiv, nullen) = (self.sr, self.stimmen, self.aktiv, self.nullen);
        let Programm { schritte, slots, vorher, .. } = self;
        for s in schritte.iter_mut() {
            let Schritt::Chaos { rate, aus, aus2, form, alone: true, betrag, c, .. } = s else { continue };
            if nullen && super::schritt::unheard(betrag, slots, vorher, aktiv) {
                continue;
            }
            let r = spur(*rate, slots, vorher);
            for v in 0..stimmen {
                // a parked voice has no slots of its own, as in the computed sample
                let r = r[if v < aktiv { v } else { 0 }];
                for _ in 0..n {
                    (slots[*aus][v], slots[*aus2][v]) = c[v].prozess(r, 0.0, *form, sr);
                }
            }
        }
    }

    /// The device slept `n` samples (V3): call it before the block that wakes it. O(1) per step in `n`: free-running phases move on,
    /// smoothers take their targets, a sleeping delay time does not glide. Allocates nothing.
    pub fn schlaf_vorbei(&mut self, n: u64) {
        self.kette.nach_schlaf();
        if !self.eingang {
            // the folded knob arithmetic first: the frequencies below are read from its slots
            self.kette.lauf(&mut self.slots, self.stimmen);
        }
        // the parked voices first, each up to the start of the sleep
        self.wecke_alle();
        self.lanes_schliefen(n);
        self.nachholen(n, 0..self.stimmen, true);
    }

    /// The catch-up of the voices in `lanes` over `n` samples; `ganz`: the whole graph slept, so the sum points are moved on too.
    pub(super) fn nachholen(&mut self, n: u64, lanes: std::ops::Range<usize>, ganz: bool) {
        let instrument = !self.eingang;
        let (sr, falten, stimmen) = (self.sr, self.falten, self.stimmen);
        let (beat, bps) = (self.beat, self.bps);
        // first the movers: an instrument leaves their MEAN over the slept stretch in their slots (0 for a wave around 0), so that
        // the frequencies below are the mean ones and a vibrating or drifting pitch advances its phases as it would have
        let mut bewegt = false;
        let Programm { schritte, slots, vorher, gefaltet, hz, gate, vel, regler, .. } = self;
        for s in schritte.iter_mut() {
            let lies = |q: Quelle| spur(q, slots, vorher);
            match s {
                // a free-running LFO moves on at the rate its knob has NOW when that value is at hand (a fixed value, or the slot of
                // a folded `regler`, which `setze_regler` keeps current); otherwise it keeps the last increment
                Schritt::Lfo { rate, takt, form, phase, spiegel, versatz, einmal, aus, l, .. } => {
                    let (form, aus, rate, takt, phase, spiegel) = (lies(*form), *aus, *rate, *takt, lies(*phase), lies(*spiegel));
                    let t_je = if instrument { lies(takt) } else { [0.0; N] };
                    // the voices of an LFO mostly stand alike: the mean is worked out once per different one
                    let mut zuletzt = None;
                    for (v, lv) in l.iter_mut().enumerate().filter(|(v, _)| ganz || lanes.contains(v)) {
                        let bekannt = |q: Quelle| match q {
                            Quelle::Fest(x) => Some(x),
                            Quelle::Slot(i) if falten && Self::ist_gefaltet(gefaltet, i) => Some(slots[i][v]),
                            _ => None,
                        };
                        let t = if instrument { t_je[v] } else { bekannt(takt).unwrap_or(0.0) };
                        if t > 0.0 {
                            // beat-synced: the phase comes from the host beat at the next sample. An instrument also sets the phase
                            // of the sample before it, which the band limit reads its step from
                            if instrument {
                                let lage = TaktLage {
                                    beat: beat - bps, takt: t, versatz: *versatz, einmal: *einmal,
                                    phase: phase_bruch(phase[v]), neustart: false,
                                };
                                let p = lv.takt_phase(&lage);
                                lv.phase_nur_takt(p);
                            }
                        } else {
                            lv.weiter_mit(n, bekannt(rate), sr);
                        }
                        // an instrument leaves the wave's mean over the slept stretch (0 for a random one)
                        if instrument && !*einmal && v < stimmen {
                            // the phase of a beat-synced LFO holds the shift already
                            let shift = if t > 0.0 { 0.0 } else { phase_bruch(phase[v]) };
                            let wie = (lv.stand(), form_aus(form[v]), shift, spiegel[v] > 0.5);
                            let mittel = match zuletzt {
                                Some((w, m)) if w == wie => m,
                                _ => lv.mittel(n, wie.1, wie.2, wie.3).unwrap_or(0.0),
                            };
                            zuletzt = Some((wie, mittel));
                            slots[aus][v] = mittel;
                            bewegt = true;
                        }
                    }
                }
                Schritt::Drift { rate, fest, aus, d, .. } => {
                    let (r, f, aus) = (lies(*rate), lies(*fest), *aus);
                    for v in lanes.clone() {
                        let mittel = d[v].ueberspringe(n, r[v], f[v], sr);
                        if instrument {
                            slots[aus][v] = mittel;
                            bewegt = true;
                        }
                    }
                }
                _ => {}
            }
        }
        if bewegt {
            rechne_neu(schritte, slots, vorher, stimmen, (hz, gate, vel, regler, beat));
        }
        let (slots, vorher) = (&*slots, &*vorher);
        let lies = |q: Quelle| spur(q, slots, vorher);
        for s in schritte.iter_mut() {
            match s {
                Schritt::Lfo { .. } | Schritt::Drift { .. } => {}
                Schritt::Saege { hz, osz, .. } | Schritt::Puls { hz, osz, .. } | Schritt::Dreieck { hz, osz, .. } => {
                    let f = lies(*hz);
                    for v in lanes.clone() {
                        osz[v].ueberspringe(n, (f[v] / sr).clamp(0.0, 0.5));
                    }
                }
                Schritt::Sinus { hz, fm, osz, .. } => {
                    // `fm` adds to the frequency, so an LFO there counts with its mean like one in `hz`
                    let (f, m) = (lies(*hz), if instrument { lies(*fm) } else { [0.0; N] });
                    for v in lanes.clone() {
                        osz[v].ueberspringe(n, ((f[v] + m[v]) / sr).clamp(-0.5, 0.5));
                    }
                }
                Schritt::Schwarm { hz, p, s: saegen, .. } => {
                    let (h, p) = (lies(*hz), p.map(lies));
                    for v in lanes.clone() {
                        saegen[v].ueberspringe(n, h[v], p[0][v], p[1][v], p[2][v], p[3][v]);
                    }
                }
                Schritt::Wavetable { hz, verstimmung, e, w, .. } => {
                    let (h, d) = (lies(*hz), lies(*verstimmung));
                    for v in lanes.clone() {
                        w[v].ueberspringe(n, e, sr, h[v], d[v]);
                    }
                }
                Schritt::Fm { e, v, .. } => v[lanes.clone()].iter_mut().for_each(|x| x.ueberspringe(n, e)),
                Schritt::Rauschen { r, .. } => r[lanes.clone()].iter_mut().for_each(|x| x.ueberspringe(n)),
                Schritt::Lfsr { hz, kurz, l, .. } => {
                    let h = lies(*hz);
                    for v in lanes.clone() {
                        l[v].ueberspringe(n, h[v], *kurz, sr);
                    }
                }
                Schritt::Phaser { .. } if !ganz => {}
                Schritt::Phaser { rate, voreinstellung, p, .. } => {
                    let r = lies(*rate)[0];
                    p.weiter(n, if r.is_finite() { r } else { voreinstellung[0] });
                }
                Schritt::Schieber { hz, f, .. } => {
                    let h = lies(*hz);
                    for v in lanes.clone() {
                        f[v].ueberspringe(n, h[v], sr);
                    }
                }
                // glides of an instrument follow below, once the LFOs stand at the wake
                Schritt::Glatt { .. } if instrument => {}
                Schritt::Dreiband { d, .. } if instrument && ganz => d.nach_ruhe(n),
                Schritt::Dichte { d, .. } if instrument && ganz => d.nach_ruhe(n),
                _ if ganz => s.nach_schlaf(n),
                _ => lanes.clone().for_each(|v| s.lane_after_rest(v, n)),
            }
        }
        if instrument {
            self.gleiten_nachholen(n, lanes);
        }
    }

    /// A glide towards a held value still moves: the pitch behind it is not the one it will keep, so the oscillator phases could not
    /// be moved on yet. The graph handle asks before it lets an instrument rest. (In f32 a glide stops a little short of its target;
    /// then it stands, here as in the twin.) A glide over an LFO is rebuilt at the wake and does not count. No allocation.
    pub fn gleitet(&self) -> bool { self.gleitet_in(0..self.aktiv) }

    /// `gleitet` for some of the voices
    pub(super) fn gleitet_in(&self, lanes: std::ops::Range<usize>) -> bool {
        let (sr, bps) = (self.sr, self.bps);
        self.schritte.iter().enumerate().any(|(i, s)| {
            let &Schritt::Glatt { x, setzen, zeit, takt, ref z, .. } = s else { return false };
            if self.steht(i) {
                return false;
            }
            if matches!(x, Quelle::Slot(i) | Quelle::Vorher(i) if self.lfo_stand(i).is_some()) {
                return false;
            }
            let (x, setzen, zeit) = (spur(x, &self.slots, &self.vorher), spur(setzen, &self.slots, &self.vorher), spur(zeit, &self.slots, &self.vorher));
            lanes.clone().any(|v| {
                let k = if takt { glatt_k_beats(zeit[v], bps) } else { glatt_k_s(zeit[v], sr) };
                setzen[v] < 0.5 && z[v] + (x[v] - z[v]) * k != z[v]
            })
        })
    }

    /// Every glide of an instrument where `n` more samples towards its input would have left it: towards a held value in closed form
    /// (one that stands still stays), over an LFO by replaying the LFO's wave. Not a jump: a note that comes with the wake glides
    /// from the one before it.
    fn gleiten_nachholen(&mut self, n: u64, lanes: std::ops::Range<usize>) {
        let (sr, bps) = (self.sr, self.bps);
        for i in 0..self.schritte.len() {
            let &Schritt::Glatt { x, setzen, zeit, takt, .. } = &self.schritte[i] else { continue };
            if self.steht(i) {
                continue;
            }
            let lfo = match x {
                Quelle::Slot(s) | Quelle::Vorher(s) => self.lfo_stand(s),
                Quelle::Fest(_) => None,
            };
            let x = spur(x, &self.slots, &self.vorher);
            let setzen = spur(setzen, &self.slots, &self.vorher);
            let zeit = spur(zeit, &self.slots, &self.vorher);
            let Schritt::Glatt { z, .. } = &mut self.schritte[i] else { continue };
            for v in lanes.clone() {
                if setzen[v] >= 0.5 {
                    z[v] = x[v];
                    continue;
                }
                let k = if takt { glatt_k_beats(zeit[v], bps) } else { glatt_k_s(zeit[v], sr) };
                z[v] = match &lfo {
                    Some((l, schritt, form, ph, spiegel, bl)) => {
                        l[v].gleiten_ueber(z[v], n, k, schritt[v], form[v], ph[v], *bl, spiegel[v]).unwrap_or(z[v])
                    }
                    None if z[v] + (x[v] - z[v]) * k == z[v] => z[v],
                    None => x[v] + (z[v] - x[v]) * f64::from(1.0 - k).powf(n as f64) as f32,
                };
            }
        }
    }

    /// The LFO step that writes slot `s`, with what its wave depends on per voice; None for another source and for a one-shot ramp
    fn lfo_stand(&self, s: usize) -> Option<LfoStand<N>> {
        let (sr, bps) = (self.sr, self.bps);
        self.schritte.iter().find_map(|schritt| match schritt {
            Schritt::Lfo { rate, takt, form, phase, spiegel, aus, bl, einmal: false, l, .. } if *aus == s => {
                let lies = |q: Quelle| spur(q, &self.slots, &self.vorher);
                let (r, t, f, p, m) = (lies(*rate), lies(*takt), lies(*form), lies(*phase), lies(*spiegel));
                Some((
                    *l,
                    std::array::from_fn(|v| if t[v] > 0.0 { bps / f64::from(t[v]) } else { f64::from((r[v] / sr).clamp(0.0, 0.5)) }),
                    std::array::from_fn(|v| form_aus(f[v])),
                    // a beat-synced LFO's stored phase holds the shift already, a free one's does not
                    std::array::from_fn(|v| if t[v] > 0.0 { 0.0 } else { phase_bruch(p[v]) }),
                    std::array::from_fn(|v| m[v] > 0.5),
                    *bl,
                ))
            }
            _ => None,
        })
    }
}
