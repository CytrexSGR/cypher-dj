//! The step enum of the translated program, its per-sample helpers and the reset (moved out of programm.rs, pure move).
use crate::adsr::Adsr;
use crate::chorus::Chorus;
use crate::echo::Echo;
use crate::faltung::Faltung;
use crate::gate::Gate;
use crate::krume::Krume;
use crate::leitung::Leitung;
use crate::lfo::{phase_bruch, Lfo, TaktLage};
use crate::sh::Sh;
use crate::mseg::{Mseg, MsegSatz};
use crate::folger::Folger;
use crate::limiter::Limiter;
use crate::osz::{Osz, Rauschen, Sinus};
use crate::phaser::Phaser;
use crate::vocoder::Vocoder;
use crate::sampler::{Daten, Einstellung, Sampler, ZonenTabelle};
use crate::phoenix::Phoenix;
use crate::phoenix_datei::PhoenixDatei;
use crate::roehre::{Roehre, RoehrenSatz};
use crate::svf::Svf;
use crate::allpass::Allpass;
use crate::kreuz::Kreuz;
use crate::sem::Sem;
use crate::diode::Diode;
use crate::wavetable::{Einstellung as WtEinstellung, Stimme as WtStimme, Tabelle};
use crate::resonator::{Einstellung as RsEinstellung, Satz, Stimme as RsStimme};
use crate::metall::{Einstellung as MtEinstellung, Stimme as MtStimme};
use crate::granular::{Einstellung as GrEinstellung, Material as GrMaterial, Stimme as GrStimme};
use crate::saite::{Einstellung as SaEinstellung, Stimme as SaStimme};
use rb_dsp::MoogLadder as Ladder; // the "ladder" block stays the Moog-type W1 ladder; rb_dsp::Ladder is now the TB-303 diode ladder
use saett_dsp::Adaa1;
use super::{MAX_STIMMEN, SpurN};
mod buildup;
mod delay;
mod lanes;
mod lowline;
mod mangler;
mod rawline;
pub(super) use lowline::{glatt_k_beats, glatt_k_s};

/// Woher ein Eingang liest: aus einem Slot dieses Samples, aus einem Slot des vorigen Samples, oder fest 0.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Quelle {
    Slot(usize),
    Vorher(usize),
    Fest(f32),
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

pub enum Schritt<const N: usize = MAX_STIMMEN> {
    Note { hz: usize, gate: usize, vel: usize, trig: usize, erste: usize, modrad: usize },
    Konst { aus: usize, wert: f32 },
    /// `nr` 0-basiert; Wert min..max linear oder (log) exponentiell über den Reglerweg 0..1. Mit `mitte` liegt der Wert `mitte`
    /// genau bei Reglerweg 0.5: 0..0.5 läuft min..mitte, 0.5..1 mitte..max (jede Hälfte linear oder log).
    Regler { aus: usize, nr: usize, min: f32, max: f32, log: bool, mitte: Option<f32> },
    /// `hart`: the band-limited hard sync input, `Some` only with an edge (then `sync` has none); `hart_aus` its output slot
    Saege { hz: Quelle, sync: Quelle, aus: usize, zyklus: usize, osz: [Osz; N], hart: Option<Quelle>, hart_aus: usize },
    Puls { hz: Quelle, pwm: Quelle, sync: Quelle, aus: usize, zyklus: usize, osz: [Osz; N], hart: Option<Quelle>, hart_aus: usize },
    Dreieck { hz: Quelle, sync: Quelle, aus: usize, zyklus: usize, osz: [Osz; N], hart: Option<Quelle>, hart_aus: usize },
    Sinus { hz: Quelle, fm: Quelle, sync: Quelle, aus: usize, zyklus: usize, osz: [Sinus; N], hart_aus: usize },
    Rauschen { aus: usize, r: [Rauschen; N] },
    /// `versatz` (beats) and `einmal` (ramp once, then hold) apply to the beat-synced mode (`takt` > 0) only (S21). `form`, `takt`, `phase` and
    /// `spiegel` are inputs read per sample (without an edge the value of the node); `taktneustart` and `bl` are fixed values.
    Lfo { rate: Quelle, trig: Quelle, form: Quelle, takt: Quelle, phase: Quelle, spiegel: Quelle, aus: usize, neustart: bool, taktneustart: bool, bl: bool,
          versatz: f64, einmal: bool, l: [Lfo; N] },
    /// sample and hold; `x_ext` / `trig_ext`: the input has an edge in the graph; `takt` > 0 = beat clock (S&H without `trig`)
    Sh { x: Quelle, trig: Quelle, rate: Quelle, glatt: Quelle, aus: usize, x_ext: bool, trig_ext: bool, takt: f32, s: [Sh; N] },
    Mseg { gate: Quelle, trig: Quelle, aus: usize, c: MsegSatz, e: [Mseg; N] },
    Folger { x: Quelle, an: Quelle, ab: Quelle, aus: usize, f: [Folger; N] },
    Transponiere { hz: Quelle, st: Quelle, cent: Quelle, aus: usize },
    Ladder { x: Quelle, cutoff: Quelle, reso: Quelle, aus: usize, f: [Ladder; N], reso_glatt: SpurN<N> },
    Allpass { x: Quelle, fc: Quelle, fc2: Quelle, aus: usize, ordnung: u8, f: [Allpass; N] },
    /// Amiga sample voice (paula.rs): the bank is fixed after translation, only the voices hold state
    Paula { hz: Quelle, trig: Quelle, gate: Quelle, platz: Quelle, start: Quelle, rueckwaerts: Quelle, wl: usize, wr: usize, b: Box<crate::paula::Bank>, v: Box<[crate::paula::Stimme; N]> },
    /// chip noise (lfsr.rs)
    Lfsr { hz: Quelle, aus: usize, kurz: bool, l: [crate::lfsr::Lfsr; N] },
    /// dual-slope function generator (funktion.rs, type 58)
    Funktion { x: Quelle, trig: Quelle, halt: Quelle, steigen: Quelle, fallen: Quelle, form: Quelle, zyklus: Quelle, tempo: Quelle, aus: usize, ende: usize, steigt: usize, f: [crate::funktion::Funktion; N] },
    /// low-pass gate with a vactrol model (lpg.rs, type 59)
    Lpg { x: Quelle, cv: Quelle, modus: Quelle, abkling: Quelle, reso: Quelle, versatz: Quelle, aus: usize, l: [crate::lpg::Lpg; N] },
    /// 16 x 16 pin matrix with two sets and a morph (matrix.rs, type 60); `e` are the 16 sources, `a` the 16 outputs
    /// note select (notenwahl.rs): the pad index of the played note
    Notenwahl { hz: Quelle, aus: usize, noten: [i32; crate::notenwahl::NOTEN_MAX] },
    Matrix { e: [Quelle; 16], morph: Quelle, a: [usize; 16], m: Box<crate::matrix::Matrix> },
    Kreuz { x: Quelle, fc1: Quelle, fc2: Quelle, lo: usize, mid: usize, hi: usize, baender: u8, f: [Kreuz; N] },
    /// chaos LFO (chaos.rs, type 54): two coordinates of a Lorenz or Roessler attractor per voice, `saat`-seeded, reset by `trig`
    /// `betrag`: the other factor of every `mul` that reads the outputs and nothing else does (`nullen.rs`, empty = no guard). While all
    /// of them are exactly 0 in every voice the output is multiplied by 0 and nobody hears it, so the attractor stands still.
    /// `alone`: during a rest `Programm::rest_block` moves it on by itself (`rest_chaos.rs`); false: heard, it keeps an instrument awake
    Chaos { rate: Quelle, trig: Quelle, aus: usize, aus2: usize, form: u8, saat: u32, alone: bool, betrag: Box<[Quelle]>, c: [crate::chaos::Chaos; N] },
    /// frequency shifter (schieber.rs, type 55): `auf` shifted up and `ab` down by `hz`
    Schieber { x: Quelle, hz: Quelle, auf: usize, ab: usize, f: Box<[crate::schieber::Schieber; N]> },
    Svf { x: Quelle, cutoff: Quelle, reso: Quelle, tp: usize, bp: usize, hp: usize, vier: bool, f: [Svf; N] },
    Sem { x: Quelle, cutoff: Quelle, reso: Quelle, form: Quelle, aus: usize, bp: usize, f: [Sem; N] },
    /// tanh mit ADAA1 (saett_dsp::Adaa1, f64), `antrieb` in dB vor der Kennlinie
    Saett { x: Quelle, antrieb: Quelle, aus: usize, a: [Adaa1; N] },
    /// `springen`: the device slept (V3), the next sample takes the input as it is (no glide over the time that passed)
    /// `zeit` in seconds, or in beats at the host tempo when `takt` (like the note value of `delay`); wired, it is read per sample and voice
    Glatt { x: Quelle, setzen: Quelle, aus: usize, zeit: Quelle, takt: bool, z: SpurN<N>, springen: bool },
    /// je Stimme eine Leitung (Slice 4f); `x` kommt immer verzögert (Vorher), die Leitung verzögert um den Rest d − 1
    /// `glatt_k` the coefficient of one glide stage (1 = no glide, the default), `gleit` the glide state of each voice
    Leitung { x: Quelle, zeit: Quelle, hz: Quelle, aus: usize, l: Vec<Leitung>, glatt_k: f64, gleit: Vec<crate::leitung::Gleit> },
    /// pitch shifter (tonhoehe.rs, type 62), one per voice; the line is allocated at translation time
    Tonhoehe { x: Quelle, st: Quelle, cent: Quelle, fenster: Quelle, mix: Quelle, aus: usize, t: Vec<crate::tonhoehe::Tonhoehe> },
    /// Zeiten a, d, s, r als Eingänge; ohne Kante gelten die festen Werte des Knotens
    Adsr { gate: Quelle, trig: Quelle, zeiten: [Quelle; 4], aus: usize, e: [Adsr; N] },
    /// LOWLINE blocks (appended after phoenix, one per voice, boxed so the step enum does not grow). `aus` is `tp` for `modus` 0 and `bp` for 1.
    Stromsvf { x: Quelle, pos: Quelle, reso: Quelle, modus: Quelle, aus: usize, tp: usize, bp: usize, f: Box<[crate::stromsvf::StromSvf; N]> },
    Rchuelle { gate: Quelle, trig: Quelle, tau: Quelle, aus: usize, legato: usize, e: Box<[crate::rchuelle::RcHuelle; N]> },
    Subpumpe { x: Quelle, pegel: Quelle, aus: usize, p: Box<[crate::subpumpe::SubPumpe; N]> },
    Klemme { x: Quelle, mix: Quelle, aus: usize, roh: usize, k: Box<[crate::klemme::Klemme; N]> },
    /// RAWLINE blocks (appended after jitter, boxed so the step enum does not grow). `akzentkreis` (per voice): `p` = akzent, decay, acc_decay, sweep,
    /// attack, torzeit, slide (`slide_ext`: the input is driven by an edge, a modulation or a fixed value; otherwise it is ignored); `aus` = meg, sweep, puls,
    /// tor, legato. `schwarm` (per voice): `p` = stimmen, verstimmung, breite, pegel; `l` and `r` are the outputs.
    Akzentkreis { gate: Quelle, trig: Quelle, p: [Quelle; 7], slide_ext: bool, takt: bool, aus: [usize; 5], e: Box<[crate::akzentkreis::Akzentkreis; N]> },
    Schwarm { hz: Quelle, trig: Quelle, p: [Quelle; 4], l: usize, r: usize, s: Box<[crate::schwarm::Schwarm; N]> },
    /// Sum points (like `komp`): Σ(x + l) left and Σ(x + r) right, parameters read from voice 0, result in voice 0. `dreiband` also writes the band
    /// levels `bp` (p1..p3) to voice 0; `p` = eingang, resonator, charakter, kante1, kante2, an1..3, g1..3, solo, mix.
    Dreiband { x: Quelle, l: Quelle, r: Quelle, p: [Quelle; 13], wl: usize, wr: usize, bp: [usize; 3], d: Box<crate::dreiband::Dreiband> },
    Dichte { x: Quelle, l: Quelle, r: Quelle, menge: Quelle, wl: usize, wr: usize, d: Box<crate::dichte::Dichte> },
    /// Sum point: the beat mangler (mangler.rs). `ein` in the order of its `ArtDef`: x, l, r, the knob values, the holds, the step lane
    Mangler { ein: Box<[Quelle; crate::programm::MANGLER_IN]>, wl: usize, wr: usize, m: Box<crate::mangler::Mangler> },
    /// Sum point: the build to a drop (buildup.rs). `ein` in the order of `buildup::EIN`: x, l, r, the controls
    BuildUp { ein: Box<[Quelle; crate::buildup::EIN.len()]>, wl: usize, wr: usize, b: Box<crate::buildup::BuildUp> },
    Mul { a: Quelle, b: Quelle, aus: usize },
    Add { a: Quelle, b: Quelle, c: Quelle, d: Quelle, aus: usize },
    /// Per voice (type 38): selector over `ein` (e1..e8), position from `wahl` (wahl.rs); the voices are boxed so the step enum does not grow
    Wahl { ein: [Quelle; 8], wahl: Quelle, aus: usize, e: crate::wahl::Einstellung, v: Box<[crate::wahl::Stimme; N]> },
    /// Branch split of a switch `wahl` (zweige.rs, made at translation, never by a graph): first half. Moves the position and the
    /// weights of every voice on from `wahl` and stores in `braucht` (bit k = candidate k) which candidates the second half reads.
    WahlVor { wahl: Quelle, e: crate::wahl::Einstellung, v: Box<[crate::wahl::Stimme; N]>, braucht: u8 },
    /// Guard in front of the exclusive branch of candidate `k` of the `WahlVor` at `vor`: the steps up to `ende` (exclusive) run
    /// only while a voice reads that candidate. `lief` = they ran in the previous sample; when they did not, their state and
    /// output slots (`slots`) are reset before they run again.
    /// `phasen` = indices (in the whole step list) of the oscillator steps inside, nested branches included: while the branch is
    /// skipped these advance their phase only (`phase_weiter`), so they never lose their place and are never reset.
    Zweig { vor: usize, k: usize, ende: usize, lief: bool, slots: Box<[usize]>, phasen: Box<[usize]> },
    /// Second half of a split `wahl`: the output from the weights the `WahlVor` at `vor` left.
    WahlMisch { vor: usize, ein: [Quelle; 8], aus: usize },
    /// Summenpunkt (Slice 2b, D1): rechnet auf der Summe aller Stimmen, Ergebnis in Stimme 0, die übrigen Stimmen 0
    Chorus { x: Quelle, mix: Quelle, l: usize, r: usize, c: Chorus },
    /// Summenpunkt (Slice 4a): Cypher Hall auf Σ(x + l) links und Σ(x + r) rechts, Ergebnis in Stimme 0. Nur `mix` ändert
    /// sich im Lauf (D4); `setze` läuft nur bei geändertem Wert.
    Hall { x: Quelle, l: Quelle, r: Quelle, mix: Quelle, wl: usize, wr: usize, mix_alt: f32, mix_start: f32, h: Box<hall_dsp::Hall> },
    /// Summenpunkt (Slice 4b): Echo auf Σ(x + l) links und Σ(x + r) rechts, Ergebnis in Stimme 0. Zeit, fb und mix aus Stimme 0.
    /// `daempf`, `tief` and `breite` are read per sample from voice 0 only when wired (`Quelle::Fest` = the value `d` was built with)
    Delay { x: Quelle, l: Quelle, r: Quelle, zeit: Quelle, fb: Quelle, mix: Quelle, takt: f32, zeit_beats: bool,
             daempf: Quelle, tief: Quelle, breite: Quelle, wl: usize, wr: usize, d: Echo },
    /// Summenpunkt (Slice 4c): Limiter auf Σ(x + l) links und Σ(x + r) rechts, Ergebnis in Stimme 0, Latenz N − 1
    Limiter { x: Quelle, l: Quelle, r: Quelle, wl: usize, wr: usize, b: Limiter },
    /// Summenpunkt (Slice 4c): Gate auf Σ(x + l) links und Σ(x + r) rechts, Ergebnis in Stimme 0
    Gate { x: Quelle, l: Quelle, r: Quelle, kl: Quelle, kr: Quelle, key: bool, wl: usize, wr: usize, g: Gate },
    /// Summenpunkt (Slice 4c): komp_dsp::Komp je Sample auf Σ(x + l) links und Σ(x + r) rechts, Ergebnis in Stimme 0
    Komp { x: Quelle, l: Quelle, r: Quelle, kl: Quelle, kr: Quelle, key: bool, wl: usize, wr: usize, k: komp_dsp::Komp },
    /// Sum point (`komp` with `match`): Σ(x + l) and Σ(x + r) follow the level of Σ kl, Σ kr; `mode` from voice 0; result in voice 0
    LevelMatch { x: Quelle, l: Quelle, r: Quelle, kl: Quelle, kr: Quelle, mode: Quelle, wl: usize, wr: usize, m: crate::level_match::LevelMatch },
    /// Per voice (S7): bit-depth and sample-rate reduction; a non-finite `bits` or `rate` reads the node's own value (`bits0`, `rate0`)
    Krume { x: Quelle, bits: Quelle, rate: Quelle, aus: usize, bits0: f32, rate0: f32, k: [Krume; N] },
    /// Sum point (S7): phaser on Σ(x + l) left and Σ(x + r) right, result in voice 0. `rate`, `tiefe`, `fb`, `mix` are read
    /// from voice 0; a non-finite value reads the node's own value (`voreinstellung`, same order).
    Phaser { x: Quelle, l: Quelle, r: Quelle, rate: Quelle, tiefe: Quelle, fb: Quelle, mix: Quelle, wl: usize, wr: usize, voreinstellung: [f32; 4], p: Phaser },
    /// Per voice (S8): triode stage, one or two in series (`zwei`; the second at 0 dB drive and the same bias). A non-finite
    /// `antrieb` or `bias` reads the node's own value (`antrieb0`, `bias0`). `satz` holds one table (bias not modulated) or eleven.
    Roehre { x: Quelle, antrieb: Quelle, bias: Quelle, aus: usize, antrieb0: f32, bias0: f32, zwei: bool, satz: Box<RoehrenSatz>, r1: [Roehre; N], r2: [Roehre; N] },
    /// Sum point (S11): vocoder with the carrier Σx and the modulator mean of Σl and Σr (each summed over the voices separately,
    /// C7), result in voice 0 on both sides. `zisch` and `mix` are read from voice 0; a non-finite value reads the node's own
    /// value (`voreinstellung`, same order).
    /// per voice; `d` is the node's sample data, shared read-only by all voices (S10, D5)
    Sampler { hz: Quelle, trig: Quelle, gate: Quelle, scheibe: Quelle, rueck: Quelle, tempo: Quelle, halb: Quelle, ausklang: Quelle, vel: Quelle, wl: usize, wr: usize, wrl: usize, wrr: usize, e: Einstellung, g: Option<Box<[usize]>>, z: Option<ZonenTabelle>, rr: u64, rr2: u64, wahl: bool, d: Daten, s: [Sampler; N], s2: Option<Box<[Sampler; N]>> },
    Vocoder { x: Quelle, l: Quelle, r: Quelle, zisch: Quelle, mix: Quelle, wl: usize, wr: usize, voreinstellung: [f32; 2], v: Vocoder },
    /// Sum point (S21): convolution on Σ(x + l) left and Σ(x + r) right, result in voice 0; mix from voice 0
    Faltung { x: Quelle, l: Quelle, r: Quelle, mix: Quelle, wl: usize, wr: usize, f: Box<Faltung> },
    /// Sum point (W1-D): four band equaliser on Σ(x + l) left and Σ(x + r) right, result in voice 0. `p` holds the inputs `f`, `g`, `q`
    /// of the four bands, read from voice 0; a non-finite value reads the node's own value (`vorgabe`). No latency.
    /// The TAKT voice in one step (takt.rs): the note and the 45 knobs in, left and right per voice out. Boxed so the step enum does not grow.
    Takt { ein: [Quelle; crate::takt::EIN_ZAHL], l: usize, r: usize, t: Box<crate::takt::Takt<N>> },
    Eq { x: Quelle, l: Quelle, r: Quelle, p: [[Quelle; 3]; 4], wl: usize, wr: usize, vorgabe: [[f32; 3]; 4], e: Box<crate::eq::EqBlock> },
    /// Sum point: open feedback delay network reverb on Σ(x + l) left and Σ(x + r) right, result in voice 0. `p` holds the inputs `mix`, `decay`,
    /// `groesse`, `hoch`, `tief`, `mod`, `pre`, read from voice 0; a non-finite value reads the node's own value (`vorgabe`). No latency.
    Fdn { x: Quelle, l: Quelle, r: Quelle, p: [Quelle; 7], wl: usize, wr: usize, vorgabe: crate::fdn::FdnParam, f: Box<crate::fdn::FdnBlock> },
    /// Per voice, stateless: pan and width on `x + l` and `x + r` (pan.rs). `vorgabe` is the node's own (pan, breite), read when an input is not finite.
    Pan { x: Quelle, l: Quelle, r: Quelle, pan: Quelle, breite: Quelle, wl: usize, wr: usize, vorgabe: (f32, f32) },
    /// Sum point: reverse delay on Σ(x + l) left and Σ(x + r) right, result in voice 0. `p` holds the inputs `zeit`, `fb`, `mix`, read from
    /// voice 0; a non-finite value reads the node's own value (`vorgabe`). No latency.
    Rueckwaerts {
        x: Quelle, l: Quelle, r: Quelle, p: [Quelle; 3], wl: usize, wr: usize,
        vorgabe: crate::rueckwaerts::RueckParam, f: Box<crate::rueckwaerts::RueckBlock>,
    },
    /// Sum point: tapped delay (multitap.rs, appended after takt) on Σ(x + l) left and Σ(x + r) right, result in voice 0; the inputs are read
    /// from voice 0. The lines and tables are allocated at translation time, one box per node.
    Multitap { x: Quelle, l: Quelle, r: Quelle, taps: Quelle, laenge: Quelle, spread: Quelle, taper: Quelle, fb: Quelle, mix: Quelle,
               wl: usize, wr: usize, m: Box<crate::multitap::Multitap> },
    /// Sum point: signed dynamics curve (kennlinie.rs, appended after takt) on Σ(x + l) left and Σ(x + r) right, result in voice 0; the key and the
    /// six parameters are read from voice 0 (the key is summed like komp's). One small box per node.
    Kennlinie { x: Quelle, l: Quelle, r: Quelle, kl: Quelle, kr: Quelle, p: [Quelle; 6], wl: usize, wr: usize, k: Box<crate::kennlinie::Kennlinie> },
    /// Sum point: spring reverb tank (feder.rs, appended after takt) on Σ(x + l) left and Σ(x + r) right, result in voice 0; the inputs are read
    /// from voice 0. Lines and chains are allocated at translation time, one box per node.
    Feder { x: Quelle, l: Quelle, r: Quelle, federn: Quelle, decay: Quelle, spannung: Quelle, mix: Quelle, hoch: Quelle, wl: usize, wr: usize,
            f: Box<crate::feder::FederTank> },
    /// Per voice: wavetable oscillator with up to 7 unison copies (wavetable.rs). `t` is the node's table, shared read-only by
    /// all voices; the voices are boxed so the step enum does not grow by their size. `aus` is the sum without pan.
    Wavetable { hz: Quelle, trig: Quelle, pos: Quelle, verstimmung: Quelle, breite: Quelle, pm: Quelle, warp: Quelle, tiefe: Quelle, stapel: Quelle, wl: usize, wr: usize, aus: usize, e: WtEinstellung, t: std::sync::Arc<Tabelle>, w: Box<[WtStimme; N]> },
    /// Per voice: Phoenix, a bank of up to 64 partials plus shaped noise read from the PHXP files `d` (phoenix.rs, appended after the bkknoten nodes).
    /// `ein` in the order of `ARTEN`; `l` and `r` get the same mono value. The voices and noise generators live in the boxed `p`.
    /// `spitze`: 1 for every sample with a running voice (inner peak of an instrument, ruhe.rs `STIMMGEBUNDEN`)
    Phoenix { ein: [Quelle; 12], wl: usize, wr: usize, d: Box<[PhoenixDatei]>, p: Box<Phoenix<N>>, spitze: crate::spitze::Spitze },
    /// Per voice: modal resonator bank, up to 32 modes (resonator.rs). `satz` is the node's mode set, shared read-only by
    /// all voices; the voices are boxed so the step enum does not grow by their size. `ein` in the order of `RsEingabe`.
    Resonator { ein: [Quelle; 9], aus: usize, e: RsEinstellung, satz: Box<Satz>, v: Box<[RsStimme; N]> },
    /// Per voice (type 33): metallic oscillator bank for hats and cymbals (metall.rs). Inputs in the order of `metall::EIN`;
    /// the voices are boxed so the step enum does not grow by their size.
    Metall { ein: [Quelle; 8], aus: usize, huelle: usize, e: MtEinstellung, m: Box<[MtStimme; N]> },
    /// Per voice: six-operator FM (fm.rs); the voices are boxed so the step enum does not grow by their size
    /// `spitze`: the largest operator envelope of its voices (inner peak of an instrument, ruhe.rs `STIMMGEBUNDEN`)
    Fm { hz: Quelle, gate: Quelle, trig: Quelle, vel: Quelle, index: Quelle, rueck: Quelle, zeit: Quelle, op: Box<[Quelle; crate::fm::NOP]>, aus: usize, e: crate::fm::Einstellung, v: Box<[crate::fm::Stimme; N]>, spitze: crate::spitze::Spitze },
    /// Per voice: granular engine with a fixed grain pool (granular.rs, type 36). `x` is recorded once per sample as the sum over
    /// the voices into the node's ring buffer (`m`, shared read-only by the voices); `frieren` is read from voice 0 for it.
    Granular { hz: Quelle, trig: Quelle, gate: Quelle, x: Quelle, groesse: Quelle, dichte: Quelle, pos: Quelle, pos_zufall: Quelle, tonhoehe: Quelle,
               ton_zufall: Quelle, breite: Quelle, fenster: Quelle, frieren: Quelle, streuung: Quelle, quelle: Quelle, fenster_form: Quelle, reverse: Quelle, budget: f32, wl: usize, wr: usize, e: GrEinstellung, m: Box<GrMaterial>,
               g: Box<[GrStimme; N]> },
    /// Per voice: physical string model (saite.rs). Each voice owns its delay lines (allocated at translation); the voices
    /// are boxed so the step enum does not grow by their size.
    Saite { x: Quelle, hz: Quelle, trig: Quelle, vel: Quelle, ausklang: Quelle, daempfung: Quelle, hell: Quelle, lage: Quelle, koerper_mix: Quelle, aus: usize, e: SaEinstellung, s: Box<[SaStimme; N]> },
    /// Per voice: tuned comb filter (kamm.rs, type 38); each voice owns its delay line (allocated at translation).
    Kamm { x: Quelle, hz: Quelle, fb: Quelle, daempf: Quelle, mix: Quelle, aus: usize, k: Vec<crate::kamm::Kamm> },
    /// Per voice: vowel filter (formant.rs, type 39).
    Formant { x: Quelle, vokal: Quelle, versatz: Quelle, q: Quelle, mix: Quelle, aus: usize, f: Box<[crate::formant::Stimme; N]> },
    /// Per voice: MS-20 style filter (ms20.rs), outputs low-pass and high-pass, `modus` 0 both, 1 only tp, 2 only hp
    Ms20 { x: Quelle, cutoff: Quelle, reso: Quelle, antrieb: Quelle, tp: usize, hp: usize, modus: u8, f: Box<[crate::ms20::Ms20; N]> },
    /// Per voice: TB-303 diode-ladder low-pass (diode.rs); cutoff is read per sample (audio-rate modulation).
    Diode { x: Quelle, cutoff: Quelle, reso: Quelle, antrieb: Quelle, bass: Quelle, aus: usize, f: [Diode; N] },
    /// Sum point (type 47): drum kit, the note picks the drum per voice; result in voice 0 (trommeln.rs). Inputs in the order of `trommeln::EIN`.
    Trommeln { ein: [Quelle; crate::trommeln::NEIN], aus: usize, e: crate::trommeln::Einstellung, t: Box<crate::trommeln::Kit<N>> },
    /// Per voice: wavefolder (falter.rs, type 48), ADAA1, optionally at 2x (`ueber`); boxed so the step enum does not grow
    Falter { x: Quelle, antrieb: Quelle, symmetrie: Quelle, form: Quelle, aus: usize, ueber: bool, f: Box<[crate::falter::Falter; N]> },
    /// Per voice: slow random drift in -1..1 (drift.rs, type 49), seeded by `saat` and the voice number
    Drift { rate: Quelle, fest: Quelle, aus: usize, d: [crate::drift::Drift; N], saat: u32 },
    /// Per voice: 1/f pitch (cents) and amplitude (dB) drift (jitter.rs), seeded by `saat` and the voice number; boxed so the step enum does not grow
    Jitter { rate: Quelle, ct: Quelle, db: Quelle, cent: usize, dezibel: usize, ratio: usize, gain: usize, j: Box<[crate::jitter::Jitter; N]>, saat: u32 },
    /// Host-Audio (S3c): nur Stimme 0, wie die Summenpunkte; der Ausgang summiert über alle Stimmen
    /// Sum point: Cypher Labor (labor.rs, type 50) on the summed x + l and x + r, result in voice 0; the controls are read from voice 0
    Labor { x: Quelle, l: Quelle, r: Quelle, st: [Quelle; crate::labor::STEUER_ZAHL], wl: usize, wr: usize, b: Box<crate::labor::Block> },
    /// Sum point: Cypher Remix (remix.rs, type 51) on the summed x + l and x + r, result in voice 0; the controls are read from voice 0, the beat is the graph's
    Remix { x: Quelle, l: Quelle, r: Quelle, st: [Quelle; crate::remix::STEUER_ZAHL], wl: usize, wr: usize, b: Box<crate::remix::Block> },
    Eingang { wl: usize, wr: usize },
    /// A modulated input of the matrix (modmatrix.rs): writes base + offsets into a slot that the block reads in place of the input.
    /// Sits right before the step of its block.
    Mod { z: Box<crate::modmatrix::ModZiel<N>> },
    /// links = x + l, rechts = x + r, je über alle Stimmen summiert
    Ausgang { x: Quelle, l: Quelle, r: Quelle },
}

impl<const N: usize> Schritt<N> {
    /// State back to the translated start (plug-in reset, rescue, and the re-entry of a skipped branch, zweige.rs).
    /// Without a placeholder arm: a new kind with state must stand here, or it does not compile (Slice 4a, D7).
    pub(crate) fn zuruecksetzen(&mut self) {
        match self {
            Schritt::Saege { osz, .. } | Schritt::Puls { osz, .. } | Schritt::Dreieck { osz, .. } => *osz = [Osz::default(); N],
            Schritt::Sinus { osz, .. } => *osz = [Sinus::default(); N],
            Schritt::Rauschen { r, .. } => *r = std::array::from_fn(Rauschen::neu),
            Schritt::Lfo { l, .. } => *l = std::array::from_fn(Lfo::neu),
            Schritt::Sh { s, .. } => *s = std::array::from_fn(Sh::neu),
            Schritt::Mseg { e, .. } => *e = [Mseg::default(); N],
            Schritt::Folger { f, .. } => *f = [Folger::default(); N],
            Schritt::Svf { f, .. } => *f = [Svf::default(); N],
            Schritt::Allpass { f, .. } => *f = [Allpass::default(); N],
            Schritt::Kreuz { f, .. } => *f = [Kreuz::default(); N],
            Schritt::Paula { v, .. } => **v = [crate::paula::Stimme::default(); N],
            Schritt::Lfsr { l, .. } => *l = [crate::lfsr::Lfsr::default(); N],
            Schritt::Funktion { f, .. } => *f = [crate::funktion::Funktion::default(); N],
            Schritt::Lpg { l, .. } => *l = [crate::lpg::Lpg::default(); N],
            Schritt::Matrix { m, .. } => m.zuruecksetzen(),
            Schritt::Mod { z } => z.zuruecksetzen(),
            Schritt::Chaos { c, saat, form, .. } => *c = std::array::from_fn(|i| crate::chaos::Chaos::neu(i, *saat, *form)),
            Schritt::Schieber { f, .. } => **f = [crate::schieber::Schieber::default(); N],
            Schritt::Sem { f, .. } => *f = [Sem::default(); N],
            Schritt::Wahl { v, .. } => **v = [crate::wahl::Stimme::default(); N],
            Schritt::Saett { a, .. } => *a = [Adaa1::default(); N],
            Schritt::Glatt { z, .. } => *z = [0.0; N],
            Schritt::Leitung { l, gleit, .. } => {
                l.iter_mut().for_each(|v| v.zuruecksetzen());
                gleit.iter_mut().for_each(|v| v.zuruecksetzen());
            }
            Schritt::Tonhoehe { t, .. } => t.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Ladder { f, reso_glatt, .. } => {
                *f = [Ladder::default(); N];
                *reso_glatt = [0.0; N];
            }
            Schritt::Adsr { e, .. } => *e = [Adsr::default(); N],
            Schritt::Stromsvf { f, .. } => f.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Rchuelle { e, .. } => e.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Subpumpe { p, .. } => p.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Klemme { k, .. } => k.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Akzentkreis { e, .. } => e.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Schwarm { s, .. } => s.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Dreiband { d, .. } => d.zuruecksetzen(),
            Schritt::Dichte { d, .. } => d.zuruecksetzen(),
            Schritt::Mangler { m, .. } => m.reset(),
            Schritt::BuildUp { b, .. } => b.reset(),
            Schritt::Chorus { c, .. } => c.zuruecksetzen(),
            Schritt::Hall { h, mix_alt, mix_start, .. } => {
                // the mix input moves the hall's setting while playing: back to the translated value, as after the load
                // (S20 review: otherwise the smoother of a played instance starts at the last modulated mix, a fresh one at the static one)
                *mix_alt = *mix_start;
                h.setze(hall_dsp::HallEinstellung { mix: *mix_start as f64, ..h.einstellung() });
                h.reset();
            }
            Schritt::Delay { d, .. } => d.zuruecksetzen(),
            Schritt::Limiter { b, .. } => b.zuruecksetzen(),
            Schritt::Gate { g, .. } => g.zuruecksetzen(),
            Schritt::Komp { k, .. } => k.leeren(),
            Schritt::LevelMatch { m, .. } => m.reset(),
            Schritt::Krume { k, .. } => *k = [Krume::default(); N],
            Schritt::Phaser { p, .. } => p.zuruecksetzen(),
            Schritt::Vocoder { v, .. } => v.zuruecksetzen(),
            Schritt::Faltung { f, .. } => f.zuruecksetzen(),
            Schritt::Eq { e, .. } => e.zuruecksetzen(),
            Schritt::Fdn { f, .. } => f.zuruecksetzen(),
            Schritt::Rueckwaerts { f, .. } => f.zuruecksetzen(),
            Schritt::Multitap { m, .. } => m.zuruecksetzen(),
            Schritt::Kennlinie { k, .. } => k.zuruecksetzen(),
            Schritt::Feder { f, .. } => f.zuruecksetzen(),
            Schritt::Takt { t, .. } => t.zuruecksetzen(),
            Schritt::Sampler { s, s2, rr, rr2, .. } => {
                *s = [Sampler::default(); N];
                if let Some(b) = s2 {
                    **b = [Sampler::default(); N];
                }
                *rr = 0;
                *rr2 = 0;
            }
            Schritt::Wavetable { w, e, .. } => **w = std::array::from_fn(|i| WtStimme::neu(i, e)),
            Schritt::Phoenix { p, .. } => p.zuruecksetzen(),
            Schritt::Resonator { v, e, .. } => **v = std::array::from_fn(|i| RsStimme::neu(i, e)),
            Schritt::Metall { m, e, .. } => **m = std::array::from_fn(|i| MtStimme::neu(i, e)),
            Schritt::Fm { v, .. } => **v = std::array::from_fn(crate::fm::Stimme::mit_nr),
            Schritt::Granular { m, g, e, .. } => {
                m.zuruecksetzen();
                **g = std::array::from_fn(|i| GrStimme::neu(i, e));
            }
            Schritt::Diode { f, .. } => *f = [Diode::default(); N],
            Schritt::Saite { s, e, .. } => s.iter_mut().enumerate().for_each(|(i, v)| v.zuruecksetzen(i, e)),
            Schritt::Kamm { k, .. } => k.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Formant { f, .. } => **f = [crate::formant::Stimme::neu(); N],
            Schritt::Ms20 { f, .. } => **f = [crate::ms20::Ms20::default(); N],
            Schritt::Falter { f, .. } => f.iter_mut().for_each(|v| v.zuruecksetzen()),
            Schritt::Labor { b, .. } => b.zuruecksetzen(),
            Schritt::Remix { b, .. } => b.zuruecksetzen(),
            Schritt::Drift { d, saat, .. } => *d = std::array::from_fn(|i| crate::drift::Drift::neu(i, *saat)),
            Schritt::Jitter { j, saat, .. } => **j = std::array::from_fn(|i| crate::jitter::Jitter::neu(i, *saat)),
            Schritt::Roehre { r1, r2, .. } => {
                *r1 = [Roehre::default(); N];
                *r2 = [Roehre::default(); N];
            }
            Schritt::Trommeln { t, e, .. } => t.zuruecksetzen(e),
            Schritt::WahlVor { v, braucht, .. } => {
                **v = [crate::wahl::Stimme::default(); N];
                *braucht = u8::MAX;
            }
            // a freshly reset branch is the state a reset would produce: it needs no further reset
            Schritt::Zweig { lief, .. } => *lief = true,
            Schritt::Note { .. }
            | Schritt::WahlMisch { .. }
            | Schritt::Konst { .. }
            | Schritt::Notenwahl { .. }
            | Schritt::Regler { .. }
            | Schritt::Transponiere { .. }
            | Schritt::Mul { .. }
            | Schritt::Add { .. }
            | Schritt::Pan { .. }
            | Schritt::Eingang { .. }
            | Schritt::Ausgang { .. } => {}
        }
    }
}

use crate::spitze::{groesser, Gedaechtnis};

impl<const N: usize> Schritt<N> {
    /// Largest value the step's audio memory took since the last call (0 for a step without audio memory); starts over.
    pub(crate) fn spitze_nehmen(&mut self) -> f32 {
        match self {
            Schritt::Leitung { l, .. } => l.iter_mut().fold(0.0, |m, v| groesser(m, v.spitze_nehmen())),
            Schritt::Tonhoehe { t, .. } => t.iter_mut().fold(0.0, |m, v| groesser(m, v.spitze_nehmen())),
            Schritt::Kamm { k, .. } => k.iter_mut().fold(0.0, |m, v| groesser(m, v.spitze_nehmen())),
            Schritt::Delay { d, .. } => d.spitze_nehmen(),
            Schritt::Limiter { b, .. } => b.spitze_nehmen(),
            Schritt::Chorus { c, .. } => c.spitze_nehmen(),
            Schritt::Fdn { f, .. } => f.spitze_nehmen(),
            Schritt::Rueckwaerts { f, .. } => f.spitze_nehmen(),
            Schritt::Multitap { m, .. } => m.spitze_nehmen(),
            Schritt::Feder { f, .. } => f.spitze_nehmen(),
            Schritt::Mangler { m, .. } => m.spitze_nehmen(),
            Schritt::Hall { h, .. } => h.spitze_nehmen(),
            // instrument mode (ruhe.rs `STIMMGEBUNDEN`): voice state that the output does not show
            Schritt::Fm { spitze, .. } | Schritt::Phoenix { spitze, .. } => spitze.nehmen(),
            Schritt::Trommeln { t, .. } => t.spitze.nehmen(),
            _ => 0.0,
        }
    }

    /// Kind name of a step with audio memory (None for the others), for the report of what keeps a stage awake
    pub(crate) fn speicher_art(&self) -> Option<&'static str> {
        Some(match self {
            Schritt::Leitung { .. } => "leitung",
            Schritt::Tonhoehe { .. } => "tonhoehe",
            Schritt::Kamm { .. } => "kamm",
            Schritt::Delay { .. } => "delay",
            Schritt::Limiter { .. } => "limiter",
            Schritt::Chorus { .. } => "chorus",
            Schritt::Fdn { .. } => "fdn",
            Schritt::Rueckwaerts { .. } => "rueckwaerts",
            Schritt::Multitap { .. } => "multitap",
            Schritt::Feder { .. } => "feder",
            Schritt::Mangler { .. } => "mangler",
            Schritt::Hall { .. } => "hall",
            // no audio memory, but voice state the output does not show (instrument mode): reported the same way
            Schritt::Fm { .. } => "fm",
            Schritt::Phoenix { .. } => "phoenix",
            Schritt::Trommeln { .. } => "trommeln",
            _ => return None,
        })
    }

    /// Translation: the step's audio memory counts (true) or not (a step that a source feeds, or any step of a non-effect graph)
    pub(crate) fn spitze_zaehle(&mut self, ja: bool) {
        match self {
            Schritt::Leitung { l, .. } => l.iter_mut().for_each(|v| v.spitze_zaehle(ja)),
            Schritt::Tonhoehe { t, .. } => t.iter_mut().for_each(|v| v.spitze_zaehle(ja)),
            Schritt::Kamm { k, .. } => k.iter_mut().for_each(|v| v.spitze_zaehle(ja)),
            Schritt::Delay { d, .. } => d.spitze_zaehle(ja),
            Schritt::Limiter { b, .. } => b.spitze_zaehle(ja),
            Schritt::Chorus { c, .. } => c.spitze_zaehle(ja),
            Schritt::Fdn { f, .. } => f.spitze_zaehle(ja),
            Schritt::Rueckwaerts { f, .. } => f.spitze_zaehle(ja),
            Schritt::Multitap { m, .. } => m.spitze_zaehle(ja),
            Schritt::Feder { f, .. } => f.spitze_zaehle(ja),
            Schritt::Mangler { m, .. } => m.spitze_zaehle(ja),
            Schritt::Hall { h, .. } => h.spitze_zaehle(ja),
            Schritt::Fm { spitze, .. } | Schritt::Phoenix { spitze, .. } => spitze.zaehle(ja),
            Schritt::Trommeln { t, .. } => t.spitze.zaehle(ja),
            _ => {}
        }
    }

    /// Run-time switch of the inner peak (tests and cost measurement)
    pub(crate) fn spitze_schalte(&mut self, an: bool) {
        match self {
            Schritt::Leitung { l, .. } => l.iter_mut().for_each(|v| v.spitze_schalte(an)),
            Schritt::Tonhoehe { t, .. } => t.iter_mut().for_each(|v| v.spitze_schalte(an)),
            Schritt::Kamm { k, .. } => k.iter_mut().for_each(|v| v.spitze_schalte(an)),
            Schritt::Delay { d, .. } => d.spitze_schalte(an),
            Schritt::Limiter { b, .. } => b.spitze_schalte(an),
            Schritt::Chorus { c, .. } => c.spitze_schalte(an),
            Schritt::Fdn { f, .. } => f.spitze_schalte(an),
            Schritt::Rueckwaerts { f, .. } => f.spitze_schalte(an),
            Schritt::Multitap { m, .. } => m.spitze_schalte(an),
            Schritt::Feder { f, .. } => f.spitze_schalte(an),
            Schritt::Mangler { m, .. } => m.spitze_schalte(an),
            Schritt::Hall { h, .. } => h.spitze_schalte(an),
            Schritt::Fm { spitze, .. } | Schritt::Phoenix { spitze, .. } => spitze.schalte(an),
            Schritt::Trommeln { t, .. } => t.spitze.schalte(an),
            _ => {}
        }
    }

    /// The device slept `n` samples (V3), O(1) per step: free-running phases move on, smoothers jump to their targets at the next
    /// sample. Beat-driven sources need nothing (the host beat is current), random sources need nothing.
    pub(crate) fn nach_schlaf(&mut self, n: u64) {
        match self {
            // a wired `takt` is read from its slot by `schlaf_vorbei` (zugriff.rs), which handles every LFO itself
            Schritt::Lfo { l, takt: Quelle::Fest(t), .. } if *t <= 0.0 => l.iter_mut().for_each(|v| v.weiter(n)),
            Schritt::Glatt { springen, .. } => *springen = true,
            Schritt::Leitung { gleit, .. } => gleit.iter_mut().for_each(|g| g.springen()),
            Schritt::Tonhoehe { t, .. } => t.iter_mut().for_each(|v| v.nach_schlaf(n)),
            Schritt::Kamm { k, .. } => k.iter_mut().for_each(|v| v.nach_schlaf()),
            Schritt::Delay { d, .. } => d.nach_schlaf(),
            Schritt::Chorus { c, .. } => c.weiter(n),
            Schritt::Fdn { f, .. } => f.nach_schlaf(n),
            Schritt::Multitap { m, .. } => m.nach_schlaf(),
            Schritt::Mod { z } => z.springen(),
            Schritt::Folger { f, .. } => f.iter_mut().for_each(|v| v.weiter(n)),
            Schritt::Sh { s, takt, .. } if *takt <= 0.0 => s.iter_mut().for_each(|v| v.nach_schlaf(n)),
            Schritt::Sh { s, .. } => s.iter_mut().for_each(|v| v.nach_schlaf(0)),
            Schritt::Krume { k, .. } => k.iter_mut().for_each(|v| v.weiter(n)),
            Schritt::Rueckwaerts { f, .. } => f.nach_schlaf(n),
            Schritt::Limiter { b, .. } => b.nach_schlaf(n),
            Schritt::Gate { g, .. } => g.nach_stille(n),
            Schritt::Komp { k, .. } => k.nach_stille(n),
            Schritt::LevelMatch { m, .. } => m.after_silence(n),
            Schritt::Dreiband { d, .. } => d.nach_stille(n),
            Schritt::Kennlinie { k, .. } => k.nach_stille(n),
            Schritt::Dichte { d, .. } => d.nach_schlaf(n),
            Schritt::Mangler { m, .. } => m.slept(),
            Schritt::BuildUp { b, .. } => b.slept(),
            Schritt::Feder { f, .. } => f.nach_schlaf(),
            Schritt::Hall { h, .. } => h.nach_schlaf(n),
            Schritt::Wahl { v, .. } => v.iter_mut().for_each(|x| x.springen()),
            Schritt::WahlVor { v, .. } => v.iter_mut().for_each(|x| x.springen()),
            // instrument mode: the voices are at rest, the bus smoothers take their targets (adsr, mseg, fm, phoenix need nothing at rest)
            Schritt::Trommeln { t, .. } => t.bus.nach_schlaf(),
            _ => {}
        }
    }
}

#[inline]
/// One sample of an oscillator step inside a skipped branch (zweige.rs, `Wirkung::Phase`): only the phase, the noise stream and
/// the LFO's random value move, with the same inputs and the same arithmetic as the audible step, but no waveform, no
/// band-limiting and no write into a slot. The inputs are slots of steps that always run (the translation keeps every
/// oscillator out of a branch whose input comes from a branch), so they are current. Work: one pass over `n` voices, no allocation.
pub(super) fn phase_weiter<const N: usize>(s: &mut Schritt<N>, n: usize, sr: f32, beat: f64, slots: &[SpurN<N>], vorher: &[SpurN<N>]) {
    match s {
        Schritt::Saege { hz: q, sync, osz, hart, .. } => {
            let (f, sy) = (spur(*q, slots, vorher), spur(*sync, slots, vorher));
            match hart {
                None => for i in 0..n { osz[i].phase_nur((f[i] / sr).clamp(0.0, 0.5), sy[i]); },
                Some(h) => {
                    let h = spur(*h, slots, vorher);
                    for i in 0..n { osz[i].phase_nur_hart(0, (f[i] / sr).clamp(0.0, 0.5), 0.0, h[i]); }
                }
            }
        }
        Schritt::Puls { hz: q, pwm, sync, osz, hart, .. } => {
            let (f, sy) = (spur(*q, slots, vorher), spur(*sync, slots, vorher));
            match hart {
                None => for i in 0..n { osz[i].phase_nur((f[i] / sr).clamp(0.0, 0.5), sy[i]); },
                Some(h) => {
                    let (w, h) = (spur(*pwm, slots, vorher), spur(*h, slots, vorher));
                    for i in 0..n { osz[i].phase_nur_hart(1, (f[i] / sr).clamp(0.0, 0.5), 0.5 + 0.45 * w[i].clamp(-1.0, 1.0), h[i]); }
                }
            }
        }
        Schritt::Dreieck { hz: q, sync, osz, hart, .. } => {
            let (f, sy) = (spur(*q, slots, vorher), spur(*sync, slots, vorher));
            match hart {
                None => for i in 0..n { osz[i].phase_nur((f[i] / sr).clamp(0.0, 0.5), sy[i]); },
                Some(h) => {
                    let h = spur(*h, slots, vorher);
                    for i in 0..n { osz[i].phase_nur_hart(2, (f[i] / sr).clamp(0.0, 0.5), 0.0, h[i]); }
                }
            }
        }
        Schritt::Sinus { hz: q, fm, sync, osz, .. } => {
            let (f, m, sy) = (spur(*q, slots, vorher), spur(*fm, slots, vorher), spur(*sync, slots, vorher));
            for i in 0..n { osz[i].phase_nur(((f[i] + m[i]) / sr).clamp(-0.5, 0.5), sy[i]); }
        }
        Schritt::Rauschen { r, .. } => r[..n].iter_mut().for_each(|r| r.weiter()),
        Schritt::Schwarm { hz, trig, p, s, .. } => {
            let (h, t) = (spur(*hz, slots, vorher), spur(*trig, slots, vorher));
            let p = p.map(|q| spur(q, slots, vorher));
            for i in 0..n { s[i].phase_weiter(h[i], t[i], p[0][i], p[1][i], p[2][i], p[3][i]); }
        }
        Schritt::Lfo { rate, trig: t, takt, phase, versatz, einmal, neustart, taktneustart, l, .. } => {
            let (r, t, tk, ph) = (spur(*rate, slots, vorher), spur(*t, slots, vorher), spur(*takt, slots, vorher), spur(*phase, slots, vorher));
            for i in 0..n {
                if tk[i] > 0.0 {
                    let (phase, neustart) = (phase_bruch(ph[i]), *taktneustart && t[i] > 0.5);
                    let a = TaktLage { beat, takt: tk[i], versatz: *versatz, einmal: *einmal, phase, neustart };
                    let p = l[i].takt_phase(&a);
                    l[i].phase_nur_takt(p);
                } else {
                    l[i].phase_nur(r[i], *neustart && t[i] > 0.5, sr);
                }
            }
        }
        _ => {}
    }
}

pub(super) fn spur<const N: usize>(q: Quelle, slots: &[SpurN<N>], vorher: &[SpurN<N>]) -> SpurN<N> {
    match q {
        Quelle::Slot(s) => slots[s],
        Quelle::Vorher(s) => vorher[s],
        Quelle::Fest(w) => [w; N],
    }
}

/// An input resolved once per step, read per voice: no copy of the track, one branch per read.
#[derive(Clone, Copy)]
pub(super) enum Lese<'a, const N: usize> {
    Spur(&'a SpurN<N>),
    Fest(f32),
}

impl<const N: usize> Lese<'_, N> {
    #[inline(always)]
    pub(super) fn bei(&self, i: usize) -> f32 {
        match self {
            Lese::Spur(s) => s[i],
            Lese::Fest(w) => *w,
        }
    }
}

#[inline]
pub(super) fn lese_spur<'a, const N: usize>(q: Quelle, slots: &'a [SpurN<N>], vorher: &'a [SpurN<N>]) -> Lese<'a, N> {
    match q {
        Quelle::Slot(s) => Lese::Spur(&slots[s]),
        Quelle::Vorher(s) => Lese::Spur(&vorher[s]),
        Quelle::Fest(w) => Lese::Fest(w),
    }
}

/// The `n` candidates of a `wahl` in use, as per-voice readers (the others are never looked at)
#[inline]
pub(super) fn kandidaten<'a, const N: usize>(
    ein: &[Quelle; 8], n: usize, slots: &'a [SpurN<N>], vorher: &'a [SpurN<N>],
) -> [Lese<'a, N>; crate::wahl::MAX_EIN] {
    std::array::from_fn(|k| if k < n { lese_spur(ein[k], slots, vorher) } else { Lese::Fest(0.0) })
}

/// Summenpunkt-Eingang: Σ(x + l) und Σ(x + r) über n Stimmen
#[inline]
pub(super) fn summe_lr<const N: usize>(x: &SpurN<N>, l: &SpurN<N>, r: &SpurN<N>, n: usize) -> (f32, f32) {
    let (mut a, mut b) = (0.0f32, 0.0f32);
    for v in 0..n {
        a += x[v] + l[v];
        b += x[v] + r[v];
    }
    (a, b)
}

/// Key level per side: Σ kl and Σ kr over n voices (S9, D3); the detector reads it, the audio never does
#[inline]
pub(super) fn key_lr<const N: usize>(kl: &SpurN<N>, kr: &SpurN<N>, n: usize) -> (f32, f32) {
    let (mut a, mut b) = (0.0f32, 0.0f32);
    for v in 0..n {
        a += kl[v];
        b += kr[v];
    }
    (a, b)
}

/// Summenpunkt-Ausgang: Ergebnis in Stimme 0, die übrigen Stimmen 0
#[inline]
pub(super) fn in_stimme0<const N: usize>(slots: &mut [SpurN<N>], wl: usize, wr: usize, (a, b): (f32, f32)) {
    let (mut ol, mut or) = ([0.0; N], [0.0; N]);
    ol[0] = a;
    or[0] = b;
    slots[wl] = ol;
    slots[wr] = or;
}

/// Every factor in `betrag` is exactly 0 in every voice: nobody hears the source that is multiplied by them (empty: no such guard)
#[inline]
pub(super) fn unheard<const N: usize>(betrag: &[Quelle], slots: &[SpurN<N>], vorher: &[SpurN<N>], n: usize) -> bool {
    !betrag.is_empty() && betrag.iter().all(|q| spur(*q, slots, vorher)[..n].iter().all(|&b| b == 0.0))
}
