//! The table test of the instrument loudness rule (docs/superpowers/specs/2026-12-04-instrument-loudness.md): one measure
//! (`baukasten_dsp::lautheit`), one target, one window, one chord bound. `lautheit.json` sorts every roster graph into `geprueft`
//! (asserted here, with each of its factory presets), `offen` (not matched yet) or `aus` (cannot be measured, with the reason).
//! A new instrument that is in none of them fails the test, so it cannot ship unmatched.
use baukasten_dsp::lautheit::*;
use serde_json::Value;
use std::collections::BTreeSet;

fn liste(d: &Value, key: &str) -> BTreeSet<String> {
    match &d[key] {
        Value::Array(a) => a.iter().map(|x| x.as_str().unwrap().to_string()).collect(),
        Value::Object(o) => o.keys().cloned().collect(),
        other => panic!("lautheit.json: {key} must be a list or an object, found {other}"),
    }
}

/// (a) The fixed test vector: a 1 kHz sine of amplitude 0.1 (-20 dBFS) on both channels, 2 s.
/// By hand (BS.1770): the K-weighting gains +0.691 dB at 997 Hz (that is the reason for the -0.691 in the formula), and 1 kHz is
/// within a few thousandths of a dB of it. Power sum of the two channels = 2 * (0.1^2 / 2) * G^2 = 0.01 * G^2, so
/// L = -0.691 + 10 log10(0.01) + 0.691 = -20.0 LUFS. The same vector is used by the page-server and workshop copies of the measure.
#[test]
fn der_testvektor_gibt_minus_zwanzig_lufs() {
    let n = (2.0 * SR) as usize;
    let x: Vec<f32> = (0..n).map(|i| 0.1 * (std::f64::consts::TAU * 1000.0 * i as f64 / SR as f64).sin() as f32).collect();
    let l = lufs_fenster(&x, &x, 0, n);
    assert!((l + 20.0).abs() < 0.05, "test vector: {l:.3} LUFS, expected -20.0");
    // the window is a window: the second half alone is the same level for a steady sine
    let h = lufs_fenster(&x, &x, n / 2, n / 2);
    assert!((h + 20.0).abs() < 0.05, "second half: {h:.3} LUFS");
}

#[test]
fn spitze_und_trim_rechnen_ohne_begrenzer() {
    let x = [0.0f32, 0.5, -0.25];
    assert!((spitze_db(&x, &x) + 6.0206).abs() < 1e-3);
    let r = Regel { ziel_lufs: -21.4, fenster_db: 1.5, akkord_spitze_dbfs: -3.0 };
    // 3 dB too quiet, the chord has room: plain gain of +3 dB
    let (f, geschnitten) = trim(-24.4, -12.0, &r);
    assert!(!geschnitten && (20.0 * f.log10() - 3.0).abs() < 1e-9);
    // 3 dB too quiet, but the chord is already at -4 dBFS: the bound cuts the gain to +1 dB, reason akkord
    let (f, geschnitten) = trim(-24.4, -4.0, &r);
    assert!(geschnitten && (20.0 * f.log10() - 1.0).abs() < 1e-9);
    // too loud: gain below 1, never cut
    let (f, geschnitten) = trim(-18.4, -1.0, &r);
    assert!(!geschnitten && (20.0 * f.log10() + 3.0).abs() < 1e-9);
}

#[test]
fn die_regel_meldet_abweichung_und_akkord() {
    let r = Regel { ziel_lufs: -21.4, fenster_db: 1.5, akkord_spitze_dbfs: -3.0 };
    let gut = Messung { lufs: -22.0, akkord_db: -4.0 };
    assert!(verstoesse(&gut, (1.5, -3.0), &r).is_empty());
    let leise = Messung { lufs: -24.0, akkord_db: -4.0 };
    assert_eq!(verstoesse(&leise, (1.5, -3.0), &r).len(), 1);
    assert!(verstoesse(&leise, (3.0, -3.0), &r).is_empty(), "an exception with a wider offset allows it");
    let laut = Messung { lufs: -21.0, akkord_db: -1.0 };
    assert_eq!(verstoesse(&laut, (1.5, -3.0), &r).len(), 1);
    assert!(verstoesse(&laut, (1.5, -0.5), &r).is_empty(), "an exception with a higher chord peak allows it");
}

/// (b) every roster graph is in exactly one of `geprueft`, `offen`, `aus`; nothing in the file is unknown to the roster
#[test]
fn jeder_graph_steht_in_genau_einer_liste() {
    let d = daten();
    let (g, o, a) = (liste(&d, "geprueft"), liste(&d, "offen"), liste(&d, "aus"));
    let ids: BTreeSet<String> = roster().into_iter().map(|e| e.id).collect();
    assert!(ids.len() > 100, "roster read: {} graphs", ids.len());
    for id in &ids {
        let n = [&g, &o, &a].iter().filter(|l| l.contains(id)).count();
        assert_eq!(n, 1, "roster graph {id} is in {n} of geprueft/offen/aus (must be exactly one)");
    }
    for (name, l) in [("geprueft", &g), ("offen", &o), ("aus", &a)] {
        for id in l {
            assert!(ids.contains(id), "{name} names {id}, which is not a roster graph");
        }
    }
    for (id, grund) in d["aus"].as_object().expect("aus is an object graph -> reason") {
        assert!(grund.as_str().is_some_and(|s| s.len() > 8), "aus {id} needs a reason");
    }
    for k in d["ausnahmen"].as_object().expect("ausnahmen is an object") .keys() {
        let graph = k.split('/').next().unwrap();
        assert!(g.contains(graph), "ausnahmen {k}: the graph is not in geprueft");
    }
}

/// (c) every graph in `geprueft`, and each of its factory presets, lands in the window and under the bound unless `ausnahmen` allows it
#[test]
fn geprueft_liegt_im_fenster_und_unter_dem_akkord() {
    let d = daten();
    let r = regel(&d);
    let geprueft = liste(&d, "geprueft");
    let wurzel = proben_wurzel();
    let mut fehler = vec![];
    for e in roster().into_iter().filter(|e| geprueft.contains(&e.id)) {
        let mut faelle: Vec<(String, Option<Preset>)> = vec![(e.id.clone(), None)];
        faelle.extend(presets(&e.id).into_iter().map(|p| (format!("{}/{}", e.id, p.name), Some(p))));
        for (key, p) in faelle {
            match messen(&e, p.as_ref(), &wurzel) {
                Ok(m) => {
                    // A vcsl graph whose pack is not in BK_PROBEN (CI has no packs) renders against a generated plucked-sine stand-in:
                    // its loudness is the stand-in's, not the instrument's, and the trim is set against the real pack. The window is
                    // therefore not asserted for such a row (the level is put on the target); renderability and the chord bound stay.
                    let m = if standin(&e.id) { Messung { lufs: r.ziel_lufs, ..m } } else { m };
                    for v in verstoesse(&m, erlaubt(&d, &key, &e.id, &r), &r) { fehler.push(format!("{key}: {v}")); }
                }
                Err(x) => fehler.push(format!("{key}: not renderable: {x}")),
            }
        }
    }
    assert!(fehler.is_empty(), "{} outside the rule:\n{}", fehler.len(), fehler.join("\n"));
}

/// The path of (c) end to end on one graph that is inside the window by construction of its own level (ms20-bass, a retune only
/// moves it closer): render, measure, apply the rule. `geprueft` is still empty when this lands; this keeps the machinery live.
#[test]
fn ein_graph_im_fenster_besteht_die_regel_durch_den_renderer() {
    let d = daten();
    let r = regel(&d);
    let e = roster().into_iter().find(|e| e.id == "mseg-neuro-bass").unwrap();
    let m = messen(&e, None, &proben_wurzel()).unwrap();
    assert!(verstoesse(&m, erlaubt(&d, "mseg-neuro-bass", "mseg-neuro-bass", &r), &r).is_empty(), "mseg-neuro-bass: {m:?}");
    // a preset goes through the same path (knob values on top of the graph defaults)
    let p = presets("mseg-neuro-bass");
    if let Some(p) = p.first() { assert!(messen(&e, Some(p), &proben_wurzel()).unwrap().lufs.is_finite()); }
}
