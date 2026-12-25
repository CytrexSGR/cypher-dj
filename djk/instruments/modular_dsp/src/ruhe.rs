//! Sleep eligibility of an effect graph (insert stage sleep, decisions V1 to V3 of round two) and of an instrument graph (instrument
//! mode below: an idle track during playback).
//!
//! A host may skip the whole device while the stage's input, output and INNER peak have been below `SCHWELLE` without a gap for the
//! hold time, as long as the device would only have answered zeros. The device measures what is inside it (`Programm::innere_spitze`:
//! the largest value written into any audio memory and any output of a node that carries host audio), so no ring-down time is
//! estimated. This module decides, once per loaded graph:
//!
//! * eligible: every block kind of the graph is in `TABELLE` with a known audio memory class (not `Unbekannt`) and a time class that
//!   can be caught up in O(1) after a sleep (not `Nein`), and nothing makes sound from time alone and can reach the output. A modulation
//!   source (LFO, noise, a knob, a clock) that only drives parameter or modulation ports is fine (exception: the `symmetrie` port of
//!   `falter`, a DC term that makes silence in non-silent out). In doubt the answer is "not eligible".
//! * `grenze`: the LONGEST single audio-holding buffer of the graph in samples (delay line at max time, pitch shifter window,
//!   reverse window, look-ahead, pre-delay, reverb line, comb line; the all-pass chains of `fdn` and `feder` count into it, they
//!   are shorter than the lines they feed and their content reaches a measured line write within their own length). The hold is
//!   `halte_samples(grenze)`: that length plus one second, at least 2 s. Why one buffer is enough: every buffer of an eligible kind
//!   is overwritten sample by sample through a measured write (column `Ueber` of `TABELLE`). When every write and every node
//!   output has been below `SCHWELLE` for longer than the longest buffer, each buffer has been rewritten once with silent samples,
//!   so nothing audible is left in it. The buffers do not need to be summed: they all run in parallel on the same clock. A loop that
//!   still rings shows in the inner peak and keeps the stage awake by itself. `Urteil::summe` (the sum of all buffers) is reported
//!   for information only.
//!
//! The check of silence is a taint fixpoint over the flattened graph: a node output is "tainted" when it can be non-zero while every
//! host audio input is zero. Sources are tainted, `mul` needs both inputs tainted, `add` and `wahl` one, an audio block
//! (zero in, zero out) is tainted by its audio ports only, never by its parameter ports. Tainted data on the output, or on a
//! modulation matrix target that is an audio port, makes the graph not eligible; tainted data that ends on parameter
//! ports (a quantized pitch) is harmless. A buffer stage that STORES tainted data is not: its buffer is not advanced while the device sleeps
//! (a delayed LFO would come back out of phase), so a graph where time-driven data enters the audio port of a stage with audio memory is not eligible. The untainted nodes are the ones the inner peak watches (`getaintet`).
//!
//! **Instrument mode** (real-time headroom plan 2026-12-06, decision 5): a graph with a `note` node and no host input (`instrument`)
//! is checked with the voice in the place of the host input. While no voice is held the outputs `gate`, `trig` and `erste` of `note`
//! are zero; `hz`, `vel` (it keeps the last velocity after the note-off) and `mod` are sources. The voice-gated generators
//! (`STIMMGEBUNDEN`: `adsr`, `mseg` with a release to 0, `fm`, `phoenix`, `trommeln`, `rchuelle` below its hold setting) count as audio
//! blocks of their gate and trigger ports: zero while gate and trigger are zero and the generator has released. Their state at rest needs no catch-up, and
//! what they still hold is watched: their output (an untainted node), and through their step's inner peak the operator envelopes of
//! `fm`, the running voices of `phoenix` and the voices of `trommeln` before the bus. A tone source
//! (`TON`) is admitted when its taint dies in a `mul` with an untainted factor (a product with the voice) before any audio memory;
//! its phase is moved on by the slept samples at the wake. A tone source that reaches a parameter port of a node outside its tainted
//! region keeps the time class requirement of the table. A port that a modulation slot drives counts as fed by a source. The host wakes
//! the device on every voice event; this module only says whether the device may sleep while no voice is held.
//!
//! **What the wake catches up** (`Programm::schlaf_vorbei`, work that does not grow with the slept time): oscillator phases (also
//! `schwarm`, `wavetable` and the `fm` operators), `lfsr`, noise, LFO phases (beat-synced ones from the host beat), `drift`,
//! sample-and-hold clocks, the frequency shifter, the glide towards a note or over an LFO, chorus, phaser and reverb modulation,
//! detector decays. A pitch moved by an LFO or a drift is moved on at its value over the MEAN of the mover over the slept stretch
//! (`nachholen.rs`), so a free oscillator under vibrato lands where the running one would be up to a few thousandths of a cycle.
//! What is left as it was: the random values of `jitter` and of the reverb tail (any next value is as good as another), filter
//! states ahead of the voice amplitude (the amplitude starts at zero with the note) and the short buffer of a `kamm` there.
//! A wiring whose state the wake cannot rebuild keeps the device awake (`nachholen_grund`: a rate that moves on its own, a clocked
//! sample-and-hold of a moving source, a glide behind an LFO chain, a phase lock between oscillators, a moving pitch that passes
//! through a step with memory). A `chaos` source that someone hears has no closed form: the host lets it walk on alone while the rest of
//! the graph is skipped (`Programm::rest_block`, bit for bit the path of the twin). One whose curve a sleep cannot follow that way
//! (`rest_chaos.rs`: it reaches a pitch, a glide or a clock) keeps the device awake (it reports an inner peak of 1); behind knobs
//! that are all at 0 it stands still and does not.
use crate::format::{Graph, Knoten};
use crate::uebersetzen::ARTEN;
use std::collections::{BTreeMap, BTreeSet};

/// One threshold for the input peak, the output peak and the inner peak. The input threshold sits before the graph's gain, which the
/// graph format does not bound: an input just under the threshold would have come out at threshold times gain, so at a gain of 40 dB
/// (a factor of 100) the stage drops up to -100 dBFS, and a graph with a higher gain drops a louder residue. 1e-7 is -140 dBFS.
pub const SCHWELLE: f32 = 1e-7;

/// Hold in samples: the longest audio-holding buffer plus one second, at least 2 s
pub fn halte_samples(grenze: u64, sr: f32) -> u64 {
    ((2.0 * sr as f64).ceil() as u64).max(grenze + (sr as f64).ceil() as u64)
}

/// Result of the check
#[derive(Debug, Clone, PartialEq)]
pub struct Urteil {
    /// the graph may sleep on silence
    pub tauglich: bool,
    /// the longest single audio-holding buffer in samples (the base of the hold), 0 when not eligible
    pub grenze: u64,
    /// sum of the maximum lengths of all audio-holding buffers in samples, for the report only (0 when not eligible)
    pub summe: u64,
    /// the node that owns the longest buffer: `kind (node id)`, empty when the graph has no audio memory or is not eligible
    pub laengster: String,
    /// why not (or the empty string): names the deciding block kind or node
    pub grund: String,
}

impl Urteil {
    fn nein(grund: String) -> Urteil { Urteil { tauglich: false, grenze: 0, summe: 0, laengster: String::new(), grund } }
}

/// How a block kind treats silence
enum Klasse {
    /// the host input: zero while the host is silent
    Eingang,
    /// a source of values or sound that does not depend on the audio input (knob, LFO, noise, oscillator, clock, ...):
    /// its outputs count as tainted
    Quelle,
    /// `mul`: tainted when both inputs are
    Und,
    /// `add`, `wahl`: tainted when any of the listed ports is
    Oder(&'static [&'static str]),
    /// a block whose outputs are zero while its audio ports are zero; the ports named here are the audio ports
    Audio(&'static [&'static str]),
    /// the output
    Ausgang,
}

const X: &[&str] = &["x"];
const XSYM: &[&str] = &["x", "symmetrie"];
const XLR: &[&str] = &["x", "l", "r"];
const XLRK: &[&str] = &["x", "l", "r", "kl", "kr"];
const E8: &[&str] = &["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8"];
const ADD4: &[&str] = &["a", "b", "c", "d"];

fn klasse(art: &str) -> Option<Klasse> {
    use Klasse::*;
    Some(match art {
        "eingang" => Eingang,
        "ausgang" => Ausgang,
        // values and sound that come from time or from the host's notes alone
        "note" | "konst" | "regler" | "lfo" | "drift" | "jitter" | "chaos" | "lfsr" | "mseg" | "adsr" | "funktion" | "notenwahl" | "sh"
        | "glatt" | "folger" | "transponiere" | "saege" | "puls" | "dreieck" | "sinus" | "rauschen" | "akzentkreis" | "schwarm" => Quelle,
        "mul" => Und,
        "add" => Oder(ADD4),
        "wahl" => Oder(E8),
        // blocks with an audio-holding buffer (bound in `speicher`) or only filter state (bound 0)
        "leitung" | "chorus" | "kamm" | "tonhoehe" => Audio(X),
        "delay" | "limiter" | "rueckwaerts" | "multitap" | "fdn" | "feder" | "phaser" | "eq" | "pan" => Audio(XLR),
        "gate" | "kennlinie" => Audio(XLRK),
        "svf" | "ladder" | "ms20" | "sem" | "diode" | "allpass" | "kreuz" | "krume" | "saett" | "formant" | "schieber" | "roehre" => Audio(X),
        // LOWLINE bodies: filter state only (`stromsvf`, `klemme`), a divider flip-flop and a low-pass on the audio input `x` (`subpumpe`; its
        // `pegel` is a level, not audio)
        "stromsvf" | "klemme" | "subpumpe" => Audio(X),
        // `falter` adds the DC term `symmetrie` to the folded signal (`u = x*g + symmetrie`, falter.rs): a fixed 0 is silent in, silent
        // out; a knob or a modulation there makes the output non-zero from time alone, so that port counts as an input of the taint
        "falter" => Audio(XSYM),
        "vocoder" => Audio(XLR),
        // `hall` in instrument mode only (`instrument_grund`); a graph with a `hall` is never eligible as an effect (`TABELLE`)
        "hall" => Audio(XLR),
        "komp" => Audio(XLRK),
        // RAWLINE sum points: stereo `x`, `l`, `r` and no key inputs (`komp` without `kl`, `kr`)
        "dreiband" | "dichte" => Audio(XLR),
        // beat mangler: everything it plays is what came in at `x`, `l`, `r`
        "mangler" => Audio(XLR),
        _ => return None,
    })
}

/// The outputs of `note` that are zero while no voice is held (instrument mode); `hz`, `vel` and `mod` keep their value after the
/// note-off and count as sources
pub const NOTE_STIMME: &[&str] = &["gate", "trig", "erste"];

const GATE_TRIG: &[&str] = &["gate", "trig"];
const TRIG: &[&str] = &["trig"];
const TRIG_X: &[&str] = &["trig", "x"];

/// Voice-gated generators of the instrument mode: the kind and the ports that start or hold it. Each is zero while those ports are
/// zero and it has released, and it comes to rest without a time-driven state that a sleep would have to advance:
/// * `adsr` (adsr.rs `prozess`): a low gate sends attack and decay to the release, the release multiplies by a factor below 1 and
///   snaps to exactly 0 (`Ruhe`) below 1e-6, above the sleep threshold, so a silent adsr is at rest.
/// * `mseg` (mseg.rs): only with a sustain stage or a loop and every stage from the release stage on at level 0 (`mseg_ruht`): a low
///   gate then runs from the current level to 0 and holds 0 (`Fertig`). Without sustain or loop its stages run on after the strike
///   whatever the gate, and a release stage above 0 can rise from silence: not admitted.
/// * `fm` (fm.rs `Huelle`): every operator envelope goes to its release on a low gate and snaps to exactly 0; the operator phases are
///   tone phases (and are reset by a trig with `sync`); the step reports the largest envelope of its live operators as inner peak,
///   so a modulator that still rings behind a silent carrier keeps the device awake.
/// * `phoenix` (phoenix.rs `prozess`): a voice that never had a note, or whose gate fell more than `ausklang` ms ago, returns 0 and
///   does no work; until then it keeps scanning its file, also through a silent stretch. The step reports every sample with a running
///   voice as inner peak (1), so a sleeping phoenix has no running voice.
/// * `trommeln` (trommeln.rs): a struck voice decays to `Art::Still` below 1e-4; the step reports every voice sample as inner peak (a
///   voice can ring behind a closed bus level), the bus smoothers take their targets at the wake (`Schritt::nach_schlaf`).
/// * `rchuelle` (rchuelle.rs): a low gate lets the one-pole fall and it snaps to exactly 0 below `RC_SCHNITT` (and `legato` with it), so a
///   silent envelope is at rest, like `adsr`. Only with `tau` below `RC_HALTEN` (`rchuelle_haelt`): the hold setting (drone) never decays.
///   A `tau` that comes in through an edge is not looked at, as for the wired times of `adsr`: it is a knob in range, and a hold that
///   still got through would keep the watched `aus` above the threshold, so the device stays awake instead of falling silent.
/// * `akzentkreis` (akzentkreis.rs): the accent circuit of a voice, ports `gate` and `trig` like `adsr`; its envelope falls to exactly 0 after the gate
///   (`meg`, `sweep` and `puls` snap to exactly 0 below 1e-6 and `meg` falls on whatever the gate does, so the circuit is at rest about
///   14 tau of the longest decay after the note).
/// * `funktion` (funktion.rs): the one-shot pitch or level envelope of a voice. A rising `trig` from the voice starts a rise, then the
///   output falls to its target 0 in finite time (the rate never drops below 0.24 of the linear one) and rests at exactly 0 (`y = ziel`).
///   Admitted only without anything that moves it on its own: no `zyklus` (fixed above 0.5 or wired), no `halt` (a hold at the top), and an
///   `x` only from the voice (a sustain: the gate times a knob), which is 0 with the voice silent; the output falls to it (a source in `x`
///   would be followed, a slew limiter); `funktion_grund`. All three outputs are watched, so the device sleeps only after the
///   fall has arrived, and the hold of at least 2 s after that leaves the state at its rest value. `steigen`, `fallen`, `form` and
///   `tempo` may be wired: they only set how long the fall takes. The class `Nein` of the table stays for the effect mode, where such
///   a block runs without a voice.
pub const STIMMGEBUNDEN: &[(&str, &[&str])] =
    &[("adsr", GATE_TRIG), ("mseg", GATE_TRIG), ("fm", GATE_TRIG), ("phoenix", GATE_TRIG), ("trommeln", TRIG), ("rchuelle", GATE_TRIG),
      ("funktion", TRIG_X), ("akzentkreis", GATE_TRIG)];

/// Tone sources: admitted in instrument mode when their taint dies in a product with the voice, their phases are moved on at the wake
/// (`Programm::schlaf_vorbei`). `rauschen` needs no catch-up (`Zufall`); the oscillators of `fm` are inside the voice-gated block.
/// `wavetable` has no audio memory: copy phases (integer accumulators, caught up bit exactly at a constant pitch), the position
/// smoother (settled after the hold), the peak follower of the phase modulation step (decays by the slept time), stack and warp latch
/// (read again at a trig). `schwarm` (schwarm.rs): saws with free phases and no gate, so the class of `saege`.
pub const TON: &[&str] = &["saege", "puls", "dreieck", "sinus", "wavetable", "schwarm"];

/// The graph is checked in instrument mode: it has a `note` node and no host input
pub fn instrument(g: &Graph) -> bool { g.knoten.iter().any(|k| k.art == "note") && !g.knoten.iter().any(|k| k.art == "eingang") }

/// Does the inner peak watch output `port` of an untainted node of kind `art`? Every output, except the outputs of `note` that are
/// sources (only reached in instrument mode, where the `note` node itself is not tainted)
pub fn wache_port(art: &str, port: &str) -> bool { art != "note" || NOTE_STIMME.contains(&port) }

/// `mseg` with a sustain stage or a loop whose stages from the release on are all at level 0: a low gate runs to 0 and stays there
fn mseg_ruht(werte: &BTreeMap<String, f32>) -> bool {
    let w = |n: &str| wert("mseg", werte, n);
    let stufen = w("stufen").clamp(1.0, 8.0) as usize;
    let freigabe = if w("von") > 0.0 { w("bis") } else { w("halt") };
    if freigabe <= 0.0 { return false; }
    (freigabe as usize..stufen).all(|i| w(&format!("p{}", i + 1)) == 0.0)
}

/// `rchuelle` whose fixed `tau` is the hold setting: its envelope never decays (a drone), so it is not at rest with the gate low
fn rchuelle_haelt(werte: &BTreeMap<String, f32>) -> bool {
    wert("rchuelle", werte, "tau") >= crate::rchuelle::RC_HALTEN
}

/// `funktion` with a fixed value that keeps it moving without a note: a cycle, a hold at the top or a followed `x` other than 0. The
/// port that does it.
fn funktion_werte_grund(werte: &BTreeMap<String, f32>) -> Option<&'static str> {
    let w = |n: &str| wert("funktion", werte, n);
    if w("zyklus") > 0.5 { Some("zyklus") } else if w("halt") > 0.5 { Some("halt") } else if w("x") != 0.0 { Some("x") } else { None }
}

/// `funktion` in instrument mode: why it is not admitted (None: it is). A fixed value as in `funktion_werte_grund`, any edge into
/// `zyklus` or `halt`, an edge into `x` from a node that can be non-zero with the voice silent (`nz`), or a modulation slot into one of
/// them: what arrives there is not known to be 0.
fn funktion_grund(g: &Graph, k: &Knoten, nz: &BTreeSet<String>) -> Option<String> {
    let id = k.id.as_str();
    let von_stimme = |von: &str| {
        let (n, p) = von.split_once('.').unwrap_or((von, ""));
        !nz.contains(n) && wache_port(art_von(g, n), p)
    };
    let hat_weg = |port: &str| {
        let ziel = format!("{id}.{port}");
        g.kanten.iter().any(|e| e.nach == ziel && !(port == "x" && von_stimme(&e.von))) || g.modulation.iter().any(|s| s.ziel == ziel)
    };
    let port = funktion_werte_grund(&k.werte).or_else(|| ["zyklus", "halt", "x"].into_iter().find(|p| hat_weg(p)))?;
    Some(format!(
        "block kind `funktion` (node {id}): its `{port}` keeps it running without a note (a cycle, a hold or a followed input), \
         so it is not at rest with the voice silent"
    ))
}

/// The ports of a node that start or hold it, when it is an admitted voice-gated generator in instrument mode
fn stimmgebunden(k: &Knoten, instrument: bool) -> Option<&'static [&'static str]> {
    if !instrument { return None; }
    let (_, ports) = STIMMGEBUNDEN.iter().find(|(a, _)| *a == k.art)?;
    if k.art == "mseg" && !mseg_ruht(&k.werte) { return None; }
    if k.art == "rchuelle" && rchuelle_haelt(&k.werte) { return None; }
    if k.art == "funktion" && funktion_werte_grund(&k.werte).is_some() { return None; }
    Some(ports)
}

/// The silence class of a node: in instrument mode an admitted voice-gated generator is an audio block of its gate and trigger
fn klasse_von(k: &Knoten, instrument: bool) -> Option<Klasse> {
    match stimmgebunden(k, instrument) {
        Some(ports) => Some(Klasse::Audio(ports)),
        None => klasse(&k.art),
    }
}

/// Wert eines festen Knotenwerts: given value, else the declared default, else 0
fn wert(art: &str, werte: &BTreeMap<String, f32>, name: &str) -> f32 {
    if let Some(v) = werte.get(name) { return *v; }
    ARTEN.iter().find(|d| d.art == art).and_then(|d| d.frei.iter().find(|(n, _)| *n == name).map(|(_, v)| *v)).unwrap_or(0.0)
}

/// Samples of a power-of-two ring that holds at least `n` samples (as the blocks allocate them)
fn pot(n: f64) -> u64 { (n.max(1.0) as u64).next_power_of_two() }

/// The audio-holding buffers of one node: (sum of all their lengths, the longest single one), in samples. All voices run in parallel
/// and hold the same stretch of time, so a block counts once. The lengths are those of the rings the blocks allocate (power of two
/// where the block rounds up); generous on purpose, a longer bound only means a longer hold.
fn speicher(art: &str, werte: &BTreeMap<String, f32>, sr: f64) -> (u64, u64) {
    let ms = sr / 1000.0;
    let w = |n: &str| wert(art, werte, n) as f64;
    // `n` buffers of the same length
    let gleich = |n: u64, laenge: u64| (n * laenge, laenge);
    match art {
        "leitung" => gleich(1, pot((w("max") * ms).ceil().max(1.0) + 8.0)),
        // two channels, power-of-two ring of max time + 8
        "delay" => gleich(2, pot(w("max") * ms + 8.0)),
        // the longest of the three modes (5.35 ms)
        "chorus" => gleich(1, pot(5.35 * ms + 8.0)),
        // look-ahead: four per-sample vectors of the look-ahead length
        "limiter" => gleich(4, crate::limiter::vorlauf(w("vorlauf") as f32, sr as f32) as u64 + 2),
        // comb line down to 20 Hz, per voice
        "kamm" => gleich(1, (sr / crate::kamm::MIN_HZ).ceil() as u64 + 4),
        // window up to the largest window (200 ms) plus search and compare span, power-of-two ring
        "tonhoehe" => gleich(1, pot(crate::tonhoehe::FENSTER_MAX as f64 * ms + 2.0 * ms + 5.0 * ms + 16.0)),
        // two channels, ring of twice the segment of the node's own max time (rueckwaerts.rs `neu`)
        "rueckwaerts" => {
            let max_ms = w("max").clamp(20.0, crate::rueckwaerts::MAX_MS_GRENZE as f64);
            let segment = (((max_ms * sr * 0.001) as u64) & !1).max(2);
            gleich(2, pot((2 * segment + 4) as f64))
        }
        // `hall` (instrument mode): the rings in series, the pre-delay of the tail (up to PRE_MAX plus half the early span, and the early
        // taps up to PRE_MAX + ER_MAX) and then the frame rings of the tail (in, out; up to the largest frame): the bound is the
        // longest ring plus two frames, the sum counts the four time-domain rings and the three frame rings of both sides
        "hall" => {
            let lang = ((hall_dsp::PRE_MAX + hall_dsp::ER_MAX) * sr).ceil() as u64 + 1;
            let rahmen = hall_dsp::RAHMEN[hall_dsp::RAHMEN.len() - 1] as u64;
            (4 * lang + 6 * rahmen, lang + 2 * rahmen)
        }
        // two channels, one ring of more than two bars at 60 BPM and two slice buffers
        "mangler" => crate::mangler::MEMORY,
        // two channels, ring of the largest allowed max time (10 s)
        "multitap" => gleich(2, pot(crate::multitap::MAX_MS as f64 * ms + 8.0)),
        // 8 lines at the node's own largest size factor, two pre-delays, two chains of four all-passes (counted into the longest)
        "fdn" => {
            let k = sr / 48_000.0;
            let mg = (w("max_groesse") as f32).clamp(0.25, crate::fdn::MAX_GROESSE) as f64;
            let mod_max = (crate::fdn::MOD_MS as f64 * ms).ceil();
            let mut summe = 0u64;
            let mut laengst = 0u64;
            let mut zaehle = |n: u64| { summe += n; laengst = laengst.max(n); };
            for b in crate::fdn::BASIS {
                zaehle(pot((((b as f64 * k).round().max(8.0) * mg).ceil() + mod_max + 2.0) + 4.0));
            }
            let vor = pot((crate::fdn::PRE_MAX as f64 * ms).ceil() + 4.0);
            zaehle(vor);
            zaehle(vor);
            for d in [142.0f64, 107.0, 379.0, 277.0] {
                let n = ((d * k).round().max(1.0) as u64 + 1).next_power_of_two();
                zaehle(n);
                zaehle(n);
            }
            (summe, laengst)
        }
        // three springs per side, each a line of the longest transit (65 ms) at the longest spring ratio and the right-channel
        // ratio plus a chain of 48 all-passes of 2 samples (counted into the longest: far shorter than the line)
        "feder" => {
            let linie = pot((65.0 * ms * 1.39 * 1.061).ceil() + 8.0 + 4.0);
            let kette = 3u64;
            let je = linie + 48 * kette;
            (6 * je, linie.max(kette))
        }
        _ => (0, 0),
    }
}


/// What a block kind keeps as audio
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Speicher {
    /// no audio memory: the output shows everything that rings (filters, shapers, sources, arithmetic)
    Kein,
    /// audio memory; the block reports the peak of what it writes (`Gedaechtnis`)
    Schreibt,
    /// audio memory the block does not report yet: a graph with this kind is not eligible
    Unbekannt,
}

/// How a block kind's time-driven state is caught up after a sleep (`Programm::schlaf_vorbei`)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Zeit {
    /// nothing runs on time alone
    Keine,
    /// a free phase or decay that moves on by the slept samples in O(1) (LFO, clock, chorus and fdn phases, pitch heads, hold clocks)
    Weiter,
    /// random: any value is as good as another
    Zufall,
    /// a smoother or glide that takes its target at the wake
    Springt,
    /// time-driven state that cannot be advanced in O(1): a graph with this kind is not eligible
    Nein,
}

use Speicher::{Kein, Schreibt, Unbekannt};
use Zeit::{Keine, Nein, Springt, Weiter, Zufall};

/// Is every audio-holding buffer of the kind overwritten continuously, sample by sample, through a measured write? The hold argument
/// (a hold longer than the longest buffer leaves only silent samples in it) needs `Ja` for every `Schreibt` kind. A kind that can
/// keep content longer than its buffer without writing (a frozen or waiting buffer that is not rewritten and not reported) must
/// either report the peak of the content it holds or be `Unbekannt`; `Nein` here makes the graph not eligible.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ueber {
    /// the kind has no audio memory: nothing to overwrite
    Entfaellt,
    /// every buffer is written in every sample and the written value is noted (`Spitze::merke`): the code line is in the table
    Ja,
    /// the kind can hold content without writing it: not eligible
    Nein,
}

use Ueber::{Entfaellt, Ja};

/// The one table: every `ARTEN` kind with its audio memory class, its time class and whether its buffers are overwritten
/// continuously (a test fails for a missing kind, and for a `Schreibt` kind without `Ja`). The code lines are those of the write
/// and its measurement in the block's `prozess`.
pub const TABELLE: &[(&str, Speicher, Zeit, Ueber)] = &[
    ("note", Kein, Keine, Entfaellt), ("konst", Kein, Keine, Entfaellt), ("regler", Kein, Keine, Entfaellt), ("mul", Kein, Keine, Entfaellt),
    ("add", Kein, Keine, Entfaellt), ("eingang", Kein, Keine, Entfaellt), ("ausgang", Kein, Keine, Entfaellt),
    ("transponiere", Kein, Keine, Entfaellt), ("notenwahl", Kein, Keine, Entfaellt),
    ("wahl", Kein, Springt, Entfaellt),
    // sources that run on time: caught up by phase or decay
    ("lfo", Kein, Weiter, Entfaellt), ("sh", Kein, Weiter, Entfaellt), ("folger", Kein, Weiter, Entfaellt), ("krume", Kein, Weiter, Entfaellt),
    ("glatt", Kein, Springt, Entfaellt),
    ("rauschen", Kein, Zufall, Entfaellt), ("drift", Kein, Zufall, Entfaellt), ("jitter", Kein, Zufall, Entfaellt), ("lfsr", Kein, Zufall, Entfaellt),
    // filters, shapers, equalisers, panners: only filter state, the node output shows its ring
    ("svf", Kein, Keine, Entfaellt), ("ladder", Kein, Keine, Entfaellt), ("ms20", Kein, Keine, Entfaellt), ("sem", Kein, Keine, Entfaellt),
    ("diode", Kein, Keine, Entfaellt), ("allpass", Kein, Keine, Entfaellt), ("kreuz", Kein, Keine, Entfaellt), ("saett", Kein, Keine, Entfaellt),
    ("formant", Kein, Keine, Entfaellt), ("falter", Kein, Keine, Entfaellt), ("roehre", Kein, Keine, Entfaellt), ("vocoder", Kein, Keine, Entfaellt),
    ("eq", Kein, Keine, Entfaellt), ("pan", Kein, Keine, Entfaellt),
    // dynamics: the detector state settles to rest, the wake advances it by the slept time with its own decay law
    ("gate", Kein, Springt, Entfaellt), ("komp", Kein, Springt, Entfaellt), ("kennlinie", Kein, Springt, Entfaellt),
    // blocks with audio memory that report their write peak. Ja: the write is in every sample and unconditional, with the measure:
    // leitung.rs:68 (`Leitung::prozess`, also the lines of kamm, fdn and feder), echo.rs:94 (delay), multitap.rs:203,
    // rueckwaerts.rs:130 (both channels in the sample loop), chorus.rs:103 and :141 (also at mix 0), tonhoehe.rs:150, limiter.rs:50.
    // fdn: the lines are written through `Leitung::prozess` in every sample (fdn.rs:245), also in freeze (the loop recirculates through
    // those measured writes); feder: feder.rs:211 in every sample
    ("leitung", Schreibt, Springt, Ja), ("delay", Schreibt, Springt, Ja), ("multitap", Schreibt, Springt, Ja), ("kamm", Schreibt, Springt, Ja),
    ("rueckwaerts", Schreibt, Weiter, Ja), ("chorus", Schreibt, Weiter, Ja), ("tonhoehe", Schreibt, Weiter, Ja), ("fdn", Schreibt, Weiter, Ja),
    ("feder", Schreibt, Springt, Ja), ("limiter", Schreibt, Springt, Ja),
    // free phases or envelopes that are not caught up (yet): not eligible
    ("saege", Kein, Nein, Entfaellt), ("puls", Kein, Nein, Entfaellt), ("dreieck", Kein, Nein, Entfaellt), ("sinus", Kein, Nein, Entfaellt),
    ("phaser", Kein, Nein, Entfaellt), ("schieber", Kein, Nein, Entfaellt), ("adsr", Kein, Nein, Entfaellt), ("mseg", Kein, Nein, Entfaellt),
    ("chaos", Kein, Nein, Entfaellt), ("funktion", Kein, Nein, Entfaellt),
    // audio memory not reported, or a generator that is no effect: unknown
    ("hall", Unbekannt, Nein, Entfaellt), ("faltung", Unbekannt, Nein, Entfaellt), ("labor", Unbekannt, Nein, Entfaellt),
    ("remix", Unbekannt, Nein, Entfaellt), ("granular", Unbekannt, Nein, Entfaellt), ("saite", Unbekannt, Nein, Entfaellt),
    ("resonator", Unbekannt, Nein, Entfaellt), ("sampler", Unbekannt, Nein, Entfaellt), ("wavetable", Unbekannt, Nein, Entfaellt),
    ("phoenix", Unbekannt, Nein, Entfaellt), ("fm", Unbekannt, Nein, Entfaellt), ("metall", Unbekannt, Nein, Entfaellt),
    ("paula", Unbekannt, Nein, Entfaellt), ("trommeln", Unbekannt, Nein, Entfaellt), ("takt", Unbekannt, Nein, Entfaellt),
    ("matrix", Unbekannt, Nein, Entfaellt), ("lpg", Unbekannt, Nein, Entfaellt),
    // LOWLINE blocks: `stromsvf` like `svf`, `klemme` like `saett` (filter state only); `subpumpe` as a filter-class block (a divider flip-flop
    // and a low-pass, no audio memory); `rchuelle` like `adsr` (an envelope that is not caught up; admitted in instrument mode through
    // `STIMMGEBUNDEN`). The rules of the other bodies follow in their tasks.
    ("stromsvf", Kein, Keine, Entfaellt), ("klemme", Kein, Keine, Entfaellt), ("subpumpe", Kein, Keine, Entfaellt),
    ("rchuelle", Kein, Nein, Entfaellt),
    // RAWLINE blocks: `akzentkreis` like `adsr` (voice-gated envelope, `STIMMGEBUNDEN`), `schwarm` like `saege` (free saw phases, no gate: a tone
    // source in `TON`), `dreiband` and `dichte` like `komp` (sum points; the rules of their bodies follow in their tasks)
    ("akzentkreis", Kein, Nein, Entfaellt), ("schwarm", Kein, Nein, Entfaellt),
    ("dreiband", Kein, Springt, Entfaellt), ("dichte", Kein, Springt, Entfaellt),
    // the beat mangler writes its ring in every sample (mangler.rs `process`, measured); a slice buffer is only read by a repeat that
    // has just filled it, so nothing silent for the hold time can come back out of it
    ("mangler", Schreibt, Springt, Ja),
    // a build waits for its bar line and sounds on a silent input too (the tail in the gap): a graph with it never sleeps
    ("buildup", Unbekannt, Nein, Entfaellt),
];

/// (audio memory, time) of a block kind, `None` for a kind the table does not know
pub fn tabelle(art: &str) -> Option<(Speicher, Zeit)> {
    TABELLE.iter().find(|(a, _, _, _)| *a == art).map(|(_, s, z, _)| (*s, *z))
}

/// Whether the kind's buffers are overwritten continuously (`None`: unknown kind)
pub fn ueberschrieben(art: &str) -> Option<Ueber> {
    TABELLE.iter().find(|(a, _, _, _)| *a == art).map(|(_, _, _, u)| *u)
}

/// Why a kind makes a graph not eligible (None: the kind is fine)
fn art_grund(art: &str, id: &str) -> Option<String> {
    match tabelle(art) {
        None => Some(format!("block kind `{art}` (node {id}): not in the sleep table")),
        Some((Unbekannt, _)) => Some(format!("block kind `{art}` (node {id}): audio memory unknown")),
        Some((_, Nein)) => Some(format!("block kind `{art}` (node {id}): its time-driven state cannot be caught up after a sleep")),
        Some((Schreibt, _)) if ueberschrieben(art) != Some(Ja) => Some(format!("block kind `{art}` (node {id}): can keep audio longer than its buffer without writing it")),
        Some(_) if klasse(art).is_none() => Some(format!("block kind `{art}` (node {id}): no silence class")),
        Some(_) => None,
    }
}

/// The node ids whose outputs can be non-zero while the host input is silent, grown to a fixpoint (a delayed edge may close a loop).
/// The nodes NOT in the set carry host audio: the inner peak watches their outputs, and their audio memory counts. In instrument mode
/// (`instrument`) the voice takes the place of the host input; the `note` node is then not in the set, only its outputs that are not
/// in `NOTE_STIMME` are sources (`wache_port`).
pub(crate) fn getaintet(g: &Graph) -> BTreeSet<String> {
    getaintet_mit(g, instrument(g))
}

fn getaintet_mit(g: &Graph, instrument: bool) -> BTreeSet<String> {
    let art_von: BTreeMap<&str, (&str, &BTreeMap<String, f32>)> = g.knoten.iter().map(|k| (k.id.as_str(), (k.art.as_str(), &k.werte))).collect();
    // instrument mode: a port that a modulation slot drives counts as fed by a source (the matrix adds to it, a unipolar or inverted
    // slot even from a silent source)
    let moduliert: BTreeSet<&str> = if instrument { g.modulation.iter().map(|s| s.ziel.as_str()).collect() } else { BTreeSet::new() };
    let mut nz: BTreeSet<&str> = BTreeSet::new();
    for k in &g.knoten {
        // a constant of 0 is silent; every other source counts as tainted; a kind without a class counts as tainted (nobody watches it)
        let quelle = match klasse_von(k, instrument) {
            Some(Klasse::Quelle) if instrument && k.art == "note" => false,
            Some(Klasse::Quelle) => k.art != "konst" || wert("konst", &k.werte, "wert") != 0.0,
            Some(_) => false,
            None => true,
        };
        if quelle { nz.insert(k.id.as_str()); }
    }
    // does the output `von` (`node.port`) carry tainted data
    let von_nz = |nz: &BTreeSet<&str>, von: &str| -> bool {
        let (n, p) = von.split_once('.').unwrap_or((von, ""));
        nz.contains(n) || (instrument && art_von.get(n).is_some_and(|(art, _)| !wache_port(art, p)))
    };
    // does `port` of `id` see tainted data (an edge from a tainted node, or a fixed non-zero value without an edge)
    let port_nz = |nz: &BTreeSet<&str>, id: &str, port: &str| -> bool {
        let ziel = format!("{id}.{port}");
        if moduliert.contains(ziel.as_str()) { return true; }
        let mut kante = false;
        for e in &g.kanten {
            if e.nach == ziel {
                kante = true;
                if von_nz(nz, &e.von) { return true; }
            }
        }
        if kante { return false; }
        let Some((art, werte)) = art_von.get(id) else { return false };
        let w = wert(art, werte, port);
        w != 0.0 && !w.is_nan()
    };
    loop {
        let mut geaendert = false;
        for k in &g.knoten {
            if nz.contains(k.id.as_str()) { continue; }
            let neu = match klasse_von(k, instrument) {
                Some(Klasse::Und) => port_nz(&nz, &k.id, "a") && port_nz(&nz, &k.id, "b"),
                Some(Klasse::Oder(ports)) | Some(Klasse::Audio(ports)) => ports.iter().any(|p| port_nz(&nz, &k.id, p)),
                _ => false,
            };
            if neu { nz.insert(k.id.as_str()); geaendert = true; }
        }
        if !geaendert { break; }
    }
    nz.into_iter().map(str::to_string).collect()
}

/// The ids of every node that reaches `port` of node `id` (every port of it with `None`) over edges and modulation slots; the node
/// itself only through a loop
fn davor<'a>(g: &'a Graph, id: &str, port: Option<&str>) -> BTreeSet<&'a str> {
    let knoten = |s: &'a str| s.split_once('.').map_or(s, |(n, _)| n);
    let wege = || g.kanten.iter().map(|e| (e.von.as_str(), e.nach.as_str()))
        .chain(g.modulation.iter().flat_map(|s| std::iter::once(s.quelle.as_str()).chain(s.via.as_deref()).map(move |q| (q, s.ziel.as_str()))));
    let trifft = |n: &str| n.split_once('.').is_some_and(|(k, p)| k == id && port.is_none_or(|x| x == p));
    let mut offen: Vec<&'a str> = wege().filter(|(_, n)| trifft(n)).map(|(v, _)| knoten(v)).collect();
    let mut gesehen: BTreeSet<&'a str> = offen.iter().copied().collect();
    while let Some(x) = offen.pop() {
        for (v, n) in wege() {
            if knoten(n) == x && gesehen.insert(knoten(v)) {
                offen.push(knoten(v));
            }
        }
    }
    gesehen
}

pub(crate) fn art_von<'a>(g: &'a Graph, id: &str) -> &'a str { g.knoten.iter().find(|k| k.id == id).map_or("", |k| k.art.as_str()) }

/// The kinds of the nodes `davor` finds
pub(crate) fn oberhalb<'a>(g: &'a Graph, id: &str, port: &str) -> BTreeSet<&'a str> {
    davor(g, id, Some(port)).into_iter().map(|n| art_von(g, n)).collect()
}

/// Instrument mode: a wiring whose time-driven state the wake cannot move on (None: it can). The source kind of an edge into `port`
/// of `id` decides for the glide: straight from an `lfo` its state is rebuilt from the LFO's phase.
fn nachholen_grund(g: &Graph, k: &Knoten) -> Option<String> {
    let (art, id) = (k.art.as_str(), k.id.as_str());
    let tonquelle = |a: &BTreeSet<&str>| a.iter().any(|a| TON.contains(a));
    let beweglich = |a: &BTreeSet<&str>| a.contains("lfo") || tonquelle(a);
    let hat_kante = |port: &str| g.kanten.iter().any(|e| e.nach == format!("{id}.{port}"));
    if matches!(art, "lfo" | "sh") && beweglich(&oberhalb(g, id, "rate")) {
        return Some(format!("block kind `{art}` (node {id}): its rate moves on its own, so its phase cannot be moved on at the wake"));
    }
    if art == "sh" && !hat_kante("trig") && beweglich(&oberhalb(g, id, "x")) {
        return Some(format!("block kind `sh` (node {id}): on its own clock it holds a value of a moving source, which a sleep would leave stale"));
    }
    if art == "glatt" && oberhalb(g, id, "x").contains("lfo") {
        let direkt = g.kanten.iter().any(|e| e.nach == format!("{id}.x")
            && e.von.split_once('.').is_some_and(|(n, _)| g.knoten.iter().any(|m| m.id == n && m.art == "lfo")));
        if !direkt {
            return Some(format!("block kind `glatt` (node {id}): it smooths a chain behind an LFO, whose state cannot be rebuilt at the wake"));
        }
    }
    // a tone source no note restarts runs on through the sleep: its phase is moved on at the pitch of the slept stretch
    if TON.contains(&art) && !["sync", "trig"].iter().any(|p| oberhalb(g, id, p).contains("note")) {
        // the ports that set how fast the phase runs
        for port in ["hz", "fm", "verstimmung"] {
            // frequency modulation by another oscillator locks the two phases: only a restart at the note rebuilds that lock
            if tonquelle(&oberhalb(g, id, port)) {
                return Some(format!("block kind `{art}` (node {id}): another oscillator modulates its frequency and no note restarts it, a sleep would break the phase lock"));
            }
            // its pitch is rebuilt from the means of its movers (`nachholen.rs`, `rechne_neu`), through the steps that pass a mean on
            if let Some((a, u)) = davor(g, id, Some(port)).into_iter().map(|u| (art_von(g, u), u)).find(|&(a, u)| {
                !MITTEL_LAEUFT_DURCH.contains(&a) && !ruht_fest(g, u) && davor(g, u, None).into_iter().any(|m| matches!(art_von(g, m), "lfo" | "drift"))
            }) {
                return Some(format!("block kind `{art}` (node {id}): a moving source reaches its pitch through `{a}` (node {u}), so the phase it would have cannot be rebuilt at the wake"));
            }
        }
    }
    None
}

/// Kinds a mover's mean passes through at the wake: the movers, the steps `rechne_neu` computes again (a glide passes a mean on
/// unchanged) and the sources without a memory
const MITTEL_LAEUFT_DURCH: &[&str] = &["lfo", "drift", "mul", "add", "transponiere", "wahl", "glatt", "regler", "konst", "note"];

/// A node whose output stands still while no voice is held, whatever moves its inputs: a voice-gated generator at rest (0), a
/// sample-and-hold that only takes a value at a trigger
fn ruht_fest(g: &Graph, id: &str) -> bool {
    let art = art_von(g, id);
    STIMMGEBUNDEN.iter().any(|(a, _)| *a == art) || (art == "sh" && g.kanten.iter().any(|e| e.nach == format!("{id}.trig")))
}

/// Instrument mode: why a node makes the graph not eligible, judged with the taint (None: the node is fine here; a tone source is
/// judged by `ton_reicht` after the output check)
fn instrument_grund(g: &Graph, k: &Knoten, nz: &BTreeSet<String>) -> Option<String> {
    let (art, id) = (k.art.as_str(), k.id.as_str());
    if STIMMGEBUNDEN.iter().any(|(a, _)| *a == art) {
        if art == "funktion" {
            if let Some(grund) = funktion_grund(g, k, nz) { return Some(grund); }
        }
        if stimmgebunden(k, true).is_none() {
            if art == "rchuelle" {
                return Some(format!("block kind `rchuelle` (node {id}): its tau is the hold setting, the envelope never decays with the gate low"));
            }
            return Some(format!("block kind `mseg` (node {id}): without a sustain stage or loop, or with a release stage above 0, its stages run on with the gate low and are not caught up after a sleep"));
        }
        if nz.contains(id) {
            return Some(format!("block kind `{art}` (node {id}): its gate or trigger does not come from the voice alone, so it sounds or runs on its own"));
        }
        return None;
    }
    if let Some(grund) = nachholen_grund(g, k) { return Some(grund); }
    // a heard chaos source walks on alone (`Programm::rest_block`) or reports itself as sound (programm.rs, `rest_chaos.rs`)
    if art == "chaos" { return None; }
    // the phaser's LFO phase and the frequency shifter's oscillator are moved on like the chorus phase
    if art == "phaser" || art == "schieber" { return None; }
    // `hall` (hall_dsp): audio memory that reports its write peak (`Hall::spitze_nehmen`: the input of the early taps and the tail's
    // pre-delay, the input ring of every tail and every frame the tail adds into its output ring, so a tail that rings on shows in
    // the inner peak by itself), written every sample; a freeze or a slow decay keeps the writes non-zero and the device awake. Time:
    // the smoothers jump, the frame grids move on by the slept samples (`Hall::nach_schlaf`); the random phases of the tail do not
    // (class `Zufall`: the next sound has the same kind of tail, not the same noise). Instrument mode only.
    if art == "hall" { return None; }
    if TON.contains(&art) { return None; }
    art_grund(art, id)
}

/// Instrument mode: the tainted region that tone source `start` feeds may only end in a product with an untainted factor (or at the
/// output, which the output check refuses on its own). An edge from the region into any other port of an untainted node, or a
/// modulation slot fed from the region, hears its phase at any time: the source keeps the table's time class `Nein`.
fn ton_reicht(g: &Graph, nz: &BTreeSet<String>, start: &str) -> Option<String> {
    let art_von: BTreeMap<&str, &Knoten> = g.knoten.iter().map(|k| (k.id.as_str(), k)).collect();
    let knoten = |s: &str| -> String { s.split_once('.').map_or(s, |(n, _)| n).to_string() };
    let mut offen = vec![start.to_string()];
    let mut gesehen: BTreeSet<String> = BTreeSet::from([start.to_string()]);
    let art = art_von.get(start).map_or("", |k| k.art.as_str());
    while let Some(id) = offen.pop() {
        for e in g.kanten.iter().filter(|e| knoten(&e.von) == id) {
            let n = knoten(&e.nach);
            if nz.contains(&n) {
                if gesehen.insert(n.clone()) { offen.push(n); }
                continue;
            }
            match art_von.get(n.as_str()).and_then(|k| klasse_von(k, true)) {
                Some(Klasse::Und) | Some(Klasse::Ausgang) => {}
                _ => return Some(format!("block kind `{art}` (node {start}): its phase is heard at the port `{}` outside the voice product, a sleep would not advance it", e.nach)),
            }
        }
        for s in &g.modulation {
            if knoten(&s.quelle) == id || s.via.as_deref().is_some_and(|v| knoten(v) == id) {
                return Some(format!("block kind `{art}` (node {start}): its phase drives the modulation target `{}`, a sleep would not advance it", s.ziel));
            }
        }
    }
    None
}

/// **Exact sleep** (`exact`): kinds without state. Only these may also sit where a knob or a constant feeds them.
pub const EXACT_STATELESS: &[&str] = &["eingang", "ausgang", "konst", "regler", "mul", "add", "wahl", "transponiere", "notenwahl", "pan"];

/// Filters and shapers without any clock, random stream, detector envelope or audio buffer: their state does not move once their
/// outputs are exactly zero with a silent input. Admitted only on the audio path (fed by a knob they could settle on a value that is
/// not zero, where nobody sees whether they stopped).
pub const EXACT_FILTERS: &[&str] =
    &["svf", "ladder", "ms20", "sem", "diode", "allpass", "kreuz", "saett", "formant", "falter", "eq", "stromsvf", "klemme", "subpumpe"];

/// Admitted in addition in an instrument graph: the voice and the drum kit (its voices stop, its noise streams move only while a voice
/// sounds). Envelopes and every tone source stay out: an oscillator that runs on between the notes has a phase a skipped block loses.
pub const EXACT_INSTRUMENT: &[&str] = &["note", "trommeln"];

/// Why the graph may not be skipped bit-exactly while it is at rest (None: it may). Needs the eligibility of the threshold sleep,
/// admitted kinds only and no modulation slot. Unlike the threshold sleep above (which leaves residues below -140 dBFS, parks free
/// phases and lets smoothers jump), a skip of such a graph changes no bit of what comes later, so the host has to see input, output and
/// inner peak at exactly zero with the knobs at rest.
pub fn exact_reason(json: &str, sr: f32) -> Option<String> {
    let g = match Graph::lies(json).and_then(|g| crate::makro::aufloesen(g).map_err(|e| e.to_string())) {
        Ok(g) => g,
        Err(e) => return Some(format!("graph unreadable: {e}")),
    };
    let verdict = pruefe_graph(&g, sr);
    if !verdict.tauglich { return Some(verdict.grund); }
    if !g.modulation.is_empty() { return Some("modulation slots".to_string()); }
    let voice = instrument(&g);
    let fed_by_knobs = getaintet(&g);
    g.knoten.iter().find_map(|k| {
        let art = k.art.as_str();
        if EXACT_STATELESS.contains(&art) || (voice && EXACT_INSTRUMENT.contains(&art)) { return None; }
        if !EXACT_FILTERS.contains(&art) { return Some(format!("block kind `{art}` (node {}): keeps running or keeps audio at rest", k.id)); }
        fed_by_knobs.contains(&k.id).then(|| format!("block kind `{art}` (node {}): filters a value that is not the audio", k.id))
    })
}

/// `exact_reason` as a yes or no
pub fn exact(json: &str, sr: f32) -> bool { exact_reason(json, sr).is_none() }

/// The voice rest of a graph handle: for an instrument graph that is eligible, its longest audio-holding buffer (the base of the hold);
/// None for an effect graph and for an instrument that must be computed in every block
pub fn stimmruhe(json: &str, sr: f32) -> Option<u64> {
    let g = Graph::lies(json).ok().and_then(|g| crate::makro::aufloesen(g).ok())?;
    let urteil = instrument(&g).then(|| pruefe_graph(&g, sr))?;
    urteil.tauglich.then_some(urteil.grenze)
}

/// Checks the graph and sums its buffer bound at `sr`. A graph with a `note` node and no host input is checked in instrument mode
/// (module doc): the verdict then says whether the device may sleep while no voice is held.
pub fn pruefe(json: &str, sr: f32) -> Urteil {
    match Graph::lies(json).and_then(|g| crate::makro::aufloesen(g).map_err(|e| e.to_string())) {
        Ok(g) => pruefe_graph(&g, sr),
        Err(e) => Urteil::nein(format!("graph unreadable: {e}")),
    }
}

/// `pruefe` on a graph that is already read and has its macros resolved (the translator asks it once per load)
pub fn pruefe_graph(g: &Graph, sr: f32) -> Urteil {
    if !(sr.is_finite() && sr > 0.0) {
        return Urteil::nein("bad sample rate".to_string());
    }
    let instrument = instrument(g);
    let mut art_von: BTreeMap<&str, &Knoten> = BTreeMap::new();
    let (mut summe, mut grenze) = (0u64, 0u64);
    let mut laengster = String::new();
    // instrument mode: the kinds are judged with the taint (a voice-gated generator is fine when the voice alone drives it)
    let nz_instrument = if instrument { getaintet_mit(g, true) } else { BTreeSet::new() };
    for k in &g.knoten {
        let grund = if instrument { instrument_grund(g, k, &nz_instrument) } else { art_grund(&k.art, &k.id) };
        if let Some(grund) = grund { return Urteil::nein(grund); }
        let (s, l) = speicher(&k.art, &k.werte, sr as f64);
        summe += s;
        if l > grenze { grenze = l; laengster = format!("{} ({})", k.art, k.id); }
        art_von.insert(k.id.as_str(), k);
    }
    let nz = if instrument { nz_instrument } else { getaintet(g) };
    let port_nz = |id: &str, port: &str| -> bool {
        let ziel = format!("{id}.{port}");
        let mut kante = false;
        for e in &g.kanten {
            if e.nach == ziel {
                kante = true;
                let (von, p) = e.von.split_once('.').unwrap_or((e.von.as_str(), ""));
                if nz.contains(von) { return true; }
                if instrument && art_von.get(von).is_some_and(|k| !wache_port(&k.art, p)) { return true; }
            }
        }
        if kante { return false; }
        let Some(k) = g.knoten.iter().find(|k| k.id == id) else { return false };
        let w = wert(&k.art, &k.werte, port);
        w != 0.0 && !w.is_nan()
    };
    // only the output is audible: tainted data that ends on parameter ports (a quantized pitch) is harmless
    for k in &g.knoten {
        if matches!(klasse(&k.art), Some(Klasse::Ausgang)) {
            if let Some(p) = ["x", "l", "r"].iter().find(|p| port_nz(&k.id, p)) {
                return Urteil::nein(format!("a source that runs on its own reaches the output `{}.{p}`", k.id));
            }
        }
    }
    // a stage with audio memory that stores time-driven data (an LFO into a delay line) keeps a copy that a sleep does not advance.
    // Not so the comb filter of an instrument: its buffer of a few milliseconds is filter state ahead of the voice amplitude
    for k in &g.knoten {
        if instrument && k.art == "kamm" { continue; }
        if (matches!(tabelle(&k.art), Some((Schreibt, _))) || (instrument && k.art == "hall")) && nz.contains(k.id.as_str()) {
            return Urteil::nein(format!("block kind `{}` (node {}): stores time-driven data that a sleep would not advance", k.art, k.id));
        }
    }
    // a modulation slot must not drive an audio port
    for s in &g.modulation {
        let Some((id, port)) = s.ziel.split_once('.') else {
            return Urteil::nein(format!("modulation target `{}` unreadable", s.ziel));
        };
        let Some(k) = art_von.get(id) else {
            return Urteil::nein(format!("modulation target `{}` names no node", s.ziel));
        };
        if let Some(Klasse::Audio(ports)) = klasse_von(k, instrument) {
            if ports.contains(&port) {
                return Urteil::nein(format!("modulation target `{}` is an audio port ({})", s.ziel, k.art));
            }
        }
    }
    // instrument mode: a tone source may only be heard through the voice product
    if instrument {
        for k in g.knoten.iter().filter(|k| TON.contains(&k.art.as_str())) {
            if let Some(grund) = ton_reicht(g, &nz, &k.id) { return Urteil::nein(grund); }
        }
    }
    Urteil { tauglich: true, grenze: grenze.max(1), summe: summe.max(1), laengster, grund: String::new() }
}
