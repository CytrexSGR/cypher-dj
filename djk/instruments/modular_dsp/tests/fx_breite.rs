//! Cypher width device (demos/fx-breite.json), built by `build_breite.py` around the `pan` block.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, the defaults
//! pass the input bit-exactly, Width 0 folds to mono, Pan at the ends silences one side, no allocation in the real-time path, reset renders like
//! fresh, and the stored render fingerprints at three settings (start, all knobs 0.2, all knobs 0.8) guard against drift of the node's sound.
use baukasten_dsp::{uebersetze, Programm, REGLER};

mod common;
mod render_hilfe;

mod alloc_counter;
use alloc_counter::echtzeitpfad_ohne_allokation;
mod signals;
use signals::{rauschen_seed as rauschen, rms};

const SR: f32 = 48_000.0;
const BREITE: &str = include_str!("../demos/fx-breite.json");
const NAMEN: [&str; 2] = ["Pan", "Width"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(BREITE, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// Stereo input with different left and right (width acts only on the side signal).
fn lauf(p: &mut Programm, l: &[f32], r: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = l.iter().zip(r).map(|(&a, &b)| { p.setze_eingang(a, b); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0);
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let n: Vec<&str> = p.regler_namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let (l, r) = (rauschen(20_000, 0.5, 11), rauschen(20_000, 0.5, 12));
    let y = lauf(&mut lade(&[]), &l, &r);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-breite defaults: rms {db:.1} dB");
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    // every knob acts: knob 0 against 1, the other at the 0.5 fill
    for nr in 1..=NAMEN.len() {
        let (a, b) = (lauf(&mut lade(&[(nr, 0.0)]), &l, &r), lauf(&mut lade(&[(nr, 1.0)]), &l, &r));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-breite knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} is dead");
    }
}

#[test]
fn standard_reicht_bitgleich_durch() {
    let (l, r) = (rauschen(30_000, 0.7, 21), rauschen(30_000, 0.7, 22));
    let y = lauf(&mut lade(&[]), &l, &r);
    assert!(y.iter().zip(l.iter().zip(&r)).all(|((a, b), (x, z))| a.to_bits() == x.to_bits() && b.to_bits() == z.to_bits()),
            "Pan centre with Width 1 must pass the input bit-exactly");
}

#[test]
fn breite_null_ist_mono() {
    let (l, r) = (rauschen(10_000, 0.7, 31), rauschen(10_000, 0.7, 32));
    let y = lauf(&mut lade(&[(2, 0.0)]), &l, &r);
    assert!(y.iter().zip(l.iter().zip(&r)).all(|((a, b), (x, z))| a == b && (a - (x + z) * 0.5).abs() < 1e-6), "Width 0 gives L = R = mid");
}

#[test]
fn pan_an_den_enden_schweigt_eine_seite() {
    let (l, r) = (rauschen(10_000, 0.7, 41), rauschen(10_000, 0.7, 42));
    assert!(lauf(&mut lade(&[(1, 0.0)]), &l, &r).iter().all(|(_, b)| *b == 0.0), "Pan hard left: R = 0");
    assert!(lauf(&mut lade(&[(1, 1.0)]), &l, &r).iter().all(|(a, _)| *a == 0.0), "Pan hard right: L = 0");
}

fn ohne_allokation() {
    echtzeitpfad_ohne_allokation(&rauschen(96_000, 0.5, 51), || lade(&[]), 2, |v| -v * 0.5);
}

#[test]
fn breite_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let (l, r) = (rauschen(30_000, 0.5, 61), rauschen(30_000, 0.5, 62));
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(1, 0.7), (2, 0.9)]);
    let erst = bits(lauf(&mut p, &l, &r));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &l, &r)), "a reset must render like a fresh graph");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished node (`PIN fx-breite ...` lines); guards later drift, not the first version
    render_hilfe::pin_pruefen("fx-breite", BREITE, &[(None, 0x60dc0b06f092bfc9), (Some(0.2), 0xd2630521b1115325), (Some(0.8), 0x3d239cd95ed2f3a1)]);
}
