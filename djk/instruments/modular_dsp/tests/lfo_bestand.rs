//! Null proof of the `lfo` extension at program level (LOWLINE task 8): the render of every shipped graph that has an `lfo` node, and of
//! a set of synthetic lfo graphs (free run, beat mode with `versatz`/`einmal`, `neustart` on a trigger) with an advancing host beat, is
//! hashed bit for bit. The hashes depend on the host libm, so no pin is checked in: with `LFO_BESTAND_AUS=<file>` the test writes
//! `<name> <setting> <hash>` lines, and `measure_null.py lfo-bestand` runs this very file in the old and the new tree and compares the files.
//! Without the variable the test only checks that every render is finite and that the set is not empty.
//! Uses nothing but what both trees have (`render_hilfe`, `uebersetze_mit_wurzel`, `setze_takt`, `setze_regler`), so it runs on the old tree.
//! Run: cargo test -p baukasten_dsp --test lfo_bestand -- --nocapture
mod render_hilfe;
use baukasten_dsp::Programm;
use render_hilfe::{fingerabdruck, graphen, lade, spiele, EINSTELLUNGEN, SR};

/// a graph file has an lfo node (parsed, so spacing in the file does not matter)
fn hat_lfo(json: &str) -> bool {
    let v: serde_json::Value = match serde_json::from_str(json) { Ok(v) => v, Err(_) => return false };
    v["knoten"].as_array().is_some_and(|k| k.iter().any(|n| n["art"] == "lfo"))
}

/// Synthetic graph: knob 1 -> `l.trig` and an lfo with `werte` appended to the node, two voices.
fn synthetisch(werte: &str) -> String {
    format!(r#"{{"format":"baukasten/2","name":"s","stimmen":2,"knoten":[{{"id":"t","art":"regler","nr":1,"min":0,"max":1}},
        {{"id":"l","art":"lfo"{werte}}},{{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"t.aus","nach":"l.trig"}},{{"von":"l.aus","nach":"o.x"}}]}}"#)
}

/// 24000 samples, the host beat advancing 2 beats per 48000 samples from beat 0.3, a trigger pulse of 2 samples every 3000 samples, two notes.
fn spiele_takt(p: &mut Programm) -> Vec<f32> {
    p.note_an(45, 0.8);
    p.note_an(52, 0.7);
    (0..24_000usize).flat_map(|i| {
        p.setze_takt(0.3 + i as f64 * (2.0 / 48_000.0), 2.0 / 48_000.0);
        p.setze_regler(1, if i % 3000 < 2 { 1.0 } else { 0.0 });
        let (l, r) = p.sample_stereo();
        [l, r]
    }).collect()
}

#[test]
fn lfo_bestand_abdruecke() {
    let mut zeilen: Vec<String> = Vec::new();
    let mut alle_endlich = true;
    for (name, json) in graphen().into_iter().filter(|(_, j)| hat_lfo(j)) {
        for k in EINSTELLUNGEN {
            let mut p = lade(&json).unwrap_or_else(|e| panic!("{name}: {e}"));
            let y = spiele(&mut p, k);
            alle_endlich &= y.iter().all(|v| v.is_finite());
            zeilen.push(format!("{name} {k:?} {:#018x}", fingerabdruck(&y)));
        }
    }
    let beschreibung = [r#","rate":7.0"#, r#","rate":300.0,"neustart":1"#, r#","takt":1"#, r#","takt":4,"versatz":0.5"#,
                        r#","takt":2,"versatz":1.0,"einmal":1"#, r#","takt":0.25,"neustart":1"#];
    for werte in beschreibung {
        for form in 0..=4 {
            let json = synthetisch(&format!(r#"{werte},"form":{form}"#));
            let mut p = baukasten_dsp::uebersetze(&json, SR).unwrap_or_else(|e| panic!("{json}: {e:?}"));
            let y = spiele_takt(&mut p);
            alle_endlich &= y.iter().all(|v| v.is_finite());
            zeilen.push(format!("synthetisch{werte} form {form} {:#018x}", fingerabdruck(&y)));
        }
    }
    assert!(alle_endlich, "a render has a NaN or an infinity");
    assert!(zeilen.len() > 6 * 5, "no shipped graph with an lfo node was found");
    if let Ok(datei) = std::env::var("LFO_BESTAND_AUS") {
        std::fs::write(&datei, zeilen.join("\n") + "\n").unwrap_or_else(|e| panic!("{datei}: {e}"));
    }
    println!("lfo_bestand: {} renders hashed", zeilen.len());
}
