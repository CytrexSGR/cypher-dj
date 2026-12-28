//! Accessors and host-facing setters of `Programm` (moved out of programm.rs, pure move; a second impl block).
use super::{Fehlerprobe, Programm, REGLER, hz};
use super::schritt::Schritt;

impl<const N: usize> Programm<N> {
    /// Nur für `uebersetzen`: Schritte und Slot-Zahl kommen fertig geprüft.
    pub(crate) fn neu(name: String, stimmen: usize, sr: f32, schritte: Vec<Schritt<N>>, n_slots: usize, verzoegert: Vec<usize>,
                      regler_namen: Vec<(usize, String)>, latenz: usize, regler_vorgabe: [f32; REGLER], regler_rastet: u64) -> Self {
        // a `regler` step has no inputs, so it can leave the list after `nullen` (which may move it) and before `zerlege`
        // (unless a delayed edge reads it, see falten.rs)
        let (schritte, gefaltet, kette) = super::falten::herausnehmen(crate::nullen::vorbereiten(schritte), &verzoegert);
        let falt_bereich = super::falten::bereiche(&gefaltet);
        let schritte = crate::zweige::zerlege(schritte);
        let eingang = schritte.iter().any(|s| matches!(s, Schritt::Eingang { .. }));
        let mut p = Self {
            name,
            stimmen,
            aktiv: stimmen,
            lanes: super::parken::Lanes::neu(),
            sr,
            k_reso: 1.0 - (-1.0 / (0.005 * sr)).exp(),
            neutral: None,
            ruht: false,
            rampt: false,
            gelaufen: false,
            schritte,
            gefaltet,
            falt_bereich,
            kette,
            falten: true,
            slots: vec![[0.0; N]; n_slots],
            vorher: vec![[0.0; N]; n_slots],
            verzoegert,
            note: [0; N],
            hz: [0.0; N],
            bend: 1.0,
            modrad: 0.0,
            gate: [0.0; N],
            vel: [0.0; N],
            trig: [0.0; N],
            erste: [0.0; N],
            gespielt: [false; N],
            wieder: [false; N],
            alter: [0; N],
            uhr: 0,
            rettungen: 0,
            latenz,
            ein: (0.0, 0.0),
            eingang,
            beat: 0.0,
            bps: 128.0 / 60.0 / sr as f64,
            regler: regler_vorgabe,
            regler_vorgabe,
            regler_rastet,
            regler_namen,
            zweige: true,
            nullen: true,
            nullen_uebersprungen: 0,
            uebersprungen: 0,
            fehlerprobe: Fehlerprobe::Keine,
            wache: Vec::new(),
            messen: true,
            innen: 0.0,
        };
        p.schreibe_alle_gefaltet();
        p
    }

    /// Pitch bend of the host as a frequency factor (`2^(st/12)`), applied to the hz the `note` block writes. 1.0 = none (the
    /// slot then gets the voice frequencies untouched, bit for bit as before). Not finite or not positive is ignored. Does not allocate.
    pub fn setze_bend(&mut self, faktor: f32) {
        if faktor.is_finite() && faktor > 0.0 {
            self.bend = faktor;
        }
    }

    /// Mod wheel of the host (CC1 / 127), 0..1, written to the `mod` output of the `note` block on every voice lane. 0 = wheel at
    /// rest, which is also the state after `new`. NaN is ignored, other values are clamped. Does not allocate.
    pub fn setze_mod(&mut self, wert: f32) {
        if !wert.is_nan() {
            self.modrad = wert.clamp(0.0, 1.0);
        }
    }

    /// Nur für `uebersetzen`: the output slots whose values count into the inner peak
    pub(crate) fn setze_wache(&mut self, wache: Vec<u32>) { self.wache = wache; }

    /// Inner peak of the device (insert stage sleep, V1): the largest |value| since the last call of (a) every sample a block wrote into its
    /// audio memory (delay lines, loops, pitch windows, reverb lines, look-ahead) and (b) every output of a node that carries host audio.
    /// A non-finite value comes back as NaN or infinity. Starts over; allocates nothing. Call it after each effect call. In an instrument
    /// (ruhe.rs instrument mode) it also takes the voice state the output does not show: the operator envelopes of `fm`, the running
    /// voices of `phoenix` (1 each), the voices of `trommeln` before the bus.
    pub fn innere_spitze(&mut self) -> f32 {
        let mut m = std::mem::take(&mut self.innen);
        for s in self.schritte.iter_mut() {
            m = crate::spitze::groesser(m, s.spitze_nehmen());
        }
        m
    }

    /// Test and report hook: the write peak of every block with audio memory, by kind, and the watched-slot peak as `"knoten"`; it takes the
    /// peaks like `innere_spitze`, so call one or the other per block.
    #[doc(hidden)]
    pub fn innere_spitzen_je_art(&mut self) -> Vec<(&'static str, f32)> {
        let mut v = vec![("knoten", std::mem::take(&mut self.innen))];
        for s in self.schritte.iter_mut() {
            if let Some(a) = s.speicher_art() { v.push((a, s.spitze_nehmen())); }
        }
        v
    }

    /// Exact sleep (`ruhe::exact`): the host beat moves on by `n` skipped samples with the same additions as `n` computed ones, and
    /// the control-rate counters of equaliser and formant filter move with it (`n` need not be a multiple of their rate).
    pub fn takt_weiter(&mut self, n: usize) {
        for _ in 0..n {
            self.beat += self.bps;
        }
        for s in self.schritte.iter_mut() {
            match s {
                Schritt::Eq { e, .. } => e.skip(n),
                Schritt::Formant { f, .. } => f.iter_mut().for_each(|v| v.skip(n)),
                _ => {}
            }
        }
    }

    /// The graph holds a Build Up: it makes its own sound over a run, so switching its effect slot off (or taking the effect out) closes its
    /// output with its input and the run ends, instead of ringing out like a tail.
    pub fn closes_with_input(&self) -> bool {
        self.schritte.iter().any(|s| matches!(s, super::Schritt::BuildUp { .. }))
    }

    /// Exact sleep: a filter behind a silent output still rings (a formant filter at mix 0, an equaliser band at 0 dB). A skip would freeze the ring and bring
    /// it back when a knob opens the filter again.
    pub fn hidden_ring(&self) -> bool {
        self.schritte.iter().any(|s| match s {
            Schritt::Formant { f, .. } => f.iter().any(|v| v.rings()),
            Schritt::Eq { e, .. } => e.rings(),
            _ => false,
        })
    }

    /// Switches the inner peak off (false) or on (true, the default): for tests and the cost measurement; the sleep needs it on.
    pub fn setze_messen(&mut self, an: bool) {
        self.messen = an;
        self.innen = 0.0;
        for s in self.schritte.iter_mut() {
            s.spitze_schalte(an);
        }
    }

    #[doc(hidden)]
    pub fn setze_fehlerprobe(&mut self, f: Fehlerprobe) { self.fehlerprobe = f; }

    /// Steps skipped so far because their `wahl` branch was not read (diagnostic for tests and cost reports).
    pub fn uebersprungen(&self) -> u64 { self.uebersprungen }

    /// Size in steps of every branch the translation made, in program order (empty: nothing is skipped in this graph).
    pub fn zweige_info(&self) -> Vec<usize> {
        self.schritte.iter().enumerate().filter_map(|(i, s)| match s { Schritt::Zweig { ende, .. } => Some(*ende - i - 1), _ => None }).collect()
    }

    /// Switch the skipping of unselected `wahl` branches on (default) or off. Off runs every step in every sample, as the
    /// engine did before branches existed; the output is the same wherever no `wahl` changes its position (zweige.rs).
    pub fn setze_zweige(&mut self, an: bool) { self.zweige = an; }

    /// Switch the zero-amount shortcuts (nullen.rs: `chaos` behind a zero `mul`, `chorus` at mix 0) on (default) or off. Off runs
    /// every step in full in every sample. Set it before the first sample: a step that stood still keeps its state.
    pub fn setze_nullen(&mut self, an: bool) {
        self.nullen = an;
        self.neutral_stellen();
    }

    /// Times a `chaos` step stood still for a zero amount plus the samples a `chorus` took its dry shortcut (diagnostic).
    pub fn nullen_uebersprungen(&self) -> u64 {
        self.nullen_uebersprungen + self.schritte.iter().map(|s| if let Schritt::Chorus { c, .. } = s { c.ausgelassen() } else { 0 }).sum::<u64>()
    }

    #[cfg(test)]
    pub(crate) fn schritte_fuer_test(&self) -> &[Schritt<N>] { &self.schritte }

    /// (position, jump target) of every branch guard and the number of steps; for the translation tests
    #[cfg(test)]
    pub(crate) fn zweig_grenzen(&self) -> (Vec<(usize, usize)>, usize) {
        let z = self.schritte.iter().enumerate().filter_map(|(i, s)| match s { Schritt::Zweig { ende, .. } => Some((i, *ende)), _ => None }).collect();
        (z, self.schritte.len())
    }

    /// Test hook: set the jump target of every branch guard to `ende`, to check that the run loop survives a bad one.
    #[cfg(test)]
    pub(crate) fn zweig_ende_setzen(&mut self, ende: usize) {
        for s in self.schritte.iter_mut() {
            if let Schritt::Zweig { ende: e, .. } = s { *e = ende; }
        }
    }

    /// Die Startstellung jedes Reglers (Index 0 = Regler 1): `vorgabe` des ersten `regler`-Knotens der Nummer im Graphen, 0.5 für
    /// Regler ohne Knoten oder ohne `vorgabe`. Mit diesen Werten beginnt die Engine; wer Regler anlegt (FFI, Plugin), fragt hier.
    pub fn regler_vorgaben(&self) -> [f32; REGLER] { self.regler_vorgabe }

    /// The latched knobs (sampler A2): bit nr-1 is set when the graph's `regler` nodes of knob nr say `rastet` 1, 0 for a graph
    /// without. The host applies such a knob without glide and may set it at a sample (`cypher_bk_regler_bei`).
    pub fn rastende(&self) -> u64 { self.regler_rastet }

    /// Reglerweg `wert` (0..1) für Regler `nr` (1..=REGLER); andere Nummern werden ignoriert. Allokiert nicht.
    pub fn setze_regler(&mut self, nr: usize, wert: f32) {
        if (1..=REGLER).contains(&nr) {
            let (alt, neu) = (self.regler[nr - 1], wert.clamp(0.0, 1.0));
            self.regler[nr - 1] = neu;
            // the slots of the folded nodes follow at once, so the next sample sees the value the per-sample step would have made
            if self.falten && alt.to_bits() != neu.to_bits() {
                self.schreibe_gefaltet(nr - 1);
                self.neutral_gedreht(nr - 1);
            }
        }
    }

    /// Host-Audio für das nächste `sample_stereo` (S3c). Nicht endlich wird 0, sonst geklemmt auf ±8 (Muster Kern bk).
    #[inline]
    pub fn setze_eingang(&mut self, l: f32, r: f32) {
        let k = |x: f32| if x.is_finite() { x.clamp(-8.0, 8.0) } else { 0.0 };
        self.ein = (k(l), k(r));
    }

    /// Takt für die folgenden Samples (S3c): beat0 = Beat des nächsten Samples, bps = Beats je Sample (> 0). Ungültige
    /// Werte lassen den Takt, wie er ist.
    pub fn setze_takt(&mut self, beat0: f64, bps: f64) {
        if beat0.is_finite() && bps.is_finite() && bps > 0.0 {
            self.beat = beat0;
            self.bps = bps;
        }
    }

    /// Hat der Graph einen Knoten `eingang` (Effekt statt Instrument)?
    pub fn hat_eingang(&self) -> bool { self.eingang }

    /// Latenz in Samples bis zum Ausgang: die größte über alle Wege ohne verzögerte Kante (Limiter N − 1, Slice 4c, D4);
    /// ein Limiter hinter einer Rückkopplung oder `verzoegerung` zählt nicht mit
    pub fn latenz(&self) -> usize {
        self.latenz
    }

    pub fn abtastrate(&self) -> f32 { self.sr }

    /// Diagnose: Note und Gate der Stimme `v` (für Tests und Lage, nicht für den Klang).
    pub fn stimme(&self, v: usize) -> (u8, bool) { (self.note[v], self.gate[v] > 0.5) }

    /// Anschlag. Wahl der Stimme: dieselbe Note, die noch klingt (neu anschlagen); sonst die freie Stimme, die am
    /// längsten aus ist; sonst die am längsten gehaltene (Stimmenklau, Spec E8; die ADSR startet beim Ist-Wert).
    pub fn note_an(&mut self, note: u8, vel: f32) {
        let n = self.stimmen;
        self.uhr += 1;
        // dieselbe Note zuerst auf ihrer eigenen Stimme, auch im Release: sonst klingt der Ton doppelt und löscht sich
        // beim Akkordwechsel kurz selbst aus (Andreas 2026-10-28 „bei 4s stockt was“). Die Hüllkurve setzt beim Ist-Wert an.
        let haelt = (0..n).find(|&v| self.gate[v] > 0.5 && self.note[v] == note);
        let v = haelt
            .or_else(|| (0..n).filter(|&v| self.gespielt[v] && self.note[v] == note).max_by_key(|&v| (self.alter[v], self.lanes.platz[v])))
            .or_else(|| (0..n).filter(|&v| self.gate[v] <= 0.5).min_by_key(|&v| (self.alter[v], self.lanes.platz[v])))
            .unwrap_or_else(|| (0..n).min_by_key(|&v| (self.alter[v], self.lanes.platz[v])).unwrap_or(0));
        let v = if v < self.aktiv { v } else { self.wecke(v) };
        // Merker nur, wenn die gewählte Stimme die gehaltene gleiche Note ist; jede andere gewählte Stimme (Klau, freie
        // Stimme) löscht einen alten Merker, sonst hinge ihr Ton am Note-off desselben Samples fest
        self.wieder[v] = haelt.is_some();
        self.note[v] = note;
        self.hz[v] = hz(note);
        self.gate[v] = 1.0;
        self.vel[v] = vel;
        self.trig[v] = 1.0;
        if !self.gespielt[v] {
            self.gespielt[v] = true;
            self.erste[v] = 1.0;
        }
        self.alter[v] = self.uhr;
    }

    pub fn note_aus(&mut self, note: u8) {
        for v in 0..self.stimmen {
            if self.gate[v] > 0.5 && self.note[v] == note && !self.wieder[v] {
                self.uhr += 1;
                self.gate[v] = 0.0;
                self.alter[v] = self.uhr;
            }
        }
    }

    pub fn alle_aus(&mut self) {
        self.wieder = [false; N];
        for v in 0..self.stimmen {
            if self.gate[v] > 0.5 {
                self.uhr += 1;
                self.gate[v] = 0.0;
                self.alter[v] = self.uhr;
            }
        }
    }

    fn matrix_mut(&mut self) -> Option<&mut crate::matrix::Matrix> {
        self.schritte.iter_mut().find_map(|s| if let Schritt::Matrix { m, .. } = s { Some(&mut **m) } else { None })
    }

    fn matrix_ref(&self) -> Option<&crate::matrix::Matrix> {
        self.schritte.iter().find_map(|s| if let Schritt::Matrix { m, .. } = s { Some(&**m) } else { None })
    }

    /// The graph has a `matrix` node (type 60).
    pub fn hat_matrix(&self) -> bool { self.matrix_ref().is_some() }

    /// Target of the pin `[satz 0|1][zeile 0..15][spalte 0..15]` of the matrix, smoothed over about 5 ms. The value is clamped to -1..1.
    /// False without a matrix, for an index out of range or NaN. Does not allocate; not concurrent with `sample_stereo`.
    pub fn stift_setzen(&mut self, satz: usize, zeile: usize, spalte: usize, wert: f32) -> bool {
        self.matrix_mut().map_or(false, |m| m.setzen(satz, zeile, spalte, wert, false))
    }

    /// Like `stift_setzen`, the smoothed state jumps to the value (a take-over: no glide into the sound).
    pub fn stift_sofort(&mut self, satz: usize, zeile: usize, spalte: usize, wert: f32) -> bool {
        self.matrix_mut().map_or(false, |m| m.setzen(satz, zeile, spalte, wert, true))
    }

    /// All weights to the graph's pins (`vorgabe` true) or to 0; `sofort` jumps the smoothed state too. False without a matrix.
    pub fn stifte_grund(&mut self, vorgabe: bool, sofort: bool) -> bool {
        self.matrix_mut().map_or(false, |m| { m.grund(vorgabe, sofort); true })
    }

    /// Target of a pin; `None` without a matrix or for an index out of range.
    pub fn stift(&self, satz: usize, zeile: usize, spalte: usize) -> Option<f32> {
        self.matrix_ref().and_then(|m| m.ziel(satz, zeile, spalte))
    }

    /// Positions the matrix computes in each sample (0 without a matrix).
    pub fn aktive_stifte(&self) -> usize { self.matrix_ref().map_or(0, |m| m.aktive()) }

    /// Alle Zustände wie nach dem Laden (Plugin-reset, Wächter): Stimmen, Oszillatoren, Filter, Hüllkurven, Slots. Nur
    /// die Reglerwege bleiben, sie gehören dem Plugin.
    pub fn zuruecksetzen(&mut self) {
        for s in self.slots.iter_mut().chain(self.vorher.iter_mut()) {
            *s = [0.0; N];
        }
        self.note = [0; N];
        self.hz = [0.0; N];
        self.bend = 1.0;
        self.modrad = 0.0;
        self.gate = [0.0; N];
        self.vel = [0.0; N];
        self.trig = [0.0; N];
        self.erste = [0.0; N];
        self.gespielt = [false; N];
        self.wieder = [false; N];
        self.alter = [0; N];
        self.uhr = 0;
        self.aktiv = self.stimmen;
        self.lanes.zuruecksetzen();
        for s in self.schritte.iter_mut() {
            s.zuruecksetzen();
        }
        self.ein = (0.0, 0.0);
        self.kette.zuruecksetzen();
        // the slots were zeroed above; the knobs stay, so the folded slots take their values again
        if self.falten {
            self.schreibe_alle_gefaltet();
        }
        self.neutral_stellen();
    }
}
