//! RAWLINE task 27: the eight factory presets of `rawline-stimme` ([D23], `build_rawline_presets.py`) load on the shipped graph, are not silent and sit in
//! the loudness window of `lautheit.json` (target and window of the rule; a preset that cannot has its own `ausnahmen` entry `rawline-stimme/<file stem>` with
//! a reason: the exception of the whole graph does not count here, so a preset cannot hide behind it).
use baukasten_dsp::lautheit::*;
use serde_json::Value;
use std::collections::BTreeSet;

const GRAPH: &str = "rawline-stimme";

fn eintrag() -> Eintrag {
    roster().into_iter().find(|e| e.id == GRAPH).expect("rawline-stimme is in the loudness roster")
}

#[test]
fn die_acht_werkspresets_laden_auf_dem_ausgelieferten_graphen() {
    let ps = presets(GRAPH);
    assert_eq!(ps.len(), 8, "eight presets of [D23]: {:?}", ps.iter().map(|p| &p.name).collect::<Vec<_>>());
    let g: Value = serde_json::from_str(&std::fs::read_to_string(eintrag().pfad).unwrap()).unwrap();
    let knoepfe: BTreeSet<usize> = g["knoten"].as_array().unwrap().iter().filter(|k| k["art"] == "regler")
        .map(|k| k["nr"].as_u64().unwrap() as usize).collect();
    for p in &ps {
        assert!(p.regler.len() >= 55, "{}: {} knob values", p.name, p.regler.len());
        for (nr, w) in &p.regler {
            assert!(knoepfe.contains(nr), "{}: knob {nr} is not in the graph", p.name);
            assert!((0.0..=1.0).contains(w), "{}: knob {nr} = {w}", p.name);
        }
    }
}

#[test]
fn jedes_werkspreset_ist_nicht_stumm_und_liegt_im_lautheitsfenster() {
    let (d, e) = (daten(), eintrag());
    let r = regel(&d);
    let wurzel = proben_wurzel();
    let mut fehler = vec![];
    for p in presets(GRAPH) {
        let m = messen(&e, Some(&p), &wurzel).unwrap_or_else(|x| panic!("{}: {x}", p.name));
        println!("MESS {} {:.2} LUFS ({:+.2}), chord peak {:.2} dBFS", p.name, m.lufs, m.lufs - r.ziel_lufs, m.akkord_db);
        if !(m.lufs > -50.0 && m.lufs.is_finite() && m.akkord_db > -80.0) {
            fehler.push(format!("{}: silent ({:.1} LUFS, chord peak {:.1} dBFS)", p.name, m.lufs, m.akkord_db));
        }
        let a = d["ausnahmen"].get(format!("{GRAPH}/{}", p.name));
        let erlaubt = (
            a.and_then(|a| a["abweichung_db"].as_f64()).unwrap_or(r.fenster_db),
            a.and_then(|a| a["akkord_dbfs"].as_f64()).unwrap_or(r.akkord_spitze_dbfs),
        );
        if let Some(a) = a {
            assert!(a["grund"].as_str().is_some_and(|s| s.len() > 20), "{}: an exception needs a reason", p.name);
        }
        for v in verstoesse(&m, erlaubt, &r) {
            fehler.push(format!("{}: {v}", p.name));
        }
    }
    assert!(fehler.is_empty(), "{} presets outside the rule:\n{}", fehler.len(), fehler.join("\n"));
}

// ---- the typical line: the measure of an acid preset ---------------------------------------------------------------------------------------------------
// The voice was trimmed to -21.4 LUFS on this line (tests/rawline_stimme.rs `typische_linie`), so a preset is held to the same line: two held 2 s notes
// (the reference phrase of the general rule) fall through the amplifier decay and say little about a bass line.

const SR: f32 = 48_000.0;

/// sixteen steps in the low register, four accents, two slides, 125 BPM, gate 0.5 of a step, 0.3 s of tail (the line of `rawline_stimme.rs`)
fn linie_lufs(p: &Preset) -> (f64, f64) {
    use baukasten_dsp::uebersetze;
    let e = eintrag();
    let json = std::fs::read_to_string(&e.pfad).unwrap();
    let mut pr = uebersetze(&json, SR).unwrap();
    pr.setze_takt(0.0, 125.0 / 60.0 / SR as f64);
    for (nr, w) in &p.regler {
        pr.setze_regler(*nr, *w);
    }
    let noten = [36u8, 36, 48, 36, 39, 36, 43, 36, 36, 48, 36, 39, 36, 41, 43, 36];
    let (akzent, slide) = ([3usize, 7, 10, 14], [5usize, 12]);
    let schritt = (60.0 / 125.0 / 4.0 * SR as f64).round() as usize;
    let mut y = Vec::new();
    for (i, &n) in noten.iter().enumerate() {
        pr.setze_regler(25, akzent.contains(&i) as u8 as f32);
        pr.setze_regler(26, slide.contains(&i) as u8 as f32);
        pr.note_an(n, 0.8);
        for s in 0..schritt {
            if s == schritt / 2 && !(i + 1 < noten.len() && slide.contains(&(i + 1))) {
                pr.note_aus(n);
            }
            let (l, r) = pr.sample_stereo();
            y.push(0.5 * (l + r));
        }
    }
    for _ in 0..(0.3 * SR as f64) as usize {
        let (l, r) = pr.sample_stereo();
        y.push(0.5 * (l + r));
    }
    (lufs_fenster(&y, &y, 0, y.len()), spitze_db(&y, &y))
}

#[test]
fn jedes_werkspreset_liegt_auf_der_typischen_linie_im_fenster() {
    let r = regel(&daten());
    let mut fehler = vec![];
    for p in presets(GRAPH) {
        let (lufs, spitze) = linie_lufs(&p);
        println!("MESS16 {} {:.2} LUFS ({:+.2}), peak {:.2} dBFS", p.name, lufs, lufs - r.ziel_lufs, spitze);
        if (lufs - r.ziel_lufs).abs() > 2.0 {
            fehler.push(format!("{}: {:.2} LUFS is {:+.2} dB off {} (+-2)", p.name, lufs, lufs - r.ziel_lufs, r.ziel_lufs));
        }
        if spitze > -1.0 + 0.02 {
            fehler.push(format!("{}: peak {:.2} dBFS over the limiter ceiling", p.name, spitze));
        }
    }
    assert!(fehler.is_empty(), "{} presets outside the typical line window:\n{}", fehler.len(), fehler.join("\n"));
}
