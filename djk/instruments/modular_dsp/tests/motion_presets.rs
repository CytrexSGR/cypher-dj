//! The factory presets of Filter Motion and Pump (`djk/ui/presets/factory/modular/`) on material of their own: no preset drives a loud
//! record over full scale, and the presets of Filter Motion are different sounds, also with Ride off.
mod clock_fx;
mod signals;

use clock_fx::*;

const MOTION: &str = include_str!("../demos/fx-filter-motion.json");
const PUMP: &str = include_str!("../demos/fx-pump.json");
const FACTORY: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/presets/factory/modular");

/// (slug, knob values) of every factory preset of `graph`.
fn presets(graph: &str) -> Vec<(String, Vec<(usize, f32)>)> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(FACTORY).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let Some(slug) = name.strip_prefix(graph).and_then(|n| n.strip_prefix('-')).and_then(|n| n.strip_suffix(".preset.json")) else { continue };
        let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let knobs = doc["werte"].as_object().unwrap().iter()
            .map(|(k, v)| (k.strip_prefix("knob").unwrap().parse().unwrap(), v.as_f64().unwrap() as f32)).collect();
        out.push((slug.to_string(), knobs));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

fn render(graph: &str, knobs: &[(usize, f32)], x: &[f32]) -> Vec<f32> {
    let mut p = baukasten_dsp::uebersetze(graph, SR as f32).unwrap();
    for &(n, v) in knobs { p.setze_regler(n, v); }
    run(&mut p, &mut Clock::at(0.0, 140.0), x).0
}

#[test]
fn no_preset_drives_a_loud_record_over_full_scale() {
    let x = loud_master(140.0, 32.0);
    let dry = 20.0 * peak(&x).log10();
    let mut over = Vec::new();
    for (graph, name, count) in [(MOTION, "fx-filter-motion", 10), (PUMP, "fx-pump", 6)] {
        let all = presets(name);
        assert_eq!(all.len(), count, "{name}");
        for (slug, knobs) in all {
            let wet = 20.0 * peak(&render(graph, &knobs, &x)).log10();
            println!("MESS peak {name} {slug}: {wet:+.1} dBFS (dry {dry:+.1})");
            if wet > 0.5 { over.push(format!("{slug} {wet:+.1} dBFS")); }
        }
    }
    assert!(over.is_empty(), "over full scale: {over:?}");
}

/// Level per band (third of a decade from 40 Hz) and per sixteenth at 140 BPM, in dB.
fn picture(y: &[f32]) -> Vec<f64> {
    let hop = (SR * 60.0 / 140.0 / 4.0) as usize;
    let mut out = Vec::new();
    let mut hz = 60.0f64;
    while hz < 13_000.0 {
        // RBJ band pass, Q 1.4
        let w = std::f64::consts::TAU * hz / SR;
        let alpha = w.sin() / 2.8;
        let a0 = 1.0 + alpha;
        let band = biquad(y.iter().map(|&v| f64::from(v)), [alpha / a0, 0.0, -alpha / a0], [-2.0 * w.cos() / a0, (1.0 - alpha) / a0]);
        out.extend(band.chunks_exact(hop).map(|c| 10.0 * (c.iter().map(|v| v * v).sum::<f64>() / hop as f64 + 1e-9).log10()));
        hz *= 10f64.powf(0.25);
    }
    out
}

/// Mean difference of two pictures in dB, the overall level taken out.
fn distance(a: &[f64], b: &[f64]) -> f64 {
    let mean = |v: &[f64]| v.iter().sum::<f64>() / v.len() as f64;
    let (ma, mb) = (mean(a), mean(b));
    a.iter().zip(b).map(|(x, y)| ((x - ma) - (y - mb)).abs()).sum::<f64>() / a.len() as f64
}

#[test]
fn every_filter_motion_preset_is_its_own_sound_with_ride_off() {
    let x = mix_of_parts(140.0, 16.0);
    let all: Vec<(String, Vec<f64>)> = presets("fx-filter-motion").into_iter().map(|(slug, knobs)| (slug, picture(&render(MOTION, &knobs, &x)))).collect();
    let mut pairs = Vec::new();
    for i in 0..all.len() {
        for j in i + 1..all.len() { pairs.push((distance(&all[i].1, &all[j].1), all[i].0.clone(), all[j].0.clone())); }
    }
    pairs.sort_by(|a, b| a.0.total_cmp(&b.0));
    for (d, a, b) in pairs.iter().take(4) { println!("MESS distance {a} / {b}: {d:.1} dB"); }
    // two presets that differ only in what the ride does later came out at 0.5 dB on this measure; the other neighbours from 1.8 dB up
    assert!(pairs[0].0 > 1.5, "{} and {} are one sound: {:.1} dB", pairs[0].1, pairs[0].2, pairs[0].0);
}
