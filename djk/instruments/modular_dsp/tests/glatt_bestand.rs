//! Null proof of the `glatt` extension at program level (LOWLINE task 9): the render of every shipped graph that has a `glatt` node, and of a set
//! of synthetic glatt graphs (fixed times from 0 to 2 s, with and without `setzen` pulses, two voices, an advancing host beat), is hashed bit for
//! bit. The hashes depend on the host libm, so no pin is checked in: with `GLATT_BESTAND_AUS=<file>` the test writes `<name> <setting> <hash>`
//! lines, and `measure_null.py run glatt-bestand` runs this very file in the old and the new tree and compares the files.
//! Without the variable the test only checks that every render is finite and that the set is not empty.
//! Uses nothing but what both trees have (`render_hilfe`, `uebersetze`, `setze_takt`, `setze_regler`), so it runs on the old tree.
//! Run: cargo test -p baukasten_dsp --test glatt_bestand -- --nocapture
mod render_hilfe;
use baukasten_dsp::Programm;
use render_hilfe::{fingerabdruck, graphen, lade, spiele, EINSTELLUNGEN, SR};

/// a graph file has a glatt node (parsed, so spacing in the file does not matter)
fn hat_glatt(json: &str) -> bool {
    let v: serde_json::Value = match serde_json::from_str(json) { Ok(v) => v, Err(_) => return false };
    v["knoten"].as_array().is_some_and(|k| k.iter().any(|n| n["art"] == "glatt"))
}

/// Synthetic graph: the note pitch (scaled to about 0.1) glides to `g.x`; with `setzen` knob 1 drives `g.setzen`. Two voices.
fn synthetisch(werte: &str, setzen: bool) -> String {
    let kante = if setzen { r#",{"von":"t.aus","nach":"g.setzen"}"# } else { "" };
    format!(r#"{{"format":"baukasten/2","name":"s","stimmen":2,"knoten":[{{"id":"t","art":"regler","nr":1,"min":0,"max":1}},{{"id":"n","art":"note"}},
        {{"id":"m","art":"mul","b":0.001}},{{"id":"g","art":"glatt"{werte}}},{{"id":"o","art":"ausgang"}}],
        "kanten":[{{"von":"n.hz","nach":"m.a"}},{{"von":"m.aus","nach":"g.x"}},{{"von":"g.aus","nach":"o.x"}}{kante}]}}"#).replace('\n', "")
}

/// 24000 samples, the host beat advancing 2 beats per 48000 samples from beat 0.3, a `setzen` pulse of 2 samples every 3000 samples, notes
/// changing every 5000 samples (so that the glide has something to follow).
fn spiele_takt(p: &mut Programm) -> Vec<f32> {
    p.note_an(45, 0.8);
    p.note_an(52, 0.7);
    (0..24_000usize).flat_map(|i| {
        p.setze_takt(0.3 + i as f64 * (2.0 / 48_000.0), 2.0 / 48_000.0);
        p.setze_regler(1, if i % 3000 < 2 { 1.0 } else { 0.0 });
        if i % 5000 == 0 { p.note_aus(45); p.note_an(45 + (i / 5000) as u8 * 3, 0.8); }
        let (l, r) = p.sample_stereo();
        [l, r]
    }).collect()
}

#[test]
fn glatt_bestand_abdruecke() {
    let mut zeilen: Vec<String> = Vec::new();
    let mut alle_endlich = true;
    for (name, json) in graphen().into_iter().filter(|(_, j)| hat_glatt(j)) {
        for k in EINSTELLUNGEN {
            let mut p = lade(&json).unwrap_or_else(|e| panic!("{name}: {e}"));
            let y = spiele(&mut p, k);
            alle_endlich &= y.iter().all(|v| v.is_finite());
            zeilen.push(format!("{name} {k:?} {:#018x}", fingerabdruck(&y)));
        }
    }
    for werte in [r#""#, r#","zeit":0"#, r#","zeit":0.0005"#, r#","zeit":0.01"#, r#","zeit":0.3"#, r#","zeit":2"#] {
        for setzen in [false, true] {
            let json = synthetisch(werte, setzen);
            let mut p = baukasten_dsp::uebersetze(&json, SR).unwrap_or_else(|e| panic!("{json}: {e:?}"));
            let y = spiele_takt(&mut p);
            alle_endlich &= y.iter().all(|v| v.is_finite());
            zeilen.push(format!("synthetisch{werte} setzen {setzen} {:#018x}", fingerabdruck(&y)));
        }
    }
    assert!(alle_endlich, "a render has a NaN or an infinity");
    assert!(zeilen.len() > 6 * 3 + 12, "no shipped graph with a glatt node was found");
    if let Ok(datei) = std::env::var("GLATT_BESTAND_AUS") {
        std::fs::write(&datei, zeilen.join("\n") + "\n").unwrap_or_else(|e| panic!("{datei}: {e}"));
    }
    println!("glatt_bestand: {} renders hashed", zeilen.len());
}
