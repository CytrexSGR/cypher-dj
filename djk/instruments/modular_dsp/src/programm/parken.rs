//! Voices at rest are not computed. Every per-voice step runs over the lanes `0..aktiv`; a voice whose gate is low and whose watched
//! outputs (the nodes that carry the voice, `ruhe.rs`) have stayed below the sleep threshold for `RUHE_S` leaves these lanes: it
//! changes places with the last one, which is then left out. A note that is given to a parked voice brings it back first, moved on by
//! the time it was parked with the catch-up of a whole graph at rest (`nachholen.rs`): the same rules, one voice at a time.
//!
//! * Which voice a note gets does not change: the choice goes by age and, between voices of the same age, by the place they were
//!   loaded with (`platz`), wherever they stand now.
//! * Lane 0 never moves and is always computed: the sum points put their result there and read their parameters there.
//! * The decision counts samples, not blocks: every block length, a live track and its export park at the same samples.
//! * Only a graph that may rest as a whole and whose kinds all know how to change lanes (`swap_lanes`) parks. The host switches it on
//!   (`setze_parken`); off is the engine that computes every voice, the reference of the tests.
use super::{Programm, SpurN};
use crate::ruhe::SCHWELLE;

/// How long a voice has to be silent before it is parked. Long enough that a filter ringing at 30 Hz shows a peak in it.
const RUHE_S: f32 = 0.04;
/// The lanes are looked at every so many samples
const RASTER: u32 = 64;

/// The bookkeeping of the lanes; allocated once at load
pub(super) struct Lanes<const N: usize> {
    /// the graph can park and the host wants it
    pub(super) an: bool,
    /// samples until the next look
    rest: u32,
    /// samples computed or slept since the last reset: a parked voice notes when it left
    uhr: u64,
    seit: [u64; N],
    ruhig: [u32; N],
    /// largest |value| (as bits) of the watched outputs per lane since the last look
    pub(super) spitze: [u32; N],
    /// the place each voice was loaded with
    pub(super) platz: [u8; N],
    /// slots and delayed values of the parked lanes as they were when the lane left
    slots: Vec<SpurN<N>>,
    vorher: Vec<SpurN<N>>,
}

impl<const N: usize> Lanes<N> {
    pub(super) fn neu() -> Self {
        Lanes {
            an: false, rest: RASTER, uhr: 0, seit: [0; N], ruhig: [0; N], spitze: [0; N], platz: std::array::from_fn(|v| v as u8),
            slots: Vec::new(), vorher: Vec::new(),
        }
    }

    pub(super) fn zuruecksetzen(&mut self) {
        (self.rest, self.uhr) = (RASTER, 0);
        (self.seit, self.ruhig, self.spitze) = ([0; N], [0; N], [0; N]);
        self.platz = std::array::from_fn(|v| v as u8);
    }
}

impl<const N: usize> Programm<N> {
    /// Voices at rest leave the computed lanes (true) or every voice is computed in every sample (false, the state after loading).
    /// Without effect for a graph that cannot park. Allocates: call it where the graph is loaded, not in the audio thread; switching
    /// off allocates nothing.
    pub fn setze_parken(&mut self, an: bool) {
        self.wecke_alle();
        let kann = an && self.stimmen > 1 && !self.eingang && !self.wache.is_empty() && self.schritte.iter_mut().all(|s| s.swap_lanes(0, 0))
            && self.schritte.iter().all(|s| !matches!(s, super::Schritt::Chaos { alone: false, .. }));
        if kann && self.lanes.slots.is_empty() {
            self.lanes.slots = vec![[0.0; N]; self.slots.len()];
            self.lanes.vorher = vec![[0.0; N]; self.verzoegert.len()];
        }
        self.lanes.an = kann;
    }

    /// Voices computed at the moment
    pub fn gerechnete_stimmen(&self) -> usize { self.aktiv }

    /// The inner peak of this sample: the largest |value| of the watched outputs joins `innen`, and per lane `spitze` while parking is on.
    #[inline]
    pub(super) fn miss_spitze(&mut self, chaos_lief: bool) {
        let n = self.aktiv;
        // integer max of the absolute bit patterns: branch-free, a NaN lies above infinity and stays (see spitze.rs)
        let mut m = self.innen.to_bits() & 0x7fff_ffff;
        // a heard chaos source that cannot walk on alone through a skip counts as sound in an instrument (rest_chaos.rs)
        if chaos_lief && !self.eingang {
            m = m.max(1.0f32.to_bits());
        }
        if self.lanes.an {
            let mut je = [0u32; N];
            for &s in self.wache.iter() {
                for (b, v) in je[..n].iter_mut().zip(&self.slots[s as usize][..n]) {
                    *b = (*b).max(v.to_bits() & 0x7fff_ffff);
                }
            }
            for (b, j) in self.lanes.spitze[..n].iter_mut().zip(&je) {
                *b = (*b).max(*j);
                m = m.max(*j);
            }
        } else {
            for &s in self.wache.iter() {
                for &v in self.slots[s as usize][..n].iter() {
                    m = m.max(v.to_bits() & 0x7fff_ffff);
                }
            }
        }
        self.innen = f32::from_bits(m);
    }

    /// The end of a sample while parking is on.
    #[inline]
    pub(super) fn lanes_weiter(&mut self) {
        self.lanes.uhr += 1;
        self.lanes.rest -= 1;
        if self.lanes.rest == 0 {
            self.lanes.rest = RASTER;
            self.lanes_pruefen();
        }
    }

    /// The host skipped `n` samples of the whole graph.
    pub(super) fn lanes_schliefen(&mut self, n: u64) { self.lanes.uhr += n; }

    fn lanes_pruefen(&mut self) {
        let genug = (RUHE_S * self.sr) as u32;
        // downwards: the lane that changes places with `v` has been looked at
        for v in (1..self.aktiv).rev() {
            let still = self.gate[v] <= 0.5 && self.lanes.spitze[v] < SCHWELLE.to_bits();
            self.lanes.spitze[v] = 0;
            self.lanes.ruhig[v] = if still { self.lanes.ruhig[v].saturating_add(RASTER) } else { 0 };
            // a glide on its way changes a pitch the wake could not move the oscillators on with
            if self.lanes.ruhig[v] >= genug && !self.gleitet_in(v..v + 1) {
                self.parke(v);
            }
        }
    }

    fn parke(&mut self, v: usize) {
        let letzte = self.aktiv - 1;
        self.tausche(v, letzte);
        for (weg, da) in self.lanes.slots.iter_mut().zip(&self.slots) {
            weg[letzte] = da[letzte];
        }
        for (weg, &s) in self.lanes.vorher.iter_mut().zip(&self.verzoegert) {
            weg[letzte] = self.vorher[s][letzte];
        }
        self.lanes.seit[letzte] = self.lanes.uhr;
        self.aktiv = letzte;
    }

    /// The parked voice `v` is computed again from the next sample on; returns the lane it has now.
    pub(super) fn wecke(&mut self, v: usize) -> usize {
        for (da, weg) in self.slots.iter_mut().zip(&self.lanes.slots) {
            da[v] = weg[v];
        }
        for (&s, weg) in self.verzoegert.iter().zip(&self.lanes.vorher) {
            self.vorher[s][v] = weg[v];
        }
        // what only knobs and constants feed is the same in every lane, and lane 0 has what the knobs say now
        for s in self.gefaltet.iter().map(|g| g.aus).chain(self.kette.ausgaenge()) {
            self.slots[s][v] = self.slots[s][0];
        }
        if self.ruht {
            self.neutral_fest();
        }
        self.nachholen(self.lanes.uhr - self.lanes.seit[v], v..v + 1, false);
        let platz = self.aktiv;
        self.tausche(v, platz);
        (self.lanes.ruhig[platz], self.lanes.spitze[platz]) = (0, 0);
        self.aktiv += 1;
        platz
    }

    pub(super) fn wecke_alle(&mut self) {
        while self.aktiv < self.stimmen {
            self.wecke(self.aktiv);
        }
    }

    /// Every voice is computed again, those at rest for a moment only: they have waited long enough before, so the next look (at most
    /// `RASTER` samples away) parks each of them that still is silent.
    pub(super) fn wecke_kurz(&mut self) {
        let ab = self.aktiv;
        self.wecke_alle();
        self.lanes.ruhig[ab..self.stimmen].fill((RUHE_S * self.sr) as u32);
    }

    /// Two voices change lanes with everything that belongs to them.
    fn tausche(&mut self, i: usize, j: usize) {
        if i == j {
            return;
        }
        for s in self.schritte.iter_mut() {
            s.swap_lanes(i, j);
        }
        for s in self.slots.iter_mut().chain(self.lanes.slots.iter_mut()).chain(self.lanes.vorher.iter_mut()) {
            s.swap(i, j);
        }
        for &s in &self.verzoegert {
            self.vorher[s].swap(i, j);
        }
        self.note.swap(i, j);
        self.alter.swap(i, j);
        self.gespielt.swap(i, j);
        self.wieder.swap(i, j);
        for spur in [&mut self.hz, &mut self.gate, &mut self.vel, &mut self.trig, &mut self.erste] {
            spur.swap(i, j);
        }
        let l = &mut self.lanes;
        l.seit.swap(i, j);
        l.ruhig.swap(i, j);
        l.spitze.swap(i, j);
        l.platz.swap(i, j);
    }
}
