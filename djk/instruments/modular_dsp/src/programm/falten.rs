//! Knob folding: a `regler` node has no inputs, so its slot only changes when its knob changes. The translator takes the
//! `regler` steps out of the step list; `setze_regler` writes their slots when the knob value changes, and translation and
//! `zuruecksetzen` write all of them. Same value formula as the step had (one function), same slots, same lanes.
use super::schritt::Schritt;
use super::{Programm, REGLER};

/// A `regler` node taken out of the step list: its output slot and its value rule.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Gefaltet {
    aus: usize,
    nr: usize,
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

/// Takes the `regler` steps out of the list, except those whose output slot a delayed edge reads: such a step stays where it is, so
/// that a branch re-entry still zeroes its slot and `vorher` together with the branch (the delayed reader sees 0 in the first
/// sample). Returns the other steps (order kept) and the folded knobs sorted by knob number.
pub(crate) fn herausnehmen<const N: usize>(schritte: Vec<Schritt<N>>, verzoegert: &[usize]) -> (Vec<Schritt<N>>, Vec<Gefaltet>) {
    let mut rest = Vec::with_capacity(schritte.len());
    let mut gefaltet = Vec::new();
    for s in schritte {
        match s {
            Schritt::Regler { aus, nr, min, max, log, mitte } if !verzoegert.contains(&aus) => gefaltet.push(Gefaltet { aus, nr, min, max, log, mitte }),
            s => rest.push(s),
        }
    }
    gefaltet.sort_by_key(|g| g.nr);
    (rest, gefaltet)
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
    }

    /// Reference switch for tests: off evaluates every folded `regler` node at the start of every sample (the work the step list
    /// did before folding); on (default) writes the slots only when a knob changes. The output is the same.
    #[doc(hidden)]
    pub fn setze_falten(&mut self, an: bool) {
        self.falten = an;
        if an { self.schreibe_alle_gefaltet(); }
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
