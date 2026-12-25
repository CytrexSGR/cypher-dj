//! Mangler device (demos/fx-mangler.json), built by `build_mangler.py` around the `mangler` block. The block's timing and click rules are
//! tested in `tests/mangler.rs`; here the device is checked as the studio loads it: the start positions are thru bit for bit, every held
//! control acts and lets go, every knob does something where it applies, the render is bounded, allocation free and repeatable.
use baukasten_dsp::{uebersetze, Programm};

mod common;
mod signals;
use signals::{run_dual_mono as lauf, spitze};
mod alloc_counter;
use alloc_counter::echtzeitpfad_ohne_allokation;

const SR: f32 = 48_000.0;
const GRAPH: &str = include_str!("../demos/fx-mangler.json");
const PANEL: &str = include_str!("../paneele/fx-mangler.json");
const NAMEN: [&str; 32] = ["Action", "Size", "Pitch", "Decay", "Chance", "Filter", "Mix", "Pattern", "Speed Up", "Lane", "Hold Half",
    "Hold Repeat", "Hold Reverse", "Hold Stop", "Hold Start", "Hold Gate", "Step 1", "Step 2", "Step 3", "Step 4", "Step 5", "Step 6", "Step 7",
    "Step 8", "Step 9", "Step 10", "Step 11", "Step 12", "Step 13", "Step 14", "Step 15", "Step 16"];

const ACTION: usize = 1;
const SIZE: usize = 2;
const PITCH: usize = 3;
const DECAY: usize = 4;
const CHANCE: usize = 5;
const FILTER: usize = 6;
const MIX: usize = 7;
const PATTERN: usize = 8;
const SPEED: usize = 9;
const LANE: usize = 10;
const HOLD_HALF: usize = 11;
const HOLD_REPEAT: usize = 12;
const HOLD_REVERSE: usize = 13;
const STEP_1: usize = 17;

/// Knob positions of the choosing knobs
const fn action(a: u8) -> f32 { a as f32 / 6.0 }
const fn pattern(p: u8) -> f32 { p as f32 / 7.0 }
const HALF: u8 = 1;
const REPEAT: u8 = 2;
const REVERSE: u8 = 3;

fn leer() -> Programm { uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}")) }

/// The start positions the page pushes on load: the default of every panel control (a selector's default is its option number)
fn start() -> Vec<(usize, f32)> {
    let panel: serde_json::Value = serde_json::from_str(PANEL).unwrap();
    let mut s = Vec::new();
    for c in panel["sections"].as_array().unwrap().iter().flat_map(|s| s["controls"].as_array().unwrap()) {
        let nr: usize = c["bind"]["param"].as_str().unwrap().trim_start_matches('k').parse().unwrap();
        let d = c["default"].as_f64().unwrap() as f32;
        s.push((nr, match c["options"].as_array() { Some(o) => d / (o.len() - 1) as f32, None => d }));
    }
    assert_eq!(s.len(), NAMEN.len(), "every knob has one control");
    s
}

/// the device as the studio loads it, then the knobs of the case
fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = leer();
    for (n, v) in start().into_iter().chain(k.iter().copied()) { p.setze_regler(n, v); }
    p
}

/// largest difference of two renders from sample `ab` on
fn abstand(a: &[(f32, f32)], b: &[(f32, f32)], ab: usize) -> f32 {
    a[ab..].iter().zip(&b[ab..]).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()))
}

#[test]
fn start_positions_are_thru_bit_for_bit() {
    let p = leer();
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0);
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    assert_eq!(paare.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    let s = start();
    let von = |nr: usize| s.iter().find(|(n, _)| *n == nr).unwrap().1;
    assert_eq!(von(ACTION), 0.0, "Action starts at THRU");
    assert_eq!(von(PATTERN), 0.0, "Pattern starts off");
    assert!((HOLD_HALF..STEP_1).all(|nr| von(nr) == 0.0), "nothing is held at the start: {s:?}");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let anders = x.iter().zip(&y).filter(|(a, b)| a.to_bits() != b.0.to_bits() || a.to_bits() != b.1.to_bits()).count();
    assert_eq!(anders, 0, "thru is not bit for bit the input");
}

#[test]
fn every_held_control_acts_and_lets_go() {
    let x = common::musik_probe();
    for nr in HOLD_HALF..HOLD_HALF + 6 {
        let mut p = lade(&[]);
        let y: Vec<(f32, f32)> = x.iter().enumerate().map(|(i, &v)| {
            if i == 96_000 { p.setze_regler(nr, 1.0); }
            if i == 144_000 { p.setze_regler(nr, 0.0); }
            p.setze_eingang(v, v);
            p.sample_stereo()
        }).collect();
        let held = x[96_000..144_000].iter().zip(&y[96_000..144_000]).fold(0.0f32, |m, (a, b)| m.max((a - b.0).abs()));
        println!("MESS fx-mangler {}: largest difference while held {held:.3}", NAMEN[nr - 1]);
        assert!(held > 0.05, "{} does nothing while held ({held})", NAMEN[nr - 1]);
        let before = x[..96_000].iter().zip(&y[..96_000]).all(|(a, b)| a.to_bits() == b.0.to_bits());
        let after = x[145_000..].iter().zip(&y[145_000..]).all(|(a, b)| a.to_bits() == b.0.to_bits());
        assert!(before && after, "{}: thru before the press {before}, after the release {after}", NAMEN[nr - 1]);
    }
}

#[test]
fn every_knob_does_something_where_it_applies() {
    let x = common::musik_probe();
    let half = (ACTION, action(HALF));
    let repeat = (ACTION, action(REPEAT));
    let reverse = (ACTION, action(REVERSE));
    let lane_half = (PATTERN, pattern(1));
    let own = (PATTERN, pattern(7));
    // (knob, the context it works in, its two ends)
    let faelle: [(usize, Vec<(usize, f32)>, f32, f32); 10] = [
        (ACTION, vec![], 0.0, action(HALF)),
        (SIZE, vec![repeat], 0.0, 1.0),
        (PITCH, vec![reverse], 0.0, 1.0),
        (DECAY, vec![repeat], 0.0, 1.0),
        (CHANCE, vec![repeat], 0.0, 1.0),
        (FILTER, vec![reverse], 0.0, 1.0),
        (MIX, vec![half], 0.0, 1.0),
        (PATTERN, vec![], 0.0, pattern(2)),
        (SPEED, vec![(HOLD_REPEAT, 1.0), (SIZE, 0.75)], 0.0, 1.0),
        (LANE, vec![lane_half], 0.0, 1.0),
    ];
    for (nr, dazu, a, b) in faelle {
        let probe = |v: f32| {
            let mut k = dazu.clone();
            k.push((nr, v));
            lauf(&mut lade(&k), &x)
        };
        let d = abstand(&probe(a), &probe(b), 0);
        println!("MESS sweep fx-mangler knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.01, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
    for s in 0..16usize {
        // a one bar lane: step s of the second bar starts at sample 90_000 + s * 5625
        let ohne = lauf(&mut lade(&[own]), &x);
        let mit = lauf(&mut lade(&[own, (STEP_1 + s, action(REVERSE))]), &x);
        let ab = 90_000 + s * 5625;
        let d = abstand(&ohne[..ab + 5625], &mit[..ab + 5625], ab);
        assert!(d > 0.01, "Step {} does nothing on its own sixteenth ({d})", s + 1);
    }
}

#[test]
fn bounded_with_everything_at_the_ends() {
    let x = common::musik_probe();
    for (name, v) in [("all knobs at 0", 0.0f32), ("all knobs at 1", 1.0)] {
        let k: Vec<(usize, f32)> = (1..=32).map(|n| (n, v)).collect();
        let y = lauf(&mut lade(&k), &x);
        println!("MESS fx-mangler {name}: peak {:.3}", spitze(&y));
        assert!(spitze(&y) <= 1.0, "{name}: peak {}", spitze(&y));
    }
}

#[test]
fn a_reset_renders_like_a_fresh_load() {
    let x = common::musik_probe();
    let k = [(PATTERN, pattern(6)), (CHANCE, 0.7), (FILTER, 0.3), (PITCH, 0.3)];
    let soll = lauf(&mut lade(&k), &x);
    let mut benutzt = lade(&k);
    lauf(&mut benutzt, &x);
    benutzt.zuruecksetzen();
    // a reset leaves the host clock running; the block is locked to the beat grid, so both are played from beat 0 (default 128 BPM)
    benutzt.setze_takt(0.0, 128.0 / 60.0 / SR as f64);
    let ist = lauf(&mut benutzt, &x);
    let anders = soll.iter().zip(&ist).filter(|(s, i)| s.0.to_bits() != i.0.to_bits() || s.1.to_bits() != i.1.to_bits()).count();
    assert_eq!(anders, 0, "a reset differs from a fresh load");
}

#[test]
fn no_allocation_while_rendering() {
    let x = common::musik_probe();
    echtzeitpfad_ohne_allokation(&x[..144_000], || lade(&[]), NAMEN.len(), |v| v);
}
