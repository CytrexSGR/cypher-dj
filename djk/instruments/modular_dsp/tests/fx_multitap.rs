//! Cypher MultiTap device (demos/fx-multitap.json), built by `build_multitap.py` around the `multitap` block.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts,
//! the Taps knob sets the number of echoes, Feedback lengthens the tail, a reset renders like a fresh load, no allocation in the
//! real-time path, and the render fingerprints at three settings (start, 0.2, 0.8).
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
const GRAPH: &str = include_str!("../demos/fx-multitap.json");
const NAMEN: [&str; 6] = ["Taps", "Length", "Spread", "Taper", "Feedback", "Mix"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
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

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "a creative delay is not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let n: Vec<&str> = p.regler_namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-multitap defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1, the others at the 0.5 fill
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-multitap knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

/// Number of wet clusters (runs of non-zero samples separated by more than 200 zeros) after sample 0 of an impulse response
fn haufen(y: &[(f32, f32)]) -> usize {
    let (mut n, mut stille, mut aktiv) = (0, 0usize, false);
    for (l, r) in y.iter().skip(1) {
        if l.abs() + r.abs() > 1e-5 {
            if !aktiv { n += 1; aktiv = true; }
            stille = 0;
        } else {
            stille += 1;
            if stille > 200 { aktiv = false; }
        }
    }
    n
}

#[test]
fn der_taps_regler_setzt_die_zahl_der_echos() {
    // Mix 1, Feedback 0, Length 0.5 = 400 ms: knob 0.5 = 8 taps, knob 0 = 1 tap, a knob at 0.75 = about 22 taps
    let impuls = |taps: f32| {
        let mut p = lade(&[(1, taps), (5, 0.0), (6, 1.0)]);
        let x: Vec<f32> = (0..24_000).map(|i| if i == 0 { 1.0 } else { 0.0 }).collect();
        haufen(&lauf(&mut p, &x))
    };
    let (a, b, c) = (impuls(0.0), impuls(0.5), impuls(0.75));
    println!("MESS fx-multitap echoes: Taps knob 0 -> {a}, 0.5 -> {b}, 0.75 -> {c}");
    assert_eq!((a, b), (1, 8));
    assert!((20..=24).contains(&c), "{c} echoes at 0.75");
}

#[test]
fn rueckkopplung_verlaengert_den_schwanz() {
    let mut x = rauschen(4_800, 0.4);
    x.extend(std::iter::repeat(0.0).take(144_000));
    let schwanz = |fb: f32| { let mut p = lade(&[(5, fb), (6, 1.0)]); rms(&lauf(&mut p, &x)[96_000..144_000]) };
    let (ohne, mit) = (schwanz(0.0), schwanz(0.9));
    println!("MESS fx-multitap tail rms (2 s to 3 s): feedback 0 {ohne:.5}, feedback 0.9 {mit:.5}");
    assert!(mit > ohne * 5.0 + 1e-4, "feedback does not feed the tail: {mit} vs {ohne}");
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(1usize, 0.7f32), (3, 0.3), (4, 0.8), (5, 0.4)];
    let mut frisch = lade(&einstellung);
    let soll = lauf(&mut frisch, &x);
    let mut benutzt = lade(&einstellung);
    lauf(&mut benutzt, &x);
    benutzt.zuruecksetzen();
    let ist = lauf(&mut benutzt, &x);
    assert!(soll.iter().zip(&ist).all(|(s, i)| s.0.to_bits() == i.0.to_bits() && s.1.to_bits() == i.1.to_bits()), "a reset differs from a fresh load");
}

#[test]
fn ohne_allokation() {
    let x = rauschen(96_000, 0.5);
    let vor = anforderungen();
    let mut p = lade(&[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % NAMEN.len(), (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, *v);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    for (name, k) in [("defaults, 8 taps", vec![]), ("64 taps", vec![(1usize, 1.0f32)])] {
        let mut p = lade(&k);
        let a = std::time::Instant::now();
        let mut s = 0.0f32;
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
        println!("MESS cost fx-multitap {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished node (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_pruefen("fx-multitap", GRAPH, &[(None, 0xc2f93c74c5a526ac), (Some(0.2), 0xbb86f24e6f2cda0f), (Some(0.8), 0x4b05efe7977044e8)]);
}
