//! The voice lanes of a step, one at a time: what `programm/parken.rs` needs to take a voice at rest out of the computed lanes and to
//! bring it back. Every kind is decided here (no placeholder arm): a kind whose voice state cannot change lanes, or can still hold
//! sound that no watched output shows, answers false and its whole graph keeps computing all voices.
use super::Schritt;

impl<const N: usize> Schritt<N> {
    /// Exchanges the voice state of lanes `i` and `j`. A sum point holds no voice state (its result sits in lane 0, which never moves).
    /// False: this kind cannot do it, nothing has changed.
    pub(crate) fn swap_lanes(&mut self, i: usize, j: usize) -> bool {
        match self {
            Schritt::Saege { osz, .. } | Schritt::Puls { osz, .. } | Schritt::Dreieck { osz, .. } => osz.swap(i, j),
            Schritt::Sinus { osz, .. } => osz.swap(i, j),
            Schritt::Rauschen { r, .. } => r.swap(i, j),
            Schritt::Lfo { l, .. } => l.swap(i, j),
            Schritt::Lfsr { l, .. } => l.swap(i, j),
            Schritt::Sh { s, .. } => s.swap(i, j),
            Schritt::Mseg { e, .. } => e.swap(i, j),
            Schritt::Adsr { e, .. } => e.swap(i, j),
            Schritt::Rchuelle { e, .. } => e.swap(i, j),
            Schritt::Akzentkreis { e, .. } => e.swap(i, j),
            Schritt::Funktion { f, .. } => f.swap(i, j),
            Schritt::Folger { f, .. } => f.swap(i, j),
            Schritt::Ladder { f, reso_glatt, .. } => {
                f.swap(i, j);
                reso_glatt.swap(i, j);
            }
            Schritt::Allpass { f, .. } => f.swap(i, j),
            Schritt::Kreuz { f, .. } => f.swap(i, j),
            Schritt::Svf { f, .. } => f.swap(i, j),
            Schritt::Sem { f, .. } => f.swap(i, j),
            Schritt::Ms20 { f, .. } => f.swap(i, j),
            Schritt::Diode { f, .. } => f.swap(i, j),
            Schritt::Stromsvf { f, .. } => f.swap(i, j),
            Schritt::Subpumpe { p, .. } => p.swap(i, j),
            Schritt::Klemme { k, .. } => k.swap(i, j),
            Schritt::Saett { a, .. } => a.swap(i, j),
            Schritt::Krume { k, .. } => k.swap(i, j),
            Schritt::Falter { f, .. } => f.swap(i, j),
            Schritt::Roehre { r1, r2, .. } => {
                r1.swap(i, j);
                r2.swap(i, j);
            }
            Schritt::Schieber { f, .. } => f.swap(i, j),
            Schritt::Schwarm { s, .. } => s.swap(i, j),
            Schritt::Wavetable { w, .. } => w.swap(i, j),
            Schritt::Kamm { k, .. } => k.swap(i, j),
            Schritt::Chaos { c, .. } => c.swap(i, j),
            Schritt::Drift { d, .. } => d.swap(i, j),
            Schritt::Glatt { z, .. } => z.swap(i, j),
            Schritt::Wahl { v, .. } | Schritt::WahlVor { v, .. } => v.swap(i, j),
            Schritt::Mod { z } => z.swap_lanes(i, j),
            // no state per voice
            Schritt::Note { .. } | Schritt::Konst { .. } | Schritt::Regler { .. } | Schritt::Transponiere { .. } | Schritt::Notenwahl { .. }
            | Schritt::Mul { .. } | Schritt::Add { .. } | Schritt::Zweig { .. } | Schritt::WahlMisch { .. } | Schritt::Pan { .. }
            | Schritt::Eingang { .. } | Schritt::Ausgang { .. }
            // sum points: the voices go in as a sum, a parked one adds nothing
            | Schritt::Chorus { .. } | Schritt::Hall { .. } | Schritt::Delay { .. } | Schritt::Limiter { .. } | Schritt::Gate { .. } | Schritt::Komp { .. }
            | Schritt::LevelMatch { .. } | Schritt::Phaser { .. } | Schritt::Vocoder { .. } | Schritt::Eq { .. } | Schritt::Fdn { .. }
            | Schritt::Rueckwaerts { .. } | Schritt::Multitap { .. } | Schritt::Kennlinie { .. } | Schritt::Feder { .. } | Schritt::Dreiband { .. }
            | Schritt::Dichte { .. } | Schritt::Mangler { .. } | Schritt::BuildUp { .. } => {}
            // a voice can hold sound that its output does not show (operators, sample positions, strings, lines), or the block keeps its voices to itself
            Schritt::Fm { .. } | Schritt::Phoenix { .. } | Schritt::Trommeln { .. } | Schritt::Sampler { .. } | Schritt::Resonator { .. }
            | Schritt::Metall { .. } | Schritt::Granular { .. } | Schritt::Saite { .. } | Schritt::Takt { .. } | Schritt::Paula { .. } | Schritt::Lpg { .. }
            | Schritt::Leitung { .. } | Schritt::Tonhoehe { .. } | Schritt::Formant { .. } | Schritt::Matrix { .. } | Schritt::Jitter { .. }
            | Schritt::Faltung { .. } | Schritt::Labor { .. } | Schritt::Remix { .. } => return false,
        }
        true
    }

    /// `nach_schlaf` for the one lane `v` that was parked for `n` samples; the sum points ran on.
    pub(crate) fn lane_after_rest(&mut self, v: usize, n: u64) {
        match self {
            Schritt::Folger { f, .. } => f[v].weiter(n),
            Schritt::Sh { s, takt, .. } => s[v].nach_schlaf(if *takt <= 0.0 { n } else { 0 }),
            Schritt::Krume { k, .. } => k[v].weiter(n),
            Schritt::Kamm { k, .. } => k[v].nach_schlaf(),
            Schritt::Wahl { v: w, .. } | Schritt::WahlVor { v: w, .. } => w[v].springen(),
            Schritt::Mod { z } => z.lane_springs(v),
            _ => {}
        }
    }
}
