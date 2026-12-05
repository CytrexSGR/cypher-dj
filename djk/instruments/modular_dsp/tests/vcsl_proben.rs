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
    assert!(summe < 70_000_000, "the packs together must stay below 70 MB, are {summe}");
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

/// Zone rows `[start, end, root, lo, hi, vlo, vhi, gain, ...]` of the sampler node of a graph.
fn zonen_des_graphen(g: &str) -> Vec<Vec<f64>> {
    let v: serde_json::Value = serde_json::from_str(&graph(g)).unwrap();
    let smp = v["knoten"].as_array().unwrap().iter().find(|k| k["art"] == "sampler").unwrap_or_else(|| panic!("{g}: no sampler"));
    let flach: Vec<f64> = smp["zonen"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
    flach.chunks(12).map(|c| c.to_vec()).collect()
}

#[test]
fn layers_of_a_note_share_root_and_keys() {
    for (name, _) in VCSL_DATEIEN {
        let g = name.trim_end_matches(".f32");
        let mut je_tasten: std::collections::BTreeMap<(i64, i64), Vec<&Vec<f64>>> = Default::default();
        let zonen = zonen_des_graphen(g);
        for z in &zonen { je_tasten.entry((z[3] as i64, z[4] as i64)).or_default().push(z); }
        for ((lo, hi), mut zs) in je_tasten {
            assert!(zs.iter().all(|z| z[2] == zs[0][2]), "{g} keys {lo}..{hi}: the layers have different roots");
            zs.sort_by(|a, b| a[5].partial_cmp(&b[5]).unwrap());
            let mut erwartet = 1.0;
            for z in &zs {
                assert_eq!(z[5], erwartet, "{g} keys {lo}..{hi}: velocity gap or overlap at {erwartet}");
                assert!(z[6] >= z[5], "{g} keys {lo}..{hi}: empty velocity range");
                erwartet = z[6] + 1.0;
            }
            assert_eq!(erwartet, 128.0, "{g} keys {lo}..{hi}: velocity ranges do not reach 127");
        }
    }
}

/// Spectral centroid (Hz) of 0.1 .. 0.6 s of a note played at `vel` (left channel, 16384 samples from 0.1 s).
fn schwerpunkt(p: &mut Programm, note: u8, vel: f32) -> f64 {
    p.note_an(note, vel);
    let mut l = Vec::with_capacity(16_384);
    for i in 0..(4_800 + 16_384) {
        let (a, _) = p.sample_stereo();
        if i >= 4_800 { l.push(a); }
    }
    p.note_aus(note);
    for _ in 0..48_000 { p.sample_stereo(); }
    let n = l.len();
    for (i, x) in l.iter_mut().enumerate() { *x *= 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / n as f32).cos(); }
    let mut fft = realfft::RealFftPlanner::<f32>::new();
    let r2c = fft.plan_fft_forward(n);
    let mut sp = r2c.make_output_vec();
    r2c.process(&mut l, &mut sp).unwrap();
    let (mut zaehler, mut nenner) = (0.0f64, 0.0f64);
    for (k, c) in sp.iter().enumerate() {
        let m = c.norm() as f64;
        zaehler += m * k as f64 * SR as f64 / n as f64;
        nenner += m;
    }
    zaehler / nenner
}

#[test]
fn grand_piano_gets_brighter_with_velocity() {
    let Some(w) = gebaute_packs() else { return };
    let mut p = uebersetze_mit_wurzel(&graph("vcsl-grand-piano"), SR, Some(&w)).unwrap();
    for note in [48u8, 64, 72] {
        let weich = schwerpunkt(&mut p, note, 0.39);
        let hart = schwerpunkt(&mut p, note, 0.79);
        assert!(hart > weich, "note {note}: centroid at velocity 0.79 ({hart:.0} Hz) is not above 0.39 ({weich:.0} Hz)");
    }
}

/// RMS of the left channel over the first second of a note played at `vel`.
fn rms_erste_sekunde(p: &mut Programm, note: u8, vel: f32) -> f64 {
    p.note_an(note, vel);
    let mut summe = 0.0f64;
    for _ in 0..48_000 {
        let (l, _) = p.sample_stereo();
        summe += (l as f64) * (l as f64);
    }
    p.note_aus(note);
    for _ in 0..48_000 { p.sample_stereo(); }
    (summe / 48_000.0).sqrt()
}

#[test]
fn vibraphone_steps_up_in_level_with_velocity() {
    let Some(w) = gebaute_packs() else { return };
    let mut p = uebersetze_mit_wurzel(&graph("vcsl-vibraphone"), SR, Some(&w)).unwrap();
    // F2, D4 and C5 of the source, one octave up (the entry's `oktave` is 12): keys 53, 74 and 84.
    for note in [53u8, 74, 84] {
        let weich = rms_erste_sekunde(&mut p, note, 0.39);
        let hart = rms_erste_sekunde(&mut p, note, 0.79);
        let db = 20.0 * (hart / weich).log10();
        assert!(db >= 6.0, "note {note}: velocity 0.79 is only {db:.1} dB above 0.39 (soft {weich:.5}, hard {hart:.5})");
    }
}
