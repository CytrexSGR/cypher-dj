//! Cypher Pitch devices (demos/fx-micropitch.json, fx-harmonizer.json, fx-shimmer.json), built by `build_tonhoehe.py` around the `tonhoehe` block.
//! Pins per device: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts,
//! the device-specific behaviour (detune in cent, interval, shimmer octave, bounded feedback) and no allocation in the real-time path.
//! The latency of the pitch block is creative (half a window), so `Programm::latenz` stays 0 and the tests state the delay explicitly.
use baukasten_dsp::{uebersetze, Programm, REGLER};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

mod common;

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
const MICRO: &str = include_str!("../demos/fx-micropitch.json");
const HARMO: &str = include_str!("../demos/fx-harmonizer.json");
const SHIMMER: &str = include_str!("../demos/fx-shimmer.json");

fn lade(json: &str, k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(json, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

/// Dominant frequency of `y` (1 s from `von`): Hann-windowed single-bin scan around `mitte` +-`halb` Hz, parabolic refinement
fn frequenz(y: &[f32], von: usize, mitte: f64, halb: f64) -> f64 {
    let n = 48_000;
    let seg: Vec<f64> = (0..n).map(|i| y[von + i] as f64 * (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos())).collect();
    let schritt = 0.05;
    let k = (2.0 * halb / schritt) as usize;
    let mag: Vec<f64> = (0..=k).map(|j| {
        let w = std::f64::consts::TAU * (mitte - halb + j as f64 * schritt) / SR as f64;
        let (mut re, mut im) = (0.0, 0.0);
        for (i, v) in seg.iter().enumerate() { re += v * (w * i as f64).cos(); im += v * (w * i as f64).sin(); }
        re * re + im * im
    }).collect();
    let m = (0..mag.len()).max_by(|a, b| mag[*a].total_cmp(&mag[*b])).unwrap();
    assert!(m > 0 && m < k, "peak at the edge of the scan");
    let (a, b, c) = (mag[m - 1].ln(), mag[m].ln(), mag[m + 1].ln());
    mitte - halb + (m as f64 + 0.5 * (a - c) / (a - 2.0 * b + c)) * schritt
}

fn cent(ist: f64, soll: f64) -> f64 { 1200.0 * (ist / soll).log2() }

/// Energy of `y` at `f` (single-bin DFT over the whole slice)
fn bin(y: &[f32], f: f64) -> f64 {
    let w = std::f64::consts::TAU * f / SR as f64;
    let (mut re, mut im) = (0.0, 0.0);
    for (i, v) in y.iter().enumerate() { re += *v as f64 * (w * i as f64).cos(); im += *v as f64 * (w * i as f64).sin(); }
    (re * re + im * im).sqrt() / y.len() as f64
}

/// the shared checks of a device: load, 0.5 fill, names, finite and audible at the defaults, every knob acts, no allocation
fn grundpruefung(json: &str, name: &str, namen: &[&str]) {
    let p = lade(json, &[]);
    assert!(p.hat_eingang(), "{name}: an effect graph");
    assert_eq!(p.latenz(), 0, "{name}: the creative delay is not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "{name}: an insert graph keeps the 0.5 fill");
    let n: Vec<&str> = p.regler_namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, namen);
    let x = common::musik_probe();
    let mut q = lade(json, &[]);
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { q.setze_eingang(v, v); q.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && q.rettungen == 0);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS {name} defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "{name}: silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "{name}: peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts (the mechanical form of the sweep in beispiele_konvention.rs): knob 0 against 1, the others at the 0.5 fill
    let probe = |k: &[(usize, f32)]| { let mut p = lade(json, k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=namen.len() {
        let (a, b) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep {name} knob {nr} ({}): {d:.4}", namen[nr - 1]);
        assert!(d > 0.0, "{name}: knob {nr} is dead");
    }
}

fn ohne_allokation(json: &str, name: &str) {
    let x = rauschen(96_000, 0.5);
    let vor = anforderungen();
    let mut p = lade(json, &[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % 5, (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, *v);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "{name}: the real-time path asked for memory");
    assert!(summe.is_finite());
}

// ---------------------------------------------------------------------------------------------------------------------- fx-micropitch
#[test]
fn micropitch_grundpruefung() { grundpruefung(MICRO, "fx-micropitch", &["Detune", "Delay", "Window", "Wobble", "Mix"]); }

#[test]
fn micropitch_mix_null_ist_die_verzoegerte_eingabe() {
    // Window 0.5 = 30 ms -> dry delayed by 15 ms = 720 samples on the left; the right side adds Delay 0.5 = 8 ms = 384 samples
    let x = rauschen(20_000, 0.7);
    let mut p = lade(MICRO, &[(5, 0.0)]);
    let y = lauf(&mut p, &x);
    let fehler = (1200..x.len()).fold(0.0f32, |f, i| f.max((y[i].0 - x[i - 720]).abs()).max(if i >= 1200 + 384 { (y[i].1 - x[i - 720 - 384]).abs() } else { 0.0 }));
    println!("MESS micropitch mix 0: largest deviation {fehler:e}");
    assert!(fehler < 1e-5, "mix 0 deviates by {fehler}");
}

#[test]
fn micropitch_detune_in_cent_je_seite() {
    // Detune at its maximum (50 cent), Wobble 0, Mix 1: left -50 cent, right +50 cent
    let x = sinus(1000.0, 96_000, 0.4);
    let mut p = lade(MICRO, &[(1, 1.0), (4, 0.0), (5, 1.0)]);
    let y = lauf(&mut p, &x);
    let (l, r): (Vec<f32>, Vec<f32>) = y.iter().copied().unzip();
    for (seite, daten, soll) in [("left", &l, -50.0f64), ("right", &r, 50.0)] {
        let ist = frequenz(daten, 30_000, 1000.0 * (soll / 1200.0).exp2(), 8.0);
        let fehler = cent(ist, 1000.0 * (soll / 1200.0).exp2());
        println!("MESS micropitch {seite}: {ist:.2} Hz, error {fehler:+.3} cent");
        assert!(fehler.abs() <= 3.0, "{seite}: {fehler} cent");
    }
}

#[test]
fn micropitch_ohne_allokation() { ohne_allokation(MICRO, "fx-micropitch"); }

// ---------------------------------------------------------------------------------------------------------------------- fx-harmonizer
#[test]
fn harmonizer_grundpruefung() { grundpruefung(HARMO, "fx-harmonizer", &["Pitch", "Fine", "Window", "Delay", "Feedback", "Mix"]); }

#[test]
fn harmonizer_intervall_stimmt() {
    // Pitch knob 1 = +12 st, Fine 0.5 = 0, Feedback 0, Mix 1: 500 Hz in, 1000 Hz out on both sides; Pitch 0 = -12 st: 250 Hz
    let x = sinus(500.0, 96_000, 0.4);
    for (nr, wert, soll) in [(1usize, 1.0f32, 1000.0f64), (1, 0.0, 250.0)] {
        let mut p = lade(HARMO, &[(nr, wert), (5, 0.0), (6, 1.0)]);
        let y = lauf(&mut p, &x);
        let (l, r): (Vec<f32>, Vec<f32>) = y.iter().copied().unzip();
        assert_eq!(l, r, "the shifted voice is mono");
        let ist = frequenz(&l, 40_000, soll, 8.0);
        println!("MESS harmonizer pitch knob {wert}: {ist:.2} Hz, expected {soll}, error {:+.3} cent", cent(ist, soll));
        assert!(cent(ist, soll).abs() <= 3.0);
    }
}

#[test]
fn harmonizer_rueckkopplung_verlaengert_den_schwanz() {
    // a burst, then silence: with Feedback the repeats keep coming (each one shifted again), without they stop after the first pass
    let mut x = sinus(300.0, 24_000, 0.4);
    x.extend(std::iter::repeat(0.0).take(96_000));
    let schwanz = |fb: f32| { let mut p = lade(HARMO, &[(1, 0.46), (4, 0.2), (5, fb), (6, 1.0)]); rms(&lauf(&mut p, &x)[36_000..60_000]) };
    let (ohne, mit) = (schwanz(0.0), schwanz(0.9));
    println!("MESS harmonizer tail rms: feedback 0 {ohne:.5}, feedback max {mit:.5}");
    assert!(mit > ohne * 5.0 + 1e-4, "feedback does not feed the tail: {mit} vs {ohne}");
}

#[test]
fn harmonizer_ohne_allokation() { ohne_allokation(HARMO, "fx-harmonizer"); }

// ------------------------------------------------------------------------------------------------------------------------ fx-shimmer
#[test]
fn shimmer_grundpruefung() { grundpruefung(SHIMMER, "fx-shimmer", &["Shift", "Feedback", "Window", "Damp", "Mix"]); }

#[test]
fn shimmer_baut_die_oktave_auf() {
    // 440 Hz for 0.3 s, then silence; Shift 0.5 = +12 st. The tail from 1 s on holds 880 Hz only through the shimmer loop
    let mut x = sinus(440.0, 14_400, 0.4);
    x.extend(std::iter::repeat(0.0).take(144_000));
    let tail = |fb: f32| {
        let mut p = lade(SHIMMER, &[(2, fb), (5, 1.0)]);
        let y = lauf(&mut p, &x);
        let l: Vec<f32> = y[48_000..].iter().map(|v| v.0).collect();
        (bin(&l, 880.0), bin(&l, 440.0))
    };
    let ((o880, o440), (m880, m440)) = (tail(0.0), tail(0.5));
    println!("MESS shimmer tail 880 Hz: feedback 0 {o880:.2e}, feedback 0.45 {m880:.2e}; 440 Hz: {o440:.2e} / {m440:.2e}");
    assert!(m880 > o880 * 3.0, "the octave does not build up: {m880:e} vs {o880:e}");
}

#[test]
fn shimmer_bleibt_bei_voller_rueckkopplung_beschraenkt() {
    let x = rauschen(48_000, 0.8);
    let mut p = lade(SHIMMER, &[(2, 1.0), (4, 1.0), (5, 1.0)]);
    let mut maximum = 0.0f32;
    for i in 0..SR as usize * 12 {
        p.setze_eingang(if i < x.len() { x[i] } else { 0.0 }, 0.0);
        let (l, r) = p.sample_stereo();
        assert!(l.is_finite() && r.is_finite(), "sample {i}");
        maximum = maximum.max(l.abs()).max(r.abs());
    }
    println!("MESS shimmer feedback max, damp max: peak {maximum:.3}");
    assert!(maximum < 8.0, "peak {maximum}");
}

#[test]
fn shimmer_ohne_allokation() { ohne_allokation(SHIMMER, "fx-shimmer"); }

// ---------------------------------------------------------------------------------------------------------------------------- cost
#[test]
fn kosten_je_geraet_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    for (name, json) in [("fx-micropitch", MICRO), ("fx-harmonizer", HARMO), ("fx-shimmer", SHIMMER)] {
        let mut p = lade(json, &[]);
        let a = std::time::Instant::now();
        let mut s = 0.0f32;
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
        println!("MESS cost {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}
