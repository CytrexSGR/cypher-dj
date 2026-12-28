//! A knob that came to a graph later (a key of its `anfang` map) costs nothing while it stands at 0: the steps that only serve
//! it stand still (`nullen::neutral_plan`). Turning it up wakes them with fresh state and moves the knob there over `RAMPE_S`,
//! so there is no step in the sound and a filter has settled before it is heard; turning it back to 0 moves down the same way and
//! then puts them to sleep again. Before the first sample (and after a reset) the knob takes its place at once. The plan is made
//! at translation; switching allocates nothing.
use super::{Programm, Schritt};
use crate::nullen::{neutral_plan, Tat};

/// How long the knob takes from 0 to 1
const RAMPE_S: f32 = 0.01;

pub(super) struct Neutral {
    /// the knob, 0-based
    knopf: usize,
    /// per step what it does while the knob is at 0
    pub(super) tat: Vec<Tat>,
    /// slots that hold a constant then
    fest: Vec<(usize, f32)>,
    /// the watched slots without the ones that are not computed: swapped with `wache`
    wache: Vec<u32>,
    stellung: f32,
}

impl<const N: usize> Programm<N> {
    /// For `uebersetzen`: knob `nr` (1-based) came to the graph later and rests at 0. Allocates.
    pub(crate) fn setze_spaeten_regler(&mut self, nr: usize) {
        let k = nr - 1;
        let slots: Vec<usize> = self.gefaltet.iter().filter(|g| g.nr == k).map(|g| g.aus).collect();
        if slots.is_empty() || self.regler_vorgabe[k] != 0.0 || slots.iter().any(|&s| self.slots[s][0] != 0.0) {
            return;
        }
        let Some((tat, fest)) = neutral_plan(&self.schritte, &slots, &self.verzoegert) else { return };
        let still: Vec<u32> = self.schritte.iter().zip(&tat)
            .filter(|(_, t)| matches!(t, Tat::Ruht(_)))
            .flat_map(|(s, _)| crate::zweige::ausgaenge(s))
            .map(|s| s as u32)
            .collect();
        let wache = self.wache.iter().copied().filter(|s| !still.contains(s)).collect();
        self.neutral = Some(Box::new(Neutral { knopf: k, tat, fest, wache, stellung: 0.0 }));
        self.neutral_stellen();
    }

    /// Whether the steps of the late knob stand still at the moment
    #[doc(hidden)]
    pub fn neutral_ruht(&self) -> bool { self.ruht }

    /// The knob takes the place it is set to at once (translation, reset, the test switches).
    pub(super) fn neutral_stellen(&mut self) {
        self.gelaufen = false;
        self.rampt = false;
        let Some(n) = self.neutral.as_mut() else { return };
        n.stellung = self.regler[n.knopf];
        let ruhen = n.stellung == 0.0 && self.nullen && self.falten;
        self.neutral_ruhen(ruhen);
    }

    /// `setze_regler` moved knob `k` (0-based) and has written its slots with the new value.
    pub(super) fn neutral_gedreht(&mut self, k: usize) {
        if self.neutral.as_ref().map_or(true, |n| n.knopf != k) {
            return;
        }
        if !self.gelaufen {
            self.neutral_stellen();
            return;
        }
        self.rampt = true;
        // the slots hold where the knob is on its way, not where it is going
        self.neutral_schreiben();
    }

    fn neutral_schreiben(&mut self) {
        let Some(n) = self.neutral.as_ref() else { return };
        let (k, w, stimmen) = (n.knopf, n.stellung, self.stimmen);
        for g in self.gefaltet.iter().filter(|g| g.nr == k) {
            self.slots[g.aus][..stimmen].fill(w);
        }
        self.kette.knopf_bewegt(k);
    }

    /// One sample of the way towards the knob's place.
    pub(super) fn neutral_weiter(&mut self) {
        let schritt = 1.0 / (RAMPE_S * self.sr);
        let Some(n) = self.neutral.as_mut() else { return };
        let ziel = self.regler[n.knopf];
        n.stellung = if ziel > n.stellung { (n.stellung + schritt).min(ziel) } else { (n.stellung - schritt).max(ziel) };
        let (da, ruhen) = (n.stellung == ziel, n.stellung == 0.0 && ziel == 0.0 && self.nullen);
        if self.ruht && !ruhen {
            self.neutral_ruhen(false);
        }
        self.neutral_schreiben();
        if da {
            self.rampt = false;
            if ruhen {
                self.neutral_ruhen(true);
            }
        }
    }

    /// The constants of the sleeping steps, on every lane
    pub(super) fn neutral_fest(&mut self) {
        let Some(n) = self.neutral.as_ref() else { return };
        for &(s, w) in &n.fest {
            self.slots[s] = [w; N];
        }
    }

    fn neutral_ruhen(&mut self, ruhen: bool) {
        if self.neutral.is_none() {
            return;
        }
        if ruhen != self.ruht {
            if !ruhen {
                // the sleeping steps start afresh in every voice: parked voices come back first, so their state does too
                self.wecke_kurz();
            }
            let n = self.neutral.as_mut().unwrap();
            std::mem::swap(&mut self.wache, &mut n.wache);
            self.ruht = ruhen;
            if !ruhen {
                for (s, t) in self.schritte.iter_mut().zip(&n.tat) {
                    if matches!(t, Tat::Ruht(_)) {
                        s.zuruecksetzen();
                        // the gain smoother takes its target at once
                        if matches!(s, Schritt::Glatt { .. }) {
                            s.nach_schlaf(0);
                        }
                    }
                }
            }
        }
        if ruhen {
            self.neutral_fest();
        }
    }

    /// Whether step `i` is not computed at the moment
    #[inline]
    pub(super) fn steht(&self, i: usize) -> bool { self.ruht && self.neutral.as_ref().is_some_and(|n| n.tat[i] != Tat::Lauf) }
}
