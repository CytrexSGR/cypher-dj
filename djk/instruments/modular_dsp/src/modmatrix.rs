//! Modulation matrix (format `baukasten/3`, top-level `modulation` array). Not a block: a section next to `knoten` and `kanten`
//! that can address every modulatable input of the whole graph.
//!
//! Model: `value = clamp(base + offsets)`. The base is whatever the input reads without the matrix (an edge, a knob, the node's
//! fixed value), the offsets are the sum of all active slots that point at the input. Modulation never replaces the base.
//!
//! Translation (`baue`): every target that has at least one active slot gets one `Schritt::Mod` placed right before the step of
//! its block, and the block's input is redirected to the slot that step writes. A graph without active slots gets no step, so
//! it is the same program as before (byte-identical render). Sources that come later in the fixed order than the target's block
//! are read from the sample before (like an edge with `verzoegerung`).
//!
//! Run time (`ModZiel::prozess`), no allocation:
//!  * `rate: block` (default): every `BLOCK` = 32 samples the slots are evaluated from the sources as they stand then, the result
//!    is the new goal, and the value ramps linearly towards it over the next 32 samples. Only targets with a slot ramp.
//!    Multiplicative units (semitones, octaves, dB) ramp the factor, so the cost per sample is one multiply-add, no `exp2`.
//!  * `rate: audio`: evaluated and applied in every sample, no ramp (pitch, phase and FM targets only).
//!  * The effective depth (`tiefe` scaled by `via`) goes through a one-pole smoother of `glatt` ms, so a macro jump does not click.
//!  * The result is clamped into the target's range; a source that is not finite counts as 0, a result that is not finite falls
//!    back to the base.
//!  * `ebene: stimme`: one offset per voice. `ebene: szene`: the sources are read once (voice 0) and the same offset applies to all
//!    voices; only scene sources (`regler:kN`, `regler` and `konst` blocks, a beat-synced `lfo`, `takt:<beats>`) are allowed there, and
//!    targets on sum-point blocks (reverb, delay, chorus, ... `mix`) only accept scene slots because they have no voices.
//!  * `takt:<beats>[:sinus|dreieck|saege|quadrat]` is a bar-locked LFO without a block: its phase is `(host beat / beats) mod 1`, the
//!    same formula and waveforms as an `lfo` block with `takt` (`programm.rs`, `Schritt::Lfo`), -1..1, the same for all voices. The
//!    beat is the one `Programm` hands to every block step, so the value does not depend on the host's block length.
use crate::format::{Knoten, ModSlot};
use crate::programm::{Quelle, SpurN, REGLER};
use crate::uebersetzen::{ArtDef, Fehler};
use std::collections::{BTreeMap, BTreeSet};

/// Samples per control block of a block-rate slot.
pub const BLOCK: usize = 32;
/// Most slots a graph may carry.
pub const MAX_SLOTS: usize = 64;
/// Waveforms of the `takt:<beats>:<form>` source; the index is the `lfo` form number (0 sine, 1 triangle, 2 saw, 3 square).
pub const TAKT_FORMEN: [&str; 4] = ["sinus", "dreieck", "saege", "quadrat"];
/// Longest period of a `takt` source in beats (the same limit as the `takt` of an `lfo` block).
pub const TAKT_MAX: f32 = 256.0;

/// How a depth of 1 acts on a target.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Einheit {
    /// `bereich` semitones, multiplies the base by 2^(x/12) (frequencies)
    Halbton,
    /// `bereich` octaves, multiplies the base by 2^x (times and rates)
    Oktave,
    /// `bereich` dB, multiplies the base by 10^(x/20) (levels)
    Db,
    /// `bereich` in the unit of the target, added to the base
    Linear,
}

/// A modulatable input of a block kind: its range, unit and clamp. One row per (art, port); `ZIELE` is the table.
#[derive(Clone, Copy, Debug)]
pub struct ZielDef {
    pub art: &'static str,
    pub port: &'static str,
    pub einheit: Einheit,
    /// size of the range that depth 1 covers, in `einheit`
    pub bereich: f32,
    /// the value is clamped into lo..=hi after the offsets
    pub lo: f32,
    pub hi: f32,
    /// `rate: audio` is allowed (pitch, phase, FM)
    pub audio: bool,
    /// the block is a sum point (no voices): only `ebene: szene` slots may point here
    pub szene: bool,
}

const fn z(art: &'static str, port: &'static str, einheit: Einheit, bereich: f32, lo: f32, hi: f32, audio: bool, szene: bool) -> ZielDef {
    ZielDef { art, port, einheit, bereich, lo, hi, audio, szene }
}
use Einheit::{Db, Halbton, Linear, Oktave};

/// The v1 target list. Names are the real ports of `ARTEN`. Not in v1: pan (no block has a pan input yet), scene tempo, master
/// level, filter model, slot depth as a target.
pub const ZIELE: &[ZielDef] = &[
    // cutoff: +-60 semitones at depth 1, Hz
    z("ladder", "cutoff", Halbton, 60.0, 5.0, 22_000.0, false, false),
    z("svf", "cutoff", Halbton, 60.0, 5.0, 22_000.0, false, false),
    z("sem", "cutoff", Halbton, 60.0, 5.0, 22_000.0, false, false),
    z("ms20", "cutoff", Halbton, 60.0, 5.0, 22_000.0, false, false),
    z("diode", "cutoff", Halbton, 60.0, 5.0, 22_000.0, false, false),
    // resonance 0..1
    z("ladder", "reso", Linear, 1.0, 0.0, 1.0, false, false),
    z("svf", "reso", Linear, 1.0, 0.0, 1.0, false, false),
    z("sem", "reso", Linear, 1.0, 0.0, 1.0, false, false),
    z("ms20", "reso", Linear, 1.0, 0.0, 1.0, false, false),
    z("diode", "reso", Linear, 1.0, 0.0, 1.0, false, false),
    // filter drive in dB
    z("diode", "antrieb", Linear, 24.0, -40.0, 60.0, false, false),
    z("saett", "antrieb", Linear, 24.0, -40.0, 40.0, false, false),
    z("ms20", "antrieb", Linear, 24.0, 0.0, 48.0, false, false),
    // oscillator pitch (+-24 semitones), the only audio-rate targets together with the phase and FM inputs
    z("saege", "hz", Halbton, 24.0, 0.0, 22_000.0, true, false),
    z("puls", "hz", Halbton, 24.0, 0.0, 22_000.0, true, false),
    z("dreieck", "hz", Halbton, 24.0, 0.0, 22_000.0, true, false),
    z("sinus", "hz", Halbton, 24.0, 0.0, 22_000.0, true, false),
    z("wavetable", "hz", Halbton, 24.0, 0.0, 22_000.0, true, false),
    // FM / phase modulation
    z("sinus", "fm", Linear, 2000.0, -20_000.0, 20_000.0, true, false),
    z("wavetable", "pm", Linear, 1.0, -8.0, 8.0, true, false),
    z("fm", "index", Linear, 2.0, 0.0, 2.0, true, false),
    // FM: global feedback, and per operator ratio (+-2 octaves), fine (cent), level and feedback; `algo` is a switch, not a target
    z("fm", "rueck", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o1_verh", Oktave, 2.0, 1.0 / 32.0, 32.0, false, false),
    z("fm", "o1_fein", Linear, 100.0, -100.0, 100.0, false, false),
    z("fm", "o1_pegel", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o1_rueck", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o2_verh", Oktave, 2.0, 1.0 / 32.0, 32.0, false, false),
    z("fm", "o2_fein", Linear, 100.0, -100.0, 100.0, false, false),
    z("fm", "o2_pegel", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o2_rueck", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o3_verh", Oktave, 2.0, 1.0 / 32.0, 32.0, false, false),
    z("fm", "o3_fein", Linear, 100.0, -100.0, 100.0, false, false),
    z("fm", "o3_pegel", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o3_rueck", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o4_verh", Oktave, 2.0, 1.0 / 32.0, 32.0, false, false),
    z("fm", "o4_fein", Linear, 100.0, -100.0, 100.0, false, false),
    z("fm", "o4_pegel", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o4_rueck", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o5_verh", Oktave, 2.0, 1.0 / 32.0, 32.0, false, false),
    z("fm", "o5_fein", Linear, 100.0, -100.0, 100.0, false, false),
    z("fm", "o5_pegel", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o5_rueck", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o6_verh", Oktave, 2.0, 1.0 / 32.0, 32.0, false, false),
    z("fm", "o6_fein", Linear, 100.0, -100.0, 100.0, false, false),
    z("fm", "o6_pegel", Linear, 1.0, 0.0, 1.0, false, false),
    z("fm", "o6_rueck", Linear, 1.0, 0.0, 1.0, false, false),
    // level: +-24 dB on the factor of a `mul`
    z("mul", "a", Db, 24.0, -1000.0, 1000.0, false, false),
    z("mul", "b", Db, 24.0, -1000.0, 1000.0, false, false),
    // pulse width, wavetable position and warp, width
    z("puls", "pwm", Linear, 1.0, -1.0, 1.0, false, false),
    z("wavetable", "pos", Linear, 1.0, 0.0, 1.0, false, false),
    z("wavetable", "warp", Linear, 1.0, 0.0, 1.0, false, false),
    z("wavetable", "breite", Linear, 1.0, 0.0, 1.0, false, false),
    z("granular", "pos", Linear, 1.0, 0.0, 1.0, false, false),
    // LFO and chaos rate: +-4 octaves
    z("lfo", "rate", Oktave, 4.0, 0.001, 200.0, false, false),
    z("chaos", "rate", Oktave, 4.0, 0.01, 50.0, false, false),
    // ADSR times +-4 octaves, sustain 0..1
    z("adsr", "a", Oktave, 4.0, 0.0005, 60.0, false, false),
    z("adsr", "d", Oktave, 4.0, 0.0005, 60.0, false, false),
    z("adsr", "r", Oktave, 4.0, 0.0005, 60.0, false, false),
    z("adsr", "s", Linear, 1.0, 0.0, 1.0, false, false),
    // FX mix 0..1: sum-point effects are scene targets, per-voice filters are not
    z("chorus", "mix", Linear, 1.0, 0.0, 1.0, false, true),
    z("hall", "mix", Linear, 1.0, 0.0, 1.0, false, true),
    z("delay", "mix", Linear, 1.0, 0.0, 1.0, false, true),
    z("delay", "daempf", Oktave, 4.0, 200.0, 20_000.0, false, true),
    z("delay", "tief", Linear, 500.0, 0.0, 2000.0, false, true),
    z("delay", "breite", Linear, 1.0, 0.0, 1.0, false, true),
    z("phaser", "mix", Linear, 1.0, 0.0, 1.0, false, true),
    z("vocoder", "mix", Linear, 1.0, 0.0, 1.0, false, true),
    z("faltung", "mix", Linear, 1.0, 0.0, 1.0, false, true),
    z("kamm", "mix", Linear, 1.0, 0.0, 1.0, false, false),
    z("formant", "mix", Linear, 1.0, 0.0, 1.0, false, false),
    // pitch shifter: shift in semitones and cent (added), dry/wet mix
    z("tonhoehe", "st", Linear, 24.0, -24.0, 24.0, false, false),
    z("tonhoehe", "cent", Linear, 100.0, -100.0, 100.0, false, false),
    z("tonhoehe", "mix", Linear, 1.0, 0.0, 1.0, false, false),
    // four band equaliser (a sum point, read from voice 0): band frequency +-60 semitones, gain in dB added, Q +-3 octaves
    z("eq", "f1", Halbton, 60.0, 10.0, 22_000.0, false, true),
    z("eq", "f2", Halbton, 60.0, 10.0, 22_000.0, false, true),
    z("eq", "f3", Halbton, 60.0, 10.0, 22_000.0, false, true),
    z("eq", "f4", Halbton, 60.0, 10.0, 22_000.0, false, true),
    z("eq", "g1", Linear, 24.0, -24.0, 24.0, false, true),
    z("eq", "g2", Linear, 24.0, -24.0, 24.0, false, true),
    z("eq", "g3", Linear, 24.0, -24.0, 24.0, false, true),
    z("eq", "g4", Linear, 24.0, -24.0, 24.0, false, true),
    z("eq", "q1", Oktave, 3.0, 0.1, 18.0, false, true),
    z("eq", "q2", Oktave, 3.0, 0.1, 18.0, false, true),
    z("eq", "q3", Oktave, 3.0, 0.1, 18.0, false, true),
    z("eq", "q4", Oktave, 3.0, 0.1, 18.0, false, true),
    // LOWLINE blocks: filter position and resonance (knob travel 0..1), drive crossfade 0..1, envelope time +-2 octaves around the base
    z("stromsvf", "pos", Linear, 1.0, 0.0, 1.0, false, false),
    z("stromsvf", "reso", Linear, 1.0, 0.0, 1.0, false, false),
    z("klemme", "mix", Linear, 1.0, 0.0, 1.0, false, false),
    z("rchuelle", "tau", Oktave, 2.0, 0.001, 10.0, false, false),
    // RAWLINE blocks: envelope times +-2 octaves, sweep depth, swarm width; the sum points (read from voice 0) take `ebene: szene` slots only
    z("akzentkreis", "decay", Oktave, 2.0, 0.001, 60.0, false, false),
    z("akzentkreis", "sweep", Linear, 1.0, 0.0, 1.0, false, false),
    z("schwarm", "breite", Linear, 1.0, 0.0, 1.0, false, false),
    z("dreiband", "eingang", Linear, 12.0, -12.0, 24.0, false, true),
    z("dreiband", "resonator", Linear, 1.0, 0.0, 1.0, false, true),
    z("dreiband", "charakter", Linear, 1.0, 0.0, 1.0, false, true),
    // band edges in Hz, +-2 octaves at depth 1; the block smooths them internally (5 ms in ln f), so a modulation does not click
    z("dreiband", "kante1", Oktave, 2.0, 20.0, 20000.0, false, true),
    z("dreiband", "kante2", Oktave, 2.0, 20.0, 20000.0, false, true),
    z("dreiband", "an1", Linear, 12.0, 0.0, 36.0, false, true),
    z("dreiband", "an2", Linear, 12.0, 0.0, 36.0, false, true),
    z("dreiband", "an3", Linear, 12.0, 0.0, 36.0, false, true),
    z("dreiband", "g1", Linear, 15.0, -15.0, 15.0, false, true),
    z("dreiband", "g2", Linear, 15.0, -15.0, 15.0, false, true),
    z("dreiband", "g3", Linear, 15.0, -15.0, 15.0, false, true),
    z("dreiband", "mix", Linear, 1.0, 0.0, 1.0, false, true),
    z("dichte", "menge", Linear, 1.0, 0.0, 1.0, false, true),
];

/// The target row of `art.port`, if the input is modulatable.
pub fn ziel_def(art: &str, port: &str) -> Option<&'static ZielDef> { ZIELE.iter().find(|d| d.art == art && d.port == port) }

/// Blocks whose outputs swing around 0 (-1..1): `unipolar` maps them to 0..1. Every other output is taken as it is (0..1).
const BIPOLAR: [&str; 5] = ["lfo", "chaos", "drift", "lfsr", "sh"];

#[derive(Clone, Copy, Debug, PartialEq)]
enum Pol { Bi, Uni, Inv }
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kurve { Linear, Exp, Log, S }

/// Where a slot reads a source from.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Q {
    Slot(usize),
    Vorher(usize),
    /// knob index 0..63, normalised 0..1
    Regler(usize),
    Velocity,
    Gate,
    /// keytrack: (semitones above middle C) / 60, so depth 1 on a +-60 semitone range gives one semitone per key
    NoteHz,
    /// bar-locked LFO: period in beats, waveform = index into `TAKT_FORMEN`
    Takt(f32, u8),
}

#[derive(Clone, Copy, Debug)]
struct Quell { q: Q, bipolar: bool }

#[derive(Clone, Debug)]
struct Slot {
    quelle: Quell,
    via: Option<(Quell, f32)>,
    tiefe: f32,
    pol: Pol,
    kurve: Kurve,
    szene: bool,
    /// one-pole coefficient per evaluation: block rate / audio rate
    a_block: f32,
    a_audio: f32,
}

/// One modulated input at run time: the base it reads, its slots, and the ramp state per voice.
#[derive(Clone, Debug)]
pub struct ModZiel<const N: usize> {
    /// slot the step writes; the block reads it in place of the input
    pub aus: usize,
    basis: Quelle,
    einheit: Einheit,
    bereich: f32,
    lo: f32,
    hi: f32,
    audio: bool,
    /// a base of 0 or less means "off" for this target and stays off whatever the slots say (delay `daempf`, `tief`)
    null_aus: bool,
    slots: Vec<Slot>,
    phase: usize,
    /// current value of the ramp: a factor (multiplicative units, rests at 1) or an offset (linear units, rests at 0)
    akt: [f32; N],
    schritt: [f32; N],
    bereit: bool,
    /// smoothed depth per slot and voice; NaN = not yet set (the first value is taken as it is, no glide from 0)
    tiefe_z: Vec<[f32; N]>,
}

#[inline]
fn endlich(x: f32) -> f32 { if x.is_finite() { x } else { 0.0 } }

/// The waveform of a `takt` source at phase `t` 0..1: the arithmetic of `Lfo::welle` for forms 0..3 (a test pins the two together).
#[inline]
fn takt_welle(t: f32, form: u8) -> f32 {
    match form {
        0 => (std::f32::consts::TAU * t).sin(),
        1 => 1.0 - 4.0 * (t - 0.5).abs(),
        2 => 2.0 * t - 1.0,
        _ => if t < 0.5 { 1.0 } else { -1.0 },
    }
}

/// `takt:<beats>[:form]` -> (beats, form number). `beats` is a plain decimal number above 0 up to `TAKT_MAX`.
fn takt_lesen(name: &str) -> Result<(f32, u8), String> {
    let hilfe = || format!("'{name}': a takt source is takt:<beats>[:{}] with beats above 0 up to {TAKT_MAX}", TAKT_FORMEN.join("|"));
    let rest = name.strip_prefix("takt:").ok_or_else(hilfe)?;
    let (b, form) = match rest.split_once(':') {
        Some((b, f)) => (b, Some(f)),
        None => (rest, None),
    };
    let ziffern = |t: &str| !t.is_empty() && t.bytes().all(|c| c.is_ascii_digit());
    let dezimal = match b.split_once('.') { Some((a, c)) => ziffern(a) && ziffern(c), None => ziffern(b) };
    let beats = if dezimal { b.parse::<f32>().ok() } else { None };
    let Some(beats) = beats.filter(|x| x.is_finite() && *x > 0.0 && *x <= TAKT_MAX) else { return Err(hilfe()) };
    let form = match form {
        None => 0,
        Some(f) => TAKT_FORMEN.iter().position(|x| *x == f).ok_or_else(hilfe)? as u8,
    };
    Ok((beats, form))
}

impl Quell {
    #[inline]
    fn lies<const N: usize>(
        &self, v: usize, slots: &[SpurN<N>], vorher: &[SpurN<N>], hz: &SpurN<N>, gate: &SpurN<N>, vel: &SpurN<N>, regler: &[f32; REGLER], beat: f64,
    ) -> f32 {
        endlich(match self.q {
            Q::Slot(s) => slots[s][v],
            Q::Vorher(s) => vorher[s][v],
            Q::Regler(i) => regler[i],
            Q::Velocity => vel[v],
            Q::Gate => gate[v],
            Q::NoteHz => if hz[v] > 0.0 { ((hz[v] / 261.6256).log2() * 12.0 / 60.0).clamp(-1.0, 1.0) } else { 0.0 },
            Q::Takt(beats, form) => takt_welle((beat / f64::from(beats)).rem_euclid(1.0) as f32, form),
        })
    }
    /// the value as 0..1
    #[inline]
    fn einpolig(&self, x: f32) -> f32 { (if self.bipolar { x * 0.5 + 0.5 } else { x }).clamp(0.0, 1.0) }
}

impl Slot {
    /// This slot's offset in the unit of the target for voice `v`, with the depth smoother advanced by `a`.
    #[inline]
    fn wert<const N: usize>(
        &self, zustand: &mut f32, a: f32, v: usize, bereich: f32, slots: &[SpurN<N>], vorher: &[SpurN<N>], hz: &SpurN<N>, gate: &SpurN<N>,
        vel: &SpurN<N>, regler: &[f32; REGLER], beat: f64,
    ) -> f32 {
        let s = self.quelle.lies(v, slots, vorher, hz, gate, vel, regler, beat);
        let s = match self.pol {
            Pol::Bi => s,
            Pol::Uni => if self.quelle.bipolar { s * 0.5 + 0.5 } else { s },
            Pol::Inv => -s,
        };
        let s = match self.kurve {
            Kurve::Linear => s,
            Kurve::Exp => s * s.abs(),
            Kurve::Log => s.signum() * s.abs().sqrt(),
            Kurve::S => { let t = s.abs().min(1.0); s.signum() * t * t * (3.0 - 2.0 * t) }
        };
        let mut tiefe = self.tiefe;
        if let Some((via, via_tiefe)) = &self.via {
            let u = via.einpolig(via.lies(v, slots, vorher, hz, gate, vel, regler, beat));
            tiefe *= (1.0 - via_tiefe) + via_tiefe * u;
        }
        if zustand.is_nan() { *zustand = tiefe; } else { *zustand += (tiefe - *zustand) * a; }
        *zustand * s * bereich
    }
}

impl<const N: usize> ModZiel<N> {
    /// Write the modulated input into `slots[self.aus]` for the `n` voices in use.
    #[inline]
    pub fn prozess(&mut self, n: usize, slots: &mut [SpurN<N>], vorher: &[SpurN<N>], hz: &SpurN<N>, gate: &SpurN<N>, vel: &SpurN<N>, regler: &[f32; REGLER], beat: f64) {
        if self.audio || self.phase == 0 {
            let mal = self.einheit != Einheit::Linear;
            let mut ziel = [0.0f32; N];
            let a_audio = self.audio;
            // scene slots: read once at voice 0, the same for every voice
            let mut szene = 0.0f32;
            for (i, s) in self.slots.iter().enumerate().filter(|(_, s)| s.szene) {
                let a = if a_audio { s.a_audio } else { s.a_block };
                szene += s.wert(&mut self.tiefe_z[i][0], a, 0, self.bereich, slots, vorher, hz, gate, vel, regler, beat);
            }
            for v in 0..n {
                let mut summe = szene;
                for (i, s) in self.slots.iter().enumerate().filter(|(_, s)| !s.szene) {
                    let a = if a_audio { s.a_audio } else { s.a_block };
                    summe += s.wert(&mut self.tiefe_z[i][v], a, v, self.bereich, slots, vorher, hz, gate, vel, regler, beat);
                }
                let summe = endlich(summe);
                ziel[v] = match self.einheit {
                    Einheit::Halbton => (summe / 12.0).exp2(),
                    Einheit::Oktave => summe.exp2(),
                    Einheit::Db => (summe / 20.0 * std::f32::consts::LN_10).exp(),
                    Einheit::Linear => summe,
                };
                if !ziel[v].is_finite() { ziel[v] = if mal { 1.0 } else { 0.0 }; }
            }
            if self.audio || !self.bereit {
                self.akt[..n].copy_from_slice(&ziel[..n]);
                self.schritt = [0.0; N];
                self.bereit = !self.audio;
            } else {
                for v in 0..n {
                    self.schritt[v] = (ziel[v] - self.akt[v]) / BLOCK as f32;
                }
            }
        }
        let mal = self.einheit != Einheit::Linear;
        // the base is read in every sample (an edge can move at any rate), the offset ramps
        let b = match self.basis {
            Quelle::Fest(w) => [w; N],
            Quelle::Slot(s) => slots[s],
            Quelle::Vorher(s) => vorher[s],
        };
        let (lo, hi) = (self.lo, self.hi);
        let aus = &mut slots[self.aus];
        for v in 0..n {
            self.akt[v] += self.schritt[v];
            let w = if mal { b[v] * self.akt[v] } else { b[v] + self.akt[v] };
            aus[v] = if self.null_aus && b[v] <= 0.0 { b[v] } else if w.is_finite() { w.clamp(lo, hi) } else { b[v] };
        }
        self.phase = if self.audio { 0 } else { (self.phase + 1) % BLOCK };
    }

    /// What the step writes with its ramp at the target of the sources as they stand, into its slot; no state of the step changes.
    /// For the catch-up after a sleep, where the arithmetic behind a mover is computed once on its means. No allocation.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn vorschau(&self, n: usize, slots: &mut [SpurN<N>], vorher: &[SpurN<N>], hz: &SpurN<N>, gate: &SpurN<N>, vel: &SpurN<N>, regler: &[f32; REGLER], beat: f64) {
        let mut probe = [0.0f32; N];
        for v in 0..n {
            let mut summe = 0.0;
            for (i, s) in self.slots.iter().enumerate() {
                let voice = if s.szene { 0 } else { v };
                let mut tiefe = self.tiefe_z[i][voice];
                let a = if self.audio { s.a_audio } else { s.a_block };
                summe += s.wert(&mut tiefe, a, voice, self.bereich, slots, vorher, hz, gate, vel, regler, beat);
            }
            let summe = endlich(summe);
            let z = match self.einheit {
                Einheit::Halbton => (summe / 12.0).exp2(),
                Einheit::Oktave => summe.exp2(),
                Einheit::Db => (summe / 20.0 * std::f32::consts::LN_10).exp(),
                Einheit::Linear => summe,
            };
            let mal = self.einheit != Einheit::Linear;
            let z = if z.is_finite() { z } else if mal { 1.0 } else { 0.0 };
            let b = match self.basis {
                Quelle::Fest(w) => w,
                Quelle::Slot(s) => slots[s][v],
                Quelle::Vorher(s) => vorher[s][v],
            };
            let w = if mal { b * z } else { b + z };
            probe[v] = if self.null_aus && b <= 0.0 { b } else if w.is_finite() { w.clamp(self.lo, self.hi) } else { b };
        }
        slots[self.aus][..n].copy_from_slice(&probe[..n]);
    }

    /// The device slept (V3): the ramp and the depth smoothers take their targets at the next evaluation, as after a load.
    pub(crate) fn springen(&mut self) {
        self.phase = 0;
        self.bereit = false;
        for z in &mut self.tiefe_z {
            *z = [f32::NAN; N];
        }
    }

    /// Two voices change lanes (`programm/parken.rs`).
    pub(crate) fn swap_lanes(&mut self, i: usize, j: usize) {
        self.akt.swap(i, j);
        self.schritt.swap(i, j);
        self.tiefe_z.iter_mut().for_each(|z| z.swap(i, j));
    }

    /// `springen` for one voice: its smoothed depths take their values anew
    pub(crate) fn lane_springs(&mut self, v: usize) {
        self.tiefe_z.iter_mut().for_each(|z| z[v] = f32::NAN);
    }

    /// Back to the translated start (plug-in reset, rescue).
    pub(crate) fn zuruecksetzen(&mut self) {
        self.phase = 0;
        self.bereit = false;
        self.akt = [0.0; N];
        self.schritt = [0.0; N];
        for z in &mut self.tiefe_z {
            *z = [f32::NAN; N];
        }
    }

    /// Inputs of the step for the branch analysis: the base and every slot source that is read from a slot.
    pub(crate) fn eingaenge(&self) -> Vec<Quelle> {
        let mut v = vec![self.basis];
        for s in &self.slots {
            for q in std::iter::once(&s.quelle).chain(s.via.iter().map(|(q, _)| q)) {
                match q.q {
                    Q::Slot(i) => v.push(Quelle::Slot(i)),
                    Q::Vorher(i) => v.push(Quelle::Vorher(i)),
                    _ => {}
                }
            }
        }
        v
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Translation

/// What the translator knows about the graph.
pub struct Kontext<'a> {
    pub art_von: &'a BTreeMap<&'a str, &'a ArtDef>,
    pub knoten: &'a BTreeMap<&'a str, &'a Knoten>,
    /// position of every node in the fixed order
    pub pos: &'a BTreeMap<&'a str, usize>,
    /// output slot of every (node, port)
    pub slot: &'a BTreeMap<(String, String), usize>,
    pub sr: f32,
}

fn fehler(slot: usize, feld: &str, grund: impl Into<String>) -> Fehler { Fehler::Modulation { slot, feld: feld.to_string(), grund: grund.into() } }

fn glatt_koef(ms: f32, schritte: f32, sr: f32) -> f32 {
    if ms <= 0.0 { 1.0 } else { 1.0 - (-schritte / (sr * ms * 0.001)).exp() }
}

/// Resolve a source name. Returns the source and whether it may be used on a scene slot.
fn quelle(name: &str, i: usize, feld: &str, ziel_pos: usize, ctx: &Kontext, verz: &mut BTreeSet<usize>) -> Result<(Quell, bool), Fehler> {
    if let Some(n) = name.strip_prefix("regler:") {
        let nr = n.strip_prefix('k').and_then(|d| if d.starts_with('0') { None } else { d.parse::<usize>().ok() });
        return match nr {
            Some(nr) if (1..=REGLER).contains(&nr) => Ok((Quell { q: Q::Regler(nr - 1), bipolar: false }, true)),
            _ => Err(fehler(i, feld, format!("'{name}': a macro source is regler:k1..regler:k{REGLER}"))),
        };
    }
    if name.starts_with("takt:") {
        let (beats, form) = takt_lesen(name).map_err(|g| fehler(i, feld, g))?;
        return Ok((Quell { q: Q::Takt(beats, form), bipolar: true }, true));
    }
    match name {
        "note.velocity" => return Ok((Quell { q: Q::Velocity, bipolar: false }, false)),
        "note.gate" => return Ok((Quell { q: Q::Gate, bipolar: false }, false)),
        "note.hz" => return Ok((Quell { q: Q::NoteHz, bipolar: true }, false)),
        _ => {}
    }
    let Some((k, p)) = name.split_once('.') else {
        return Err(fehler(i, feld, format!("'{name}': expected block.port, regler:kN, takt:<beats>, note.velocity, note.gate or note.hz")));
    };
    let Some(def) = ctx.art_von.get(k) else { return Err(fehler(i, feld, format!("'{name}': unknown block '{k}'"))) };
    if !def.aus.contains(&p) {
        return Err(fehler(i, feld, format!("'{name}': block '{k}' ({}) has no output '{p}' (outputs: {})", def.art, def.aus.join(", "))));
    }
    let s = ctx.slot[&(k.to_string(), p.to_string())];
    let q = if ctx.pos[k] >= ziel_pos { verz.insert(s); Q::Vorher(s) } else { Q::Slot(s) };
    let szene = match def.art {
        "regler" | "konst" => true,
        // beat-synced by value only: a `takt` that is wired may be 0 (free run) at any time, so such an lfo is not a scene source
        "lfo" => ctx.knoten[k].werte.get("takt").copied().unwrap_or(0.0) > 0.0,
        _ => false,
    };
    Ok((Quell { q, bipolar: BIPOLAR.contains(&def.art) }, szene))
}

/// A target that has active slots, ready to become a `Schritt::Mod`.
pub struct Plan<const N: usize> {
    pub knoten: String,
    pub port: String,
    pub ziel: ModZiel<N>,
}

/// Check the whole `modulation` array and build one `ModZiel` per modulated input. `n_slots` is the number of slots of the graph so
/// far; the output slot of target number j is `n_slots + j`. Sources read from the sample before are added to `verz`.
/// Bypassed slots are checked like the others but build nothing: with every slot of a target bypassed there is no step.
pub fn baue<const N: usize>(mod_slots: &[ModSlot], ctx: &Kontext, n_slots: usize, verz: &mut BTreeSet<usize>) -> Result<Vec<Plan<N>>, Fehler> {
    if mod_slots.len() > MAX_SLOTS {
        return Err(fehler(MAX_SLOTS, "modulation", format!("{} slots, at most {MAX_SLOTS}", mod_slots.len())));
    }
    let mut plaene: BTreeMap<(String, String), Plan<N>> = BTreeMap::new();
    for (i, m) in mod_slots.iter().enumerate() {
        let Some((zk, zp)) = m.ziel.split_once('.') else {
            return Err(fehler(i, "ziel", format!("'{}': expected block.port", m.ziel)));
        };
        let Some(zdef) = ctx.art_von.get(zk) else { return Err(fehler(i, "ziel", format!("'{}': unknown block '{zk}'", m.ziel))) };
        let Some(d) = ziel_def(zdef.art, zp) else {
            let ok: Vec<&str> = ZIELE.iter().filter(|d| d.art == zdef.art).map(|d| d.port).collect();
            let hilfe = if ok.is_empty() { format!("block kind {} has no modulatable input", zdef.art) } else { format!("modulatable inputs of {}: {}", zdef.art, ok.join(", ")) };
            return Err(fehler(i, "ziel", format!("'{}': input '{zp}' is not modulatable ({hilfe})", m.ziel)));
        };
        if !m.tiefe.is_finite() || !(-1.0..=1.0).contains(&m.tiefe) {
            return Err(fehler(i, "tiefe", "-1..1"));
        }
        let pol = match m.polaritaet.as_deref().unwrap_or("bipolar") {
            "bipolar" => Pol::Bi,
            "unipolar" => Pol::Uni,
            "invertiert" => Pol::Inv,
            _ => return Err(fehler(i, "polaritaet", "bipolar, unipolar or invertiert")),
        };
        let kurve = match m.kurve.as_deref().unwrap_or("linear") {
            "linear" => Kurve::Linear,
            "exp" => Kurve::Exp,
            "log" => Kurve::Log,
            "s" => Kurve::S,
            _ => return Err(fehler(i, "kurve", "linear, exp, log or s")),
        };
        let szene = match m.ebene.as_deref().unwrap_or("stimme") {
            "stimme" => false,
            "szene" => true,
            _ => return Err(fehler(i, "ebene", "stimme or szene")),
        };
        let audio = match m.rate.as_deref().unwrap_or("block") {
            "block" => false,
            "audio" => true,
            _ => return Err(fehler(i, "rate", "block or audio")),
        };
        let glatt = m.glatt.unwrap_or(5.0);
        if !glatt.is_finite() || !(0.0..=100.0).contains(&glatt) {
            return Err(fehler(i, "glatt", "0..100 ms"));
        }
        let via_tiefe = m.via_tiefe.unwrap_or(1.0);
        if !via_tiefe.is_finite() || !(0.0..=1.0).contains(&via_tiefe) {
            return Err(fehler(i, "via_tiefe", "0..1"));
        }
        if m.via_tiefe.is_some() && m.via.is_none() {
            return Err(fehler(i, "via_tiefe", "via_tiefe needs via"));
        }
        if m.bypass.is_some_and(|b| b > 1) {
            return Err(fehler(i, "bypass", "0 or 1"));
        }
        if audio && !d.audio {
            return Err(fehler(i, "rate", format!("'{}': audio rate is only allowed for pitch, phase and FM targets (osc hz, sinus.fm, wavetable.pm, fm.index)", m.ziel)));
        }
        if d.szene && !szene {
            return Err(fehler(i, "ebene", format!("'{}': the target sits on a sum-point block without voices, it needs ebene szene", m.ziel)));
        }
        if szene && audio {
            return Err(fehler(i, "rate", "a scene slot cannot run at audio rate"));
        }
        let ziel_pos = ctx.pos[zk];
        let mut dummy = BTreeSet::new();
        let (qu, qu_szene) = quelle(&m.quelle, i, "quelle", ziel_pos, ctx, &mut dummy)?;
        if szene && !qu_szene {
            return Err(fehler(i, "quelle", format!("'{}': a voice source cannot drive a scene slot (scene sources: regler:kN, takt:<beats>, regler and konst blocks, an lfo with takt)", m.quelle)));
        }
        let via = match &m.via {
            None => None,
            Some(v) => {
                let (vq, v_szene) = quelle(v, i, "via", ziel_pos, ctx, &mut dummy)?;
                if szene && !v_szene {
                    return Err(fehler(i, "via", format!("'{v}': a voice source cannot scale a scene slot")));
                }
                Some((vq, via_tiefe))
            }
        };
        if m.bypass == Some(1) {
            continue;
        }
        // the sources read from the sample before are only registered for slots that build a step
        quelle(&m.quelle, i, "quelle", ziel_pos, ctx, verz)?;
        if let Some(v) = &m.via {
            quelle(v, i, "via", ziel_pos, ctx, verz)?;
        }
        let slot = Slot {
            quelle: qu, via, tiefe: m.tiefe, pol, kurve, szene,
            a_block: glatt_koef(glatt, BLOCK as f32, ctx.sr),
            a_audio: glatt_koef(glatt, 1.0, ctx.sr),
        };
        let nr = plaene.len();
        let p = plaene.entry((zk.to_string(), zp.to_string())).or_insert_with(|| {
            let basis_ruhe = if d.einheit == Einheit::Linear { 0.0 } else { 1.0 };
            Plan {
                knoten: zk.to_string(),
                port: zp.to_string(),
                ziel: ModZiel {
                    aus: n_slots + nr,
                    basis: Quelle::Fest(0.0),
                    einheit: d.einheit,
                    bereich: d.bereich,
                    lo: d.lo,
                    hi: d.hi,
                    audio: false,
                    null_aus: d.art == "delay" && (d.port == "daempf" || d.port == "tief"),
                    slots: Vec::new(),
                    phase: 0,
                    akt: [basis_ruhe; N],
                    schritt: [0.0; N],
                    bereit: false,
                    tiefe_z: Vec::new(),
                },
            }
        });
        p.ziel.audio |= audio;
        p.ziel.slots.push(slot);
        p.ziel.tiefe_z.push([f32::NAN; N]);
    }
    let mut v: Vec<Plan<N>> = plaene.into_values().collect();
    // the output slots follow the order of the targets in the program, which the caller fixes; keep them dense and unique
    v.sort_by_key(|p| p.ziel.aus);
    Ok(v)
}

impl<const N: usize> Plan<N> {
    /// Set the base the step reads (the input as it was before the redirect).
    pub fn mit_basis(mut self, basis: Quelle) -> Self {
        self.ziel.basis = basis;
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jedes_ziel_nennt_eine_echte_art_und_einen_echten_eingang() {
        for d in ZIELE {
            let art = crate::uebersetzen::ARTEN.iter().find(|a| a.art == d.art).unwrap_or_else(|| panic!("{}: unknown art", d.art));
            assert!(art.ein.contains(&d.port), "{}.{}: not an input", d.art, d.port);
            assert!(d.lo <= d.hi && d.bereich > 0.0, "{}.{}", d.art, d.port);
        }
        let mut seen = BTreeSet::new();
        assert!(ZIELE.iter().all(|d| seen.insert((d.art, d.port))), "duplicate target row");
    }

    #[test]
    fn takt_welle_ist_die_lfo_welle() {
        for (form, name) in TAKT_FORMEN.iter().enumerate() {
            let (b, f) = takt_lesen(&format!("takt:2:{name}")).unwrap();
            assert_eq!((b, f as usize), (2.0, form));
            for i in 0..=40 {
                let t = i as f32 / 40.0 * 0.999;
                let lfo = crate::lfo::Lfo::neu(0).bei_phase(t, form as u8);
                assert_eq!(takt_welle(t, form as u8).to_bits(), lfo.to_bits(), "{name} at {t}");
            }
        }
    }

    #[test]
    fn takt_phase_aus_dem_beat() {
        let q = Quell { q: Q::Takt(1.0, 0), bipolar: true };
        let (leer, hz, regler) = ([[0.0f32; 1]; 0], [0.0f32; 1], [0.0f32; REGLER]);
        let w = |beat: f64| q.lies::<1>(0, &leer, &leer, &hz, &hz, &hz, &regler, beat);
        // 0, 90 and 180 degrees at beat 0, 0.25 and 0.5; a whole beat later it is the same phase again
        assert!(w(0.0).abs() < 1e-6 && (w(0.25) - 1.0).abs() < 1e-6 && w(0.5).abs() < 1e-5);
        assert!((w(1000.25) - 1.0).abs() < 1e-5 && (w(-0.75) - 1.0).abs() < 1e-5, "a negative beat wraps");
    }

    #[test]
    fn takt_lesen_nimmt_nur_saubere_namen() {
        assert_eq!(takt_lesen("takt:0.25:quadrat"), Ok((0.25, 3)));
        assert_eq!(takt_lesen("takt:256"), Ok((256.0, 0)));
        for s in ["takt:0", "takt:0.0", "takt:257", "takt:", "takt:-1", "takt:+1", "takt:1e2", "takt:.5", "takt:1.", "takt:inf", "takt:1:", "takt:1:Sinus", "takt:1:saege:1", "takte:1"] {
            assert!(takt_lesen(s).is_err(), "{s}");
        }
    }

    #[test]
    fn audio_ziele_sind_nur_tonhoehe_phase_und_fm() {
        let audio: Vec<String> = ZIELE.iter().filter(|d| d.audio).map(|d| format!("{}.{}", d.art, d.port)).collect();
        for a in &audio {
            assert!(a.ends_with(".hz") || a == "sinus.fm" || a == "wavetable.pm" || a == "fm.index", "{a}");
        }
    }
}
