//! Cypher FDN device (demos/fx-fdn.json), built by `build_fdn.py` around the `fdn` block.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, the tail
//! follows Decay, Mix 0 is the dry input, Predelay delays the tail, no allocation in the real-time path, reset renders like fresh, and the
//! stored render fingerprints at three settings (start, all knobs 0.2, all knobs 0.8) guard against drift of the node's sound.
use baukasten_dsp::{uebersetze, Programm, REGLER};

mod common;
mod render_hilfe;

mod alloc_counter;
use alloc_counter::echtzeitpfad_ohne_allokation;
mod signals;
use signals::{rauschen, rms, run_dual_mono as lauf, spitze};

const SR: f32 = 48_000.0;
const FDN: &str = include_str!("../demos/fx-fdn.json");
const NAMEN: [&str; 6] = ["Mix", "Decay", "Size", "Damp", "Mod", "Predelay"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(FDN, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn impuls(n: usize) -> Vec<f32> { let mut x = vec![0.0; n]; x[0] = 0.5; x }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "the pre-delay is not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let n: Vec<&str> = p.regler_namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let mut q = lade(&[]);
    let y = lauf(&mut q, &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-fdn defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1, the others at the 0.5 fill
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); lauf(&mut p, &x) };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-fdn knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} is dead");
    }
}

#[test]
fn der_schwanz_folgt_decay() {
    // an impulse, then silence; Mix full wet; tail energy 1.5 .. 2.5 s after the impulse at Decay knob 0.2 (about 0.6 s) against 0.8 (about 13 s)
    let x = impuls(4 * 48_000);
    let schwanz = |decay: f32| { let mut p = lade(&[(1, 1.0), (2, decay)]); rms(&lauf(&mut p, &x)[72_000..120_000]) };
    let (kurz, lang) = (schwanz(0.2), schwanz(0.8));
    println!("MESS fx-fdn tail rms: decay 0.2 {kurz:.6}, decay 0.8 {lang:.6}");
    assert!(lang > kurz * 20.0 && lang > 1e-4, "the tail does not follow Decay: {kurz} vs {lang}");
}

#[test]
fn mix_null_ist_die_eingabe() {
    let x = rauschen(30_000, 0.7);
    let mut p = lade(&[(1, 0.0)]);
    let y = lauf(&mut p, &x);
    assert!(y.iter().zip(&x).all(|((l, r), v)| l.to_bits() == v.to_bits() && r.to_bits() == v.to_bits()), "Mix 0 must pass the input bit-exactly");
}

#[test]
fn predelay_verschiebt_den_einsatz() {
    let x = impuls(60_000);
    let einsatz = |pre: f32| {
        let mut p = lade(&[(1, 1.0), (6, pre)]);
        lauf(&mut p, &x).iter().position(|(l, r)| l.abs().max(r.abs()) > 1e-5).expect("silent")
    };
    let (kein, lang) = (einsatz(0.0), einsatz(1.0));
    println!("MESS fx-fdn first output at predelay 0: sample {kein}, at predelay max: sample {lang}");
    assert!(kein < 4_000, "predelay 0 starts late: {kein}");
    assert!(lang > 24_000, "predelay 500 ms starts early: {lang}");
}

fn ohne_allokation() {
    echtzeitpfad_ohne_allokation(&rauschen(96_000, 0.5), || lade(&[]), 6, |v| v);
}

#[test]
fn fdn_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(1, 0.7), (5, 0.9)]);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished node (`PIN fx-fdn ...` lines); guards later drift, not the first version
    render_hilfe::pin_pruefen("fx-fdn", FDN, &[(None, 0xdab8e39c5202ff9d), (Some(0.2), 0xdf0902728c19c0cc), (Some(0.8), 0x4a1ed25127e9d1f4)]);
}
