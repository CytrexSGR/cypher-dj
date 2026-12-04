//! Cypher FDN device (demos/fx-fdn.json), built by `build_fdn.py` around the `fdn` block.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, the tail
//! follows Decay, Mix 0 is the dry input, Predelay delays the tail, no allocation in the real-time path, reset renders like fresh, and the
//! stored render fingerprints at three settings (start, all knobs 0.2, all knobs 0.8) guard against drift of the node's sound.
use baukasten_dsp::{uebersetze, Programm, REGLER};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

mod common;
mod render_hilfe;

struct Zaehler;
thread_local! { static ANFORDERUNGEN: Cell<usize> = const { Cell::new(0) }; }
fn anforderungen() -> usize { ANFORDERUNGEN.with(|c| c.get()) }
unsafe impl GlobalAlloc for Zaehler {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        ANFORDERUNGEN.with(|c| c.set(c.get() + 1));
        System.alloc(l)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, n: usize) -> *mut u8 {
        ANFORDERUNGEN.with(|c| c.set(c.get() + 1));
        System.realloc(p, l, n)
    }
}
#[global_allocator]
static A: Zaehler = Zaehler;

const SR: f32 = 48_000.0;
const FDN: &str = include_str!("../demos/fx-fdn.json");
const NAMEN: [&str; 6] = ["Mix", "Decay", "Size", "Damp", "Mod", "Predelay"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(FDN, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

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
    let x = rauschen(96_000, 0.5);
    let vor = anforderungen();
    let mut p = lade(&[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % 6, (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, *v);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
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
