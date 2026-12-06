//! The fold chain (src/programm/falten.rs, `Kette`): `konst`, `mul`, `add`, `transponiere` and `wahl` nodes that only knobs and
//! constants feed leave the per-sample loop. They run when a knob moves (and a `wahl` while it crossfades), not in every sample.
//! Folded and `setze_falten(false)` (the whole chain evaluated at the start of every sample, the work the step list did before)
//! must give the same bits: every example graph with knobs gliding as the host does and a reset in the middle, `fx-hall-typen`
//! at fixed knobs, and a small graph whose `wahl` crossfades while two knobs move in the same sample, with a sleep in between.
mod render_hilfe;
use baukasten_dsp::{Programm, REGLER};
use render_hilfe::*;

fn gleich(a: &[f32], b: &[f32]) -> bool { a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits()) }

fn hall_typen() -> String { graphen().into_iter().find(|(n, _)| n == "fx-hall-typen.json").expect("fx-hall-typen.json").1 }

/// All knobs glide with a per-sample one-pole towards a target that changes every 2500 samples (the host smooths this way);
/// `reset_bei` forces `zuruecksetzen` before that sample, `schlaf_bei` calls `schlaf_vorbei(4800)`.
fn lauf(json: &str, falten: bool, samples: usize, reset_bei: Option<usize>, schlaf_bei: Option<usize>) -> Vec<f32> {
    let mut p = lade(json).unwrap();
    p.setze_falten(falten);
    p.setze_takt(0.0, 2.0 / SR as f64);
    let ziele = [0.0f32, 1.0, 0.25, 0.75, 0.5, 0.9, 0.1];
    let mut ist = [0.5f32; REGLER];
    let mut aus = Vec::with_capacity(2 * samples);
    for n in [45u8, 52, 57, 61] { p.note_an(n, 0.8); }
    for i in 0..samples {
        if i == 4_000 { p.note_aus(52); }
        if reset_bei == Some(i) { p.zuruecksetzen(); }
        if schlaf_bei == Some(i) { p.schlaf_vorbei(4_800); }
        for k in 0..REGLER {
            let ziel = ziele[(i / 2_500 + k) % ziele.len()];
            ist[k] += (ziel - ist[k]) * (0.0005 + 0.0001 * (k % 7) as f32);
            p.setze_regler(k + 1, ist[k]);
        }
        if p.hat_eingang() {
            let x = ((i as f32) * 0.05).sin() * 0.5;
            p.setze_eingang(x, x);
        }
        let (l, r) = p.sample_stereo();
        aus.push(l);
        aus.push(r);
    }
    aus
}

#[test]
fn gleitende_knoepfe_sind_bitgleich_bei_allen_graphen() {
    for (name, json) in graphen() {
        assert!(gleich(&lauf(&json, true, 9_000, None, None), &lauf(&json, false, 9_000, None, None)), "{name}: gliding knobs differ");
    }
}

#[test]
fn reset_und_schlaf_mitten_im_lauf_sind_bitgleich() {
    for (name, json) in graphen() {
        let (a, b) = (lauf(&json, true, 9_000, Some(3_000), Some(6_000)), lauf(&json, false, 9_000, Some(3_000), Some(6_000)));
        assert!(gleich(&a, &b), "{name}: output after zuruecksetzen / schlaf_vorbei differs");
    }
}

#[test]
fn hall_typen_feste_knoepfe_sind_bitgleich() {
    let json = hall_typen();
    let mut klang = 0;
    for e in EINSTELLUNGEN {
        let spiel = |falten: bool| {
            let mut p = lade(&json).unwrap();
            p.setze_falten(falten);
            spiele(&mut p, e)
        };
        let (a, b) = (spiel(true), spiel(false));
        assert!(gleich(&a, &b), "fx-hall-typen knobs {e:?}: folded output differs");
        klang += a.iter().any(|v| *v != 0.0) as usize;
    }
    assert!(klang >= 4, "fx-hall-typen is silent at most settings, the comparison would prove nothing: {klang}");
}

#[test]
fn hall_typen_kette_rechnet_nur_bei_einer_aenderung() {
    let mut p = lade(&hall_typen()).unwrap();
    let ops = p.falt_knoten();
    assert!(ops >= 150, "the control chain of fx-hall-typen must be folded, got {ops} nodes");
    let sample = |p: &mut Programm, n: usize| for i in 0..n { p.setze_eingang(0.3, 0.3); let _ = i; p.sample_stereo(); };
    // settled: the first samples run the chain, the position of every `wahl` is taken at once
    sample(&mut p, 2_000);
    let a = p.falt_auswertungen();
    sample(&mut p, 10_000);
    assert_eq!(p.falt_auswertungen(), a, "no knob moved: the chain must not run");
    let a = p.falt_auswertungen();
    // one knob moves once: only what it feeds runs, a `wahl` for as long as it crossfades (blende <= 150 ms = 7200 samples)
    p.setze_regler(1, 0.9);
    sample(&mut p, 10_000);
    let b = p.falt_auswertungen() - a;
    assert!(b > 0, "the knob feeds the chain");
    assert!(b < ops as u64 * 10_000 / 3, "a knob that moved once must not run the chain in every sample: {b} evaluations of {ops} nodes");
    // all crossfades are over after 150 ms: quiet again
    sample(&mut p, 1_000);
    let b2 = p.falt_auswertungen();
    sample(&mut p, 5_000);
    assert_eq!(p.falt_auswertungen(), b2, "the crossfades are over: the chain must not run");
    // the reference mode runs all of it in every sample
    p.setze_falten(false);
    let c = p.falt_auswertungen();
    sample(&mut p, 100);
    assert_eq!(p.falt_auswertungen() - c, 100 * ops as u64);
}

/// k1 selects (3 positions, 20 ms crossfade), k2 and k3 feed two candidates through `mul` / `add`, `tr` transposes the saw's
/// frequency by k2; everything that feeds `w` is folded, the saw and the output `mul` are not.
const SCHALT: &str = r#"{"format":"baukasten/2","name":"kette","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},
{"id":"k1","art":"regler","nr":1,"min":0,"max":1},{"id":"k2","art":"regler","nr":2,"min":0,"max":1},{"id":"k3","art":"regler","nr":3,"min":-1,"max":1},
{"id":"c","art":"konst","wert":0.2},{"id":"m1","art":"mul","b":2.0},{"id":"a1","art":"add","b":0.1},{"id":"tr","art":"transponiere","st":3},
{"id":"w","art":"wahl","n":3,"norm":1,"blende":20},{"id":"g","art":"mul"},{"id":"o","art":"ausgang"}],
"kanten":[{"von":"n.hz","nach":"tr.hz"},{"von":"k2.aus","nach":"tr.cent"},{"von":"tr.aus","nach":"s.hz"},
{"von":"k2.aus","nach":"m1.a"},{"von":"k3.aus","nach":"a1.a"},{"von":"c.aus","nach":"a1.c"},
{"von":"k1.aus","nach":"w.wahl"},{"von":"m1.aus","nach":"w.e1"},{"von":"a1.aus","nach":"w.e2"},{"von":"c.aus","nach":"w.e3"},
{"von":"s.aus","nach":"g.a"},{"von":"w.aus","nach":"g.b"},{"von":"g.aus","nach":"o.x"}]}"#;

/// samples 0..2000: k1 at 0; at 2000 k1 and k2 move in the SAME sample; at 2300 (inside the crossfade) k1 moves again; at 3000
/// k3 moves; a sleep at 4000; a reset at 5000 followed by a knob move in the sample after it
fn schalt_lauf(falten: bool) -> Vec<f32> {
    let mut p = lade(SCHALT).unwrap();
    p.setze_falten(falten);
    p.setze_takt(0.0, 2.0 / SR as f64);
    let mut aus = Vec::new();
    p.note_an(45, 0.8);
    p.note_an(57, 0.8);
    for i in 0..7_000 {
        match i {
            0 => { p.setze_regler(1, 0.0); p.setze_regler(2, 0.3); p.setze_regler(3, 0.5); }
            2_000 => { p.setze_regler(1, 0.5); p.setze_regler(2, 0.8); }
            2_300 => p.setze_regler(1, 1.0),
            3_000 => p.setze_regler(3, -0.7),
            4_000 => p.schlaf_vorbei(2_400),
            5_000 => p.zuruecksetzen(),
            5_001 => { p.setze_regler(1, 0.0); p.setze_regler(2, 0.1); }
            _ => {}
        }
        let (l, r) = p.sample_stereo();
        aus.push(l);
        aus.push(r);
    }
    aus
}

#[test]
fn wahl_ueberblendet_mit_zwei_knoepfen_im_selben_sample_bitgleich() {
    let (a, b) = (schalt_lauf(true), schalt_lauf(false));
    assert!(gleich(&a, &b), "folded wahl differs from the per-sample reference");
    assert!(a.iter().any(|v| *v != 0.0), "the graph must make sound");
    // the crossfade is audible as a gradual change: the level at the start of the fade at 2000 and 480 samples later differ
    let pegel = |von: usize, bis: usize| a[2 * von..2 * bis].iter().map(|v| v.abs()).fold(0.0f32, f32::max);
    assert!(pegel(2_000, 2_100) != pegel(2_800, 2_900), "the selector change must change the sound");
    let p = lade(SCHALT).unwrap();
    assert_eq!(p.falt_knoten(), 4, "konst, mul, add and wahl are folded, transponiere reads the note");
}
