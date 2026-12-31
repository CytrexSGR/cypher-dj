//! Renders a batch of phrases without the studio, one 32-bit float WAV per order: `phrase_render < orders.json`
//! stdin: `[{"graph": PATH, "out": PATH, "bpm": 74, "seconds": 8.0, "notes": [[beat, midi, gate_beats, velocity 0..1], ...],
//!           "knobs": {"1": 0.5, ...}, "pins": [[set, row, column, value], ...]?, "root": DIR?}, ...]`
//! stdout: one JSON line per order: `{"out", "seconds", "lufs", "peak_db", "rescues"}` or `{"out", "error"}`. A bad order does not stop the rest.
//! Notes may overlap and form chords, so a preset is heard in the pattern it is made for (`render_kit` has one gate for all hits,
//! `render` plays single notes and one chord). `lufs` is the ungated K-weighted mean over the whole file (`lautheit.rs`).
use baukasten_dsp::lautheit::{lufs_fenster, spitze_db};
use baukasten_dsp::{matrix, uebersetzen::uebersetze_mit_wurzel};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::PathBuf;

const SR: f64 = 48_000.0;

fn number(v: &Value, what: &str) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| format!("{what}: a number expected, got {v}"))
}

fn render(o: &Value) -> Result<Value, String> {
    let text = |k: &str| o[k].as_str().ok_or_else(|| format!("{k}: a text expected"));
    let (graph, out) = (text("graph")?, text("out")?);
    let bpm = number(&o["bpm"], "bpm")?;
    let seconds = number(&o["seconds"], "seconds")?;
    if !(20.0..=400.0).contains(&bpm) || !(0.05..=120.0).contains(&seconds) { return Err("bpm 20..400, seconds 0.05..120".into()); }
    let root = o["root"].as_str().map(PathBuf::from);
    let source = std::fs::read_to_string(graph).map_err(|e| format!("{graph}: {e}"))?;
    let mut p = uebersetze_mit_wurzel(&source, SR as f32, root.as_deref()).map_err(|e| format!("graph invalid: {e}"))?;
    p.setze_takt(0.0, bpm / 60.0 / SR);
    if let Some(list) = o["pins"].as_array() {
        let pins: Vec<[f32; 4]> = serde_json::from_value(Value::Array(list.clone())).map_err(|e| format!("pins: {e}"))?;
        matrix::pruefe_stifte(&pins).map_err(|e| format!("pins: {e}"))?;
        if !p.stifte_grund(false, true) { return Err("pins: the graph has no pin matrix".into()); }
        for s in &pins { p.stift_sofort(s[0] as usize, s[1] as usize, s[2] as usize, s[3]); }
    }
    for (k, v) in o["knobs"].as_object().into_iter().flatten() {
        let nr: usize = k.trim_start_matches("knob").parse().map_err(|_| format!("knob {k}: not a number"))?;
        if !(1..=64).contains(&nr) { return Err(format!("knob {nr}: 1..64")); }
        p.setze_regler(nr, number(v, k)?.clamp(0.0, 1.0) as f32);
    }
    let frames = (seconds * SR) as usize;
    let mut events: Vec<(usize, bool, u8, f32)> = vec![];
    for n in o["notes"].as_array().ok_or("notes: a list expected")? {
        let (beat, midi, gate, velocity) = (number(&n[0], "beat")?, number(&n[1], "midi")?, number(&n[2], "gate")?, number(&n[3], "velocity")?);
        if beat < 0.0 || !(0.0..=127.0).contains(&midi) || gate <= 0.0 { return Err(format!("note out of range: {n}")); }
        let at = |b: f64| (b * 60.0 / bpm * SR) as usize;
        events.push((at(beat), true, midi as u8, velocity.clamp(0.0, 1.0) as f32));
        events.push((at(beat + gate), false, midi as u8, 0.0));
    }
    events.sort_by_key(|e| (e.0, e.1));   // a release before the next attack of the same frame
    let (mut l, mut r, mut next) = (Vec::with_capacity(frames), Vec::with_capacity(frames), 0);
    for i in 0..frames {
        while next < events.len() && events[next].0 <= i {
            let (_, on, note, velocity) = events[next];
            if on { p.note_an(note, velocity) } else { p.note_aus(note) }
            next += 1;
        }
        let (a, b) = p.sample_stereo();
        l.push(a);
        r.push(b);
    }
    let size = (frames * 8) as u32;
    let mut w = Vec::with_capacity(44 + size as usize);
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + size).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    for v in [3u16, 2] { w.extend_from_slice(&v.to_le_bytes()); }   // IEEE float, stereo
    for v in [SR as u32, SR as u32 * 8] { w.extend_from_slice(&v.to_le_bytes()); }
    for v in [8u16, 32] { w.extend_from_slice(&v.to_le_bytes()); }
    w.extend_from_slice(b"data");
    w.extend_from_slice(&size.to_le_bytes());
    for (a, b) in l.iter().zip(&r) { w.extend_from_slice(&a.to_le_bytes()); w.extend_from_slice(&b.to_le_bytes()); }
    std::fs::File::create(out).and_then(|mut f| f.write_all(&w)).map_err(|e| format!("{out}: {e}"))?;
    Ok(json!({"out": out, "seconds": seconds, "lufs": lufs_fenster(&l, &r, 0, frames), "peak_db": spitze_db(&l, &r), "rescues": p.rettungen}))
}

fn main() {
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text).expect("stdin not readable");
    let orders: Vec<Value> = serde_json::from_str(&text).unwrap_or_else(|e| { eprintln!("phrase_render: not a list of orders: {e}"); std::process::exit(2) });
    let mut bad = false;
    for o in &orders {
        let line = render(o).unwrap_or_else(|e| { bad = true; json!({"out": o["out"], "error": e}) });
        println!("{line}");
    }
    if bad { std::process::exit(1) }
}
