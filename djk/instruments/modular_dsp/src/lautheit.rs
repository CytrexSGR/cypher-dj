//! The one loudness measure of the factory instruments (spec docs/superpowers/specs/2026-12-04-instrument-loudness.md, "The rule").
//! Offline only: tests, `examples/lautheit_tabelle.rs` and the builders' checks call it, no node does.
//!
//! Measure: BS.1770 K-weighting (48 kHz coefficients), UNGATED mean power of both channels over a window,
//! `L = -0.691 + 10 log10(power)`. Pitched graphs play C3 then C4 (2.0 s from each onset), the two windows are averaged in power;
//! drum graphs play two bars at 120 BPM and are measured over the 4 s of the pattern. In-crate renderer, 48 kHz, no track, no master.
use crate::{uebersetze_mit_wurzel, Programm};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const SR: f32 = 48_000.0;
/// velocity of the reference phrase (MIDI 100)
const VEL_PHRASE: f32 = 100.0 / 127.0;
/// the chord of the bound: A2 C#3 E3 A3 C#4 E4 A4 C#5
pub const AKKORD: [u8; 8] = [45, 49, 52, 57, 61, 64, 69, 73];
/// seconds of one drum pattern (two bars at 120 BPM)
const MUSTER_S: f32 = 4.0;

/// K-weighting (ITU-R BS.1770, coefficients for 48 kHz): high shelf, then 38 Hz high-pass
pub fn k_gewicht(x: &[f32]) -> Vec<f64> {
    let bq = |x: &[f64], b: [f64; 3], a: [f64; 2]| {
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        x.iter().map(|v| { let o = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = *v; y2 = y1; y1 = o; o }).collect::<Vec<f64>>()
    };
    let v: Vec<f64> = x.iter().map(|v| *v as f64).collect();
    let s1 = bq(&v, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]);
    bq(&s1, [1.0, -2.0, 1.0], [-1.99004745483398, 0.99007225036621])
}

fn lufs_aus_leistung(z: f64) -> f64 { -0.691 + 10.0 * z.max(1e-20).log10() }

/// mean power of both K-weighted channels over `[von, von + n)` (sum of the two channel means, as in BS.1770)
fn leistung(kl: &[f64], kr: &[f64], von: usize, n: usize) -> f64 {
    let bis = (von + n).min(kl.len());
    let von = von.min(bis);
    let n = (bis - von).max(1) as f64;
    let ms = |x: &[f64]| x[von..bis].iter().map(|v| v * v).sum::<f64>() / n;
    ms(kl) + ms(kr)
}

/// Ungated loudness of `[von, von + n)` of both channels in LUFS (the filter runs over the whole signal first)
pub fn lufs_fenster(l: &[f32], r: &[f32], von: usize, n: usize) -> f64 {
    lufs_aus_leistung(leistung(&k_gewicht(l), &k_gewicht(r), von, n))
}

/// sample peak of both channels in dBFS
pub fn spitze_db(l: &[f32], r: &[f32]) -> f64 {
    let m = l.iter().chain(r).fold(0f32, |m, v| m.max(v.abs())) as f64;
    20.0 * m.max(1e-12).log10()
}

fn lauf(p: &mut Programm, s: f32, l: &mut Vec<f32>, r: &mut Vec<f32>) {
    for _ in 0..(s * SR) as usize { let (a, b) = p.sample_stereo(); l.push(a); r.push(b); }
}

/// the pitched phrase: C3 held 2 s, then C4 held 2 s; both channels
fn render_tonal(p: &mut Programm, vel: f32) -> (Vec<f32>, Vec<f32>) {
    p.setze_takt(0.0, 2.0 / SR as f64); // 120 BPM
    let (mut l, mut r) = (vec![], vec![]);
    for n in [60u8, 72] {
        p.note_an(n, vel);
        lauf(p, 2.0, &mut l, &mut r);
        p.note_aus(n);
    }
    (l, r)
}

/// Loudness of the pitched reference phrase: C3 then C4 held 2 s each, velocity 100, power mean of the two 2.0 s windows.
pub fn phrase_tonal(p: &mut Programm) -> f64 {
    let (l, r) = render_tonal(p, VEL_PHRASE);
    let (kl, kr) = (k_gewicht(&l), k_gewicht(&r));
    let w = (2.0 * SR) as usize;
    lufs_aus_leistung((leistung(&kl, &kr, 0, w) + leistung(&kl, &kr, w, w)) / 2.0)
}

/// The reference phrase of an entry at any velocity (MIDI 0..127), both channels: the drum pattern when `trommel` names its
/// notes, else the pitched phrase. Its loudness at velocity 100 over the whole signal is the number of the rule.
pub fn phrase_signal(p: &mut Programm, trommel: Option<&[u8]>, velocity: u8) -> (Vec<f32>, Vec<f32>) {
    // the core's own arithmetic (generator.cpp: vel / 127)
    let vel = velocity as f32 / 127.0;
    match trommel {
        Some(noten) => render_drums(p, noten, vel),
        None => render_tonal(p, vel),
    }
}

/// The drum pattern, two bars at 120 BPM (4 s, the notes released a 16th after the strike). `noten` = `[kick, snare, hat]`: kick on
/// every quarter, snare on 2 and 4, hat on every eighth. One note only (a one-sound graph): that note on every quarter.
fn render_drums(p: &mut Programm, noten: &[u8], vel: f32) -> (Vec<f32>, Vec<f32>) {
    p.setze_takt(0.0, 2.0 / SR as f64);
    let (mut l, mut r) = (vec![], vec![]);
    let achtel = (0.25 * SR) as usize;
    for i in 0..(MUSTER_S / 0.25) as usize {
        let mut an: Vec<u8> = vec![];
        if let [kick, snare, hat] = noten {
            if i % 2 == 0 { an.push(*kick); }
            if i % 4 == 2 { an.push(*snare); }
            an.push(*hat);
        } else if i % 2 == 0 {
            an.push(noten[0]);
        }
        for n in &an { p.note_an(*n, vel); }
        for k in 0..achtel {
            if k == (0.125 * SR) as usize { for n in &an { p.note_aus(*n); } }
            let (a, b) = p.sample_stereo();
            l.push(a);
            r.push(b);
        }
    }
    (l, r)
}

/// Loudness of the drum reference pattern over its 4 s (velocity 100).
pub fn phrase_drums(p: &mut Programm, noten: &[u8]) -> f64 {
    let (l, r) = render_drums(p, noten, VEL_PHRASE);
    lufs_fenster(&l, &r, 0, l.len())
}

/// Sample peak in dBFS of the drum pattern at velocity 127.
pub fn drums_spitze_db(p: &mut Programm, noten: &[u8]) -> f64 {
    let (l, r) = render_drums(p, noten, 1.0);
    spitze_db(&l, &r)
}

/// Sample peak in dBFS of the chord bound: eight notes at velocity 127 held 1 s, 1 s tail; `einstimmig`: C3 alone.
pub fn akkord_spitze_db(p: &mut Programm, einstimmig: bool) -> f64 { held_peak_db(p, einstimmig, 0, 1.0) }

/// The same chord moved by `shift` semitones, its keys down for `seconds`: a sound that swells, or one that is loud in another
/// register, passes the bound above and clips later.
pub fn held_peak_db(p: &mut Programm, einstimmig: bool, shift: i8, seconds: f32) -> f64 {
    p.setze_takt(0.0, 2.0 / SR as f64);
    let base: &[u8] = if einstimmig { &[60] } else { &AKKORD };
    let notes: Vec<u8> = base.iter().map(|n| n.saturating_add_signed(shift)).collect();
    let (mut l, mut r) = (vec![], vec![]);
    for n in &notes { p.note_an(*n, 1.0); }
    lauf(p, seconds, &mut l, &mut r);
    for n in &notes { p.note_aus(*n); }
    lauf(p, 1.0, &mut l, &mut r);
    spitze_db(&l, &r)
}

/// The typical line of the RAWLINE voice, loudness (LUFS) and peak (dBFS): sixteen steps in the low register, four accents (k25), two slides (k26), 125 BPM,
/// gate 0.5 of a step, 0.3 s of tail. Its presets are trimmed on it: the held notes of `phrase_tonal` fall through the amplifier decay and read 7 to 14 dB low.
pub fn rawline_linie(p: &mut Programm) -> (f64, f64) {
    p.setze_takt(0.0, 125.0 / 60.0 / SR as f64);
    let noten = [36u8, 36, 48, 36, 39, 36, 43, 36, 36, 48, 36, 39, 36, 41, 43, 36];
    let (akzent, slide) = ([3usize, 7, 10, 14], [5usize, 12]);
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let mut y = Vec::new();
    for (i, &n) in noten.iter().enumerate() {
        p.setze_regler(25, akzent.contains(&i) as u8 as f32);
        p.setze_regler(26, slide.contains(&i) as u8 as f32);
        p.note_an(n, 0.8);
        for s in 0..schritt {
            if s == schritt / 2 && !(i + 1 < noten.len() && slide.contains(&(i + 1))) { p.note_aus(n); }
            let (l, r) = p.sample_stereo();
            y.push(0.5 * (l + r));
        }
    }
    for _ in 0..(0.3 * SR as f64) as usize {
        let (l, r) = p.sample_stereo();
        y.push(0.5 * (l + r));
    }
    (lufs_fenster(&y, &y, 0, y.len()), spitze_db(&y, &y))
}

/// target, window and bound (`lautheit.json`)
#[derive(Clone, Copy, Debug)]
pub struct Regel {
    pub ziel_lufs: f64,
    pub fenster_db: f64,
    pub akkord_spitze_dbfs: f64,
}

/// Linear output factor that brings `gemessen` (LUFS) to the target; lowered when the chord peak `akkord_db` (dBFS) would then pass
/// the bound. The second value is true when the bound cut it (reason `akkord`). Never a limiter: a plain gain.
pub fn trim(gemessen: f64, akkord_db: f64, regel: &Regel) -> (f64, bool) {
    let db = regel.ziel_lufs - gemessen;
    if akkord_db + db > regel.akkord_spitze_dbfs {
        (10f64.powf((regel.akkord_spitze_dbfs - akkord_db) / 20.0), true)
    } else {
        (10f64.powf(db / 20.0), false)
    }
}

// ---- roster, data file, one graph rendered ------------------------------------------------------------------------------------

/// the crate folder
pub fn wurzel_crate() -> PathBuf { PathBuf::from(env!("CARGO_MANIFEST_DIR")) }

/// One roster entry: a graph (`id` = file stem, as the presets name it) and how its reference phrase is played.
#[derive(Clone, Debug)]
pub struct Eintrag {
    pub id: String,
    pub familie: String,
    pub pfad: PathBuf,
    /// drum phrase notes (`[kick, snare, hat]` or one note); `None` for a pitched graph
    pub trommel: Option<Vec<u8>>,
    /// a graph with one voice plays C3 alone in the chord bound
    pub einstimmig: bool,
}

/// One result: the phrase loudness and the peak of the bound, both rendered with the same knobs.
#[derive(Clone, Copy, Debug)]
pub struct Messung {
    pub lufs: f64,
    pub akkord_db: f64,
}

/// drum devices that are one sound, not a kit (their pitch follows the note, the recipes' probe note is C3): that note on every quarter.
/// `drums-909`, `drums-808` and `drum-synth` are kits (GM map) and play kick 36, snare 38, closed hat 42.
const EINZELTON: &[&str] = &["kick-synth", "gated-hall-snare", "metall-hihat", "metall-crash", "metall-ride", "resonator-conga",
    "chip-rauschen", "takt-stimme", "rumble-kick"];

/// `lautheit.json` of the crate
pub fn daten() -> Value {
    serde_json::from_str(&std::fs::read_to_string(wurzel_crate().join("lautheit.json")).expect("lautheit.json"))
        .expect("lautheit.json is not valid JSON")
}

pub fn regel(d: &Value) -> Regel {
    Regel {
        ziel_lufs: d["ziel_lufs"].as_f64().unwrap(),
        fenster_db: d["fenster_db"].as_f64().unwrap(),
        akkord_spitze_dbfs: d["akkord_spitze_dbfs"].as_f64().unwrap(),
    }
}

/// The roster of the spec: every `geraete.json` entry with `art: bk` and family mono, poly, neuro or drums, and every recipe of
/// `demos/recipes/MANIFEST.json` that is not an effect. (The RB-338 is no Baukasten graph; its check lives in `rb_dsp`.)
pub fn roster() -> Vec<Eintrag> { roster_in(&wurzel_crate()) }

/// The same roster of another copy of the crate's data (`w` holds `geraete.json` and `demos/`): the preset guard's copies.
pub fn roster_in(w: &Path) -> Vec<Eintrag> {
    let lese = |p: PathBuf| -> Value { serde_json::from_str(&std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("{}: {e}", p.display()))).unwrap() };
    let mut v = vec![];
    for g in lese(w.join("geraete.json")).as_array().unwrap() {
        let (art, fam) = (g["art"].as_str().unwrap_or(""), g["familie"].as_str().unwrap_or(""));
        if art != "bk" || !["mono", "poly", "neuro", "drums"].contains(&fam) { continue; }
        let id = g["name"].as_str().unwrap().to_string();
        let ton = EINZELTON.contains(&id.as_str()).then(|| vec![60u8]);
        let pfad = w.join("demos").join(format!("{id}.json"));
        // one voice plays C3 alone (by the graph's voice count, not by its family: mono graphs may be eight voices wide)
        // a graph file that is missing fails where it is loaded, not here: the roster is also read for other graphs (preset guard)
        let stimmen = std::fs::read_to_string(&pfad).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|g| g["stimmen"].as_u64());
        v.push(Eintrag {
            pfad,
            familie: fam.to_string(),
            trommel: if fam == "drums" { Some(ton.unwrap_or_else(|| vec![36, 38, 42])) } else { None },
            einstimmig: stimmen == Some(1),
            id,
        });
    }
    for e in lese(w.join("demos/recipes/MANIFEST.json"))["patches"].as_array().unwrap() {
        let art = e["beschreibung"]["art"].as_str().unwrap_or("");
        if art == "fx" { continue; }
        let datei = e["datei"].as_str().unwrap();
        let drums = art == "drums" || art == "percussion";
        v.push(Eintrag {
            id: datei.trim_end_matches(".json").to_string(),
            familie: art.to_string(),
            pfad: w.join("demos/recipes").join(datei),
            trommel: drums.then(|| e["probe"]["noten"].as_array().map_or(vec![60], |n| n.iter().map(|x| x.as_u64().unwrap() as u8).collect())),
            einstimmig: e["stimmen"].as_u64() == Some(1),
        });
    }
    v
}

/// Every instrument that is played with notes: the roster of the rule plus the effect recipes (family `fx`, outside the rule:
/// a riser is not meant to be as loud as a bass).
pub fn instruments() -> Vec<Eintrag> {
    let mut list = roster();
    let folder = wurzel_crate().join("demos/recipes");
    let manifest: Value = serde_json::from_str(&std::fs::read_to_string(folder.join("MANIFEST.json")).expect("MANIFEST.json"))
        .expect("MANIFEST.json is not valid JSON");
    for e in manifest["patches"].as_array().unwrap() {
        if e["beschreibung"]["art"] != "fx" { continue; }
        let file = e["datei"].as_str().unwrap();
        list.push(Eintrag {
            id: file.trim_end_matches(".json").to_string(),
            familie: "fx".to_string(),
            pfad: folder.join(file),
            trommel: None,
            einstimmig: e["stimmen"].as_u64() == Some(1),
        });
    }
    list
}

/// A factory preset of a graph: file stem, knob values (1-based number, value) and the pin list when it has one.
#[derive(Clone, Debug)]
pub struct Preset {
    pub name: String,
    pub regler: Vec<(usize, f32)>,
    pub stifte: Option<Vec<[f32; 4]>>,
}

/// every factory preset (`djk/ui/presets/factory/modular`), by graph id
pub fn presets(graph: &str) -> Vec<Preset> {
    let dir = wurzel_crate().join("../../ui/presets/factory/modular");
    let mut v: Vec<Preset> = std::fs::read_dir(&dir).unwrap_or_else(|e| panic!("{}: {e}", dir.display())).flatten()
        .filter(|e| e.file_name().to_string_lossy().ends_with(".preset.json"))
        .filter_map(|e| {
            let d: Value = serde_json::from_str(&std::fs::read_to_string(e.path()).ok()?).ok()?;
            if d["graph"].as_str() != Some(graph) { return None; }
            Some(Preset {
                name: e.file_name().to_string_lossy().trim_end_matches(".preset.json").to_string(),
                regler: d["werte"].as_object()?.iter()
                    .filter_map(|(k, x)| Some((k.strip_prefix("knob")?.parse().ok()?, x.as_f64()? as f32))).collect(),
                stifte: d["stifte"].as_array().map(|a| a.iter().map(|s| {
                    let f = |i: usize| s[i].as_f64().unwrap_or(0.0) as f32;
                    [f(0), f(1), f(2), f(3)]
                }).collect()),
            })
        }).collect();
    v.sort_by(|a, b| a.name.cmp(&b.name));
    v
}

static PROBEN: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// The sample root: every file the shipped graphs read, generated (`proben`, deterministic) into a folder of its own, written once
/// per process. Files that are not generated come from `BK_PROBEN` when it is set (linked in, nothing is copied).
pub fn proben_wurzel() -> PathBuf {
    PROBEN.get_or_init(|| {
        let w = std::env::temp_dir().join(format!("bk-lautheit-{}", std::process::id()));
        std::fs::create_dir_all(&w).unwrap();
        let schreibe = |n: &str, d: &[f32]| std::fs::write(w.join(n), crate::proben::bytes(d)).unwrap();
        schreibe("orchester-schlag.f32", &crate::proben::orchester_schlag(SR));
        schreibe("orchester-schlag-schichten.f32", &crate::proben::orchester_schlag_schichten(SR));
        schreibe("feder-ir.f32", &crate::proben::feder_ir(SR));
        crate::proben::schreibe_amiga_werk(&w);
        crate::proben::schreibe_vcsl_werk(&w);
        crate::proben::schreibe_phoenix_werk(&w);
        crate::proben::schreibe_space_werk(&w);
        if let Some(fremd) = std::env::var_os("BK_PROBEN").map(PathBuf::from) {
            for e in std::fs::read_dir(fremd).into_iter().flatten().flatten() {
                let ziel = w.join(e.file_name());
                // a real built pack (VCSL, drum kit) replaces the generated stand-in; every other generated file stays
                if crate::proben::gebaute_packs().any(|n| std::ffi::OsStr::new(n) == e.file_name()) { let _ = std::fs::remove_file(&ziel); }
                if !ziel.exists() { let _ = std::os::unix::fs::symlink(e.path(), ziel); }
            }
        }
        w
    }).clone()
}

/// True when `id` is rendered against a generated stand-in instead of the real sample pack: a graph of a built pack (`vcsl-*`,
/// `drums-loft`) whose pack is not in
/// `BK_PROBEN`. Such a loudness is the stand-in's (a plucked sine), not the instrument's; the tool marks the row.
pub fn standin(id: &str) -> bool {
    let Some(n) = crate::proben::gebaute_packs().find(|n| n.trim_end_matches(".f32") == id) else { return false };
    !std::env::var_os("BK_PROBEN").is_some_and(|d| PathBuf::from(d).join(n).exists())
}

/// Removes the generated sample root, when one was written (the tools call it at the end).
pub fn proben_wurzel_loeschen() {
    if let Some(w) = PROBEN.get() { let _ = std::fs::remove_dir_all(w); }
}

/// Renders the reference phrase and the bound of one entry, with a preset on top of the graph's defaults or without.
/// `Err` carries the translator's message (a graph whose sample files are missing, for one).
pub fn messen(e: &Eintrag, preset: Option<&Preset>, wurzel: &Path) -> Result<Messung, String> {
    let json = std::fs::read_to_string(&e.pfad).map_err(|x| format!("{}: {x}", e.pfad.display()))?;
    let neu = || -> Result<Programm, String> {
        let mut p = uebersetze_mit_wurzel(&json, SR, Some(wurzel)).map_err(|x| x.to_string())?;
        if let Some(pr) = preset {
            for (nr, w) in &pr.regler { p.setze_regler(*nr, *w); }
            if let Some(st) = &pr.stifte {
                if p.stifte_grund(false, true) {
                    for s in st { p.stift_sofort(s[0] as usize, s[1] as usize, s[2] as usize, s[3]); }
                }
            }
        }
        Ok(p)
    };
    match &e.trommel {
        Some(noten) => {
            let lufs = phrase_drums(&mut neu()?, noten);
            Ok(Messung { lufs, akkord_db: drums_spitze_db(&mut neu()?, noten) })
        }
        None => {
            let lufs = phrase_tonal(&mut neu()?);
            Ok(Messung { lufs, akkord_db: akkord_spitze_db(&mut neu()?, e.einstimmig) })
        }
    }
}

/// The rule as it was at build time, for a program that runs without the crate folder (`preset_breed`).
pub fn daten_regel() -> Regel { regel(&serde_json::from_str(include_str!("../lautheit.json")).expect("lautheit.json of the crate")) }

/// What `lautheit.json` allows for `key` (`graph` or `graph/preset`): `(allowed |offset| in dB, allowed chord peak in dBFS)`.
pub fn erlaubt(d: &Value, key: &str, graph: &str, r: &Regel) -> (f64, f64) {
    let a = d["ausnahmen"].get(key).or_else(|| d["ausnahmen"].get(graph));
    (
        a.and_then(|a| a["abweichung_db"].as_f64()).unwrap_or(r.fenster_db),
        a.and_then(|a| a["akkord_dbfs"].as_f64()).unwrap_or(r.akkord_spitze_dbfs),
    )
}

/// The rule applied to one result: the list of violations, empty when it lands in the window and under the bound.
pub fn verstoesse(m: &Messung, erlaubt: (f64, f64), r: &Regel) -> Vec<String> {
    let mut v = vec![];
    let ab = m.lufs - r.ziel_lufs;
    if ab.abs() > erlaubt.0 + 1e-9 { v.push(format!("{:.2} LUFS is {:+.2} dB off the target {:.1}, allowed +-{:.1}", m.lufs, ab, r.ziel_lufs, erlaubt.0)); }
    if m.akkord_db > erlaubt.1 + 1e-9 { v.push(format!("chord peak {:.2} dBFS is above the bound {:.1}", m.akkord_db, erlaubt.1)); }
    v
}
