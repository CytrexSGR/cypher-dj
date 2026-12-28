//! Das JSON-Format `baukasten/2` (liest auch `baukasten/1`): Knoten mit `id` und `art` (dazu feste Werte wie `wert` oder
//! `a`/`d`/`s`/`r`), Kanten `von` "knoten.port" `nach` "knoten.port". Eine Kante mit `"verzoegerung": 1` liest den Wert
//! des vorigen Samples; nur über eine solche Kante darf ein Kreis entstehen (Spec E1). Ein Eingang ohne Kante liest den
//! gleichnamigen festen Wert des Knotens, fehlt der, 0.
//!
//! Neu in /3: the optional top-level `modulation` array (the modulation matrix, `modmatrix.rs`): slots {quelle, ziel, tiefe,
//! polaritaet, via, via_tiefe, kurve, glatt, ebene, rate, bypass}. A graph without `modulation` is byte-identical to /2.
//!
//! Neu in /2: `makros` (wiederverwendbare Teilgraphen, Spec E24; ein Knoten `"art": "makro:<name>"` setzt eines ein) und
//! `regler_namen` ({"1": "Cutoff", …}, nur zur Anzeige; der Klang hängt nicht daran).
use serde::Deserialize;
use std::collections::BTreeMap;

pub const FORMAT: &str = "baukasten/2";
/// Formate, die `uebersetze` annimmt
pub const FORMATE: [&str; 3] = ["baukasten/1", "baukasten/2", "baukasten/3"];

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Graph {
    pub format: String,
    pub name: String,
    #[serde(default = "acht")]
    pub stimmen: usize,
    pub knoten: Vec<Knoten>,
    #[serde(default)]
    pub kanten: Vec<Kante>,
    #[serde(default)]
    pub makros: BTreeMap<String, Makro>,
    #[serde(default)]
    pub regler_namen: BTreeMap<String, String>,
    /// Modulation matrix (format /3): slots from sources to modulatable inputs, see `modmatrix.rs`. Empty = none.
    #[serde(default)]
    pub modulation: Vec<ModSlot>,
    /// Knob name -> knob position 0..1 that the page server sets when the graph is put FRESH on a channel or a track, never when
    /// something saved is loaded (ui/graph_startwerte.ts). A knob still starts at its `vorgabe` in the engine, which reads the map
    /// only to learn which knob came late: the steps that only serve it rest while it stands at 0 (programm/neutral.rs).
    #[serde(default)]
    pub anfang: BTreeMap<String, f32>,
}

/// One slot of the modulation matrix. Only `quelle`, `ziel` and `tiefe` are required; the text fields are checked by
/// `modmatrix::pruefe_slots` (unknown words are load errors, never silently defaulted).
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ModSlot {
    /// `block.port` of an output, `regler:k1`..`regler:k64`, `takt:<beats>[:form]` (bar-locked LFO), or `note.velocity` / `note.gate` / `note.hz`
    pub quelle: String,
    /// `block.port` of a modulatable input (see `modmatrix::ZIELE`)
    pub ziel: String,
    /// -1..1, share of the declared range of the target
    pub tiefe: f32,
    /// `bipolar` (default), `unipolar`, `invertiert`
    #[serde(default)]
    pub polaritaet: Option<String>,
    /// second source that scales the depth
    #[serde(default)]
    pub via: Option<String>,
    /// 0..1, how much `via` scales the depth (default 1)
    #[serde(default)]
    pub via_tiefe: Option<f32>,
    /// `linear` (default), `exp`, `log`, `s`
    #[serde(default)]
    pub kurve: Option<String>,
    /// depth smoothing in ms, 0..100 (default 5)
    #[serde(default)]
    pub glatt: Option<f32>,
    /// `stimme` (default) or `szene`
    #[serde(default)]
    pub ebene: Option<String>,
    /// `block` (default) or `audio`
    #[serde(default)]
    pub rate: Option<String>,
    /// 1 = slot is silent but kept (default 0)
    #[serde(default)]
    pub bypass: Option<u8>,
}

fn acht() -> usize { 8 }

#[derive(Debug, Clone, Deserialize)]
pub struct Knoten {
    pub id: String,
    pub art: String,
    /// Feste Werte des Knotens. Welche erlaubt und welche Pflicht sind, steht in `uebersetzen::ARTEN`. Bei einem Makro:
    /// `"port": w` gibt jedem Ziel des Makro-Eingangs `port` den Wert `w`, `"knoten.wert": w` setzt einen Wert innen.
    #[serde(flatten)]
    pub werte: BTreeMap<String, f32>,
    /// Sample file name of a `sampler` node (S10): a string, so it cannot live in the f32 value map. `Knoten` must not get
    /// `deny_unknown_fields` (serde does not combine it with `flatten`).
    #[serde(default)]
    pub datei: Option<String>,
    /// Custom harmonic spectra of a `wavetable` node: frames of harmonic amplitudes (1..=256 frames, 1..=256 harmonics, sine
    /// phase, sign = polarity). Not a scalar, so it is a named field like `datei`; checked in `uebersetzen`.
    #[serde(default)]
    pub spektren: Option<Vec<Vec<f32>>>,
    /// Slice table of a `sampler` node: frame bounds, 2..=65 entries, strictly rising, so 1..=64 slices of any length
    /// (sampler A1). Not a scalar, so it is a named field like `datei`; checked in `uebersetzen`.
    #[serde(default)]
    pub grenzen: Option<Vec<u64>>,
    /// Zone table of a `sampler` node (sample player stage 2a): a flat number array, 12 numbers per zone (`a, b, grund, lo,
    /// hi, vlo, vhi, gain, pan, loop_a, loop_b, art`). `f64` because frame numbers of a pack exceed what `f32` holds exactly.
    /// Named field like `grenzen`; checked in `uebersetzen`.
    #[serde(default)]
    pub zonen: Option<Vec<f64>>,
    /// Slot bank of a `paula` node: 1..=32 slots, each with its own sample file and values. Not a scalar, so it is a named field
    /// like `datei`; checked in `uebersetzen`.
    #[serde(default)]
    pub plaetze: Option<Vec<PaulaPlatz>>,
    /// Row labels of a `matrix` node (exactly 16, 1..16 characters, unique). Not a scalar, so it is a named field like
    /// `spektren`; checked in `uebersetzen`, refused in macros.
    #[serde(default)]
    pub zeilen: Option<Vec<String>>,
    /// Column labels of a `matrix` node, like `zeilen`.
    #[serde(default)]
    pub spalten: Option<Vec<String>>,
    /// Default pins of a `matrix` node: `[satz, zeile, spalte, wert]`, at most 512 (`matrix::pruefe_stifte`). Optional.
    #[serde(default)]
    pub stifte: Option<Vec<[f32; 4]>>,
    /// List of PHXP files of a `phoenix` node, 1..=8 file names under the sample root. Not a scalar, so it is a named field like
    /// `datei`; checked in `uebersetzen`.
    #[serde(default)]
    pub dateien: Option<Vec<String>>,
}

/// One slot of a `paula` bank. `datei` is a raw stereo float32 file under the sample root (like the sampler's); `grund` is its
/// root frequency in Hz, `rate` the rate of the stored frames in Hz, `s_von` and `s_laenge` the loop in frames (used with
/// `schleife` 1), `pegel` the level 0..1, `fein` the fine tune in eighths of a semitone. A missing `schleife`, `s_von`, `s_laenge`,
/// `pegel` or `fein` reads as 0, 0, 0, 1, 0.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PaulaPlatz {
    pub datei: String,
    #[serde(default)]
    pub name: Option<String>,
    pub grund: f32,
    pub rate: f32,
    #[serde(default)]
    pub schleife: u8,
    #[serde(default)]
    pub s_von: u32,
    #[serde(default)]
    pub s_laenge: u32,
    #[serde(default = "eins")]
    pub pegel: f32,
    #[serde(default)]
    pub fein: i8,
}

fn eins() -> f32 { 1.0 }

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Kante {
    pub von: String,
    pub nach: String,
    #[serde(default)]
    pub verzoegerung: u32,
}

/// Teilgraph mit benannten Ein- und Ausgängen. Innen sind `note`, `ausgang` und weitere Makros nicht erlaubt.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Makro {
    /// Makro-Eingang → ein oder mehrere innere Eingänge ("knoten.port")
    #[serde(default)]
    pub ein: BTreeMap<String, Ziele>,
    /// Makro-Ausgang → ein innerer Ausgang ("knoten.port")
    #[serde(default)]
    pub aus: BTreeMap<String, String>,
    pub knoten: Vec<Knoten>,
    #[serde(default)]
    pub kanten: Vec<Kante>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum Ziele {
    Eins(String),
    Viele(Vec<String>),
}

impl Ziele {
    pub fn liste(&self) -> Vec<&str> {
        match self {
            Ziele::Eins(z) => vec![z.as_str()],
            Ziele::Viele(v) => v.iter().map(|z| z.as_str()).collect(),
        }
    }
}

impl Graph {
    pub fn lies(json: &str) -> Result<Graph, String> { serde_json::from_str(json).map_err(|e| e.to_string()) }
}
