//! Cypher Kennlinie device (demos/fx-kennlinie.json), built by `build_curve.py` around the `kennlinie` block.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts,
//! the Function knob sets the slope (0.5 compresses, a knob position for 0 passes the input bit-exactly), a reset renders like a fresh
//! load, no allocation in the real-time path, and the render fingerprints at three settings (start, 0.2, 0.8).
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
const GRAPH: &str = include_str!("../demos/fx-kennlinie.json");
const NAMEN: [&str; 6] = ["Function", "Threshold", "Attack", "Release", "Atten limit", "Gain limit"];
/// knob position of Function 0 (the knob runs -3..2 with 0.5 at +0.5): (0 - -3) / 3.5 * 0.5
const FUNKTION_NULL: f32 = 3.0 / 3.5 * 0.5;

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
    assert_eq!(p.latenz(), 0, "no lookahead, no reported latency");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let n: Vec<&str> = p.regler_namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-kennlinie defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1, the others at the 0.5 fill (Function 0.5 = +0.5, so the curve is live)
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=NAMEN.len() {
        // the gain limit only acts on an expansion (Function below 0): knob 0.1 is Function -1.7
        let fest: &[(usize, f32)] = if nr == 6 { &[(1, 0.1)] } else { &[] };
        let (a, b) = (probe(&[fest, &[(nr, 0.0)]].concat()), probe(&[fest, &[(nr, 1.0)]].concat()));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-kennlinie knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn der_funktionsregler_setzt_die_steigung() {
    let sinus = |db: f32| -> Vec<f32> { (0..48_000).map(|i| 10f32.powf(db / 20.0) * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / SR).sin()).collect() };
    let aus = |knopf: f32, db: f32| { let mut p = lade(&[(1, knopf)]); 20.0 * spitze(&lauf(&mut p, &sinus(db))[43_200..]).log10() };
    // Threshold knob 0.5 = -20 dB, knee 6 dB: both levels are above the knee, at Function 0.5 the output rises 0.5 dB per dB
    let (a, b) = (aus(0.5, -12.0), aus(0.5, -6.0));
    println!("MESS fx-kennlinie Function knob 0.5: -12 dB -> {a:.2}, -6 dB -> {b:.2}");
    assert!(((b - a) / 6.0 - 0.5).abs() < 0.05, "slope {}", (b - a) / 6.0);
    // Function 0 passes the input bit-exactly
    let x = rauschen(20_000, 0.5);
    let y = lauf(&mut lade(&[(1, FUNKTION_NULL)]), &x);
    assert!(x.iter().zip(&y).all(|(x, y)| x.to_bits() == y.0.to_bits() && x.to_bits() == y.1.to_bits()), "Function 0 is not a bit-exact pass");
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(1usize, 0.8f32), (2, 0.6), (3, 0.3), (4, 0.4)];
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

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished node (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_pruefen("fx-kennlinie", GRAPH, &[(None, 0x86ad81efaf4b16b1), (Some(0.2), 0xe0fd1db217ad41ad), (Some(0.8), 0x5c1328b5fe34a119)]);
}
