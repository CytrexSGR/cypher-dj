//! Chaos Filter device (demos/fx-filter-chaos.json), built by `build_filter_chaos.py`: the filter of `fx-filter-wobble` (two 4-pole `svf`
//! low-passes), but the cutoff is moved by the Lorenz `chaos` block instead of an `lfo`, so the movement never repeats.
//! The cutoff of a side is Cutoff * 2^(Depth * chaos / 12); the left side reads the first coordinate of the attractor, the right side blends
//! towards the second one with Stereo. The `chaos` block is wired in the graph (no modmatrix slot).
//! Pins: loads as a stereo effect with the known knob names, the start table equals the panel defaults, every knob acts, finite and bounded over
//! 60 s at the defaults and at the extremes, no allocation in the real-time path, a reset renders like a fresh load, render fingerprints.
//! Measured properties: Depth 0 is the plain static filter (null test against a graph with a constant cutoff), Depth > 0 moves the cutoff with
//! an envelope that has no repeating period (autocorrelation), checked against an lfo build of the same graph as the positive control.
use baukasten_dsp::{uebersetze, Programm, REGLER};

mod common;
mod render_hilfe;

mod alloc_counter;
use alloc_counter::echtzeitpfad_ohne_allokation;
mod signals;
use signals::{pink_rms_015 as rosa, rauschen, rms, run_dual_mono as lauf, spitze};

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-filter-chaos.json");
const PANEL: &str = include_str!("../paneele/fx-filter-chaos.json");
const NAMEN: [&str; 6] = ["Rate", "Depth", "Cutoff", "Resonance", "Mix", "Stereo"];

const RATE: usize = 1;
const DEPTH: usize = 2;
const CUTOFF: usize = 3;
const RESO: usize = 4;
const MIX: usize = 5;
const STEREO: usize = 6;

/// The start table: the `default` of each control of the panel. An insert graph keeps the 0.5 fill, so every test that means "at the
/// defaults" sets this table before the first sample.
const START: [(usize, f32); 6] = [(1, 0.5), (2, 0.5), (3, 0.5), (4, 0.5), (5, 1.0), (6, 0.5)];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = leer();
    for &(n, v) in START.iter().chain(k) { p.setze_regler(n, v); }
    p
}

fn leer() -> Programm { uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}")) }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0);
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    let n: Vec<&str> = paare.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    assert_eq!(leer().regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-filter-chaos defaults on the probe: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
}

#[test]
fn die_panel_vorgaben_sind_die_starttabelle() {
    let panel: serde_json::Value = serde_json::from_str(PANEL).unwrap();
    let mut gesehen = 0;
    for s in panel["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let Some(nr) = c["bind"]["param"].as_str().and_then(|p| p.strip_prefix('k')).and_then(|n| n.parse::<usize>().ok()) else { continue };
            let d = c["default"].as_f64().unwrap_or(0.5);
            let start = START.iter().find(|(n, _)| *n == nr).unwrap().1 as f64;
            assert!((d - start).abs() < 1e-6, "{}: panel default {d}, start table {start}", c["id"]);
            gesehen += 1;
        }
    }
    assert_eq!(gesehen, NAMEN.len(), "every knob has one control");
}

#[test]
fn jeder_regler_wirkt() {
    let x = common::musik_probe();
    for nr in 1..=NAMEN.len() {
        let probe = |v: f32| lauf(&mut lade(&[(nr, v)]), &x);
        let (a, b) = (probe(0.0), probe(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-filter-chaos knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.001, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
}

/// Depth 0 is the plain filter: the same two `svf` stages with a constant cutoff (the Cutoff knob at 0.5 = its centre value, 800 Hz) and the
/// resonance of knob position 0.5 (0.3). Mix 100 %, so the output is the filter alone.
#[test]
fn tiefe_null_ist_der_statische_filter() {
    let statisch = r#"{"format":"baukasten/2","name":"statisch","stimmen":1,"knoten":[
      {"id":"ein","art":"eingang"},{"id":"c","art":"konst","wert":800},
      {"id":"fl","art":"svf","reso":0.3,"pole":4},{"id":"fr","art":"svf","reso":0.3,"pole":4},{"id":"aus","art":"ausgang"}],
      "kanten":[{"von":"c.aus","nach":"fl.cutoff"},{"von":"c.aus","nach":"fr.cutoff"},
      {"von":"ein.l","nach":"fl.x"},{"von":"ein.r","nach":"fr.x"},{"von":"fl.tp","nach":"aus.l"},{"von":"fr.tp","nach":"aus.r"}]}"#;
    let x = rauschen(96_000, 0.5);
    let soll = lauf(&mut uebersetze(statisch, SR).unwrap(), &x);
    let mut worst = 0.0f32;
    for stereo in [0.0f32, 0.5, 1.0] {
        let ist = lauf(&mut lade(&[(DEPTH, 0.0), (STEREO, stereo)]), &x);
        let d = soll.iter().zip(&ist).fold(0.0f32, |m, (s, i)| m.max((s.0 - i.0).abs()).max((s.1 - i.1).abs()));
        worst = worst.max(d);
    }
    println!("MESS fx-filter-chaos depth 0 against the static filter: largest difference {worst:.2e} (signal rms {:.3})", rms(&soll));
    assert!(worst < 1e-5, "depth 0 differs from the static filter by {worst}");
    let bewegt = lauf(&mut lade(&[(DEPTH, 0.5)]), &x);
    let d = soll.iter().zip(&bewegt).fold(0.0f32, |m, (s, i)| m.max((s.0 - i.0).abs()));
    assert!(d > 0.01, "depth 0.5 does not move the filter ({d})");
}

/// largest normalised autocorrelation of `x` (sampled at `fs`) over the lags `von..bis` seconds
fn autokorrelation_max(x: &[f32], fs: f32, von: f32, bis: f32) -> f32 {
    let mw = x.iter().sum::<f32>() / x.len() as f32;
    let x: Vec<f64> = x.iter().map(|v| (*v - mw) as f64).collect();
    let r0: f64 = x.iter().map(|v| v * v).sum();
    let mut m = f64::MIN;
    for lag in (von * fs) as usize..=(bis * fs) as usize {
        let r: f64 = x[..x.len() - lag].iter().zip(&x[lag..]).map(|(a, b)| a * b).sum();
        m = m.max(r / r0);
    }
    m as f32
}

/// The same graph with the `chaos` block replaced by a free-running sine `lfo` on the same rate knob (both outputs the same): the
/// periodic control for the autocorrelation test.
fn lfo_fassung() -> String {
    let mut g: serde_json::Value = serde_json::from_str(GRAPH).unwrap();
    for k in g["knoten"].as_array_mut().unwrap() {
        if k["art"] == "chaos" { *k = serde_json::json!({"id": k["id"], "art": "lfo", "form": 0}); }
    }
    for k in g["kanten"].as_array_mut().unwrap() {
        if let Some(v) = k["von"].as_str().map(|v| v.replace(".aus2", ".aus")) { k["von"] = v.into(); }
    }
    g.to_string()
}

/// the envelope of the left channel: rms over 10 ms blocks of white noise through the device, 60 s
fn huellkurve(g: &str, k: &[(usize, f32)]) -> Vec<f32> {
    let mut p = uebersetze(g, SR).unwrap();
    for &(n, v) in START.iter().chain(k) { p.setze_regler(n, v); }
    let x = rauschen(60 * 48_000, 0.5);
    let y = lauf(&mut p, &x);
    y.chunks(480).map(|c| (c.iter().map(|v| v.0 * v.0).sum::<f32>() / c.len() as f32).sqrt()).collect()
}

#[test]
fn die_bewegung_wiederholt_sich_nicht() {
    // Rate knob 0.5 = 1 (about one swing per second); the lags run from 1 s to 12 s of the 100 Hz envelope
    let chaos = huellkurve(GRAPH, &[(DEPTH, 0.5)]);
    let lfo = huellkurve(&lfo_fassung(), &[(DEPTH, 0.5)]);
    let rc = autokorrelation_max(&chaos, 100.0, 1.0, 12.0);
    let rl = autokorrelation_max(&lfo, 100.0, 1.0, 12.0);
    println!("MESS fx-filter-chaos envelope autocorrelation peak over lags 1..12 s: chaos {rc:.3}, lfo control {rl:.3}");
    assert!(rl > 0.7, "the periodic control should repeat: {rl}");
    assert!(rc < 0.9, "the chaos envelope repeats at some period: {rc}");
}

/// 60 s of pink noise at the defaults and at the extremes: finite and inside the same bound as the other filters
#[test]
fn sechzig_sekunden_pegel_und_nan_sicherheit() {
    let x = rosa(60 * 48_000);
    let faelle: [(&str, Vec<(usize, f32)>); 4] = [
        ("defaults", vec![]),
        ("all knobs at 1", (1..=6).map(|n| (n, 1.0f32)).collect()),
        ("all knobs at 0", (1..=6).map(|n| (n, 0.0f32)).collect()),
        ("fast, deep, resonant", vec![(RATE, 1.0), (DEPTH, 1.0), (RESO, 1.0), (CUTOFF, 0.2)]),
    ];
    for (name, k) in faelle {
        let y = lauf(&mut lade(&k), &x);
        assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()), "{name}: not finite");
        let s = spitze(&y);
        println!("MESS fx-filter-chaos 60 s pink noise, {name}: peak {s:.3}, rms {:.1} dB", 20.0 * rms(&y).max(1e-9).log10());
        assert!(s <= 4.0, "{name}: peak {s}");
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(RATE, 0.8f32), (DEPTH, 0.9), (STEREO, 1.0), (MIX, 0.7)];
    let soll = lauf(&mut lade(&einstellung), &x);
    let mut benutzt = lade(&einstellung);
    lauf(&mut benutzt, &x);
    benutzt.zuruecksetzen();
    let ist = lauf(&mut benutzt, &x);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "a reset differs from a fresh load");
}

#[test]
fn ohne_allokation() {
    echtzeitpfad_ohne_allokation(&rauschen(96_000, 0.5), || lade(&[]), NAMEN.len(), |v| v);
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    for (name, k) in [("defaults", vec![]), ("Rate and Depth at maximum", vec![(RATE, 1.0f32), (DEPTH, 1.0)])] {
        // the best of three runs (the machine is shared); the checksum keeps the work from being optimised away
        let mut ns = f64::MAX;
        let mut s = 0.0f32;
        for _ in 0..3 {
            let mut p = lade(&k);
            s = 0.0;
            let a = std::time::Instant::now();
            for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
            ns = ns.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
        }
        println!("MESS cost fx-filter-chaos {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-filter-chaos", GRAPH, &START, 0xd47ddd8633bcc9a1);
    render_hilfe::pin_pruefen("fx-filter-chaos", GRAPH, &[(None, 0xbfab08f3d0ef28ce), (Some(0.2), 0x19032850a5984b79), (Some(0.8), 0x4374c62ea5b6d042)]);
}
