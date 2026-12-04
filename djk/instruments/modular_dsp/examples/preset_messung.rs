//! Measures factory presets by render, without a studio (`BK_PROBEN` names the sample root for graphs that read files): `cargo run --release -p baukasten_dsp --example preset_messung -- GRAPH.json PRESET.preset.json [...]`
//! For each preset: sets every knob (`werte.knobN`, travel 0..1), plays a phrase of single notes (C2, C3, C4, 0.4 s held, 0.6 s tail) and a
//! four-note chord, and prints one line per preset: peak, RMS over the sounding part, DC offset, whether every sample is finite, and the
//! peak of the chord. Measured, not heard.
use baukasten_dsp::uebersetze_mit_wurzel;
use serde_json::Value;

fn spiele(p: &mut baukasten_dsp::Programm, s: f32, x: &mut Vec<f32>) {
    for _ in 0..(s * 48_000.0) as usize {
        x.push(p.sample_stereo().0);
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() < 3 {
        eprintln!("usage: preset_messung GRAPH.json PRESET.preset.json [...]");
        std::process::exit(2);
    }
    let json = std::fs::read_to_string(&a[1]).expect("graph not readable");
    for pfad in &a[2..] {
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(pfad).expect("preset not readable")).expect("preset is not JSON");
        let name = doc["name"].as_str().unwrap_or("?").to_string();
        let mut p = uebersetze_mit_wurzel(&json, 48_000.0, std::env::var_os("BK_PROBEN").map(std::path::PathBuf::from).as_deref()).expect("graph invalid");
        if let Some(w) = doc["werte"].as_object() {
            for (k, v) in w {
                if let (Some(n), Some(x)) = (k.strip_prefix("knob").and_then(|s| s.parse::<usize>().ok()), v.as_f64()) {
                    p.setze_regler(n, x as f32);
                }
            }
        }
        let mut x: Vec<f32> = Vec::new();
        let mut klang = 0usize;
        for n in [36u8, 48, 60] {
            p.note_an(n, 0.8);
            spiele(&mut p, 0.4, &mut x);
            p.note_aus(n);
            spiele(&mut p, 0.6, &mut x);
        }
        klang = klang.max(x.len());
        let ende_einzel = x.len();
        for n in [48u8, 52, 55, 60] {
            p.note_an(n, 0.8);
        }
        spiele(&mut p, 0.8, &mut x);
        p.alle_aus();
        spiele(&mut p, 0.6, &mut x);
        let spitze = |s: &[f32]| s.iter().fold(0f32, |m, v| m.max(v.abs()));
        let rms = (x[..ende_einzel].iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / ende_einzel as f64).sqrt();
        let dc = x.iter().map(|v| *v as f64).sum::<f64>() / x.len() as f64;
        let endlich = x.iter().all(|v| v.is_finite());
        println!("{name:<28} peak {:.3}  rms {:.4}  dc {:+.5}  chord peak {:.3}  finite {endlich}", spitze(&x[..ende_einzel]), rms, dc, spitze(&x[ende_einzel..]));
        let _ = klang;
    }
}
