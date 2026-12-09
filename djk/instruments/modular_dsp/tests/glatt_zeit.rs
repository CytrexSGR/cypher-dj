//! `glatt` extension (LOWLINE plan task 9, spec 2.2 slide row): the input `zeit` (read per sample when wired, the node value otherwise)
//! and the value `takt` (0 = `zeit` in seconds as before, 1 = `zeit` in beats at the host tempo, converted like the `delay` block).
//!   * a wired `zeit` sets the glide time per sample and per voice,
//!   * `takt` 1: `zeit` 0.5 beat is 0.25 s at 120 BPM, a tempo change in the middle of a glide changes the rate,
//!   * `setzen` still jumps, a wired `zeit` of 0 (or below) is no glide,
//!   * without an edge on `zeit` and with `takt` 0 the glide is the old arithmetic.
//! The null proof of every shipped graph is `tests/glatt_bestand.rs` (run by `measure_null.py run glatt-bestand`).
//! Run: cargo test -p baukasten_dsp --test glatt_zeit -- --nocapture
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;
/// 120 BPM = 2 beats per second
const BPS: f64 = 2.0 / 48_000.0;

/// knob 1 -> `g.x`, knob 3 -> `g.setzen`, knob 2 (range -1..1, so a negative time can be wired) -> `g.zeit` when `zeit_regler`;
/// `werte` is appended to the glatt node
fn graph(werte: &str, zeit_regler: bool) -> String {
    let zeit = if zeit_regler { r#",{"von":"k2.aus","nach":"g.zeit"}"# } else { "" };
    format!(
        r#"{{"format":"baukasten/2","name":"g","stimmen":1,"knoten":[{{"id":"k1","art":"regler","nr":1,"min":0,"max":1}},
        {{"id":"k2","art":"regler","nr":2,"min":-1,"max":1}},{{"id":"k3","art":"regler","nr":3,"min":0,"max":1}},{{"id":"g","art":"glatt"{werte}}},
        {{"id":"o","art":"ausgang"}}],"kanten":[{{"von":"k1.aus","nach":"g.x"}},{{"von":"k3.aus","nach":"g.setzen"}},{{"von":"g.aus","nach":"o.x"}}{zeit}]}}"#
    ).replace('\n', "")
}

fn lade(json: &str) -> Programm {
    let mut p = uebersetze(json, SR).unwrap_or_else(|e| panic!("{json}: {e:?}"));
    p.note_an(45, 0.8);
    p.setze_takt(0.0, BPS);
    p
}

/// the gain of the output stage: the settled output for an input of 1 (the glide itself is linear)
fn verstaerkung(json: &str) -> f32 {
    let mut p = lade(json);
    p.setze_regler(1, 1.0);
    p.setze_regler(2, 0.5);
    let mut y = 0.0;
    for _ in 0..4_000 { y = p.sample_stereo().0; }
    assert!(y.abs() > 0.01, "the settled output is silent");
    y
}

/// one run: the knob values per sample come from `regeln(i) -> (x, zeit, setzen, bps)`; returns the output divided by the gain
fn spiele(json: &str, n: usize, regeln: &dyn Fn(usize) -> (f32, f32, f32, f64)) -> Vec<f32> {
    let c = verstaerkung(json);
    let mut p = lade(json);
    let mut beat = 0.0f64;
    (0..n).map(|i| {
        let (x, zk, s, bps) = regeln(i);
        p.setze_takt(beat, bps);
        beat += bps;
        p.setze_regler(1, x);
        p.setze_regler(2, (zk + 1.0) / 2.0);
        p.setze_regler(3, s);
        p.sample_stereo().0 / c
    }).collect()
}

/// reference of the glide: `tau(i)` in samples (<= 0 = no glide), `z0` the state before the first sample
fn referenz(n: usize, tau: &dyn Fn(usize) -> f64, regeln: &dyn Fn(usize) -> (f32, f32, f32, f64)) -> Vec<f32> {
    let mut z = 0.0f64;
    (0..n).map(|i| {
        let (x, _, s, _) = regeln(i);
        let t = tau(i);
        let k = if t > 0.0 { 1.0 - (-1.0 / t).exp() } else { 1.0 };
        if s >= 0.5 { z = x as f64 } else { z += (x as f64 - z) * k }
        z as f32
    }).collect()
}

fn groesster_abstand(a: &[f32], b: &[f32]) -> f32 { a.iter().zip(b).map(|(x, y)| (x - y).abs()).fold(0.0, f32::max) }

#[test]
fn wired_zeit_sets_the_glide_time_per_sample() {
    // step to 1 at once; the time knob: 10 ms, from sample 2000 100 ms, from 9000 2 ms (seconds, takt 0)
    let regeln = |i: usize| (1.0, if i < 2000 { 0.01 } else if i < 9000 { 0.1 } else { 0.002 }, 0.0, BPS);
    let y = spiele(&graph("", true), 14_000, &regeln);
    let r = referenz(14_000, &|i| regeln(i).1 as f64 * SR as f64, &regeln);
    let d = groesster_abstand(&y, &r);
    println!("MESS wired zeit seconds: largest distance to the reference {d:e}");
    assert!(d < 1e-4, "the glide does not follow the wired time: {d}");
    // one time constant of the first stage: 63.2 % after 480 samples
    assert!((y[480] - 0.632).abs() < 0.01, "after one time constant: {}", y[480]);
}

#[test]
fn takt_1_reads_zeit_in_beats_at_the_host_tempo() {
    // zeit 0.5 beat at 120 BPM = 0.25 s = 12000 samples
    let regeln = |_: usize| (1.0, 0.5, 0.0, BPS);
    let y = spiele(&graph(r#","takt":1"#, true), 14_000, &regeln);
    println!("MESS takt 1, 0.5 beat at 120 BPM: after 0.25 s {}", y[12_000]);
    assert!((y[12_000] - 0.632).abs() < 0.0063, "0.5 beat at 120 BPM is 0.25 s: {}", y[12_000]);
    // the same without the wire: the node value `zeit` is in beats then
    let fest = spiele(&graph(r#","takt":1,"zeit":0.5"#, false), 14_000, &regeln);
    assert!(groesster_abstand(&y, &fest) < 1e-6, "the node value and the wired value must agree");
}

#[test]
fn a_tempo_change_in_the_middle_of_a_glide_changes_the_rate() {
    // 120 BPM for 6000 samples, then 240 BPM: the same beat time is half the seconds
    let regeln = |i: usize| (1.0, 0.5, 0.0, if i < 6000 { BPS } else { 2.0 * BPS });
    let y = spiele(&graph(r#","takt":1"#, true), 14_000, &regeln);
    let r = referenz(14_000, &|i| 0.5 / regeln(i).3, &regeln);
    let d = groesster_abstand(&y, &r);
    println!("MESS tempo change: largest distance to the reference {d:e}");
    assert!(d < 1e-4, "the glide does not follow the host tempo: {d}");
    let langsam = spiele(&graph(r#","takt":1"#, true), 14_000, &|_| (1.0, 0.5, 0.0, BPS));
    assert!(y[13_999] > langsam[13_999] + 0.02, "a faster tempo must glide faster: {} against {}", y[13_999], langsam[13_999]);
}

#[test]
fn setzen_jumps_and_a_zeit_of_zero_does_not_glide() {
    let regeln = |i: usize| (if i < 1000 { 0.25 } else { 1.0 }, 0.3, if (3000..3010).contains(&i) { 1.0 } else { 0.0 }, BPS);
    let y = spiele(&graph("", true), 6_000, &regeln);
    let r = referenz(6_000, &|_| 0.3 * SR as f64, &regeln);
    assert!(groesster_abstand(&y, &r) < 1e-4);
    assert!((y[3_000] - 1.0).abs() < 1e-4, "setzen 1 jumps to the input: {}", y[3_000]);
    for zk in [0.0, -1.0] {
        let y = spiele(&graph("", true), 100, &|_| (1.0, zk, 0.0, BPS));
        assert!((y[0] - 1.0).abs() < 1e-4 && y.iter().all(|v| v.is_finite()), "zeit {zk}: no glide, first sample {}", y[0]);
    }
    // takt 1 with a zeit of 0 is no glide either (no division by zero)
    let y = spiele(&graph(r#","takt":1"#, true), 100, &|_| (1.0, 0.0, 0.0, BPS));
    assert!((y[0] - 1.0).abs() < 1e-4 && y.iter().all(|v| v.is_finite()));
}

#[test]
fn without_an_edge_and_with_takt_0_the_glide_is_the_old_arithmetic() {
    // the old step: k = 1 - exp(-1 / (zeit * sr)) in f32, z += (x - z) * k
    for zeit in [0.0f32, 0.0005, 0.01, 0.318, 2.0] {
        let regeln = |i: usize| (if i % 7000 < 3500 { 1.0 } else { 0.2 }, 0.0, if i == 5000 { 1.0 } else { 0.0 }, BPS);
        let y = spiele(&graph(&format!(r#","zeit":{zeit}"#), false), 20_000, &regeln);
        let k = if zeit > 0.0 { 1.0 - (-1.0 / (zeit * SR)).exp() } else { 1.0 };
        let mut z = 0.0f32;
        let r: Vec<f32> = (0..20_000).map(|i| { let (x, _, s, _) = regeln(i); if s >= 0.5 { z = x } else { z += (x - z) * k } z }).collect();
        let d = groesster_abstand(&y, &r);
        assert!(d < 1e-6, "zeit {zeit}: the plain glide differs from the old arithmetic by {d}");
    }
}
