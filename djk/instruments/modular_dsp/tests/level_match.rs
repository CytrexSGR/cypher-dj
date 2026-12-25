//! `komp` with `match` 1 (level match): the signal follows the level of the key. Follow only turns down, catch holds the reference
//! of the moment it began, stand holds the gain, off is unity.
use baukasten_dsp::{uebersetze, Programm};

const SR: f32 = 48_000.0;

/// Effect graph: the left input is the signal, the right input the reference, knob 1 the mode.
fn graph(values: &str) -> String {
    format!(concat!(r#"{{"format":"baukasten/2","name":"lm","stimmen":1,"knoten":["#,
                    r#"{{"id":"e","art":"eingang"}},{{"id":"m","art":"regler","nr":1,"min":0,"max":3}},{{"id":"k","art":"komp","match":1{}}},{{"id":"o","art":"ausgang"}}],"#,
                    r#""kanten":[{{"von":"e.l","nach":"k.x"}},{{"von":"e.r","nach":"k.kl"}},{{"von":"e.r","nach":"k.kr"}},{{"von":"m.aus","nach":"k.mode"}},"#,
                    r#"{{"von":"k.l","nach":"o.l"}},{{"von":"k.r","nach":"o.r"}}]}}"#), values)
}

fn load(values: &str, mode: f32) -> Programm {
    let mut p = uebersetze(&graph(values), SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_regler(1, mode / 3.0);
    p
}

/// `seconds` of a 1 kHz sine of amplitude `signal` against a reference of amplitude `reference`; the output level in dB of
/// the last quarter.
fn level(p: &mut Programm, signal: f32, reference: f32, seconds: f32) -> f32 {
    let n = (seconds * SR) as usize;
    let mut sum = 0.0f64;
    for t in 0..n {
        let s = (2.0 * std::f32::consts::PI * 1000.0 * t as f32 / SR).sin();
        p.setze_eingang(signal * s, reference * s);
        let (l, _) = p.sample_stereo();
        if t >= 3 * n / 4 { sum += (l as f64).powi(2); }
    }
    (10.0 * (sum / (n - 3 * n / 4) as f64).max(1e-20).log10()) as f32
}

fn sine_db(a: f32) -> f32 { 20.0 * (a / 2f32.sqrt()).log10() }

#[test]
fn follow_turns_a_loud_signal_down_to_the_reference_and_never_up() {
    let loud = level(&mut load("", 1.0), 0.8, 0.1, 2.0);
    assert!((loud - sine_db(0.1)).abs() < 0.5, "matched down to the reference: {loud}");
    let quiet = level(&mut load("", 1.0), 0.05, 0.5, 2.0);
    assert!((quiet - sine_db(0.05)).abs() < 0.1, "boost 0 dB leaves a quiet signal alone: {quiet}");
    let margin = level(&mut load(r#","margin":6"#, 1.0), 0.8, 0.1, 2.0);
    assert!((margin - sine_db(0.1) - 6.0).abs() < 0.5, "6 dB above the reference: {margin}");
}

#[test]
fn boost_lifts_a_quiet_signal_as_far_as_it_is_allowed() {
    let y = level(&mut load(r#","boost":18"#, 1.0), 0.05, 0.2, 2.0);
    assert!((y - sine_db(0.2)).abs() < 0.5, "lifted to the reference: {y}");
    let capped = level(&mut load(r#","boost":6"#, 1.0), 0.01, 0.4, 2.0);
    assert!((capped - sine_db(0.01) - 6.0).abs() < 0.2, "at most 6 dB: {capped}");
}

#[test]
fn catch_holds_the_reference_and_stand_holds_the_gain() {
    let mut p = load(r#","boost":18"#, 1.0);
    level(&mut p, 0.1, 0.2, 2.0);
    p.setze_regler(1, 2.0 / 3.0);
    // the key falls away, the signal changes: still matched to what the key was
    let caught = level(&mut p, 0.05, 0.0, 3.0);
    assert!((caught - sine_db(0.2)).abs() < 0.5, "catch keeps the reference: {caught}");
    p.setze_regler(1, 1.0);
    let held = level(&mut p, 0.025, 0.0, 2.0);
    assert!((held - sine_db(0.2) + 6.0).abs() < 0.5, "stand keeps the gain: {held}");
    p.setze_regler(1, 0.0);
    let off = level(&mut p, 0.05, 0.9, 1.0);
    assert!((off - sine_db(0.05)).abs() < 0.1, "off is unity: {off}");
}

#[test]
fn it_needs_a_key_and_keeps_its_values_in_range() {
    let unkeyed = graph("").replace(r#"{"von":"e.r","nach":"k.kl"},{"von":"e.r","nach":"k.kr"},"#, "");
    assert!(uebersetze(&unkeyed, SR).is_err(), "a level match without a reference");
    for bad in [r#","margin":99"#, r#","window":0"#, r#","ref_window":0"#, r#","ref_hold":-1"#, r#","boost":99"#] {
        assert!(uebersetze(&graph(bad), SR).is_err(), "{bad}");
    }
}

#[test]
fn a_reset_starts_over() {
    let mut p = load("", 1.0);
    let first = level(&mut p, 0.8, 0.1, 0.2);
    level(&mut p, 0.8, 0.8, 1.0);
    p.zuruecksetzen();
    p.setze_regler(1, 1.0 / 3.0);
    assert_eq!(level(&mut p, 0.8, 0.1, 0.2).to_bits(), first.to_bits());
}
