//! The factory presets of Build Up (`djk/ui/presets/factory/modular/fx-build-up-*`) in a musical context made by this repository's own
//! instruments (drums-909, bass-rolling, keys-chord) at 134, 145 and 172 BPM, loud (peak -1 dBFS). Every preset is fired in the first bar:
//! the drop is bigger than the end of the build, nothing goes over -1 dBFS, the lows are gone before the drop, and from the drop on the
//! output is the input bit for bit. `BUILDUP_LISTEN=<file.wav>` writes some of them one after the other for a person to hear.
mod clock_fx;
mod signals;

use baukasten_dsp::{uebersetze, Programm};
use clock_fx::{biquad, weighted_db, SR};

const EFFECT: &str = include_str!("../demos/fx-build-up.json");
const DRUMS: &str = include_str!("../demos/drums-909.json");
const BASS: &str = include_str!("../demos/recipes/bass-rolling.json");
const CHORD: &str = include_str!("../demos/recipes/keys-chord.json");
const FACTORY: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../ui/presets/factory/modular");
const BARS: [usize; 6] = [1, 2, 4, 8, 16, 32];
const GAPS: [f64; 5] = [0.0, 0.25, 0.5, 1.0, 4.0];
/// the press: in the first bar, so the build starts on beat 4
const PRESS: f64 = 1.0;

fn knobs_of(slug: &str) -> Vec<(usize, f32)> {
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{FACTORY}/{slug}.preset.json")).unwrap()).unwrap();
    doc["werte"].as_object().unwrap().iter()
        .map(|(k, v)| (k.strip_prefix("knob").unwrap().parse().unwrap(), v.as_f64().unwrap() as f32)).collect()
}

fn presets() -> Vec<(String, Vec<(usize, f32)>)> {
    let mut out: Vec<String> = std::fs::read_dir(FACTORY).unwrap()
        .filter_map(|e| e.unwrap().file_name().to_string_lossy().strip_suffix(".preset.json").map(str::to_string))
        .filter(|n| n.starts_with("fx-build-up-")).collect();
    out.sort();
    out.into_iter().map(|slug| { let k = knobs_of(&slug); (slug, k) }).collect()
}

/// One instrument playing `notes` (beat, note, velocity, beats long) under a preset.
fn play(graph: &str, preset: &str, bpm: f64, samples: usize, notes: &[(f64, u8, f32, f64)]) -> Vec<(f32, f32)> {
    let mut p: Programm = uebersetze(graph, SR as f32).unwrap_or_else(|e| panic!("{e}"));
    for (n, v) in knobs_of(preset) { p.setze_regler(n, v); }
    let per = bpm / 60.0 / SR;
    let mut events: Vec<(usize, bool, u8, f32)> = Vec::new();
    for &(at, note, vel, len) in notes {
        events.push(((at / per) as usize, true, note, vel));
        events.push((((at + len) / per) as usize, false, note, 0.0));
    }
    events.sort_by_key(|e| (e.0, e.1));
    let mut next = 0;
    (0..samples).map(|i| {
        while next < events.len() && events[next].0 <= i {
            let (_, on, note, vel) = events[next];
            if on { p.note_an(note, vel) } else { p.note_aus(note) }
            next += 1;
        }
        if i % 64 == 0 { p.setze_takt(i as f64 * per, per); }
        p.sample_stereo()
    }).collect()
}

fn rms(x: &[(f32, f32)]) -> f32 { (x.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * x.len().max(1)) as f32).sqrt() }

/// Drums, bass and a chord on the grid, peak -1 dBFS. From 160 BPM on the drums are a drum and bass two step.
fn context(bpm: f64, beats: usize) -> Vec<(f32, f32)> {
    let samples = (beats as f64 * 60.0 / bpm * SR) as usize;
    let (mut drums, mut bass, mut chord) = (Vec::new(), Vec::new(), Vec::new());
    for b in 0..beats {
        let at = b as f64;
        if bpm < 160.0 {
            drums.push((at, 36, 1.0, 0.2));
            drums.push((at + 0.5, 46, 0.6, 0.2));
            if b % 2 == 1 { drums.push((at, 39, 0.8, 0.2)); }
            for s in [0.25, 0.75] { drums.push((at + s, 42, 0.4, 0.1)); }
            for s in [0.25, 0.5, 0.75] { bass.push((at + s, 33, 0.8, 0.18)); }
        } else {
            if b % 4 == 0 { drums.push((at, 36, 1.0, 0.2)); }
            if b % 4 == 2 { drums.push((at + 0.5, 36, 0.9, 0.2)); }
            if b % 2 == 1 { drums.push((at, 38, 1.0, 0.2)); }
            for s in [0.0, 0.5] { drums.push((at + s, 42, 0.45, 0.1)); }
            if b % 4 == 0 { bass.push((at, 33, 0.8, 1.4)); }
            if b % 4 == 2 { bass.push((at + 0.5, 31, 0.8, 1.2)); }
        }
        if b % 2 == 0 { chord.push((at + 0.5, 57, 0.7, 0.4)); }
    }
    let parts = [play(DRUMS, "drums-909-berlin-techno", bpm, samples, &drums), play(BASS, "bass-rolling-rolling", bpm, samples, &bass),
                 play(CHORD, "keys-chord-chord-stab-short", bpm, samples, &chord)];
    // each part to its place under the drums, whatever level its preset has
    let gains = [1.0, 0.55 * rms(&parts[0]) / rms(&parts[1]), 0.35 * rms(&parts[0]) / rms(&parts[2])];
    let mut mix: Vec<(f32, f32)> = (0..samples).map(|i| {
        let side = |right: bool| parts.iter().zip(gains).map(|(p, g)| g * if right { p[i].1 } else { p[i].0 }).sum::<f32>();
        (side(false), side(true))
    }).collect();
    // a mastered record: soft clipped, then peak -1 dBFS
    let top = mix.iter().fold(0.0f32, |m, (l, r)| m.max(l.abs()).max(r.abs()));
    for (l, r) in mix.iter_mut() { (*l, *r) = ((1.8 * *l / top).tanh(), (1.8 * *r / top).tanh()); }
    let top = mix.iter().fold(0.0f32, |m, (l, r)| m.max(l.abs()).max(r.abs()));
    for (l, r) in mix.iter_mut() { (*l, *r) = (*l * 0.891 / top, *r * 0.891 / top); }
    mix
}

/// Fires the effect at beat `PRESS` of `x` (a tap).
fn fire(knobs: &[(usize, f32)], bpm: f64, x: &[(f32, f32)]) -> Vec<(f32, f32)> {
    let mut p: Programm = uebersetze(EFFECT, SR as f32).unwrap();
    for &(n, v) in knobs { p.setze_regler(n, v); }
    let per = bpm / 60.0 / SR;
    x.iter().enumerate().map(|(i, &(l, r))| {
        if i % 64 == 0 { p.setze_takt(i as f64 * per, per); }
        if i == (PRESS / per) as usize { p.setze_regler(1, 1.0); }
        if i == ((PRESS + 0.3) / per) as usize { p.setze_regler(1, 0.0); }
        p.setze_eingang(l, r);
        p.sample_stereo()
    }).collect()
}

fn knob(k: &[(usize, f32)], nr: usize, positions: usize) -> usize {
    (k.iter().find(|(n, _)| *n == nr).unwrap().1 * (positions - 1) as f32).round() as usize
}

/// K-weighted level of both sides in dB between two beats.
fn loud(y: &[(f32, f32)], bpm: f64, from: f64, to: f64) -> f64 {
    let at = |b: f64| (b * 60.0 / bpm * SR) as usize;
    let side = |right: bool| y[at(from)..at(to)].iter().map(|s| if right { s.1 } else { s.0 }).collect::<Vec<f32>>();
    10.0 * (0.5 * (10f64.powf(weighted_db(&side(false)) / 10.0) + 10f64.powf(weighted_db(&side(true)) / 10.0))).log10()
}

/// Level below 120 Hz in dB between two beats.
fn lows(y: &[(f32, f32)], bpm: f64, from: f64, to: f64) -> f64 {
    let at = |b: f64| (b * 60.0 / bpm * SR) as usize;
    let (b, a) = ([6.1005e-5, 1.2201e-4, 6.1005e-5], [-1.977786, 0.978030]);
    // filtered from a bar earlier, so the filter is settled where it is read
    let start = at((from - 4.0).max(0.0));
    let low = biquad(biquad(y[start..at(to)].iter().map(|s| f64::from(0.5 * (s.0 + s.1))), b, a).into_iter(), b, a);
    let w = &low[at(from) - start..];
    10.0 * (w.iter().map(|v| v * v).sum::<f64>() / w.len() as f64 + 1e-20).log10()
}

#[test]
fn every_preset_builds_to_a_bigger_drop() {
    let all = presets();
    assert_eq!(all.len(), 8);
    let mut wrong = Vec::new();
    for bpm in [134.0, 145.0, 172.0] {
        let x = context(bpm, 4 + 128 + 9);
        for (slug, k) in &all {
            let (bars, gap) = (BARS[knob(k, 2, 6)], GAPS[knob(k, 7, 5)]);
            let drop = 4.0 + 4.0 * bars as f64;
            let at = |b: f64| (b * 60.0 / bpm * SR).ceil() as usize;
            let x = &x[..at(drop + 8.0)];
            let y = fire(k, bpm, x);
            let peak = y.iter().fold(0.0f32, |m, (l, r)| m.max(l.abs()).max(r.abs()));
            // the end of the build: its last bar, gap included; the drop: the first bar after it
            let (end, after) = (loud(&y, bpm, drop - 4.0, drop), loud(&y, bpm, drop, drop + 4.0));
            let tail = (drop - gap - 1.0).max(4.0);
            let (low_end, low_drop) = (lows(&y, bpm, tail, tail + 0.95), lows(&y, bpm, drop, drop + 1.0));
            // the samples from the drop on (the rounding of the beat from block to block gives one sample of room)
            let from = at(drop) + 1;
            let identical = x[from..].iter().zip(&y[from..]).all(|(a, b)| a.0.to_bits() == b.0.to_bits() && a.1.to_bits() == b.1.to_bits());
            let lead = x[..at(4.0) - 1].iter().zip(&y).all(|(a, b)| a == b);
            // the step from sample to sample around the drop against the dry record's own
            let step = |s: &[(f32, f32)]| s[at(drop) - 960..at(drop) + 960].windows(2).fold(0.0f32, |m, w| m.max((w[1].0 - w[0].0).abs()));
            println!("MESS {slug} {bpm}: end {end:.1} dB, drop {after:.1} dB (+{:.1}), lows {low_end:.1} -> {low_drop:.1} dB, peak {:.2} dBFS, step {:.3} (dry {:.3})",
                     after - end, 20.0 * peak.log10(), step(&y), step(x));
            let per_bar: Vec<String> = (0..bars + 2).map(|n| format!("{:.0}", loud(&y, bpm, 4.0 * (n + 1) as f64, 4.0 * (n + 2) as f64))).collect();
            println!("MESS {slug} {bpm} per bar from the start: {}", per_bar.join(" "));
            let bigger = after - end >= 3.0 || (after - end >= -0.5 && low_drop - low_end >= 20.0);
            if !bigger { wrong.push(format!("{slug} {bpm}: drop {after:.1} after {end:.1}, lows {low_end:.1} -> {low_drop:.1}")); }
            if low_drop - low_end < 15.0 { wrong.push(format!("{slug} {bpm}: low end left {low_end:.1} against {low_drop:.1}")); }
            if peak > 0.8913 { wrong.push(format!("{slug} {bpm}: peak {peak}")); }
            if !identical { wrong.push(format!("{slug} {bpm}: not the input after the drop")); }
            if !lead { wrong.push(format!("{slug} {bpm}: not the input before the start")); }
            if step(&y) > step(x).max(0.2) * 1.2 { wrong.push(format!("{slug} {bpm}: click at the drop, step {} against {}", step(&y), step(x))); }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The protected set renders a preset with its knobs standing, which for this device is the untouched input. So the built sound is
/// pinned here: every preset fired on the same synthetic record, per beat of the build the level and the level below 120 Hz, against
/// `tests/daten/buildup-klang.tsv` (`BUILDUP_KLANG_SCHREIBEN=1` rewrites it; do that only for a change that is wanted).
#[test]
fn the_built_sound_of_every_preset_stays() {
    let bpm = 145.0;
    let x: Vec<(f32, f32)> = clock_fx::loud_master(bpm, 4.0 + 128.0 + 9.0).iter().map(|&v| (v, v)).collect();
    let mut now = String::new();
    for (slug, k) in presets() {
        let drop = 4.0 + 4.0 * BARS[knob(&k, 2, 6)] as f64;
        let y = fire(&k, bpm, &x[..((drop + 2.0) * 60.0 / bpm * SR) as usize]);
        // every beat up to sixteen of them, evenly spread over a longer build
        let step = ((drop - 4.0) / 16.0).max(1.0);
        let mut at = 4.0;
        while at < drop - 0.5 {
            let to = (at + step).min(drop);
            now.push_str(&format!("{slug}\t{at}\t{:.1}\t{:.1}\n", loud(&y, bpm, at, to).max(-90.0), lows(&y, bpm, at, to).max(-90.0)));
            at = to;
        }
    }
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/daten/buildup-klang.tsv");
    if std::env::var_os("BUILDUP_KLANG_SCHREIBEN").is_some() { std::fs::write(path, &now).unwrap(); }
    let pinned = std::fs::read_to_string(path).expect("tests/daten/buildup-klang.tsv");
    assert_eq!(pinned.lines().count(), now.lines().count(), "another number of measured beats");
    let mut moved = Vec::new();
    for (a, b) in pinned.lines().zip(now.lines()) {
        let (a, b): (Vec<&str>, Vec<&str>) = (a.split('\t').collect(), b.split('\t').collect());
        assert_eq!(a[..2], b[..2], "another preset or beat");
        let off = |i: usize| (a[i].parse::<f64>().unwrap() - b[i].parse::<f64>().unwrap()).abs();
        // the low band is only compared where there is something to hear
        if off(2) > 0.75 || (a[3].parse::<f64>().unwrap() > -50.0 && off(3) > 2.5) { moved.push(format!("{} beat {}: {} {} now {} {}", a[0], a[1], a[2], a[3], b[2], b[3])); }
    }
    assert!(moved.is_empty(), "the built sound moved:\n{}", moved.join("\n"));
}

/// The presets differ from each other on the same material.
#[test]
fn no_two_presets_are_the_same_sound() {
    let bpm = 145.0;
    let x = context(bpm, 16);
    let all = presets();
    // the same length for all, so they are compared by their sound
    let renders: Vec<Vec<f32>> = all.iter().map(|(_, k)| {
        let mut k = k.clone();
        k.retain(|(n, _)| *n != 2);
        k.push((2, 0.2));
        fire(&k, bpm, &x).iter().map(|s| s.0).collect()
    }).collect();
    for i in 0..all.len() {
        for j in i + 1..all.len() {
            let diff: Vec<f32> = renders[i].iter().zip(&renders[j]).map(|(a, b)| a - b).collect();
            let d = weighted_db(&diff) - weighted_db(&renders[i]);
            println!("MESS {} against {}: {d:.1} dB", all[i].0, all[j].0);
            assert!(d > -20.0, "{} and {} are nearly the same: {d:.1} dB", all[i].0, all[j].0);
        }
    }
}

/// Writes the listening file named by `BUILDUP_LISTEN` (nothing without it): presets one after the other, each with a bar before and
/// after its build.
#[test]
fn listening_file() {
    let Ok(path) = std::env::var("BUILDUP_LISTEN") else { return };
    let mut all: Vec<(f32, f32)> = Vec::new();
    for (slug, bpm) in [("fx-build-up-schranz-snap", 145.0), ("fx-build-up-techno-four", 134.0), ("fx-build-up-peak-time", 145.0),
                        ("fx-build-up-jungle-roll", 172.0), ("fx-build-up-gap-shock", 145.0)] {
        let k = knobs_of(slug);
        let drop = 4.0 + 4.0 * BARS[knob(&k, 2, 6)] as f64;
        let after = if slug.ends_with("peak-time") { 8.0 } else { 4.0 };
        let samples = ((drop + after) * 60.0 / bpm * SR) as usize;
        let x = context(bpm, 4 + 32 + 8);
        let y = fire(&k, bpm, &x[..samples]);
        println!("MESS listen {slug} {bpm} BPM: starts at {:.1} s, build from {:.1} s, drop at {:.1} s", all.len() as f64 / SR,
                 all.len() as f64 / SR + 4.0 * 60.0 / bpm, all.len() as f64 / SR + drop * 60.0 / bpm);
        all.extend(y);
    }
    signals::schreibe_wav(std::path::Path::new(&path), &all);
}
