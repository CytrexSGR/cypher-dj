//! Loudness of the RB-338 against the factory-instrument target (spec docs/superpowers/specs/2026-12-04-instrument-loudness.md).
//! The same measure as `modular_dsp/src/lautheit.rs`, copied (this crate has no dependency on it): BS.1770 K-weighting at 48 kHz,
//! ungated mean power of both channels, `L = -0.691 + 10 log10(power)`. The RB-338 is mono; the plugin writes the voice to both
//! channels, so the measure sees the same sample on left and right.
//! Reference phrase: a 16-step acid line at 120 BPM (2 s), velocity 100 with four accents. Chord bound for a mono voice: one note at
//! velocity 127 (accent), held 1 s with a 1 s tail, sample peak <= -3 dBFS.
use rb_dsp::parameter::{db_zu_faktor, defs, Bereich};
use rb_dsp::{Stimme, StimmParams};

const SR: f32 = 48_000.0;
const ZIEL_LUFS: f64 = -21.4;
const FENSTER_DB: f64 = 1.5;
/// a preset may stay this far off when its character is the reason (P4)
const PRESET_AUSNAHME_DB: f64 = 3.0;
const AKKORD_SPITZE_DBFS: f64 = -3.0;
const PRESETS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/presets/factory/rb338");
/// presets allowed beyond the window (up to PRESET_AUSNAHME_DB), with the reason
const PRESET_AUSNAHMEN: [&str; 0] = [];

/// K-weighting (ITU-R BS.1770, coefficients for 48 kHz): high shelf, then 38 Hz high-pass
fn k_gewicht(x: &[f32]) -> Vec<f64> {
    let bq = |x: &[f64], b: [f64; 3], a: [f64; 2]| {
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        x.iter().map(|v| { let o = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2; x2 = x1; x1 = *v; y2 = y1; y1 = o; o }).collect::<Vec<f64>>()
    };
    let v: Vec<f64> = x.iter().map(|v| *v as f64).collect();
    let s1 = bq(&v, [1.53512485958697, -2.69169618940638, 1.19839281085285], [-1.69065929318241, 0.73248077421585]);
    bq(&s1, [1.0, -2.0, 1.0], [-1.99004745483398, 0.99007225036621])
}

/// ungated loudness of both channels over `[von, von + n)`, in LUFS
fn lufs_fenster(l: &[f32], r: &[f32], von: usize, n: usize) -> f64 {
    let (kl, kr) = (k_gewicht(l), k_gewicht(r));
    let bis = (von + n).min(kl.len());
    let ms = |x: &[f64]| x[von..bis].iter().map(|v| v * v).sum::<f64>() / (bis - von) as f64;
    -0.691 + 10.0 * (ms(&kl) + ms(&kr)).max(1e-20).log10()
}

fn spitze_db(x: &[f32]) -> f64 { 20.0 * (x.iter().fold(0f32, |m, v| m.max(v.abs())) as f64).max(1e-12).log10() }

/// the preset's seven values as the voice and the output gain see them
struct Klang { p: StimmParams, lautstaerke: f32 }

fn vorgabe() -> Klang {
    let d = defs();
    Klang {
        p: StimmParams { rechteck: d[1].vorgabe > 0.5, cutoff: d[2].vorgabe, resonanz: d[3].vorgabe, env_mod: d[4].vorgabe,
                         decay_s: d[5].vorgabe, accent: d[6].vorgabe, tune: 0.0 },
        lautstaerke: d[0].vorgabe,
    }
}

/// number after `"key":` in a preset file (flat search; the preset values are plain numbers or booleans)
fn wert(text: &str, key: &str) -> f64 {
    let i = text.find(&format!("\"{key}\":")).unwrap_or_else(|| panic!("no {key}")) + key.len() + 3;
    let rest = text[i..].trim_start();
    if rest.starts_with("true") { return 1.0; }
    if rest.starts_with("false") { return 0.0; }
    let ende = rest.find(|c: char| !(c.is_ascii_digit() || "+-.eE".contains(c))).unwrap_or(rest.len());
    rest[..ende].parse().unwrap_or_else(|_| panic!("bad {key}: {}", &rest[..ende.min(12)]))
}

fn preset_klang(text: &str) -> Klang {
    Klang {
        p: StimmParams { rechteck: wert(text, "wellenform") > 0.5, cutoff: wert(text, "cutoff") as f32, resonanz: wert(text, "resonanz") as f32,
                         env_mod: wert(text, "env_mod") as f32, decay_s: wert(text, "decay") as f32, accent: wert(text, "accent") as f32, tune: 0.0 },
        lautstaerke: wert(text, "lautstaerke") as f32,
    }
}

/// 16 steps of a 16th at 120 BPM: (note, accent). The gate is open for 3/4 of a step.
const LINIE: [(u8, bool); 16] = [
    (36, true), (36, false), (48, false), (36, false), (39, false), (36, false), (36, true), (43, false),
    (36, false), (48, false), (36, false), (36, true), (51, false), (36, false), (38, false), (36, true),
];

/// loudness of the reference phrase in LUFS, over its 2 s
fn phrase_lufs(k: &Klang) -> f64 {
    let (mut st, schritt) = (Stimme::default(), (0.125 * SR) as usize);
    let mut x = Vec::with_capacity(16 * schritt);
    for (note, akzent) in LINIE {
        st.an(note, if akzent { 1.0 } else { 100.0 / 127.0 }, false);
        for i in 0..schritt {
            if i == schritt * 3 / 4 { st.aus(); }
            x.push(st.prozess(&k.p, SR) * k.lautstaerke);
        }
    }
    lufs_fenster(&x, &x, 0, x.len())
}

/// highest sample peak of one accented note at velocity 127 over the notes of the bass range, in dBFS
fn akkord_spitze(k: &Klang) -> f64 {
    [36u8, 48, 60].iter().map(|n| {
        let mut st = Stimme::default();
        st.an(*n, 1.0, false);
        let mut x = Vec::new();
        for i in 0..2 * SR as usize {
            if i == SR as usize { st.aus(); }
            x.push(st.prozess(&k.p, SR) * k.lautstaerke);
        }
        spitze_db(&x)
    }).fold(-200.0, f64::max)
}

fn preset_dateien() -> Vec<(String, String)> {
    let mut v: Vec<_> = std::fs::read_dir(PRESETS).unwrap_or_else(|e| panic!("{PRESETS}: {e}")).filter_map(|e| {
        let p = e.ok()?.path();
        let name = p.file_name()?.to_str()?.strip_suffix(".preset.json")?.to_string();
        Some((name, std::fs::read_to_string(&p).ok()?))
    }).collect();
    v.sort();
    v
}

#[test]
fn der_testvektor_gibt_minus_zwanzig_lufs() {
    // 1 kHz sine of amplitude 0.1 (-20 dBFS) on both channels, 2 s: L = -0.691 + 10 log10(0.01 + 0.01) ... the K-weight at 1 kHz is +0.691 dB
    // and two channels sum, so the vector reads -20.0 LUFS (the same vector as modular_dsp/tests/lautheit_alle.rs and the page copy).
    let x: Vec<f32> = (0..2 * SR as usize).map(|i| 0.1 * (std::f32::consts::TAU * 1000.0 * i as f32 / SR).sin()).collect();
    let l = lufs_fenster(&x, &x, 0, x.len());
    assert!((l + 20.0).abs() < 0.1, "test vector: {l:.3} LUFS, expected -20.0");
}

#[test]
fn die_vorgabe_liegt_im_fenster() {
    let l = phrase_lufs(&vorgabe());
    eprintln!("RB338 default: {l:.2} LUFS ({:+.2} dB from the target)", l - ZIEL_LUFS);
    assert!((l - ZIEL_LUFS).abs() <= FENSTER_DB, "RB-338 default {l:.2} LUFS is {:+.2} dB off {ZIEL_LUFS}, allowed +-{FENSTER_DB}", l - ZIEL_LUFS);
}

#[test]
fn die_vorgabe_haelt_die_akkordgrenze() {
    let s = akkord_spitze(&vorgabe());
    assert!(s <= AKKORD_SPITZE_DBFS, "one accented note at 127 peaks at {s:.2} dBFS, bound {AKKORD_SPITZE_DBFS}");
}

#[test]
fn die_werkspresets_liegen_im_fenster() {
    let dateien = preset_dateien();
    assert!(dateien.len() >= 10, "found {} presets in {PRESETS}", dateien.len());
    let mut fehler = vec![];
    for (name, text) in &dateien {
        let k = preset_klang(text);
        let l = phrase_lufs(&k);
        let ab = (l - ZIEL_LUFS).abs();
        eprintln!("RB338 preset {name}: {l:.2} LUFS ({:+.2} dB), chord peak {:.2} dBFS", l - ZIEL_LUFS, akkord_spitze(&k));
        let erlaubt = if PRESET_AUSNAHMEN.contains(&name.as_str()) { PRESET_AUSNAHME_DB } else { FENSTER_DB };
        if ab > erlaubt { fehler.push(format!("{name}: {l:.2} LUFS is {:+.2} dB off, allowed +-{erlaubt}", l - ZIEL_LUFS)); }
        let s = akkord_spitze(&k);
        if s > AKKORD_SPITZE_DBFS { fehler.push(format!("{name}: chord peak {s:.2} dBFS above {AKKORD_SPITZE_DBFS}")); }
    }
    assert!(fehler.is_empty(), "{} outside the rule:\n{}", fehler.len(), fehler.join("\n"));
}

#[test]
fn das_preset_volume_haelt_die_parameterschicht_ein() {
    // the Volume knob's range is -48..0 dB; every preset value must be reachable on it
    let d = defs();
    let Bereich::Schief { min, max, .. } = d[0].bereich else { panic!("volume range") };
    assert!(db_zu_faktor(-48.0) - min < 1e-6 && max <= 1.0);
    for (name, text) in preset_dateien() {
        let v = wert(&text, "lautstaerke") as f32;
        assert!(v >= min && v <= max, "{name}: lautstaerke {v} outside {min}..{max}");
    }
}
