//! The five acoustic key graphs (`demos/vcsl-*.json`, CC0 from VCSL): `vcsl/packs.json` has the sizes the stand-ins of the test
//! roots assume and names every source file with its sha256; the packs themselves are built on the machine (not in git), so the
//! tests against the real packs run only where they were built (`build_vcsl_samples.py`). Every graph translates against the
//! stand-ins, and the sources are named in `vcsl/SOURCES.md`.
use baukasten_dsp::proben::{schreibe_vcsl_werk, VCSL_DATEIEN};
use baukasten_dsp::{uebersetze_mit_wurzel, Programm};
use std::path::{Path, PathBuf};

const SR: f32 = 48_000.0;

fn modul() -> &'static Path { Path::new(env!("CARGO_MANIFEST_DIR")) }

fn graph(name: &str) -> String {
    std::fs::read_to_string(modul().join("demos").join(format!("{name}.json"))).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn stellvertreter_wurzel() -> PathBuf {
    let w = std::env::temp_dir().join(format!("bk-vcsl-standin-{}", std::process::id()));
    std::fs::create_dir_all(&w).unwrap();
    schreibe_vcsl_werk(&w);
    w
}

/// Plays a note and returns (peak, all finite) over one second.
fn spiel(p: &mut Programm, note: u8) -> (f32, bool) {
    p.note_an(note, 0.8);
    let (mut spitze, mut ok) = (0.0f32, true);
    for i in 0..48_000 {
        if i == 24_000 { p.note_aus(note); }
        let (l, r) = p.sample_stereo();
        ok &= l.is_finite() && r.is_finite();
        spitze = spitze.max(l.abs()).max(r.abs());
    }
    (spitze, ok)
}

/// The built packs, or None (with a note) where this machine has not built them.
fn gebaute_packs() -> Option<PathBuf> {
    let w = modul().join("vcsl");
    let fehlend: Vec<&str> = VCSL_DATEIEN.iter().map(|(n, _)| *n).filter(|n| !w.join(n).is_file()).collect();
    if fehlend.is_empty() { return Some(w); }
    eprintln!("note: acoustic packs not built here ({fehlend:?}); run build_vcsl_samples.py to test against them");
    None
}

#[test]
fn manifest_has_the_sizes_of_the_stand_ins_and_names_every_source() {
    let m: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(modul().join("vcsl").join("packs.json")).unwrap()).unwrap();
    let mut summe = 0u64;
    for (name, frames) in VCSL_DATEIEN {
        let g = name.trim_end_matches(".f32");
        let e = &m[g];
        assert_eq!(e["frames"].as_u64(), Some(frames as u64), "{g}: frames in packs.json differ from VCSL_DATEIEN");
        assert_eq!(e["bytes"].as_u64(), Some(frames as u64 * 8), "{g}: bytes");
        let hex = |v: &serde_json::Value| v.as_str().map_or(false, |h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()));
        assert!(hex(&e["sha256"]), "{g}: sha256 of the pack missing");
        let quellen = e["sources"].as_array().unwrap_or_else(|| panic!("{g}: no sources"));
        assert_eq!(quellen.len() as u64, e["zones"].as_u64().unwrap(), "{g}: one source file per zone");
        assert!(quellen.iter().all(|q| hex(&q["sha256"]) && q["path"].as_str().map_or(false, |p| p.ends_with(".wav"))), "{g}: source entry");
        summe += frames as u64 * 8;
    }
    assert!(summe < 40_000_000, "the packs together must stay below 40 MB, are {summe}");
}

#[test]
fn built_packs_have_the_sizes_of_the_stand_ins() {
    let Some(w) = gebaute_packs() else { return };
    for (name, frames) in VCSL_DATEIEN {
        let n = std::fs::metadata(w.join(name)).unwrap_or_else(|e| panic!("{name}: {e}")).len();
        assert_eq!(n, frames as u64 * 8, "{name}: frames of the built pack differ from VCSL_DATEIEN");
    }
}

#[test]
fn graphs_play_with_the_real_packs_across_the_keys() {
    let Some(w) = gebaute_packs() else { return };
    for (name, _) in VCSL_DATEIEN {
        let g = name.trim_end_matches(".f32");
        let mut p = uebersetze_mit_wurzel(&graph(g), SR, Some(&w)).unwrap_or_else(|e| panic!("{g}: {e}"));
        for note in [28u8, 36, 48, 60, 72, 84, 96] {
            let (spitze, ok) = spiel(&mut p, note);
            assert!(ok, "{g} note {note}: not finite");
            assert!(spitze > 0.02 && spitze < 1.2, "{g} note {note}: peak {spitze}");
        }
    }
}

#[test]
fn graphs_translate_against_the_stand_ins() {
    let w = stellvertreter_wurzel();
    for (name, _) in VCSL_DATEIEN {
        let g = name.trim_end_matches(".f32");
        let mut p = uebersetze_mit_wurzel(&graph(g), SR, Some(&w)).unwrap_or_else(|e| panic!("{g}: {e}"));
        let (spitze, ok) = spiel(&mut p, 60);
        assert!(ok && spitze > 0.01, "{g}: stand-in does not sound ({spitze})");
    }
    std::fs::remove_dir_all(&w).ok();
}

#[test]
fn every_pack_names_its_vcsl_source_files() {
    let q = std::fs::read_to_string(modul().join("vcsl").join("SOURCES.md")).unwrap();
    assert!(q.contains("CC0"));
    for (name, _) in VCSL_DATEIEN {
        let g = name.trim_end_matches(".f32");
        let teil = q.split("## ").find(|t| t.starts_with(g)).unwrap_or_else(|| panic!("{g} missing in SOURCES.md"));
        assert!(teil.contains(".wav"), "{g}: no VCSL file names");
    }
}
