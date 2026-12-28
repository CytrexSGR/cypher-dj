//! Shared by `render_hash.rs` and `zweige.rs`: every example graph, a sample root for the graphs that name files, and the fixed
//! play script that both tests render.
#![allow(dead_code)]
use baukasten_dsp::{uebersetze_mit_wurzel, Programm, REGLER};
use std::path::{Path, PathBuf};

pub const SR: f32 = 48_000.0;

/// every graph file: `beispiele/*.json` and `demos/recipes/*.json` (without the manifest), sorted by relative path
pub fn graphen() -> Vec<(String, String)> {
    let basis = Path::new(env!("CARGO_MANIFEST_DIR")).join("demos");
    let mut v = Vec::new();
    for dir in [basis.clone(), basis.join("recipes")] {
        let mut dateien: Vec<PathBuf> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path())
            .filter(|p| p.extension().map_or(false, |e| e == "json") && p.file_name().unwrap() != "MANIFEST.json").collect();
        dateien.sort();
        for p in dateien {
            let rel = p.strip_prefix(&basis).unwrap().to_string_lossy().to_string();
            v.push((rel, std::fs::read_to_string(&p).unwrap()));
        }
    }
    v
}

/// sample root with the files the example graphs name (generated, deterministic)
pub fn wurzel() -> PathBuf {
    static W: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
    W.get_or_init(|| {
        let w = std::env::temp_dir().join(format!("bk-render-hash-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        let bytes = |d: &[f32]| d.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>();
        std::fs::write(w.join("feder-ir.f32"), bytes(&baukasten_dsp::proben::feder_ir(48_000.0))).unwrap();
        baukasten_dsp::proben::schreibe_amiga_werk(&w);
        baukasten_dsp::proben::schreibe_vcsl_werk(&w);   // the acoustic key graphs read their packs
        baukasten_dsp::proben::schreibe_space_werk(&w);   // fx-space and its three rooms read their impulse response
        let sch: Vec<f32> = (0..96_000usize).flat_map(|i| { let v = 0.3 * (i as f32 * 0.05).sin() * (-(i as f32) / 20_000.0).exp(); [v, v] }).collect();
        std::fs::write(w.join("orchester-schlag-schichten.f32"), bytes(&sch)).unwrap();
        // synth-phoenix reads the shipped partial files (phoenix/*.phx)
        for q in std::fs::read_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("phoenix")).unwrap().flatten().filter(|q| q.path().extension().is_some_and(|x| x == "phx")) {
            std::fs::copy(q.path(), w.join(q.file_name())).unwrap();
        }
        w
    }).clone()
}

pub fn lade(json: &str) -> Result<Programm, String> {
    uebersetze_mit_wurzel(json, SR, Some(&wurzel())).map_err(|e| format!("{e}"))
}

fn fnv(h: &mut u64, x: f32) {
    for b in x.to_bits().to_le_bytes() {
        *h ^= b as u64;
        *h = h.wrapping_mul(0x100_0000_01b3);
    }
}

/// `None` = the graph's own start position of every knob
pub const EINSTELLUNGEN: [Option<f32>; 6] = [None, Some(0.0), Some(0.2), Some(0.5), Some(0.8), Some(1.0)];

/// The fixed script: a chord, two note-offs, a new note, all-off; an effect graph gets a sine as input. The knobs are set
/// once before the first sample (`knopf`) and never moved, so no `wahl` changes its position. Returns the interleaved stereo output.
pub fn spiele(p: &mut Programm, knopf: Option<f32>) -> Vec<f32> {
    p.setze_takt(0.0, 2.0 / SR as f64);
    if let Some(k) = knopf {
        // the knob `Velocity` came after the references were taken: it stays at its start value, where it changes no sample
        let late: Vec<usize> = p.regler_namen.iter().filter(|(_, n)| n.as_str() == "Velocity").map(|(nr, _)| *nr).collect();
        for nr in 1..=REGLER { if !late.contains(&nr) { p.setze_regler(nr, k); } }
    }
    let mut aus = Vec::with_capacity(2 * 26_000);
    let mut zaehler = 0usize;
    let mut block = |p: &mut Programm, n: usize, aus: &mut Vec<f32>| {
        for _ in 0..n {
            if p.hat_eingang() {
                let x = ((zaehler as f32) * 0.05).sin() * 0.5;
                p.setze_eingang(x, x);
                zaehler += 1;
            }
            let (l, r) = p.sample_stereo();
            aus.push(l);
            aus.push(r);
        }
    };
    for n in [45u8, 52, 57, 61] { p.note_an(n, 0.8); }
    block(p, 8_000, &mut aus);
    p.note_aus(52);
    p.note_aus(61);
    block(p, 6_000, &mut aus);
    p.note_an(66, 1.0);
    block(p, 8_000, &mut aus);
    p.alle_aus();
    block(p, 4_000, &mut aus);
    aus
}

pub fn fingerabdruck(x: &[f32]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    x.iter().for_each(|v| fnv(&mut h, *v));
    h
}

/// Renders `json` with `spiele` at each setting and asserts the fingerprint. On a mismatch every actual line is printed as
/// `PIN <name> <setting> <hash>` before the failure: that output is how a node writes its pin.
pub fn pin_pruefen(name: &str, json: &str, erwartet: &[(Option<f32>, u64)]) {
    let ist: Vec<(Option<f32>, u64)> = erwartet.iter().map(|(k, _)| {
        let mut p = lade(json).unwrap_or_else(|e| panic!("{name}: {e}"));
        (*k, fingerabdruck(&spiele(&mut p, *k)))
    }).collect();
    if ist != erwartet {
        for (k, h) in &ist { println!("PIN {name} {k:?} {h:#018x}"); }
        panic!("{name}: render fingerprint differs from the pin");
    }
}

/// A start table as the panel pushes it after loading: `(knob number, position)`, set before the first sample.
pub type Start = Vec<(usize, f32)>;

/// A start table given as a plain list: entry `i` is the position of knob `i + 1`.
pub fn start_liste(positionen: &[f32]) -> Start {
    positionen.iter().enumerate().map(|(i, &v)| (i + 1, v)).collect()
}

/// The start table a panel file carries: the `default` of every control that binds a knob (`kN`), as a position (a selector holds
/// an option index, its position is `index / (options - 1)`; a control without a default starts at 0.5).
pub fn panel_start(name: &str) -> Start {
    let pfad = Path::new(env!("CARGO_MANIFEST_DIR")).join("paneele").join(format!("{name}.json"));
    let panel: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&pfad).unwrap_or_else(|e| panic!("{}: {e}", pfad.display()))).unwrap();
    let mut t: Start = Vec::new();
    for s in panel["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let Some(nr) = c["bind"]["param"].as_str().and_then(|p| p.strip_prefix('k')).and_then(|n| n.parse::<usize>().ok()) else { continue };
            let d = c["default"].as_f64().unwrap_or(0.5);
            let pos = match c["type"].as_str().unwrap_or("") {
                "selector" => d / (c["options"].as_array().unwrap().len() as f64 - 1.0),
                _ => d,
            };
            t.push((nr, pos as f32));
        }
    }
    t
}

/// `spiele` with the start table set before the first sample (the third mode next to `None` and one uniform value).
pub fn spiele_start(p: &mut Programm, start: &[(usize, f32)]) -> Vec<f32> {
    for &(nr, v) in start { p.setze_regler(nr, v); }
    spiele(p, None)
}

/// Renders `json` with the start table and asserts the fingerprint; on a mismatch the actual line is printed as `PIN <name> start <hash>`.
pub fn pin_start(name: &str, json: &str, start: &[(usize, f32)], erwartet: u64) {
    let mut p = lade(json).unwrap_or_else(|e| panic!("{name}: {e}"));
    let h = fingerabdruck(&spiele_start(&mut p, start));
    if h != erwartet {
        println!("PIN {name} start {h:#018x}");
        panic!("{name}: render fingerprint at the start table differs from the pin");
    }
}
