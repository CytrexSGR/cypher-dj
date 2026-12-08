//! Das übersetzte Programm: Schritte in fester Reihenfolge, je Ausgangsport ein Slot mit einem Wert je Stimme.
//! Jeder Schritt rechnet alle Stimmen eines Knotens nacheinander (Stimmen liegen nebeneinander im Slot, Spec E7).
//! Kanten mit Verzögerung lesen `vorher`, den Stand des vorigen Samples (Spec E1).
use crate::adsr::AdsrZeiten;
use crate::sampler::{Eingabe, NotenWahl};
use crate::wavetable::Eingabe as WtEingabe;
use crate::phoenix::Eingabe as PhEingabe;
use crate::resonator::Eingabe as RsEingabe;
use crate::granular::Eingabe as GrEingabe;
use crate::saite::Eingabe as SaEingabe;
mod schritt;
mod zugriff;
mod falten;
pub use schritt::Schritt;
use schritt::{spur, lese_spur, kandidaten, summe_lr, key_lr, in_stimme0, phase_weiter};

/// Höchstzahl der Stimmen eines Graphen; `stimmen` im JSON darf 1..=MAX_STIMMEN sein.
pub const MAX_STIMMEN: usize = 16;
pub type Spur = [f32; MAX_STIMMEN];
/// A lane of a program that runs `N` voices wide; `Spur` is the 16-wide one.
pub type SpurN<const N: usize> = [f32; N];
/// Number of knobs a graph may define (`regler` nodes `nr` 1..=REGLER). Widened from 8 to 32 and then to 64 on 2026-11-11;
/// the hosts (core tables, VST3 parameters, page) follow in their own sweep.
pub const REGLER: usize = 64;

/// Woher ein Eingang liest: aus einem Slot dieses Samples, aus einem Slot des vorigen Samples, oder fest 0.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Quelle {
    Slot(usize),
    Vorher(usize),
    Fest(f32),
}


pub struct Programm<const N: usize = MAX_STIMMEN> {
    pub name: String,
    pub stimmen: usize,
    sr: f32,
    /// Glättungsfaktor der Resonanz (einpolig, 5 ms; Spec E10)
    k_reso: f32,
    schritte: Vec<Schritt<N>>,
    /// `regler` nodes taken out of `schritte` (falten.rs), sorted by knob number; `falt_bereich[k]` = their range for knob k
    gefaltet: Vec<falten::Gefaltet>,
    falt_bereich: [(u32, u32); REGLER],
    /// `konst`, `mul`, `add`, `transponiere` and `wahl` nodes that only knobs and constants feed, taken out of `schritte` (falten.rs)
    kette: falten::Kette<N>,
    /// false: the folded nodes are evaluated in every sample (reference for tests)
    falten: bool,
    slots: Vec<SpurN<N>>,
    vorher: Vec<SpurN<N>>,
    /// Slots, die eine Kante mit Verzögerung liest: nur diese werden am Ende des Samples nach `vorher` kopiert
    verzoegert: Vec<usize>,
    note: [u8; N],
    hz: SpurN<N>,
    /// Frequency factor of the host's pitch bend (`setze_bend`), 1.0 = none. Multiplies the `note` block's hz output only.
    bend: f32,
    /// Mod wheel of the host (`setze_mod`) 0..1: what the `note` block's `mod` output carries on every lane. 0 = wheel at rest.
    modrad: f32,
    gate: SpurN<N>,
    vel: SpurN<N>,
    trig: SpurN<N>,
    /// 1 im Sample der ersten Note einer Stimme seit Laden oder `zuruecksetzen` (für `glatt.setzen`: kein Glide aus 0 Hz)
    erste: SpurN<N>,
    gespielt: [bool; N],
    /// in diesem Sample neu angeschlagen, während dieselbe Note schon hielt: ein Note-off desselben Samples gilt der alten
    /// Note und bleibt ohne Wirkung (Host schickt beim Akkordwechsel Note-on vor Note-off; Slice 2b, D5)
    wieder: [bool; N],
    alter: [u64; N],
    uhr: u64,
    /// Wie oft der Wächter ein nicht endliches Sample abgefangen und alle Zustände zurückgesetzt hat
    pub rettungen: u32,
    /// Latenz zum Ausgang in Samples (D4)
    latenz: usize,
    /// Host-Audio dieses Samples (S3c), geklemmt; gesetzt mit `setze_eingang`
    ein: (f32, f32),
    /// Der Graph hat einen Knoten `eingang` (Effekt-Graph)
    eingang: bool,
    /// Beat des aktuellen Samples und Beats je Sample (S3c, D7); Vorgabe 128 BPM ab Beat 0
    beat: f64,
    bps: f64,
    /// Reglerwege 0..1, gesetzt vom Plugin (`setze_regler`)
    regler: [f32; REGLER],
    /// Startstellung je Regler aus dem Graphen (`vorgabe` des ersten `regler`-Knotens der Nummer; 0.5 sonst)
    regler_vorgabe: [f32; REGLER],
    /// Bit nr-1: the `regler` nodes of knob nr say `rastet` 1 (latched knob)
    regler_rastet: u64,
    /// (nr 1..8, Name) aus `regler_namen`, nur zur Anzeige
    pub regler_namen: Vec<(usize, String)>,
    /// false: every branch of a split `wahl` runs in every sample (the engine as it was before zweige.rs); reference for tests
    zweige: bool,
    /// false: no step takes a zero-amount shortcut (nullen.rs); reference for tests
    nullen: bool,
    /// steps and chorus samples skipped for a zero amount so far
    nullen_uebersprungen: u64,
    /// steps a `Zweig` has jumped over since loading (diagnostic: how much work the branches save)
    uebersprungen: u64,
    fehlerprobe: Fehlerprobe,
    /// Output slots of the nodes that carry audio of the host (no source feeds them, not the host input, not the output): `sample_stereo`
    /// notes the largest |value| of each sample into `innen` (the inner peak, part b; part a is kept by the blocks with audio memory)
    wache: Vec<u32>,
    /// the inner peak is measured (the default; a test turns it off to time the rest)
    messen: bool,
    /// largest |value| the watched slots held since the last `innere_spitze` (NaN is sticky)
    innen: f32,
}

/// Ways to break the branch rule on purpose, so that tests can show they would notice (tests/zweige.rs: every property
/// they pin must turn red under the matching mutation). Not for hosts; `Keine` is the real rule.
#[doc(hidden)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fehlerprobe {
    Keine,
    /// skip every branch, also the selected one
    ZielAuslassen,
    /// read only the selected candidate: the branch fading out is cut off as soon as the fade starts
    FadeAbschneiden,
}


fn hz(note: u8) -> f32 { 440.0 * 2f32.powf((note as f32 - 69.0) / 12.0) }

impl<const N: usize> Programm<N> {

    /// Ein Sample als Mittel beider Seiten aus `sample_stereo` (dort stehen Summe und Wächter). Halbiert vor dem Addieren.
    #[inline]
    pub fn sample(&mut self) -> f32 {
        let (l, r) = self.sample_stereo();
        // halbiert vor dem Addieren: kann nicht überlaufen, bei l == r bitgleich mit l
        l * 0.5 + r * 0.5
    }

    /// Ein Sample (links, rechts): je Seite die Summe über alle Stimmen aller `ausgang`-Knoten. Wird eine Seite NaN oder
    /// unendlich (Rückkopplung läuft weg, NaN aus einem Baustein), setzt der Wächter alle Zustände zurück und liefert
    /// (0, 0), statt den Rest des Abends NaN zu spielen (Muster Kern F01). Ein Graph ohne `l`/`r` am Ausgang gibt auf
    /// beiden Seiten dasselbe, `sample` ist dann bitgleich mit Slice 2.
    #[inline]
    pub fn sample_stereo(&mut self) -> (f32, f32) {
        let n = self.stimmen;
        let sr = self.sr;
        let k_reso = self.k_reso;
        let (beat, bps) = (self.beat, self.bps);
        let (zweige_an, probe) = (self.zweige, self.fehlerprobe);
        let (bend, modrad) = (self.bend, self.modrad);
        let Programm {
            schritte, gefaltet, kette, falten, slots, vorher, hz, gate, vel, trig, erste, regler, ein, uebersprungen,
            nullen: nullen_an, nullen_uebersprungen: nullen_zaehler, ..
        } = self;
        let nullen_an = *nullen_an;
        if !*falten {
            Self::werte_gefaltet_je_sample(gefaltet, slots, regler, n);
            kette.alle_schmutzig();
        }
        kette.lauf(slots, n);
        let (mut links, mut rechts) = (0.0f32, 0.0f32);
        let laenge = schritte.len();
        let mut pc = 0;
        // a `Zweig` can jump over its branch, so the steps run by index; `kopf` is every step before the current one
        while pc < laenge {
            let (kopf, rest) = schritte.split_at_mut(pc);
            let (s, folge) = rest.split_first_mut().unwrap();
            match s {
                Schritt::Note { hz: h, gate: g, vel: v, trig: t, erste: e, modrad: m } => {
                    if bend != 1.0 {
                        for (a, b) in slots[*h].iter_mut().zip(hz.iter()) {
                            *a = *b * bend;
                        }
                    } else {
                        slots[*h] = *hz;
                    }
                    slots[*g] = *gate;
                    slots[*v] = *vel;
                    slots[*t] = *trig;
                    slots[*e] = *erste;
                    slots[*m] = [modrad; N];
                }
                // the arithmetic steps write the `n` voices in use straight into the slot: no temporary track, no copy of 16 lanes
                // (lanes n.. of a slot are never read, every consumer loops over `n`)
                Schritt::Konst { aus, wert } => slots[*aus][..n].fill(*wert),
                // only a `regler` that a delayed edge reads stays a step; the others are folded out at translation (falten.rs)
                Schritt::Regler { aus, nr, min, max, log, mitte } => {
                    slots[*aus][..n].fill(falten::regler_wert(*min, *max, *log, *mitte, regler[*nr]));
                }
                Schritt::Saege { hz: q, sync, aus, zyklus, osz, hart, hart_aus } => {
                    let (f, sy) = (spur(*q, slots, vorher), spur(*sync, slots, vorher));
                    let (mut o, mut z, mut v) = ([0.0; N], [0.0; N], [0.0; N]);
                    match hart {
                        None => for i in 0..n {
                            (o[i], z[i]) = osz[i].saege((f[i] / sr).clamp(0.0, 0.5), sy[i]);
                            v[i] = osz[i].hart();
                        },
                        Some(h) => {
                            let h = spur(*h, slots, vorher);
                            for i in 0..n {
                                (o[i], z[i]) = osz[i].saege_hart((f[i] / sr).clamp(0.0, 0.5), h[i]);
                                v[i] = osz[i].hart();
                            }
                        }
                    }
                    slots[*aus] = o;
                    slots[*zyklus] = z;
                    slots[*hart_aus] = v;
                }
                Schritt::Puls { hz: q, pwm, sync, aus, zyklus, osz, hart, hart_aus } => {
                    let (f, w, sy) = (spur(*q, slots, vorher), spur(*pwm, slots, vorher), spur(*sync, slots, vorher));
                    let (mut o, mut z, mut v) = ([0.0; N], [0.0; N], [0.0; N]);
                    match hart {
                        None => for i in 0..n {
                            (o[i], z[i]) = osz[i].puls((f[i] / sr).clamp(0.0, 0.5), 0.5 + 0.45 * w[i].clamp(-1.0, 1.0), sy[i]);
                            v[i] = osz[i].hart();
                        },
                        Some(h) => {
                            let h = spur(*h, slots, vorher);
                            for i in 0..n {
                                (o[i], z[i]) = osz[i].puls_hart((f[i] / sr).clamp(0.0, 0.5), 0.5 + 0.45 * w[i].clamp(-1.0, 1.0), h[i]);
                                v[i] = osz[i].hart();
                            }
                        }
                    }
                    slots[*aus] = o;
                    slots[*zyklus] = z;
                    slots[*hart_aus] = v;
                }
                Schritt::Dreieck { hz: q, sync, aus, zyklus, osz, hart, hart_aus } => {
                    let (f, sy) = (spur(*q, slots, vorher), spur(*sync, slots, vorher));
                    let (mut o, mut z, mut v) = ([0.0; N], [0.0; N], [0.0; N]);
                    match hart {
                        None => for i in 0..n {
                            (o[i], z[i]) = osz[i].dreieck((f[i] / sr).clamp(0.0, 0.5), sy[i]);
                            v[i] = osz[i].hart();
                        },
                        Some(h) => {
                            let h = spur(*h, slots, vorher);
                            for i in 0..n {
                                (o[i], z[i]) = osz[i].dreieck_hart((f[i] / sr).clamp(0.0, 0.5), h[i]);
                                v[i] = osz[i].hart();
                            }
                        }
                    }
                    slots[*aus] = o;
                    slots[*zyklus] = z;
                    slots[*hart_aus] = v;
                }
                Schritt::Sinus { hz: q, fm, sync, aus, zyklus, osz, hart_aus } => {
                    let (f, m, sy) = (spur(*q, slots, vorher), spur(*fm, slots, vorher), spur(*sync, slots, vorher));
                    let (mut o, mut z, mut v) = ([0.0; N], [0.0; N], [0.0; N]);
                    for i in 0..n {
                        (o[i], z[i]) = osz[i].sample(((f[i] + m[i]) / sr).clamp(-0.5, 0.5), sy[i]);
                        v[i] = osz[i].hart();
                    }
                    slots[*aus] = o;
                    slots[*zyklus] = z;
                    slots[*hart_aus] = v;
                }
                Schritt::Rauschen { aus, r } => {
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = r[i].sample();
                    }
                    slots[*aus] = o;
                }
                Schritt::Lfo { rate, trig: t, aus, form, neustart, takt, versatz, einmal, l } => {
                    let (r, t) = (spur(*rate, slots, vorher), spur(*t, slots, vorher));
                    let mut o = [0.0; N];
                    if *takt > 0.0 {
                        // D8: Phase aus dem Host-Beat, alle Stimmen gleich; rate und neustart wirken nicht.
                        // S21: the phase origin sits at beat `versatz`; with `einmal` the phase is clamped to 0..1, so the
                        // wave holds its start value before the origin and its end value after one period. With the
                        // defaults (versatz 0, einmal off) this is the old arithmetic: beat - 0.0 == beat.
                        let rel = (beat - *versatz) / *takt as f64;
                        let ph = if *einmal { rel.clamp(0.0, 1.0) } else { rel.rem_euclid(1.0) } as f32;
                        for i in 0..n {
                            o[i] = l[i].bei_phase(ph, *form);
                        }
                    } else {
                        for i in 0..n {
                            o[i] = l[i].sample(r[i], *form, *neustart && t[i] > 0.5, sr);
                        }
                    }
                    slots[*aus] = o;
                }
                Schritt::Sh { x, trig: t, rate, glatt, aus, x_ext, trig_ext, takt, s } => {
                    let (x, t, r, g) = (spur(*x, slots, vorher), spur(*t, slots, vorher), spur(*rate, slots, vorher), spur(*glatt, slots, vorher));
                    let mut o = [0.0; N];
                    // beat clock: phase from the host beat, as in `lfo` with `takt`
                    let ph = if *takt > 0.0 { (beat / *takt as f64).rem_euclid(1.0) as f32 } else { 0.0 };
                    for i in 0..n {
                        let tick = if *trig_ext { s[i].takt_flanke(t[i]) } else if *takt > 0.0 { s[i].takt_beat(ph) } else { s[i].takt_rate(r[i], sr) };
                        o[i] = s[i].prozess(tick, x[i], *x_ext, g[i], sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Mseg { gate: g, trig: t, aus, c, e } => {
                    let (g, t) = (spur(*g, slots, vorher), spur(*t, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = e[i].prozess(g[i] > 0.5, t[i] > 0.5, c, sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Folger { x, an, ab, aus, f } => {
                    let (x, a, b) = (spur(*x, slots, vorher), spur(*an, slots, vorher), spur(*ab, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = f[i].prozess(x[i], a[i], b[i], sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Transponiere { hz: q, st, cent, aus } => {
                    let (f, s, c) = (spur(*q, slots, vorher), spur(*st, slots, vorher), spur(*cent, slots, vorher));
                    let o = &mut slots[*aus];
                    for i in 0..n {
                        o[i] = f[i] * ((s[i] + c[i] * 0.01) / 12.0).exp2();
                    }
                }
                Schritt::Svf { x, cutoff, reso, tp, bp, hp, vier, f } => {
                    let (x, c, r) = (spur(*x, slots, vorher), spur(*cutoff, slots, vorher), spur(*reso, slots, vorher));
                    let (mut t, mut b, mut h) = ([0.0; N], [0.0; N], [0.0; N]);
                    for i in 0..n {
                        (t[i], b[i], h[i]) = f[i].prozess(x[i], c[i], r[i], *vier, sr);
                    }
                    slots[*tp] = t;
                    slots[*bp] = b;
                    slots[*hp] = h;
                }
                Schritt::Allpass { x, fc, fc2, aus, ordnung, f } => {
                    let (x, c, c2) = (spur(*x, slots, vorher), spur(*fc, slots, vorher), spur(*fc2, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = f[i].prozess(x[i], c[i], c2[i], *ordnung, sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Kreuz { x, fc1, fc2, lo, mid, hi, baender, f } => {
                    let (x, c1, c2) = (spur(*x, slots, vorher), spur(*fc1, slots, vorher), spur(*fc2, slots, vorher));
                    let (mut l, mut m, mut h) = ([0.0; N], [0.0; N], [0.0; N]);
                    for i in 0..n {
                        (l[i], m[i], h[i]) = f[i].prozess(x[i], c1[i], c2[i], *baender, sr);
                    }
                    slots[*lo] = l;
                    slots[*mid] = m;
                    slots[*hi] = h;
                }
                Schritt::Paula { hz, trig, gate: _, platz, start, rueckwaerts, wl, wr, b, v } => {
                    let (h, t, pl) = (spur(*hz, slots, vorher), spur(*trig, slots, vorher), spur(*platz, slots, vorher));
                    let (st, ru) = (spur(*start, slots, vorher), spur(*rueckwaerts, slots, vorher));
                    let (mut ol, mut or) = ([0.0; N], [0.0; N]);
                    for i in 0..n {
                        (ol[i], or[i]) = v[i].prozess(b, h[i], t[i], pl[i], st[i], ru[i], sr);
                    }
                    slots[*wl] = ol;
                    slots[*wr] = or;
                }
                Schritt::Notenwahl { hz, aus, noten } => {
                    let h = spur(*hz, slots, vorher);
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = crate::notenwahl::index(h[i], noten);
                    }
                    slots[*aus] = o;
                }
                Schritt::Lfsr { hz, aus, kurz, l } => {
                    let h = spur(*hz, slots, vorher);
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = l[i].prozess(h[i], *kurz, sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Funktion { x, trig, halt, steigen, fallen, form, zyklus, tempo, aus, ende, steigt, f } => {
                    let (x, t, h) = (spur(*x, slots, vorher), spur(*trig, slots, vorher), spur(*halt, slots, vorher));
                    let (st, fa, fo) = (spur(*steigen, slots, vorher), spur(*fallen, slots, vorher), spur(*form, slots, vorher));
                    let (z, te) = (spur(*zyklus, slots, vorher), spur(*tempo, slots, vorher));
                    let (mut oa, mut oe, mut os) = ([0.0; N], [0.0; N], [0.0; N]);
                    for i in 0..n {
                        (oa[i], oe[i], os[i]) = f[i].prozess(x[i], t[i], h[i], st[i], fa[i], fo[i], z[i], te[i], sr);
                    }
                    slots[*aus] = oa;
                    slots[*ende] = oe;
                    slots[*steigt] = os;
                }
                Schritt::Lpg { x, cv, modus, abkling, reso, versatz, aus, l } => {
                    let (x, c, m) = (spur(*x, slots, vorher), spur(*cv, slots, vorher), spur(*modus, slots, vorher));
                    let (ab, r, v) = (spur(*abkling, slots, vorher), spur(*reso, slots, vorher), spur(*versatz, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = l[i].prozess(x[i], c[i], m[i], ab[i], r[i], v[i], sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Mod { z } => z.prozess(n, slots, vorher, hz, gate, vel, regler, beat),
                Schritt::Matrix { e, morph, a, m } => {
                    let mo = lese_spur(*morph, slots, vorher);
                    let mut o = [[0.0f32; N]; 16];
                    m.prozess(n, |i| spur(e[i], slots, vorher), |v| mo.bei(v), &mut o);
                    for j in 0..16 {
                        slots[a[j]] = o[j];
                    }
                }
                Schritt::Chaos { rate, trig: t, aus, aus2, form, betrag, c, .. } => {
                    let (r, t) = (spur(*rate, slots, vorher), spur(*t, slots, vorher));
                    // every `mul` that reads this step multiplies by exactly 0 in every voice (nullen.rs): its product is 0 whatever the
                    // attractor does, so only the note edges are kept and the slots stay as they are (the product is +-0 either way)
                    if nullen_an && !betrag.is_empty() && betrag.iter().all(|q| spur(*q, slots, vorher)[..n].iter().all(|&b| b == 0.0)) {
                        for i in 0..n {
                            c[i].nur_trigger(t[i]);
                        }
                        *nullen_zaehler += 1;
                        pc += 1;
                        continue;
                    }
                    let (mut a, mut b) = ([0.0; N], [0.0; N]);
                    for i in 0..n {
                        (a[i], b[i]) = c[i].prozess(r[i], t[i], *form, sr);
                    }
                    slots[*aus] = a;
                    slots[*aus2] = b;
                }
                Schritt::Schieber { x, hz, auf, ab, f } => {
                    let (x, h) = (spur(*x, slots, vorher), spur(*hz, slots, vorher));
                    let (mut u, mut d) = ([0.0; N], [0.0; N]);
                    for i in 0..n {
                        (u[i], d[i]) = f[i].prozess(x[i], h[i], sr);
                    }
                    slots[*auf] = u;
                    slots[*ab] = d;
                }
                Schritt::Sem { x, cutoff, reso, form, aus, bp, f } => {
                    let (x, c, r, fo) = (spur(*x, slots, vorher), spur(*cutoff, slots, vorher), spur(*reso, slots, vorher), spur(*form, slots, vorher));
                    let (mut a, mut b) = ([0.0; N], [0.0; N]);
                    for i in 0..n {
                        (a[i], b[i]) = f[i].prozess(x[i], c[i], r[i], fo[i], sr);
                    }
                    slots[*aus] = a;
                    slots[*bp] = b;
                }
                Schritt::Diode { x, cutoff, reso, antrieb, bass, aus, f } => {
                    let (x, c, r) = (spur(*x, slots, vorher), spur(*cutoff, slots, vorher), spur(*reso, slots, vorher));
                    let (a, b) = (spur(*antrieb, slots, vorher), spur(*bass, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = f[i].prozess(x[i], c[i], r[i], a[i], b[i], sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Saett { x, antrieb, aus, a } => {
                    let (x, g) = (spur(*x, slots, vorher), spur(*antrieb, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        let v = a[i].verarbeite(x[i] as f64 * 10f64.powf(g[i].clamp(-40.0, 40.0) as f64 / 20.0));
                        o[i] = v as f32;
                    }
                    slots[*aus] = o;
                }
                Schritt::Glatt { x, setzen, aus, zeit, z, springen } => {
                    let (x, s) = (spur(*x, slots, vorher), spur(*setzen, slots, vorher));
                    let k = if *zeit > 0.0 { 1.0 - (-1.0 / (*zeit * sr)).exp() } else { 1.0 };
                    let sprung = std::mem::take(springen);
                    for i in 0..n {
                        if sprung || s[i] >= 0.5 { z[i] = x[i] } else { z[i] += (x[i] - z[i]) * k }
                    }
                    slots[*aus] = *z;
                }
                Schritt::Leitung { x, zeit, hz, aus, l, glatt_k, gleit } => {
                    let (x, z, h) = (spur(*x, slots, vorher), spur(*zeit, slots, vorher), spur(*hz, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        // Gesamtverzögerung d (D2); die Kante hat schon ein Sample beigetragen (D3)
                        let d = if h[i] > 0.0 { sr as f64 / h[i] as f64 } else { z[i] as f64 * sr as f64 / 1000.0 };
                        // `glatt` 0 (the default) leaves the time as it is, bit for bit
                        let d = if *glatt_k < 1.0 { gleit[i].schritt(d, *glatt_k) } else { d };
                        o[i] = l[i].prozess(x[i], d.max(1.0) - 1.0);
                    }
                    slots[*aus] = o;
                }
                Schritt::Tonhoehe { x, st, cent, fenster, mix, aus, t } => {
                    let (x, s, c) = (spur(*x, slots, vorher), spur(*st, slots, vorher), spur(*cent, slots, vorher));
                    let (fe, m) = (spur(*fenster, slots, vorher), spur(*mix, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = t[i].prozess(x[i], s[i], c[i], fe[i], m[i]);
                    }
                    slots[*aus] = o;
                }
                Schritt::Ladder { x, cutoff, reso, aus, f, reso_glatt } => {
                    let (x, c, r) = (spur(*x, slots, vorher), spur(*cutoff, slots, vorher), spur(*reso, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        reso_glatt[i] += (r[i].clamp(0.0, 1.0) - reso_glatt[i]) * k_reso;
                        o[i] = f[i].prozess(x[i], c[i], reso_glatt[i], sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Adsr { gate: g, trig: t, zeiten, aus, e } => {
                    let (g, t) = (spur(*g, slots, vorher), spur(*t, slots, vorher));
                    let z = zeiten.map(|q| spur(q, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        let zi = AdsrZeiten { a: z[0][i], d: z[1][i], s: z[2][i], r: z[3][i] };
                        o[i] = e[i].prozess(g[i] > 0.5, t[i] > 0.5, &zi, sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Mul { a, b, aus } => {
                    let (a, b) = (spur(*a, slots, vorher), spur(*b, slots, vorher));
                    let o = &mut slots[*aus];
                    for i in 0..n {
                        o[i] = a[i] * b[i];
                    }
                }
                Schritt::Add { a, b, c, d, aus } => {
                    let (a, b, c, d) = (spur(*a, slots, vorher), spur(*b, slots, vorher), spur(*c, slots, vorher), spur(*d, slots, vorher));
                    let o = &mut slots[*aus];
                    for i in 0..n {
                        o[i] = a[i] + b[i] + c[i] + d[i];
                    }
                }
                Schritt::Wahl { ein, wahl, aus, e, v } => {
                    // read only the `e.n` candidates in use, one voice at a time (the block never looks at the others)
                    let mut o = [0.0; N];
                    {
                        let (kand, w) = (kandidaten(ein, e.n, slots, vorher), lese_spur(*wahl, slots, vorher));
                        for i in 0..n {
                            let x: [f32; crate::wahl::MAX_EIN] = std::array::from_fn(|k| kand[k].bei(i));
                            o[i] = v[i].prozess(e, &x, w.bei(i));
                        }
                    }
                    slots[*aus][..n].copy_from_slice(&o[..n]);
                }
                Schritt::Chorus { x, mix, l, r, c } => {
                    let (x, m) = (spur(*x, slots, vorher), spur(*mix, slots, vorher));
                    let summe: f32 = x.iter().take(n).sum();
                    let (a, b) = if nullen_an { c.prozess(summe, m[0]) } else { c.prozess_voll(summe, m[0]) };
                    let (mut ol, mut or) = ([0.0; N], [0.0; N]);
                    ol[0] = a;
                    or[0] = b;
                    slots[*l] = ol;
                    slots[*r] = or;
                }
                Schritt::Hall { x, l, r, mix, wl, wr, mix_alt, mix_start: _, h } => {
                    let (x, l, r, m) = (spur(*x, slots, vorher), spur(*l, slots, vorher), spur(*r, slots, vorher), spur(*mix, slots, vorher)[0]);
                    let (mut sl, mut sr_) = ([0.0f32], [0.0f32]);
                    for v in 0..n {
                        sl[0] += x[v] + l[v];
                        sr_[0] += x[v] + r[v];
                    }
                    if m != *mix_alt {
                        *mix_alt = m;
                        h.setze(hall_dsp::HallEinstellung { mix: m as f64, ..h.einstellung() });
                    }
                    h.verarbeite_stereo(&mut sl, &mut sr_);
                    let (mut ol, mut or) = ([0.0; N], [0.0; N]);
                    ol[0] = sl[0];
                    or[0] = sr_[0];
                    slots[*wl] = ol;
                    slots[*wr] = or;
                }
                Schritt::Delay { x, l, r, zeit, fb, mix, takt, wl, wr, d } => {
                    let (x, l, r) = (spur(*x, slots, vorher), spur(*l, slots, vorher), spur(*r, slots, vorher));
                    let z = if *takt > 0.0 {
                        (*takt as f64 / bps / sr as f64 * 1000.0) as f32 // D9: Notenwert in ms beim aktuellen Tempo
                    } else {
                        spur(*zeit, slots, vorher)[0]
                    };
                    let (f, m) = (spur(*fb, slots, vorher)[0], spur(*mix, slots, vorher)[0]);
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
                Schritt::Limiter { x, l, r, wl, wr, b } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    in_stimme0(slots, *wl, *wr, b.prozess(s.0, s.1));
                }
                Schritt::Gate { x, l, r, kl, kr, key, wl, wr, g } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let o = if *key {
                        let k = key_lr(&spur(*kl, slots, vorher), &spur(*kr, slots, vorher), n);
                        g.prozess_key(s.0, s.1, k.0, k.1)
                    } else {
                        g.prozess(s.0, s.1)
                    };
                    in_stimme0(slots, *wl, *wr, o);
                }
                Schritt::Komp { x, l, r, kl, kr, key, wl, wr, k } => {
                    let (a, b) = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let (mut a, mut b) = ([a], [b]);
                    if *key {
                        let (ka, kb) = key_lr(&spur(*kl, slots, vorher), &spur(*kr, slots, vorher), n);
                        k.block(&mut a, &mut b, Some((&[ka], &[kb])));
                    } else {
                        k.block(&mut a, &mut b, None);
                    }
                    in_stimme0(slots, *wl, *wr, (a[0], b[0]));
                }
                Schritt::Eq { x, l, r, p, wl, wr, vorgabe, e } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let mut w = [[0.0f32; 3]; 4];
                    for b in 0..4 {
                        for k in 0..3 {
                            w[b][k] = spur(p[b][k], slots, vorher)[0];
                        }
                    }
                    in_stimme0(slots, *wl, *wr, e.prozess(s.0, s.1, &w, vorgabe));
                }
                Schritt::Multitap { x, l, r, taps, laenge, spread, taper, fb, mix, wl, wr, m } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let p = [taps, laenge, spread, taper, fb, mix].map(|q| spur(*q, slots, vorher)[0]);
                    in_stimme0(slots, *wl, *wr, m.prozess(s.0, s.1, p[0], p[1], p[2], p[3], p[4], p[5]));
                }
                Schritt::Feder { x, l, r, federn, decay, spannung, mix, hoch, wl, wr, f } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let p = [federn, decay, spannung, mix, hoch].map(|q| spur(*q, slots, vorher)[0]);
                    in_stimme0(slots, *wl, *wr, f.prozess(s.0, s.1, p[0], p[1], p[2], p[3], p[4]));
                }
                Schritt::Kennlinie { x, l, r, kl, kr, p, wl, wr, k } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let ks = key_lr(&spur(*kl, slots, vorher), &spur(*kr, slots, vorher), n);
                    let w = p.map(|q| spur(q, slots, vorher)[0]);
                    in_stimme0(slots, *wl, *wr, k.prozess_voll(s.0, s.1, ks.0, ks.1, w));
                }
                Schritt::Takt { ein: q, l, r, t } => {
                    let e: [SpurN<N>; crate::takt::EIN_ZAHL] = std::array::from_fn(|j| spur(q[j], slots, vorher));
                    (slots[*l], slots[*r]) = t.block(&e, n, beat, sr, k_reso);
                }
                Schritt::Fdn { x, l, r, p, wl, wr, vorgabe, f } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let w: [f32; 7] = std::array::from_fn(|k| spur(p[k], slots, vorher)[0]);
                    let lies = |v: f32, vor: f32| if v.is_finite() { v } else { vor };
                    let q = crate::fdn::FdnParam {
                        mix: lies(w[0], vorgabe.mix), decay: lies(w[1], vorgabe.decay), groesse: lies(w[2], vorgabe.groesse),
                        hoch: lies(w[3], vorgabe.hoch), tief: lies(w[4], vorgabe.tief), modul: lies(w[5], vorgabe.modul), pre: lies(w[6], vorgabe.pre),
                    };
                    in_stimme0(slots, *wl, *wr, f.prozess(s.0, s.1, &q));
                }
                Schritt::Rueckwaerts { x, l, r, p, wl, wr, vorgabe, f } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let w: [f32; 3] = std::array::from_fn(|k| spur(p[k], slots, vorher)[0]);
                    let lies = |v: f32, vor: f32| if v.is_finite() { v } else { vor };
                    let q = crate::rueckwaerts::RueckParam { zeit: lies(w[0], vorgabe.zeit), fb: lies(w[1], vorgabe.fb), mix: lies(w[2], vorgabe.mix) };
                    in_stimme0(slots, *wl, *wr, f.prozess(s.0, s.1, &q));
                }
                Schritt::Pan { x, l, r, pan, breite, wl, wr, vorgabe } => {
                    let (x, l, r) = (spur(*x, slots, vorher), spur(*l, slots, vorher), spur(*r, slots, vorher));
                    let (p, b) = (spur(*pan, slots, vorher), spur(*breite, slots, vorher));
                    let (mut ol, mut or) = ([0.0f32; N], [0.0f32; N]);
                    for v in 0..n {
                        let (pv, bv) = (if p[v].is_finite() { p[v] } else { vorgabe.0 }, if b[v].is_finite() { b[v] } else { vorgabe.1 });
                        (ol[v], or[v]) = crate::pan::pan_breite(x[v] + l[v], x[v] + r[v], pv, bv);
                    }
                    slots[*wl] = ol;
                    slots[*wr] = or;
                }
                Schritt::Krume { x, bits, rate, aus, bits0, rate0, k } => {
                    let (x, b, r) = (spur(*x, slots, vorher), spur(*bits, slots, vorher), spur(*rate, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        let bi = if b[i].is_finite() { b[i] } else { *bits0 };
                        let ri = if r[i].is_finite() { r[i] } else { *rate0 };
                        o[i] = k[i].prozess(x[i], bi, ri, sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Phaser { x, l, r, rate, tiefe, fb, mix, wl, wr, voreinstellung, p } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let m = |q: &Quelle, i: usize| {
                        let v = spur(*q, slots, vorher)[0];
                        if v.is_finite() { v } else { voreinstellung[i] }
                    };
                    let (ra, ti, f, mi) = (m(rate, 0), m(tiefe, 1), m(fb, 2), m(mix, 3));
                    in_stimme0(slots, *wl, *wr, p.prozess(s.0, s.1, ra, ti, f, mi));
                }
                Schritt::Sampler { hz, trig, gate, scheibe, rueck, tempo, halb, ausklang, vel, wl, wr, wrl, wrr, e, g: tabelle, z: zonen, rr, rr2, wahl, d, s, s2 } => {
                    let d: &[f32] = d;
                    let (h, t, g) = (spur(*hz, slots, vorher), spur(*trig, slots, vorher), spur(*gate, slots, vorher));
                    let (sc, ru) = (spur(*scheibe, slots, vorher), spur(*rueck, slots, vorher));
                    let (te, ha, au) = (spur(*tempo, slots, vorher), spur(*halb, slots, vorher), spur(*ausklang, slots, vorher));
                    let (mut ol, mut or) = ([0.0; N], [0.0; N]);
                    let (mut fl, mut fr) = ([0.0; N], [0.0; N]);
                    if let Some(zt) = zonen.as_ref() {
                        let ve = spur(*vel, slots, vorher);
                        for i in 0..n {
                            let x = Eingabe { hz: h[i], trig: t[i], gate: g[i], scheibe: sc[i], rueck: ru[i] };
                            let zaehler = *rr;
                            (ol[i], or[i], fl[i], fr[i]) = s[i].prozess_zonen_frei(d, zt, rr, rr2, sr, x, ve[i]);
                            if let Some(zw) = s2.as_mut() {
                                // stage 2c: the second layer plays the second cell with the counter value the first one had
                                let mut z2 = zaehler;
                                let (l2, r2) = zw[i].prozess_zonen_zweite(d, zt, &mut z2, sr, x, ve[i]);
                                ol[i] += l2;
                                or[i] += r2;
                            }
                        }
                    } else {
                        for i in 0..n {
                            let x = Eingabe { hz: h[i], trig: t[i], gate: g[i], scheibe: sc[i], rueck: ru[i] };
                            let w = if *wahl { Some(NotenWahl { tempo: te[i], halb: ha[i], ausklang_ms: au[i] }) } else { None };
                            (ol[i], or[i]) = s[i].prozess_mit(d, e, tabelle.as_deref(), w, sr, x);
                        }
                    }
                    slots[*wl] = ol;
                    slots[*wr] = or;
                    slots[*wrl] = fl;
                    slots[*wrr] = fr;
                }
                Schritt::Vocoder { x, l, r, zisch, mix, wl, wr, voreinstellung, v } => {
                    let (xs, ls, rs) = (spur(*x, slots, vorher), spur(*l, slots, vorher), spur(*r, slots, vorher));
                    let (mut c, mut ml, mut mr) = (0.0f32, 0.0f32, 0.0f32);
                    for i in 0..n {
                        c += xs[i];
                        ml += ls[i];
                        mr += rs[i];
                    }
                    let m = |q: &Quelle, i: usize| {
                        let w = spur(*q, slots, vorher)[0];
                        if w.is_finite() { w } else { voreinstellung[i] }
                    };
                    let (z, mi) = (m(zisch, 0), m(mix, 1));
                    let y = v.prozess(c, ml, mr, z, mi);
                    in_stimme0(slots, *wl, *wr, (y, y));
                }
                Schritt::Faltung { x, l, r, mix, wl, wr, f } => {
                    let s = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let m = spur(*mix, slots, vorher)[0];
                    in_stimme0(slots, *wl, *wr, f.prozess(s.0, s.1, m));
                }
                Schritt::Roehre { x, antrieb, bias, aus, antrieb0, bias0, zwei, satz, r1, r2 } => {
                    let (x, a, b) = (spur(*x, slots, vorher), spur(*antrieb, slots, vorher), spur(*bias, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        let ai = if a[i].is_finite() { a[i] } else { *antrieb0 };
                        let bi = (if b[i].is_finite() { b[i] } else { *bias0 }) as f64;
                        let mut y = r1[i].prozess_satz(satz, bi, x[i], ai, sr);
                        if *zwei {
                            y = r2[i].prozess_satz(satz, bi, y, 0.0, sr);
                        }
                        o[i] = y;
                    }
                    slots[*aus] = o;
                }
                Schritt::Wavetable { hz, trig, pos, verstimmung, breite, pm, warp, tiefe, stapel, wl, wr, aus, e, t, w } => {
                    let (h, tr, p) = (spur(*hz, slots, vorher), spur(*trig, slots, vorher), spur(*pos, slots, vorher));
                    let (d, b) = (spur(*verstimmung, slots, vorher), spur(*breite, slots, vorher));
                    let (pm, wa, ti, st) = (spur(*pm, slots, vorher), spur(*warp, slots, vorher), spur(*tiefe, slots, vorher), spur(*stapel, slots, vorher));
                    let (mut ol, mut or, mut om) = ([0.0; N], [0.0; N], [0.0; N]);
                    for i in 0..n {
                        (ol[i], or[i], om[i]) = w[i].prozess(t, e, sr, WtEingabe { hz: h[i], trig: tr[i], pos: p[i], verstimmung: d[i], breite: b[i], pm: pm[i], warp: wa[i], tiefe: ti[i], stapel: st[i] });
                    }
                    slots[*wl] = ol;
                    slots[*wr] = or;
                    slots[*aus] = om;
                }
                Schritt::Phoenix { ein: q, wl, wr, d, p, spitze } => {
                    let s: [SpurN<N>; 12] = std::array::from_fn(|j| spur(q[j], slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        let x = PhEingabe { hz: s[0][i], trig: s[1][i], gate: s[2][i], pos: s[3][i], tempo: s[4][i], rauschen: s[5][i], kipp: s[6][i],
                                            morph: s[7][i], spreiz: s[8][i], klang: s[9][i], klang_b: s[10][i], vel: s[11][i] };
                        o[i] = p.prozess(i, &x, d);
                    }
                    // inner peak (ruhe.rs): a running voice counts as sound, also through a silent stretch of its file
                    if spitze.an() { for i in 0..n { if p.aktiv(i) { spitze.merke(1.0); } } }
                    slots[*wl] = o;
                    slots[*wr] = o;
                }
                Schritt::Resonator { ein: q, aus, e, satz, v } => {
                    let s: [SpurN<N>; 9] = std::array::from_fn(|j| spur(q[j], slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        let x = RsEingabe { hz: s[0][i], trig: s[1][i], staerke: s[2][i], x: s[3][i], material: s[4][i], helligkeit: s[5][i], groesse: s[6][i], position: s[7][i], inharmonie: s[8][i] };
                        o[i] = v[i].prozess(satz, e, sr, x);
                    }
                    slots[*aus] = o;
                }
                Schritt::Metall { ein: q, aus, huelle, e, m } => {
                    let x: [SpurN<N>; 8] = std::array::from_fn(|j| spur(q[j], slots, vorher));
                    (slots[*aus], slots[*huelle]) = crate::metall::prozess_stimmen(m, e, sr, n, &x);
                }
                Schritt::Fm { hz, gate, trig, vel, index, rueck, zeit, op, aus, e, v, spitze } => {
                    let (h, g, t) = (spur(*hz, slots, vorher), spur(*gate, slots, vorher), spur(*trig, slots, vorher));
                    let (ve, ix, rk, z) = (spur(*vel, slots, vorher), spur(*index, slots, vorher), spur(*rueck, slots, vorher), spur(*zeit, slots, vorher));
                    let ops: [SpurN<N>; crate::fm::NOP] = std::array::from_fn(|k| spur(op[k], slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        let eo: [f32; crate::fm::NOP] = std::array::from_fn(|k| ops[k][i]);
                        o[i] = v[i].prozess(e, sr, crate::fm::Eingabe { hz: h[i], gate: g[i], trig: t[i], vel: ve[i], index: ix[i], rueck: rk[i], zeit: z[i], op: eo });
                    }
                    // inner peak (ruhe.rs): a modulator envelope ringing behind a silent carrier keeps the device awake
                    if spitze.an() { for s in v[..n].iter() { spitze.merke(s.huelle_max()); } }
                    slots[*aus] = o;
                }
                Schritt::Granular { hz, trig, gate, x, groesse, dichte, pos, pos_zufall, tonhoehe, ton_zufall, breite, fenster, frieren, streuung, quelle, fenster_form, budget, wl, wr, e, m, g } => {
                    let (xs, fr) = (spur(*x, slots, vorher), spur(*frieren, slots, vorher));
                    m.schreibe(xs.iter().take(n).sum(), fr[0] > 0.5);
                    let (h, tr, ga, gr) = (spur(*hz, slots, vorher), spur(*trig, slots, vorher), spur(*gate, slots, vorher), spur(*groesse, slots, vorher));
                    let (di, po, pz) = (spur(*dichte, slots, vorher), spur(*pos, slots, vorher), spur(*pos_zufall, slots, vorher));
                    let (th, tz, br, fe) = (spur(*tonhoehe, slots, vorher), spur(*ton_zufall, slots, vorher), spur(*breite, slots, vorher), spur(*fenster, slots, vorher));
                    let (st, qu, ff) = (spur(*streuung, slots, vorher), spur(*quelle, slots, vorher), spur(*fenster_form, slots, vorher));
                    // grain budget: the playing voices (gate high, pitch above 0) share `budget` grains, a whole number each
                    let erlaubt = if *budget > 0.0 {
                        let spielend = (0..n).filter(|&i| ga[i] > 0.5 && h[i] > 0.0).count().max(1);
                        ((*budget as usize) / spielend).max(1) as f32
                    } else {
                        0.0
                    };
                    let (mut ol, mut or) = ([0.0; N], [0.0; N]);
                    for i in 0..n {
                        let ein = GrEingabe { hz: h[i], trig: tr[i], gate: ga[i], groesse: gr[i], dichte: di[i], pos: po[i], pos_zufall: pz[i], tonhoehe: th[i],
                                              ton_zufall: tz[i], breite: br[i], fenster: fe[i], frieren: fr[i], streuung: st[i], quelle: qu[i], form: ff[i], erlaubt };
                        (ol[i], or[i]) = g[i].prozess(m, e, sr, ein);
                    }
                    slots[*wl] = ol;
                    slots[*wr] = or;
                }
                Schritt::Saite { x, hz, trig, vel, ausklang, daempfung, hell, lage, koerper_mix, aus, e, s } => {
                    let (xi, h, tr, ve) = (spur(*x, slots, vorher), spur(*hz, slots, vorher), spur(*trig, slots, vorher), spur(*vel, slots, vorher));
                    let (au, da, he) = (spur(*ausklang, slots, vorher), spur(*daempfung, slots, vorher), spur(*hell, slots, vorher));
                    let (la, km) = (spur(*lage, slots, vorher), spur(*koerper_mix, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = s[i].prozess(e, sr, SaEingabe { x: xi[i], hz: h[i], trig: tr[i], vel: ve[i], ausklang: au[i], daempfung: da[i], hell: he[i], lage: la[i], koerper_mix: km[i] });
                    }
                    slots[*aus] = o;
                }
                Schritt::Kamm { x, hz, fb, daempf, mix, aus, k } => {
                    let (xi, h, f) = (spur(*x, slots, vorher), spur(*hz, slots, vorher), spur(*fb, slots, vorher));
                    let (d, m) = (spur(*daempf, slots, vorher), spur(*mix, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = k[i].prozess(xi[i], h[i], f[i], d[i], m[i]);
                    }
                    slots[*aus] = o;
                }
                Schritt::Formant { x, vokal, versatz, q, mix, aus, f } => {
                    let (xi, v, s) = (spur(*x, slots, vorher), spur(*vokal, slots, vorher), spur(*versatz, slots, vorher));
                    let (qq, m) = (spur(*q, slots, vorher), spur(*mix, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = f[i].prozess(xi[i], v[i], s[i], qq[i], m[i], sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Ms20 { x, cutoff, reso, antrieb, tp, hp, modus, f } => {
                    let (x, c, r, a) = (spur(*x, slots, vorher), spur(*cutoff, slots, vorher), spur(*reso, slots, vorher), spur(*antrieb, slots, vorher));
                    let (mut t, mut h) = ([0.0; N], [0.0; N]);
                    for i in 0..n {
                        (t[i], h[i]) = f[i].prozess(x[i], c[i], r[i], a[i], *modus, sr);
                    }
                    slots[*tp] = t;
                    slots[*hp] = h;
                }
                Schritt::Trommeln { ein: q, aus, e, t } => {
                    let (tr, ve, h) = (spur(q[0], slots, vorher), spur(q[1], slots, vorher), spur(q[2], slots, vorher));
                    let o = {
                        let (sl, vo): (&[SpurN<N>], &[SpurN<N>]) = (slots, vorher);
                        crate::trommeln::prozess_stimmen(t, e, sr, n, &tr, &ve, &h, &|k, i| match q[k] {
                            Quelle::Slot(s) => sl[s][i],
                            Quelle::Vorher(s) => vo[s][i],
                            Quelle::Fest(w) => w,
                        })
                    };
                    slots[*aus] = o;
                }
                Schritt::Falter { x, antrieb, symmetrie, form, aus, ueber, f } => {
                    let (x, a, s, fo) = (spur(*x, slots, vorher), spur(*antrieb, slots, vorher), spur(*symmetrie, slots, vorher), spur(*form, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = f[i].prozess(x[i], a[i], s[i], fo[i], *ueber);
                    }
                    slots[*aus] = o;
                }
                Schritt::Drift { rate, fest, aus, d, .. } => {
                    let (r, f) = (spur(*rate, slots, vorher), spur(*fest, slots, vorher));
                    let mut o = [0.0; N];
                    for i in 0..n {
                        o[i] = d[i].prozess(r[i], f[i], sr);
                    }
                    slots[*aus] = o;
                }
                Schritt::Labor { x, l, r, st, wl, wr, b } => {
                    let (a, c) = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let mut werte = [0.0f32; crate::labor::STEUER_ZAHL];
                    for (w, q) in werte.iter_mut().zip(st.iter()) {
                        *w = lese_spur(*q, slots, vorher).bei(0);
                    }
                    let o = b.prozess(a, c, &werte);
                    in_stimme0(slots, *wl, *wr, o);
                }
                Schritt::Remix { x, l, r, st, wl, wr, b } => {
                    let (a, c) = summe_lr(&spur(*x, slots, vorher), &spur(*l, slots, vorher), &spur(*r, slots, vorher), n);
                    let mut werte = [0.0f32; crate::remix::STEUER_ZAHL];
                    for (w, q) in werte.iter_mut().zip(st.iter()) {
                        *w = lese_spur(*q, slots, vorher).bei(0);
                    }
                    let o = b.prozess(a, c, &werte, beat, bps);
                    in_stimme0(slots, *wl, *wr, o);
                }
                Schritt::Eingang { wl, wr } => in_stimme0(slots, *wl, *wr, *ein),
                Schritt::Ausgang { x, l, r } => {
                    let (x, l, r) = (spur(*x, slots, vorher), spur(*l, slots, vorher), spur(*r, slots, vorher));
                    for v in 0..n {
                        links += x[v] + l[v];
                        rechts += x[v] + r[v];
                    }
                }
                Schritt::WahlVor { wahl, e, v, braucht } => {
                    let mut b = 0u8;
                    let w = lese_spur(*wahl, slots, vorher);
                    for vi in 0..n {
                        v[vi].aktualisiere(e, w.bei(vi));
                        b |= v[vi].braucht(e.n);
                    }
                    *braucht = b;
                }
                Schritt::Zweig { vor, k, ende, lief, slots: block, phasen } => {
                    let noetig = !zweige_an || match &kopf[*vor] {
                        Schritt::WahlVor { braucht, v, .. } => match probe {
                            Fehlerprobe::Keine => (*braucht >> *k) & 1 == 1,
                            Fehlerprobe::ZielAuslassen => false,
                            Fehlerprobe::FadeAbschneiden => v[..n].iter().any(|s| s.ziel() == *k),
                        },
                        _ => true,
                    };
                    // a branch that ends at or before its own guard cannot be built by `zerlege`; should one ever get here, run it
                    // as a branch of no steps rather than loop or index out of range
                    let ende_ok = (*ende).clamp(pc + 1, laenge);
                    if !noetig {
                        *lief = false;
                        *uebersprungen += (ende_ok - pc - 1) as u64;
                        // the oscillators inside keep their place: phase only
                        for &i in phasen.iter() {
                            if i > pc && i < ende_ok {
                                phase_weiter(&mut folge[i - pc - 1], n, sr, beat, slots, vorher);
                            }
                        }
                        pc = ende_ok;
                        continue;
                    }
                    if !*lief {
                        // the branch was off: it starts from the state of a fresh program, not from where it stopped. The
                        // oscillators are not reset: they kept their phase while the branch was off (as the reference does).
                        for st in folge[..ende_ok - pc - 1].iter_mut() {
                            if crate::zweige::wirkung(st) != Some(crate::zweige::Wirkung::Phase) {
                                st.zuruecksetzen();
                            }
                        }
                        for &sl in block.iter() {
                            slots[sl] = [0.0; N];
                            vorher[sl] = [0.0; N];
                        }
                        *lief = true;
                    }
                }
                Schritt::WahlMisch { vor, ein, aus } => {
                    if let Schritt::WahlVor { e, v, .. } = &kopf[*vor] {
                        let mut o = [0.0; N];
                        {
                            let kand = kandidaten(ein, e.n, slots, vorher);
                            for i in 0..n {
                                let x: [f32; crate::wahl::MAX_EIN] = std::array::from_fn(|k| kand[k].bei(i));
                                o[i] = v[i].mische(e, &x);
                            }
                        }
                        slots[*aus][..n].copy_from_slice(&o[..n]);
                    }
                }
            }
            pc += 1;
        }
        self.beat += self.bps;
        *trig = [0.0; N];
        *erste = [0.0; N];
        self.wieder = [false; N];
        if self.messen {
            // integer max of the absolute bit patterns: branch-free, a NaN lies above infinity and stays (see spitze.rs)
            let mut m = self.innen.to_bits() & 0x7fff_ffff;
            for &s in self.wache.iter() {
                for &v in self.slots[s as usize][..n].iter() {
                    m = m.max(v.to_bits() & 0x7fff_ffff);
                }
            }
            self.innen = f32::from_bits(m);
        }
        for &s in self.verzoegert.iter() {
            self.vorher[s] = self.slots[s];
        }
        if !(links.is_finite() && rechts.is_finite()) {
            self.rettungen = self.rettungen.saturating_add(1);
            self.zuruecksetzen();
            return (0.0, 0.0);
        }
        (links, rechts)
    }
}
