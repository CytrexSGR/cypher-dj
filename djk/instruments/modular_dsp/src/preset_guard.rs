//! Keeps protected factory presets sounding as they did. `djk/ui/presets/protected/<device>/<slug>.json` holds, per preset, its
//! register id, the date, a hash of its settings and a sound print (voices and band levels of a short rendered phrase). The test
//! `tests/preset_guard.rs` renders every entry again and compares; `examples/preset_guard.rs` adds and accepts entries and
//! prints tables of any folder of presets. Offline only, no node calls it. Not bit-exact on purpose: tiny float differences of
//! another compiler or CPU stay green, a change of level or tone colour turns red. How to protect a preset, what is not seen and
//! where the limits come from: `djk/ui/presets/DECISIONS.md`, "Protected presets".
use crate::format::{Graph, Knoten};
use crate::{je_breite, lautheit, proben, uebersetze_breit_mit_wurzel, Programm};
use rb_dsp::parameter::{defs, Bereich, IDS};
use rb_dsp::{Stimme, StimmParams};
use realfft::RealFftPlanner;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

const SR: f32 = 48_000.0;
const SUFFIX: &str = ".preset.json";

// ---- where things are -----------------------------------------------------------------------------------------------

/// The three places the guard reads: the factory preset folder, the `modular_dsp` crate (graphs, device register) and the folder
/// of the list.
#[derive(Clone, Debug)]
pub struct Roots {
    pub factory: PathBuf,
    pub dsp: PathBuf,
    pub list: PathBuf,
}

impl Roots {
    /// The repository this crate was built from.
    pub fn repo() -> Roots {
        let dsp = lautheit::wurzel_crate();
        let presets = dsp.join("../../ui/presets");
        Roots { factory: presets.join("factory"), list: presets.join("protected"), dsp }
    }
}

/// The graph file a preset names, only when the studio installs it on every machine: a device of `geraete.json`, a recipe of
/// `demos/recipes/MANIFEST.json`, or one of the graphs `djk-start` always copies.
fn graph_file(dsp: &Path, name: &str) -> Result<PathBuf, String> {
    let read = |p: PathBuf| -> Result<Value, String> {
        serde_json::from_str(&std::fs::read_to_string(&p).map_err(|e| format!("{}: {e}", p.display()))?).map_err(|e| format!("{}: {e}", p.display()))
    };
    let recipe = read(dsp.join("demos/recipes/MANIFEST.json"))?["patches"].as_array()
        .is_some_and(|a| a.iter().any(|e| e["datei"].as_str() == Some(&format!("{name}.json"))));
    let device = read(dsp.join("geraete.json"))?.as_array()
        .is_some_and(|a| a.iter().any(|g| g["art"] == "bk" && g["name"].as_str() == Some(name)));
    let folder = if recipe { "demos/recipes" } else { "demos" };
    let file = dsp.join(folder).join(format!("{name}.json"));
    if (recipe || device || name == "fx-delay-sync") && file.is_file() {
        Ok(file)
    } else {
        Err(format!("the graph {name} is not one the studio installs from the repository (geraete.json or demos/recipes/MANIFEST.json)"))
    }
}

/// Where the graphs come from: the repository (protected presets, tables) or a graph folder of an installed studio (tables).
#[derive(Clone, Copy)]
enum Graphs<'a> {
    Repo(&'a Path),
    Folder(&'a Path),
}

// ---- the graph of a preset ------------------------------------------------------------------------------------------

struct Sheet {
    json: String,
    /// the flat nodes (macros expanded)
    nodes: Vec<Knoten>,
    /// ids of the nodes an edge starts at
    sources: BTreeSet<String>,
    voices: usize,
}

fn read_sheet(file: &Path) -> Result<Sheet, String> {
    let json = std::fs::read_to_string(file).map_err(|e| format!("{}: {e}", file.display()))?;
    let g = crate::makro::aufloesen(Graph::lies(&json)?).map_err(|e| e.to_string())?;
    let sources = g.kanten.iter().filter_map(|k| k.von.split('.').next().map(str::to_string)).collect();
    Ok(Sheet { voices: g.stimmen, nodes: g.knoten, sources, json })
}

impl Sheet {
    /// (node id, knob number) of every knob node
    fn knob_nodes(&self) -> impl Iterator<Item = (&str, usize)> {
        self.nodes.iter().filter(|k| k.art == "regler").filter_map(|k| k.werte.get("nr").map(|n| (k.id.as_str(), *n as usize)))
    }
    fn knobs(&self) -> BTreeSet<usize> { self.knob_nodes().map(|k| k.1).collect() }
    /// The knobs something listens to: an edge from one of its nodes, or a modulation slot (of the graph or of the preset)
    /// that reads it as `regler:k<n>` or `<node>.<port>`. A knob nothing listens to needs no value in a preset.
    fn heard_knobs(&self, doc: &Value) -> BTreeSet<usize> {
        let graph: Value = serde_json::from_str(&self.json).unwrap_or_default();
        let read: Vec<&str> = [&graph["modulation"], &doc["modulation"]].into_iter().flat_map(|l| l.as_array().into_iter().flatten())
            .flat_map(|s| [s["quelle"].as_str(), s["via"].as_str()]).flatten().collect();
        self.knob_nodes().filter(|(id, nr)| {
            self.sources.contains(*id) || read.iter().any(|r| *r == format!("regler:k{nr}") || r.split('.').next() == Some(*id))
        }).map(|k| k.1).collect()
    }
    fn files(&self) -> Vec<&str> {
        self.nodes.iter().flat_map(|k| {
            k.datei.iter().chain(k.dateien.iter().flatten()).map(String::as_str)
                .chain(k.plaetze.iter().flatten().map(|p| p.datei.as_str()))
        }).collect()
    }
}

/// Sample files every machine gets from the repository (generated by code, or shipped). The VCSL packs and own cuts are not.
fn shipped_sample(dsp_repo: &Path, name: &str) -> bool {
    proben::AMIGA_DATEIEN.contains(&name) || proben::SPACE_DATEIEN.contains(&name)
        || ["feder-ir.f32", "orchester-schlag.f32", "orchester-schlag-schichten.f32"].contains(&name)
        || (name.ends_with(".phx") && dsp_repo.join("phoenix").join(name).is_file())
}

// ---- completeness ---------------------------------------------------------------------------------------------------

fn knob_nr(key: &str) -> Option<usize> { key.strip_prefix("knob").and_then(|n| n.parse().ok()) }

fn complete_modular(doc: &Value, sheet: &Sheet) -> Vec<String> {
    let mut bad = vec![];
    let graph: Value = serde_json::from_str(&sheet.json).unwrap_or_default();
    let names = &graph["regler_namen"];
    // a knob of the graph's `anfang` map (Velocity) may be left out: applying a preset puts it back to its start value
    let late = |nr: &usize| names[nr.to_string()].as_str().is_some_and(|n| graph["anfang"].get(n).is_some());
    let knobs = sheet.knobs();
    let empty = Map::new();
    let values = doc["werte"].as_object().unwrap_or(&empty);
    let heard = sheet.heard_knobs(doc);
    for nr in &knobs {
        let name = names[nr.to_string()].as_str().map_or(String::new(), |n| format!(" ({n})"));
        match values.get(&format!("knob{nr}")) {
            None if heard.contains(nr) && !late(nr) => bad.push(format!("the preset misses knob {nr}{name}: a track would keep its own value")),
            Some(v) if !v.as_f64().is_some_and(|x| (0.0..=1.0).contains(&x)) => bad.push(format!("knob {nr}{name} is {v}, not a number 0..1")),
            _ => {}
        }
    }
    for key in values.keys() {
        if !knob_nr(key).is_some_and(|n| knobs.contains(&n) && *key == format!("knob{n}")) {
            bad.push(format!("the preset sets {key}, which its graph does not have"));
        }
    }
    let effect = sheet.nodes.iter().any(|k| k.art == "eingang");
    if doc.get("stifte").is_some() && !sheet.nodes.iter().any(|k| k.art == "matrix") {
        bad.push("the preset sets pins (stifte), its graph has no patch field".into());
    }
    if effect && (doc.get("stifte").is_some() || doc.get("modulation").is_some()) {
        bad.push("an effect preset cannot carry pins or modulation: an insert stage drops them".into());
    }
    bad
}

fn complete_rb338(doc: &Value) -> Vec<String> {
    let mut bad = vec![];
    let empty = Map::new();
    let values = doc["werte"].as_object().unwrap_or(&empty);
    for d in defs() {
        let Some(v) = values.get(d.id) else {
            bad.push(format!("the preset misses {}: the track would keep its own value", d.id));
            continue;
        };
        let fits = match d.bereich {
            Bereich::Schalter => v.is_boolean(),
            Bereich::Linear { min, max } | Bereich::Ganz { min, max } | Bereich::Schief { min, max, .. } =>
                v.as_f64().is_some_and(|x| (x as f32) >= min - 1e-4 * min.abs() && (x as f32) <= max + 1e-4 * max.abs()),
        };
        if !fits { bad.push(format!("{} is {v}, outside the range of the device", d.id)); }
    }
    for key in values.keys() {
        if !IDS.contains(&key.as_str()) { bad.push(format!("the preset sets {key}, which the RB-338 does not have")); }
    }
    bad
}

// ---- the phrases ----------------------------------------------------------------------------------------------------

/// One take: a fresh device, notes at times (velocity 0 = release), an input signal for effects, and how long it is heard.
struct Take {
    code: &'static str,
    notes: Vec<(f32, u8, f32)>,
    /// level of the test signal fed into an effect during the first 0.5 s (0 = none)
    input: f32,
    /// length in seconds, a whole number of sections
    end: f32,
    /// play with one voice (a single note sounds the same and renders faster)
    one_voice: bool,
}

/// every drum of the `trommeln` map (GM): kicks, rim, snares, clap, toms, hats, cymbals, cowbell, clave
const KIT: [u8; 23] = [35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 53, 55, 56, 57, 59, 75];

fn note_take(code: &'static str, on: &[(f32, u8, f32)], off: &[(f32, u8)], end: f32, one_voice: bool) -> Take {
    let notes = on.iter().copied().chain(off.iter().map(|(t, n)| (*t, *n, 0.0))).collect();
    Take { code, notes, input: 0.0, end, one_voice }
}

/// drum hits every 0.25 s, each released after 0.125 s, then at least 0.5 s of tail
fn hits_take(code: &'static str, notes: &[u8], vel: f32) -> Take {
    let hits = notes.iter().enumerate().flat_map(|(i, n)| [(i as f32 * 0.25, *n, vel), (i as f32 * 0.25 + 0.125, *n, 0.0)]).collect();
    Take { code, notes: hits, input: 0.0, end: ((notes.len() as f32 * 0.25 + 0.5) * 10.0).ceil() / 10.0, one_voice: false }
}

fn phrase_drums(notes: &[u8]) -> Vec<Take> {
    if let [one] = notes {
        let hit = |code, vel| note_take(code, &[(0.0, *one, vel)], &[(0.125, *one)], 1.0, false);
        return vec![hit("hit", 1.0), hit("hitsoft", 0.35)];
    }
    let notes: &[u8] = if notes == [36, 38, 42] { &KIT } else { notes };
    vec![hits_take("kit", notes, 1.0), hits_take("kitsoft", &[36, 38, 42], 0.35)]
}

/// the input stops after 0.5 s; the loud take then follows the tail: repeats of an echo and a long reverb are heard late
fn phrase_effect() -> Vec<Take> {
    let take = |code, input, end| Take { code, notes: vec![(0.0, 48, 0.75), (0.5, 48, 0.0)], input, end, one_voice: false };
    vec![take("loud", 0.25, 4.0), take("soft", 0.04, 1.0)]
}

/// one note more than the graph has voices, the first one low and alone: whether a voice is stolen, and which one, shows
fn crowd_take(voices: usize) -> Take {
    let notes: Vec<u8> = std::iter::once(36).chain((48u8..).take(voices)).collect();
    let step = 0.6 / voices as f32;
    let on: Vec<(f32, u8, f32)> = notes.iter().enumerate().map(|(i, n)| (i as f32 * step, *n, 0.75)).collect();
    let off: Vec<(f32, u8)> = notes.iter().map(|n| (0.9, *n)).collect();
    note_take("crowd", &on, &off, 1.2, false)
}

fn phrase_pitched(voices: usize) -> Vec<Take> {
    let low = note_take("low", &[(0.0, 36, 1.0)], &[(0.5, 36)], 0.9, true);
    let mid = note_take("mid", &[(0.0, 60, 0.35)], &[(0.5, 60)], 0.9, true);
    // 880 Hz sits just under a band edge (891 Hz): a high note a few cents off moves across it
    let high = note_take("high", &[(0.0, 81, 0.75)], &[(0.5, 81)], 0.9, true);
    let third = if voices > 1 {
        let on = [(0.0, 48, 0.75), (0.0, 55, 0.75), (0.0, 60, 0.75), (0.0, 64, 0.75)];
        note_take("chord", &on, &[(1.5, 48), (1.5, 55), (1.5, 60), (1.5, 64)], 2.3, false)
    } else {
        // one voice: a legato line instead (glide), with the same long hold for slow envelopes
        note_take("line", &[(0.0, 48, 0.75), (0.5, 55, 0.75)], &[(0.55, 48), (1.5, 55)], 2.3, false)
    };
    let mut takes = vec![low, mid, high, third];
    if voices > 1 { takes.push(crowd_take(voices)); }
    takes
}

fn take_label(code: &str) -> &str {
    match code {
        "low" => "low note C2", "mid" => "middle note C4, soft", "high" => "high note A5", "chord" => "chord", "line" => "legato line",
        "crowd" => "more notes than voices", "kit" => "drum hits", "kitsoft" => "soft drum hits", "hit" => "drum hit",
        "hitsoft" => "soft drum hit", "loud" => "loud input", "soft" => "soft input",
        other => other,
    }
}

// ---- rendering ------------------------------------------------------------------------------------------------------

/// deterministic test signal of an effect: a saw and white noise, another pair on each side
fn test_signal() -> impl FnMut(usize) -> (f32, f32) {
    let mut reg: u32 = 0x2545_f491;
    let mut noise = move || {
        reg ^= reg << 13;
        reg ^= reg >> 17;
        reg ^= reg << 5;
        reg as f32 / u32::MAX as f32 - 0.5
    };
    let saw = |i: usize, hz: f32| (i as f32 * hz / SR).fract() * 2.0 - 1.0;
    move |i| (saw(i, 110.0) + noise(), saw(i, 111.0) + noise())
}

/// samples of a take: whole sections
fn length(take: &Take) -> usize { (take.end * SR / SECTION as f32).round() as usize * SECTION }

/// `disturb` scales velocities and effect input by 1 -+ a hair (0 = as written)
fn play<const N: usize>(p: &mut Programm<N>, take: &Take, disturb: f32) -> (Vec<f32>, Vec<f32>) {
    p.setze_takt(0.0, 2.0 / SR as f64); // 120 BPM
    let len = length(take);
    let mut notes = take.notes.clone();
    notes.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (mut next, mut signal) = (0, test_signal());
    let (mut l, mut r) = (Vec::with_capacity(len), Vec::with_capacity(len));
    for i in 0..len {
        while next < notes.len() && (notes[next].0 * SR) as usize <= i {
            let (_, n, vel) = notes[next];
            if vel > 0.0 { p.note_an(n, vel * (1.0 - disturb)) } else { p.note_aus(n) }
            next += 1;
        }
        if p.hat_eingang() {
            let (a, b) = signal(i);
            let g = if i < (0.5 * SR) as usize { take.input * (1.0 + disturb) } else { 0.0 };
            p.setze_eingang(a * g, b * g);
        }
        let (a, b) = p.sample_stereo();
        l.push(a);
        r.push(b);
    }
    (l, r)
}

/// Sets the preset's knobs, pins on a fresh program and plays one take.
fn play_preset<const N: usize>(p: &mut Programm<N>, doc: &Value, take: &Take, disturb: f32) -> Result<(Vec<f32>, Vec<f32>), String> {
    for (key, v) in doc["werte"].as_object().into_iter().flatten() {
        if let (Some(nr), Some(x)) = (knob_nr(key), v.as_f64()) {
            // a disturbance moves a knob towards the middle, an end stop stays: it often switches something off
            let x = x as f32;
            p.setze_regler(nr, if x <= 0.0 || x >= 1.0 { x } else if x < 0.5 { x + disturb } else { x - disturb });
        }
    }
    if let Some(pins) = doc["stifte"].as_array() {
        if p.stifte_grund(false, true) {
            for s in pins {
                let f = |i: usize| s[i].as_f64().unwrap_or(0.0) as f32;
                p.stift_sofort(f(0) as usize, f(1) as usize, f(2) as usize, f(3));
            }
        }
    }
    let out = play(p, take, disturb);
    if p.rettungen > 0 { return Err("the engine had to reset itself (NaN or infinity)".into()); }
    Ok(out)
}

fn render_modular(doc: &Value, sheet: &Sheet, drums: Option<&[u8]>, samples: Option<&Path>, disturb: f32) -> Result<String, String> {
    let mut graph: Value = serde_json::from_str(&sheet.json).map_err(|e| e.to_string())?;
    // the track's own modulation list replaces the graph's, as the core does it (arr_audio_cache.cpp bk_hole)
    if let Some(list) = doc["modulation"].as_array() {
        if list.is_empty() {
            graph.as_object_mut().map(|g| g.remove("modulation"));
        } else {
            graph["format"] = "baukasten/3".into();
            graph["modulation"] = Value::Array(list.clone());
        }
    }
    // the voice count first: fewer voices can sound the same in every phrase that fits into them
    let mut print = vec![format!("{VOICES}:{}", hex(&[sheet.voices.min(255) as u8]))];
    let takes = match drums {
        _ if sheet.nodes.iter().any(|k| k.art == "eingang") => phrase_effect(),
        Some(notes) => phrase_drums(notes),
        None => phrase_pitched(sheet.voices),
    };
    let full = graph.to_string();
    let single = {
        let mut g = graph.clone();
        g["stimmen"] = 1.into();
        g.to_string()
    };
    for take in takes {
        let json = if take.one_voice { &single } else { &full };
        let mut p = uebersetze_breit_mit_wurzel(json, SR, samples).map_err(|e| e.to_string())?;
        let (l, r) = je_breite!(mut p, q => play_preset(q, doc, &take, disturb))?;
        print.extend(levels(take.code, &l, &r));
    }
    Ok(print.join("|"))
}

fn render_rb338(doc: &Value) -> Result<String, String> {
    let v = &doc["werte"];
    let x = |k: &str| v[k].as_f64().unwrap_or(0.0) as f32;
    let params = StimmParams {
        rechteck: v["wellenform"].as_bool().unwrap_or(false), cutoff: x("cutoff"), resonanz: x("resonanz"), env_mod: x("env_mod"),
        decay_s: x("decay"), accent: x("accent"), tune: x("tune"),
    };
    let gain = v["lautstaerke"].as_f64().map_or_else(|| defs()[0].vorgabe, |g| g as f32);
    // (time, note, velocity, slide); velocity 1.0 is accented
    let takes: [(Take, bool); 3] = [
        (note_take("low", &[(0.0, 36, 1.0)], &[(0.5, 36)], 0.9, true), false),
        (note_take("mid", &[(0.0, 60, 0.35)], &[(0.5, 60)], 0.9, true), false),
        (note_take("line", &[(0.0, 36, 0.75), (0.5, 48, 0.75)], &[(1.5, 48)], 2.3, true), true),
    ];
    let mut print = vec![];
    for (take, slide) in takes {
        let mut voice = Stimme::default();
        let len = length(&take);
        let mut out = Vec::with_capacity(len);
        for i in 0..len {
            for (k, (t, n, vel)) in take.notes.iter().enumerate() {
                if (t * SR) as usize != i { continue; }
                if *vel > 0.0 { voice.an(*n, *vel, slide && k > 0) } else { voice.aus() }
            }
            out.push(voice.prozess(&params, SR) * gain);
        }
        if !out.iter().all(|s| s.is_finite()) { return Err("the voice delivers NaN or infinity".into()); }
        print.extend(levels(take.code, &out, &out));
    }
    Ok(print.join("|"))
}

// ---- the print ------------------------------------------------------------------------------------------------------

/// third octaves from 31.5 Hz to 16 kHz
const BANDS: usize = 28;
const FRAME: usize = 4096;
const HOP: usize = 1024;

fn band_hz(b: usize) -> f32 { 1000.0 * 2f32.powf((b as f32 - 15.0) / 3.0) }

fn band_name(b: usize) -> String {
    const HZ: [&str; BANDS] = ["31 Hz", "40 Hz", "50 Hz", "63 Hz", "80 Hz", "100 Hz", "125 Hz", "160 Hz", "200 Hz", "250 Hz", "315 Hz",
        "400 Hz", "500 Hz", "630 Hz", "800 Hz", "1 kHz", "1.25 kHz", "1.6 kHz", "2 kHz", "2.5 kHz", "3.15 kHz", "4 kHz", "5 kHz",
        "6.3 kHz", "8 kHz", "10 kHz", "12.5 kHz", "16 kHz"];
    HZ[b].to_string()
}

/// dB (RMS of full scale) as one byte in half-dB steps from -100 dB
fn to_byte(db: f64) -> u8 { ((db + 100.0) * 2.0).round().clamp(0.0, 255.0) as u8 }
fn to_db(byte: u8) -> f64 { byte as f64 / 2.0 - 100.0 }

/// the envelope has one step per 100 ms: short enough that a wobble or an attack does not average away
const SECTION: usize = SR as usize / 10;
/// band levels are taken over the first step alone (the attack), then over five steps each: single steps of single bands move
/// by themselves in noisy and chaotic sounds
const WINDOW: usize = 5;
/// bytes of one window: the bands of the left side, then of the right side
const BANDS_BOTH: usize = 2 * BANDS;
/// bytes of one envelope step: level left, level right, level of the mono sum
const STEP: usize = 3;
/// the token of a print that holds the voice count of the graph instead of levels
const VOICES: &str = "voices";
/// the token of a take's envelope is the take's code with this at the end
const ENVELOPE: char = '~';
/// a value that moves by itself (`record` finds them): not judged. No level reaches it, it would be +27.5 dB.
const UNJUDGED: u8 = 255;
/// how far `record` disturbs velocities, effect input and knobs (not those at an end stop) to find such values
const DISTURBANCES: [f32; 3] = [5e-7, 2e-6, 3e-6];
/// a value that moves by more than this share of its limit under a disturbance is not judged
const MOVES_SHARE: f64 = 0.3;

/// (first step, end) of every band window of a take of `steps` steps
fn windows(steps: usize) -> Vec<(usize, usize)> {
    let rest = (1..steps).step_by(WINDOW).map(|from| (from, (from + WINDOW).min(steps)));
    std::iter::once((0, 1.min(steps))).chain(rest).collect()
}

/// The two tokens of a take: band levels per window and side, and the envelope. A frame counts for the step its centre lies in.
fn levels(code: &str, l: &[f32], r: &[f32]) -> [String; 2] {
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(FRAME);
    let window: Vec<f32> = (0..FRAME).map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / FRAME as f32).cos()).collect();
    let norm = 2.0 / (FRAME as f64 * window.iter().map(|w| (*w as f64).powi(2)).sum::<f64>());
    let df = SR / FRAME as f32;
    // (bin, band, share of the bin inside the band)
    let mut shares = vec![];
    for b in 0..BANDS {
        let (lo, hi) = (band_hz(b) * 2f32.powf(-1.0 / 6.0), band_hz(b) * 2f32.powf(1.0 / 6.0));
        for k in 0..=FRAME / 2 {
            let part = (((k as f32 + 0.5) * df).min(hi) - ((k as f32 - 0.5) * df).max(lo)) / df;
            if part > 0.0 { shares.push((k, b, part as f64)); }
        }
    }
    let (mut input, mut spectrum) = (fft.make_input_vec(), fft.make_output_vec());
    let db = |power: f64| to_byte(10.0 * (power + 1e-12).log10());
    let steps = l.len() / SECTION;
    // band powers of every step and side, and how many frames they came from
    let mut power = vec![[[0f64; BANDS]; 2]; steps];
    let mut frames = vec![0usize; steps];
    for (step, (sides, count)) in power.iter_mut().zip(&mut frames).enumerate() {
        let (from, to) = (step * SECTION, (step + 1) * SECTION);
        for (side, sum) in [l, r].into_iter().zip(sides.iter_mut()) {
            *count = 0;
            for centre in (from.div_ceil(HOP) * HOP..to).step_by(HOP) {
                for (i, x) in input.iter_mut().enumerate() {
                    *x = (centre + i).checked_sub(FRAME / 2).and_then(|j| side.get(j)).copied().unwrap_or(0.0) * window[i];
                }
                fft.process(&mut input, &mut spectrum).expect("frame length");
                for (k, b, part) in &shares { sum[*b] += spectrum[*k].norm_sqr() as f64 * part * norm; }
                *count += 1;
            }
        }
    }
    let mut bands = vec![];
    for (from, to) in windows(steps) {
        let count = frames[from..to].iter().sum::<usize>().max(1) as f64;
        for side in 0..2 {
            bands.extend((0..BANDS).map(|b| db(power[from..to].iter().map(|p| p[side][b]).sum::<f64>() / count)));
        }
    }
    let mut envelope = vec![];
    for step in 0..steps {
        envelope.extend((0..2).map(|side| db(power[step][side].iter().sum::<f64>() / frames[step].max(1) as f64)));
        // a side turned upside down leaves every band of both sides as it was, and cancels here
        let range = step * SECTION..(step + 1) * SECTION;
        let mono: f64 = l[range.clone()].iter().zip(&r[range]).map(|(a, b)| ((*a as f64 + *b as f64) * 0.5).powi(2)).sum();
        envelope.push(db(mono / SECTION as f64));
    }
    [format!("{code}:{}", hex(&bands)), format!("{code}{ENVELOPE}:{}", hex(&envelope))]
}

fn hex(bytes: &[u8]) -> String { bytes.iter().map(|b| format!("{b:02x}")).collect() }

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len() / 2).filter_map(|i| u8::from_str_radix(s.get(2 * i..2 * i + 2)?, 16).ok()).collect()
}

/// limits of `compare`: the measurements are in `djk/ui/presets/DECISIONS.md`
const LEVEL_DB: f64 = 0.75;
const BAND_DB: f64 = 2.5;
const ENVELOPE_DB: f64 = 2.0;
/// values this far under the loudest one of the preset count as inaudible
const RANGE_DB: f64 = 45.0;
const SILENCE_DB: f64 = -80.0;

/// the tokens of a print as (code, bytes)
fn tokens(print: &str) -> Vec<(String, Vec<u8>)> {
    print.split('|').filter_map(|t| t.split_once(':')).map(|(c, h)| (c.to_string(), unhex(h))).collect()
}

/// loudest level of a print, in dB
fn loudest(print: &[(String, Vec<u8>)]) -> f64 {
    print.iter().filter(|t| t.0 != VOICES).flat_map(|t| &t.1).filter(|x| **x != UNJUDGED).map(|x| to_db(*x)).fold(-100.0, f64::max)
}

/// One value of a print: a band level of a window, the level of a window's side, or a level of an envelope step.
#[derive(Clone, Copy)]
enum Spot {
    Band { window: usize, side: usize, band: usize },
    Level { window: usize, side: usize },
    Envelope { step: usize, column: usize },
}

/// Every value of two prints of the same shape that differs by more than `share` of its limit: (token, value, difference).
/// A value marked in either print is not judged.
fn differences(a: &[(String, Vec<u8>)], b: &[(String, Vec<u8>)], share: f64) -> Vec<(usize, Spot, f64)> {
    let floor = (loudest(a).max(loudest(b)) - RANGE_DB).max(SILENCE_DB);
    let db = |x: u8| to_db(x).max(floor);
    let mut out = vec![];
    for (t, ((code, va), (_, vb))) in a.iter().zip(b).enumerate() {
        if code == VOICES { continue; }
        let judged = |i: usize| va[i] != UNJUDGED && vb[i] != UNJUDGED;
        if code.ends_with(ENVELOPE) {
            for i in (0..va.len()).filter(|i| judged(*i)) {
                let d = db(vb[i]) - db(va[i]);
                if d.abs() > ENVELOPE_DB * share { out.push((t, Spot::Envelope { step: i / STEP, column: i % STEP }, d)); }
            }
            continue;
        }
        for (start, side) in (0..va.len()).step_by(BANDS).map(|i| (i, i / BANDS % 2)) {
            let window = start / BANDS_BOTH;
            let (mut was, mut is, mut loud) = (0.0, 0.0, false);
            for i in (start..start + BANDS).filter(|i| judged(*i)) {
                let (x, y) = (db(va[i]), db(vb[i]));
                was += 10f64.powf(x / 10.0);
                is += 10f64.powf(y / 10.0);
                loud |= x > floor || y > floor;
                if (y - x).abs() > BAND_DB * share { out.push((t, Spot::Band { window, side, band: i - start }, y - x)); }
            }
            let d = 10.0 * (is / was).log10();
            if loud && d.abs() > LEVEL_DB * share { out.push((t, Spot::Level { window, side }, d)); }
        }
    }
    out
}

/// Marks in `print` what differs in one of `others`, renders of the same preset under a disturbance nobody hears: those values
/// move by themselves (noise, chaos in feedback) and would turn a protected preset red for another compiler.
fn leave_out_what_moves(print: &str, others: &[String]) -> String {
    let (a, mut marked) = (tokens(print), tokens(print));
    for other in others {
        for (t, value, _) in differences(&a, &tokens(other), MOVES_SHARE) {
            let range = match value {
                Spot::Band { window, side, band } => { let i = window * BANDS_BOTH + side * BANDS + band; i..i + 1 }
                Spot::Level { window, side } => { let i = window * BANDS_BOTH + side * BANDS; i..i + BANDS }
                Spot::Envelope { step, column } => { let i = step * STEP + column; i..i + 1 }
            };
            marked[t].1[range].fill(UNJUDGED);
        }
    }
    marked.iter().map(|(code, v)| format!("{code}:{}", hex(v))).collect::<Vec<_>>().join("|")
}

/// What a listener would notice between two prints of the same preset; empty when nothing.
pub fn compare(old: &str, new: &str) -> Vec<String> {
    let (a, b) = (tokens(old), tokens(new));
    let voices = |p: &[(String, Vec<u8>)]| p.iter().find(|t| t.0 == VOICES).and_then(|t| t.1.first().copied());
    let mut out = vec![];
    if let (Some(was), Some(is)) = (voices(&a), voices(&b)) {
        if was != is { out.push(format!("the graph has {is} voices, it had {was}")); }
    }
    let shape = |p: &[(String, Vec<u8>)]| p.iter().map(|(c, v)| (c.clone(), v.len())).collect::<Vec<_>>();
    if shape(&a) != shape(&b) {
        out.push("the test phrase is a different one now (the graph changed between mono, chords, drums or effect)".into());
        return out;
    }
    // (size, text), levels before bands
    let (mut level, mut band) = (vec![], vec![]);
    let all = differences(&a, &b, 1.0);
    let seconds = |from: usize, to: usize| format!("{:.1} to {:.1} s", from as f32 / 10.0, to as f32 / 10.0);
    let side_name = |side: usize| ["left", "right", "mono sum"][side];
    for (t, value, d) in &all {
        let code = a[*t].0.trim_end_matches(ENVELOPE);
        // the steps of the take: its envelope is the token itself or the one after its bands
        let envelope = if a[*t].0.ends_with(ENVELOPE) { *t } else { *t + 1 };
        let steps = a.get(envelope).map_or(0, |e| e.1.len() / STEP);
        let at = |window: usize| { let (from, to) = windows(steps)[window]; format!("{}, {}", take_label(code), seconds(from, to)) };
        match *value {
            Spot::Band { window, side, band: k } => band.push((d.abs(), format!("{}, {}: {} {d:+.1} dB", at(window), side_name(side), band_name(k)))),
            Spot::Level { window, side } => level.push((d.abs(), format!("{}, {}: level {d:+.1} dB", at(window), side_name(side)))),
            // the mono sum only where the sides do not show it: phase
            Spot::Envelope { step, column: 2 }
                if all.iter().any(|o| o.0 == *t && matches!(o.1, Spot::Envelope { step: s, column } if s == step && column < 2)) => {}
            Spot::Envelope { step, column } =>
                level.push((d.abs(), format!("{}, {}, {}: level {d:+.1} dB", take_label(code), seconds(step, step + 1), side_name(column)))),
        }
    }
    let worst = |mut v: Vec<(f64, String)>, keep: usize| {
        v.sort_by(|x, y| y.0.total_cmp(&x.0));
        let more = v.len().saturating_sub(keep);
        let mut out: Vec<String> = v.into_iter().take(keep).map(|x| x.1).collect();
        if more > 0 { out.push(format!("and {more} more like this")); }
        out
    };
    out.extend(worst(level, 3));
    out.extend(worst(band, 5));
    out
}

// ---- the list -------------------------------------------------------------------------------------------------------

/// One protected preset.
#[derive(Clone, Debug)]
pub struct Entry {
    pub id: String,
    pub date: String,
    pub hash: String,
    pub print: String,
}

impl Entry {
    fn line(&self) -> String {
        let q = |s: &str| Value::String(s.to_string()).to_string();
        format!("{{\"id\":{},\"date\":{},\"hash\":{},\"print\":{}}}", q(&self.id), q(&self.date), q(&self.hash), q(&self.print))
    }
}

/// The file of an entry: `<folder>/<device>/<slug>.json`.
fn entry_file(folder: &Path, id: &str) -> Result<PathBuf, String> {
    let plain = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    match id.strip_prefix("werk:").and_then(|r| r.split_once('/')) {
        Some((device, slug)) if plain(device) && plain(slug) => Ok(folder.join(device).join(format!("{slug}.json"))),
        _ => Err(format!("{id}: not werk:<device>/<slug>")),
    }
}

/// The list: one file per preset, so that branches which protect or accept different presets merge without a conflict, and two
/// that accept the same one get a conflict to decide. Sorted by id; missing folder = empty.
pub fn read_list(folder: &Path) -> Result<Vec<Entry>, String> {
    let mut files = vec![];
    files_ending(folder, ".json", &mut files);
    let mut out = vec![];
    for file in files {
        let text = std::fs::read_to_string(&file).map_err(|e| format!("{}: {e}", file.display()))?;
        let v: Value = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", file.display()))?;
        let get = |k: &str| v[k].as_str().map(str::to_string).ok_or_else(|| format!("{}: no {k}", file.display()));
        let e = Entry { id: get("id")?, date: get("date")?, hash: get("hash")?, print: get("print")? };
        if entry_file(folder, &e.id)? != file { return Err(format!("{}: holds the entry of {}", file.display(), e.id)); }
        out.push(e);
    }
    out.sort_by(|a: &Entry, b| a.id.cmp(&b.id));
    Ok(out)
}

/// Writes the file of each entry; other files stay as they are (to unprotect a preset, delete its file).
pub fn write_list(folder: &Path, entries: &[Entry]) -> Result<(), String> {
    for e in entries {
        let file = entry_file(folder, &e.id)?;
        let fail = |x: std::io::Error| format!("{}: {x}", file.display());
        std::fs::create_dir_all(file.parent().expect("a device folder")).map_err(fail)?;
        std::fs::write(&file, e.line() + "\n").map_err(fail)?;
    }
    Ok(())
}

// ---- one protected preset -------------------------------------------------------------------------------------------

/// FNV-1a 64: notices any change, it is no protection against intent
fn fnv(bytes: &[u8]) -> String {
    format!("{:016x}", bytes.iter().fold(0xcbf29ce484222325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3)))
}

/// JSON with sorted keys and every number as a float: the same settings give the same text however the file is laid out
fn canonical(v: &Value) -> String {
    let list = |parts: Vec<String>| parts.join(",");
    match v {
        Value::Number(n) => format!("{:?}", n.as_f64().unwrap_or(f64::NAN)),
        Value::Array(a) => format!("[{}]", list(a.iter().map(canonical).collect())),
        Value::Object(o) => {
            let sorted: BTreeMap<_, _> = o.iter().collect();
            format!("{{{}}}", list(sorted.iter().map(|(k, v)| format!("{k:?}:{}", canonical(v))).collect()))
        }
        other => other.to_string(),
    }
}

/// Hash of what reaches the sound: device, graph, values, pins, modulation. Words about the preset, tags, dates and the layout
/// of the file are free.
fn settings_hash(doc: &Value) -> String {
    fnv(["geraet", "graph", "werte", "stifte", "modulation"].map(|k| canonical(&doc[k])).join(";").as_bytes())
}

/// Folder and device of a factory id `werk:<device>/<slug>`.
fn preset_file(roots: &Roots, id: &str) -> Result<(PathBuf, &'static str), String> {
    let rest = id.strip_prefix("werk:").ok_or_else(|| format!("{id}: only factory presets (werk:) are in the repository"))?;
    let (device, slug) = rest.split_once('/').ok_or_else(|| format!("{id}: not werk:<device>/<slug>"))?;
    let (device, folder) = match device {
        "baukasten" => ("baukasten", "modular"),
        "rb338" => ("rb338", "rb338"),
        other => return Err(format!("{id}: the device {other} has no sound print yet (only baukasten and rb338)")),
    };
    if slug.is_empty() || !slug.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
        return Err(format!("{id}: {slug} is no preset slug"));
    }
    Ok((roots.factory.join(folder).join(format!("{slug}{SUFFIX}")), device))
}

/// The sample root, generated only when a graph reads a file.
fn samples(sheet: &Sheet) -> Option<PathBuf> { (!sheet.files().is_empty()).then(lautheit::proben_wurzel) }

fn parse(bytes: &[u8]) -> Result<Value, String> { serde_json::from_slice(bytes).map_err(|e| format!("the preset file is not JSON: {e}")) }

/// drum notes per graph (the roster of the loudness rule)
fn drum_notes(dsp: &Path, graph: &str) -> Option<Vec<u8>> { lautheit::roster_in(dsp).into_iter().find(|e| e.id == graph)?.trommel }

/// Completeness first (every complaint at once), then the print (`disturb` 0 = the preset as it is; the RB-338 voice has no
/// noise and no feedback, it ignores it).
fn print_of(roots: &Roots, id: &str, device: &str, doc: &Value, disturb: f32) -> Result<String, String> {
    if doc["geraet"].as_str() != Some(device) { return Err(format!("{id}: the file is a preset of {}", doc["geraet"])); }
    if device == "rb338" {
        let bad = complete_rb338(doc);
        return if bad.is_empty() { render_rb338(doc) } else { Err(bad.join("\n")) };
    }
    let graph = doc["graph"].as_str().ok_or("the preset names no graph")?;
    let sheet = read_sheet(&graph_file(&roots.dsp, graph)?)?;
    let mut bad = complete_modular(doc, &sheet);
    for f in sheet.files().iter().filter(|f| !shipped_sample(&lautheit::wurzel_crate(), f)) {
        bad.push(format!("the graph {graph} reads {f}, which is not in the repository (it only exists on a machine that built it)"));
    }
    if !bad.is_empty() { return Err(bad.join("\n")); }
    let drums = drum_notes(&roots.dsp, graph);
    render_modular(doc, &sheet, drums.as_deref(), samples(&sheet).as_deref(), disturb)
}

fn today() -> String {
    // SAFETY: time() with a null pointer only returns the time, localtime_r writes into the struct it is given
    let tm = unsafe {
        let now = libc::time(std::ptr::null_mut());
        let mut tm: libc::tm = std::mem::zeroed();
        libc::localtime_r(&now, &mut tm);
        tm
    };
    format!("{:04}-{:02}-{:02}", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday)
}

/// The entry of a preset as it is now; `Err` says why it cannot be protected.
pub fn record(roots: &Roots, id: &str) -> Result<Entry, String> {
    let (file, device) = preset_file(roots, id)?;
    let bytes = std::fs::read(&file).map_err(|e| format!("{id}: {}: {e}", file.display()))?;
    let doc = parse(&bytes)?;
    let print = print_of(roots, id, device, &doc, 0.0)?;
    if loudest(&tokens(&print)) <= SILENCE_DB { return Err(format!("{id} is silent in the test phrase")); }
    let disturbed: &[f32] = if device == "rb338" { &[] } else { &DISTURBANCES };
    let others = disturbed.iter().map(|d| print_of(roots, id, device, &doc, *d)).collect::<Result<Vec<_>, _>>()?;
    let print = leave_out_what_moves(&print, &others);
    Ok(Entry { id: id.to_string(), date: today(), hash: settings_hash(&doc), print })
}

/// What is wrong with a protected preset today; empty when nothing.
pub fn check(roots: &Roots, e: &Entry) -> Vec<String> {
    let run = || -> Result<Vec<String>, String> {
        let (file, device) = preset_file(roots, &e.id)?;
        let bytes = std::fs::read(&file).map_err(|_| format!("the preset file is gone: {}", file.display()))?;
        let doc = parse(&bytes)?;
        let changed = settings_hash(&doc) != e.hash;
        let sound = compare(&e.print, &print_of(roots, &e.id, device, &doc, 0.0)?);
        let mut bad = vec![];
        if !sound.is_empty() { bad.push(format!("the sound changed:\n    {}", sound.join("\n    "))); }
        if changed {
            let same = if sound.is_empty() { " (the sound did not change)" } else { "" };
            bad.push(format!("the settings of the preset changed since it was protected{same}"));
        }
        Ok(bad)
    };
    run().unwrap_or_else(|m| vec![m])
}

/// at most this many render threads: the gate runs other test binaries beside this one
const THREADS: usize = 4;

fn parallel<T: Sync, U: Send>(items: &[T], f: impl Fn(&T) -> U + Sync) -> Vec<U> {
    let next = std::sync::atomic::AtomicUsize::new(0);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).min(THREADS);
    let done = std::sync::Mutex::new(BTreeMap::new());
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let Some(item) = items.get(i) else { break };
                let out = f(item);
                done.lock().unwrap().insert(i, out);
            });
        }
    });
    done.into_inner().unwrap().into_values().collect()
}

/// The entries of several presets, in the order of the ids: recording renders each preset several times, so side by side.
pub fn record_all(roots: &Roots, ids: &[String]) -> Vec<Result<Entry, String>> { parallel(ids, |id| record(roots, id)) }

/// Every entry that is not fine, with what is wrong.
pub fn check_all(roots: &Roots, entries: &[Entry]) -> Vec<(String, Vec<String>)> {
    parallel(entries, |e| (e.id.clone(), check(roots, e))).into_iter().filter(|(_, bad)| !bad.is_empty()).collect()
}

/// The failure message of the guard.
pub fn report(failed: &[(String, Vec<String>)]) -> String {
    let mut out = format!("{} protected preset(s) no longer match what was recorded.\n", failed.len());
    for (id, bad) in failed {
        out.push_str(&format!("\n{id}\n  {}\n", bad.join("\n  ")));
    }
    let ids: Vec<&str> = failed.iter().map(|f| f.0.as_str()).collect();
    out.push_str(&format!("\nNot wanted: undo the change to the preset or its graph.\nWanted: accept the new state, in djk/instruments:\n  \
        cargo run --release -p baukasten_dsp --example preset_guard -- accept {}\n", ids.join(" ")));
    out
}

// ---- tables of any folder -------------------------------------------------------------------------------------------

/// One preset of a table: its place in the folder and its print, or why there is none.
#[derive(Clone, Debug)]
pub struct Row {
    pub id: String,
    pub print: Result<String, String>,
}

impl Row {
    pub fn line(&self) -> String {
        let q = |s: &str| Value::String(s.to_string()).to_string();
        let (key, text) = match &self.print { Ok(p) => ("print", p), Err(e) => ("error", e) };
        format!("{{\"id\":{},\"{key}\":{}}}", q(&self.id), q(text))
    }
}

pub fn read_table(text: &str) -> Result<Vec<Row>, String> {
    text.lines().filter(|l| !l.trim().is_empty()).map(|line| {
        let v: Value = serde_json::from_str(line).map_err(|e| e.to_string())?;
        let id = v["id"].as_str().ok_or("a line without id")?.to_string();
        let print = v["print"].as_str().map(str::to_string).ok_or_else(|| v["error"].as_str().unwrap_or("no print").to_string());
        Ok(Row { id, print })
    }).collect()
}

/// every file under `dir` whose name ends in `suffix`, hidden ones left out
fn files_ending(dir: &Path, suffix: &str, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = e.path();
        if e.file_name().to_string_lossy().starts_with('.') { continue; }
        if path.is_dir() { files_ending(&path, suffix, out) } else if path.to_string_lossy().ends_with(suffix) { out.push(path) }
    }
}

fn row_print(graphs: Graphs, file: &Path) -> Result<String, String> {
    let doc = parse(&std::fs::read(file).map_err(|e| e.to_string())?)?;
    match doc["geraet"].as_str() {
        Some("rb338") => render_rb338(&doc),
        Some("baukasten") => {
            let graph = doc["graph"].as_str().ok_or("the preset names no graph")?;
            match graphs {
                Graphs::Repo(dsp) => {
                    let sheet = read_sheet(&graph_file(dsp, graph)?)?;
                    render_modular(&doc, &sheet, drum_notes(dsp, graph).as_deref(), samples(&sheet).as_deref(), 0.0)
                }
                Graphs::Folder(dir) => {
                    let sheet = read_sheet(&dir.join(format!("{graph}.json")))?;
                    // the phrase follows the register of the repository, so both states play the same one
                    render_modular(&doc, &sheet, drum_notes(&lautheit::wurzel_crate(), graph).as_deref(), Some(&dir.join("samples")), 0.0)
                }
            }
        }
        other => Err(format!("no sound print for the device {}", other.unwrap_or("?"))),
    }
}

/// The table of every preset file under `folder`, factory or user presets. Graphs come from the repository, or from the graph
/// folder of an installed studio (`graph_folder`), so that the state before an update can be compared with the one after.
pub fn table(roots: &Roots, folder: &Path, graph_folder: Option<&Path>) -> Vec<Row> {
    let mut files = vec![];
    files_ending(folder, SUFFIX, &mut files);
    files.sort();
    let graphs = graph_folder.map_or(Graphs::Repo(&roots.dsp), Graphs::Folder);
    parallel(&files, |f| {
        let id = f.strip_prefix(folder).unwrap_or(f).to_string_lossy().trim_end_matches(SUFFIX).to_string();
        Row { id, print: row_print(graphs, f) }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trommeln::waehle;

    /// a wobble twice as fast has the same level in every half second: only the 100 ms envelope sees it
    #[test]
    fn a_tremolo_twice_as_fast_is_seen() {
        let print = |rate: f32| {
            let signal: Vec<f32> = (0..(1.6 * SR) as usize).map(|i| {
                let t = i as f32 / SR;
                0.2 * (std::f32::consts::TAU * 440.0 * t).sin() * (1.0 + 0.6 * (std::f32::consts::TAU * rate * t).sin())
            }).collect();
            levels("low", &signal, &signal).join("|")
        };
        assert_eq!(compare(&print(2.0), &print(2.0)), Vec::<String>::new());
        let seen = compare(&print(2.0), &print(4.0));
        // only envelope lines: a single step of 100 ms, no band and no window
        assert!(seen.iter().any(|line| line.starts_with("low note C2, 0.3 to 0.4 s, left: level ")), "{seen:?}");
        assert!(seen.iter().all(|line| line.contains(": level ") || line.starts_with("and ")), "{seen:?}");
    }

    /// every drum the `trommeln` block can play, on both machines, is struck by the kit phrase
    #[test]
    fn the_kit_phrase_strikes_every_drum() {
        for modell in [0u8, 1] {
            for note in 35..=127 {
                let Some(drum) = waehle(note, modell) else { continue };
                assert!(KIT.iter().any(|k| waehle(*k as i32, modell) == Some(drum)), "model {modell}, note {note}: {drum:?} is never struck");
            }
        }
    }

    /// which voice is stolen, and whether one is at all, shows only with more notes held than the graph has voices
    #[test]
    fn the_phrase_holds_more_notes_than_the_graph_has_voices() {
        for voices in [2, 4, 8, 12, 16, 32] {
            let most = phrase_pitched(voices).iter().map(|t| {
                let on: BTreeSet<u8> = t.notes.iter().filter(|n| n.2 > 0.0).map(|n| n.1).collect();
                let last_on = t.notes.iter().filter(|n| n.2 > 0.0).map(|n| n.0).fold(0.0, f32::max);
                assert!(t.notes.iter().filter(|n| n.2 == 0.0).all(|n| n.0 > last_on) || on.len() <= voices, "released before all are held");
                on.len()
            }).max().unwrap();
            assert!(most > voices, "{voices} voices: at most {most} notes");
        }
    }
}

/// What differs between two tables, one line per preset.
pub fn compare_tables(old: &[Row], new: &[Row]) -> Vec<String> {
    let map = |rows: &[Row]| rows.iter().map(|r| (r.id.clone(), r.print.clone())).collect::<BTreeMap<_, _>>();
    let (a, b) = (map(old), map(new));
    let ids: BTreeSet<&String> = a.keys().chain(b.keys()).collect();
    ids.into_iter().filter_map(|id| match (a.get(id), b.get(id)) {
        (Some(Ok(x)), Some(Ok(y))) => {
            let d = compare(x, y);
            (!d.is_empty()).then(|| format!("{id}: {}", d.join("; ")))
        }
        (Some(Err(_)), Some(Err(_))) => None,
        (Some(Ok(_)), Some(Err(e))) => Some(format!("{id}: no sound any more: {e}")),
        (Some(Err(_)), Some(Ok(_))) => Some(format!("{id}: has a sound only in the second table")),
        (Some(_), None) => Some(format!("{id}: only in the first table")),
        _ => Some(format!("{id}: only in the second table")),
    }).collect()
}
