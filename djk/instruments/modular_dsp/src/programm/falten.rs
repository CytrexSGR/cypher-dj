//! Knob folding: a `regler` node has no inputs, so its slot only changes when its knob changes. The translator takes the
//! `regler` steps out of the step list; `setze_regler` writes their slots when the knob value changes, and translation and
//! `zuruecksetzen` write all of them. Same value formula as the step had (one function), same slots, same lanes.
use super::schritt::Schritt;
use super::{Programm, Quelle, REGLER};
use std::collections::BTreeSet;

/// A `regler` node taken out of the step list: its output slot and its value rule.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Gefaltet {
    pub(super) aus: usize,
    pub(super) nr: usize,
    min: f32,
    max: f32,
    log: bool,
    mitte: Option<f32>,
}

/// The value of a `regler` node at knob position `k` (0..1): linear or (log) geometric between `min` and `max`; with a centre
/// value knob 0.5 returns `mitte` by branch (never by interpolation), the ends return `min` and `max` exactly, each half is
/// linear or (log) geometric between its two ends.
#[inline]
pub(crate) fn regler_wert(min: f32, max: f32, log: bool, mitte: Option<f32>, k: f32) -> f32 {
    match mitte {
        None => if log { min * (max / min).powf(k) } else { min + (max - min) * k },
        Some(m) => regler_mit_mitte(min, max, log, m, k),
    }
}

#[inline]
fn regler_mit_mitte(min: f32, max: f32, log: bool, mitte: f32, k: f32) -> f32 {
    if k == 0.5 {
        return mitte;
    }
    if k <= 0.0 {
        return min;
    }
    if k >= 1.0 {
        return max;
    }
    let (von, bis, t) = if k < 0.5 { (min, mitte, k * 2.0) } else { (mitte, max, (k - 0.5) * 2.0) };
    if log {
        // pow can overshoot an end of the half by one ulp: keep the result inside it
        (von * (bis / von).powf(t)).clamp(von.min(bis), von.max(bis))
    } else {
        von + (bis - von) * t
    }
}

impl Gefaltet {
    #[inline]
    fn wert(&self, k: f32) -> f32 { regler_wert(self.min, self.max, self.log, self.mitte, k) }
}

/// A step taken out of the list because everything it reads is a knob, a constant or the output of another such step. Its slot only
/// changes when a knob changes (or, for a switching `wahl`, while a crossfade runs), so `Kette::lauf` evaluates it then and not in
/// every sample. The arithmetic is the one of the step it replaces.
pub(crate) enum FaltOp<const N: usize> {
    Konst { aus: usize, wert: f32 },
    Mul { a: Quelle, b: Quelle, aus: usize },
    Add { a: Quelle, b: Quelle, c: Quelle, d: Quelle, aus: usize },
    Transponiere { hz: Quelle, st: Quelle, cent: Quelle, aus: usize },
    /// `v` is the state of the selector per voice; a `wahl` keeps running (its op stays dirty) until no voice is crossfading
    Wahl { ein: [Quelle; 8], wahl: Quelle, aus: usize, e: crate::wahl::Einstellung, v: Box<[crate::wahl::Stimme; N]> },
}

/// The folded ops in step order (producers before consumers), who reads whom, and which ops have to run before the next sample.
pub(crate) struct Kette<const N: usize> {
    ops: Vec<FaltOp<N>>,
    /// bit i: op i has to run before the next sample
    schmutzig: Vec<u64>,
    /// ops that stay dirty after the running pass (a crossfading `wahl`); empty between passes
    bleibt: Vec<u64>,
    /// ops that read the output slot of op i
    verbraucher: Vec<Vec<u32>>,
    /// ops that read a folded knob slot of knob k (0-based)
    knopf_ops: Vec<Vec<u32>>,
    /// any op is dirty
    offen: bool,
    /// evaluations since load (diagnostic)
    auswertungen: u64,
}

impl<const N: usize> Kette<N> {
    fn leer() -> Self {
        Kette { ops: Vec::new(), schmutzig: Vec::new(), bleibt: Vec::new(), verbraucher: Vec::new(), knopf_ops: vec![Vec::new(); REGLER], offen: false, auswertungen: 0 }
    }

    pub(crate) fn laenge(&self) -> usize { self.ops.len() }

    /// The slots the folded steps write
    pub(super) fn ausgaenge(&self) -> impl Iterator<Item = usize> + '_ {
        self.ops.iter().map(|op| match *op {
            FaltOp::Konst { aus, .. } | FaltOp::Mul { aus, .. } | FaltOp::Add { aus, .. } | FaltOp::Transponiere { aus, .. } | FaltOp::Wahl { aus, .. } => aus,
        })
    }

    pub(crate) fn auswertungen(&self) -> u64 { self.auswertungen }

    /// Every op must run before the next sample (translation, reset, switching the folding on, the reference mode).
    pub(crate) fn alle_schmutzig(&mut self) {
        for (w, d) in self.schmutzig.iter_mut().enumerate() {
            let bis = (self.ops.len() - w * 64).min(64);
            *d = if bis == 64 { u64::MAX } else { (1u64 << bis) - 1 };
        }
        self.offen = !self.ops.is_empty();
    }

    /// A knob moved: the ops reading it run before the next sample.
    #[inline]
    pub(crate) fn knopf_bewegt(&mut self, k: usize) {
        for &i in &self.knopf_ops[k] {
            self.schmutzig[i as usize / 64] |= 1 << (i % 64);
            self.offen = true;
        }
    }

    /// The device slept or was reset: a folded `wahl` takes its position at once again (as the step does), so it runs once more.
    pub(crate) fn nach_schlaf(&mut self) {
        for (i, op) in self.ops.iter_mut().enumerate() {
            if let FaltOp::Wahl { v, .. } = op {
                v.iter_mut().for_each(|x| x.springen());
                self.schmutzig[i / 64] |= 1 << (i % 64);
                self.offen = true;
            }
        }
    }

    pub(crate) fn zuruecksetzen(&mut self) {
        for op in self.ops.iter_mut() {
            if let FaltOp::Wahl { v, .. } = op {
                **v = [crate::wahl::Stimme::default(); N];
            }
        }
        self.alle_schmutzig();
    }

    /// Runs the dirty ops in step order. An op whose output did not change leaves its readers alone; a `wahl` stays dirty while a
    /// voice crossfades. Allocates nothing; costs one flag test when nothing is dirty.
    #[inline]
    pub(crate) fn lauf(&mut self, slots: &mut [[f32; N]], n: usize) {
        if !self.offen {
            return;
        }
        self.lauf_offen(slots, n);
    }

    fn lauf_offen(&mut self, slots: &mut [[f32; N]], n: usize) {
        // the ops that stay dirty for the next sample (a crossfading `wahl`) are collected here so that this pass does not run them twice
        for w in 0..self.schmutzig.len() {
            loop {
                let bits = self.schmutzig[w];
                if bits == 0 {
                    break;
                }
                let i = w * 64 + bits.trailing_zeros() as usize;
                self.schmutzig[w] &= !(1u64 << (i % 64));
                self.auswerten(i, slots, n);
            }
        }
        self.offen = self.bleibt.iter().any(|b| *b != 0);
        for (d, b) in self.schmutzig.iter_mut().zip(self.bleibt.iter_mut()) {
            *d |= std::mem::take(b);
        }
    }

    #[inline]
    fn auswerten(&mut self, i: usize, slots: &mut [[f32; N]], n: usize) {
        {
            self.auswertungen += 1;
            let (aus, o, blendet) = match &mut self.ops[i] {
                FaltOp::Konst { aus, wert } => (*aus, [*wert; N], false),
                FaltOp::Mul { a, b, aus } => {
                    let mut o = [0.0f32; N];
                    for v in 0..n {
                        o[v] = lies(*a, slots, v) * lies(*b, slots, v);
                    }
                    (*aus, o, false)
                }
                FaltOp::Add { a, b, c, d, aus } => {
                    let mut o = [0.0f32; N];
                    for v in 0..n {
                        o[v] = lies(*a, slots, v) + lies(*b, slots, v) + lies(*c, slots, v) + lies(*d, slots, v);
                    }
                    (*aus, o, false)
                }
                FaltOp::Transponiere { hz, st, cent, aus } => {
                    let mut o = [0.0f32; N];
                    for v in 0..n {
                        o[v] = lies(*hz, slots, v) * ((lies(*st, slots, v) + lies(*cent, slots, v) * 0.01) / 12.0).exp2();
                    }
                    (*aus, o, false)
                }
                FaltOp::Wahl { ein, wahl, aus, e, v: zustand } => {
                    let mut o = [0.0f32; N];
                    let mut blendet = false;
                    for v in 0..n {
                        let x: [f32; crate::wahl::MAX_EIN] = std::array::from_fn(|k| if k < e.n { lies(ein[k], slots, v) } else { 0.0 });
                        o[v] = zustand[v].prozess(e, &x, lies(*wahl, slots, v));
                        blendet |= zustand[v].blendet();
                    }
                    (*aus, o, blendet)
                }
            };
            if blendet {
                self.bleibt[i / 64] |= 1 << (i % 64);
            }
            let ziel = &mut slots[aus][..n];
            if ziel.iter().zip(&o[..n]).any(|(x, y)| x.to_bits() != y.to_bits()) {
                ziel.copy_from_slice(&o[..n]);
                for &c in &self.verbraucher[i] {
                    self.schmutzig[c as usize / 64] |= 1 << (c % 64);
                }
            }
        }
    }
}

#[inline(always)]
fn lies<const N: usize>(q: Quelle, slots: &[[f32; N]], v: usize) -> f32 {
    match q {
        Quelle::Slot(s) => slots[s][v],
        Quelle::Fest(w) => w,
        // never folded: `herausnehmen` takes no step with a delayed input
        Quelle::Vorher(_) => 0.0,
    }
}

/// Takes the `regler` steps out of the list, except those whose output slot a delayed edge reads: such a step stays where it is, so
/// that a branch re-entry still zeroes its slot and `vorher` together with the branch (the delayed reader sees 0 in the first
/// sample). The same goes for `konst`, `mul`, `add`, `transponiere` and `wahl` steps whose inputs are all knobs, constants or outputs of
/// steps taken out before (read through same-sample edges only): they become the `Kette`. Returns the other steps (order kept), the
/// folded knobs sorted by knob number and the chain.
pub(crate) fn herausnehmen<const N: usize>(schritte: Vec<Schritt<N>>, verzoegert: &[usize]) -> (Vec<Schritt<N>>, Vec<Gefaltet>, Kette<N>) {
    let mut rest = Vec::with_capacity(schritte.len());
    let mut gefaltet = Vec::new();
    let mut kette = Kette::leer();
    // slots that hold a value no step but the folded ones writes: knobs and the outputs of the folded ops
    let mut fest: BTreeSet<usize> = BTreeSet::new();
    let mut knopf_slot: Vec<(usize, usize)> = Vec::new();
    let mut op_von_slot: std::collections::BTreeMap<usize, usize> = std::collections::BTreeMap::new();
    let ok = |q: &Quelle, fest: &BTreeSet<usize>| match q {
        Quelle::Fest(_) => true,
        Quelle::Slot(s) => fest.contains(s),
        Quelle::Vorher(_) => false,
    };
    for s in schritte {
        let op = match s {
            Schritt::Regler { aus, nr, min, max, log, mitte } if !verzoegert.contains(&aus) => {
                gefaltet.push(Gefaltet { aus, nr, min, max, log, mitte });
                fest.insert(aus);
                knopf_slot.push((aus, nr));
                continue;
            }
            Schritt::Konst { aus, wert } if !verzoegert.contains(&aus) => FaltOp::Konst { aus, wert },
            Schritt::Mul { a, b, aus } if !verzoegert.contains(&aus) && ok(&a, &fest) && ok(&b, &fest) => FaltOp::Mul { a, b, aus },
            Schritt::Add { a, b, c, d, aus }
                if !verzoegert.contains(&aus) && [a, b, c, d].iter().all(|q| ok(q, &fest)) => FaltOp::Add { a, b, c, d, aus },
            Schritt::Transponiere { hz, st, cent, aus }
                if !verzoegert.contains(&aus) && [hz, st, cent].iter().all(|q| ok(q, &fest)) => FaltOp::Transponiere { hz, st, cent, aus },
            Schritt::Wahl { ein, wahl, aus, e, v }
                if !verzoegert.contains(&aus) && ok(&wahl, &fest) && ein[..e.n].iter().all(|q| ok(q, &fest)) => FaltOp::Wahl { ein, wahl, aus, e, v },
            s => {
                rest.push(s);
                continue;
            }
        };
        let (aus, eingaenge): (usize, Vec<Quelle>) = match &op {
            FaltOp::Konst { aus, .. } => (*aus, vec![]),
            FaltOp::Mul { a, b, aus } => (*aus, vec![*a, *b]),
            FaltOp::Add { a, b, c, d, aus } => (*aus, vec![*a, *b, *c, *d]),
            FaltOp::Transponiere { hz, st, cent, aus } => (*aus, vec![*hz, *st, *cent]),
            FaltOp::Wahl { ein, wahl, aus, e, .. } => (*aus, ein[..e.n].iter().copied().chain([*wahl]).collect()),
        };
        let idx = kette.ops.len() as u32;
        for q in eingaenge {
            if let Quelle::Slot(sl) = q {
                if let Some(&(_, nr)) = knopf_slot.iter().find(|(a, _)| *a == sl) {
                    if nr < REGLER && !kette.knopf_ops[nr].contains(&idx) { kette.knopf_ops[nr].push(idx); }
                } else if let Some(&j) = op_von_slot.get(&sl) {
                    if !kette.verbraucher[j].contains(&idx) { kette.verbraucher[j].push(idx); }
                }
            }
        }
        fest.insert(aus);
        op_von_slot.insert(aus, idx as usize);
        kette.ops.push(op);
        kette.verbraucher.push(Vec::new());
    }
    kette.schmutzig = vec![0u64; kette.ops.len().div_ceil(64)];
    kette.bleibt = vec![0u64; kette.schmutzig.len()];
    kette.alle_schmutzig();
    gefaltet.sort_by_key(|g| g.nr);
    (rest, gefaltet, kette)
}

/// Per knob (0-based) the range of its entries in the sorted list.
pub(crate) fn bereiche(gefaltet: &[Gefaltet]) -> [(u32, u32); REGLER] {
    let mut b = [(0u32, 0u32); REGLER];
    let mut i = 0;
    while i < gefaltet.len() {
        let nr = gefaltet[i].nr;
        let von = i;
        while i < gefaltet.len() && gefaltet[i].nr == nr { i += 1; }
        if nr < REGLER { b[nr] = (von as u32, i as u32); }
    }
    b
}

impl<const N: usize> Programm<N> {
    /// Writes the slots of the folded nodes of knob `i` (0-based) from the stored knob value. No allocation.
    #[inline]
    pub(crate) fn schreibe_gefaltet(&mut self, i: usize) {
        let (von, bis) = self.falt_bereich[i];
        let (n, k) = (self.stimmen, self.regler[i]);
        for g in &self.gefaltet[von as usize..bis as usize] {
            self.slots[g.aus][..n].fill(g.wert(k));
        }
        // the folded ops that read this knob run before the next sample
        self.kette.knopf_bewegt(i);
    }

    /// Is `slot` the output of a folded `regler` node (its slot holds the current knob value at any time)?
    pub(crate) fn ist_gefaltet(gefaltet: &[Gefaltet], slot: usize) -> bool {
        gefaltet.iter().any(|g| g.aus == slot)
    }

    /// Writes every folded slot from the stored knob values (translation, `zuruecksetzen`, `setze_falten(true)`).
    pub(crate) fn schreibe_alle_gefaltet(&mut self) {
        let n = self.stimmen;
        for g in &self.gefaltet {
            let w = g.wert(self.regler[g.nr]);
            self.slots[g.aus][..n].fill(w);
        }
        self.kette.alle_schmutzig();
    }

    /// Number of nodes of the chain (`konst`, `mul`, `add`, `transponiere`, `wahl` of knobs and constants) that run when a knob
    /// moves and not in every sample (diagnostic for tests).
    #[doc(hidden)]
    pub fn falt_knoten(&self) -> usize { self.kette.laenge() }

    /// How often a node of the chain has been evaluated since loading (diagnostic for tests).
    #[doc(hidden)]
    pub fn falt_auswertungen(&self) -> u64 { self.kette.auswertungen() }

    /// Reference switch for tests: off evaluates every folded `regler` node at the start of every sample (the work the step list
    /// did before folding); on (default) writes the slots only when a knob changes. The output is the same.
    #[doc(hidden)]
    pub fn setze_falten(&mut self, an: bool) {
        self.falten = an;
        // off: the chain runs completely at the start of every sample (`sample_stereo`)
        if an { self.schreibe_alle_gefaltet(); }
        self.neutral_stellen();
    }

    /// Steps run per sample, counting the folded `regler` nodes when they are evaluated per sample (diagnostic for tests).
    #[doc(hidden)]
    pub fn schritte_je_sample(&self) -> usize { self.schritte.len() + if self.falten { 0 } else { self.gefaltet.len() } }

    /// Per-sample evaluation of the folded nodes (reference mode only).
    #[inline]
    pub(crate) fn werte_gefaltet_je_sample(gefaltet: &[Gefaltet], slots: &mut [[f32; N]], regler: &[f32; REGLER], n: usize) {
        for g in gefaltet {
            slots[g.aus][..n].fill(g.wert(regler[g.nr]));
        }
    }
}
