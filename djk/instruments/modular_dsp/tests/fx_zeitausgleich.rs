//! Time Align device (demos/fx-zeitausgleich.json), built by `build_zeitausgleich.py`: a stereo delay line that moves a track forward or
//! back in time. A fixed lead of 492 samples (10.25 ms at 48 kHz) sits in the line, so a "negative" time is a shorter delay than the lead
//! and "0" is the lead itself. Six knobs: Coarse (ms), Fine (us), Invert (polarity), and three more ways to set the same offset: Time (ms),
//! Samples and Distance (m, sound at 343 m/s). The five offsets add.
//! Pins: loads as a stereo effect with the knob names, finite and audible at the defaults, every knob acts, no allocation in the audio path,
//! reset renders like fresh, every knob at its minimum and at its maximum stays finite and inside +-4 on pink noise and on a 60 Hz sine,
//! the render fingerprints at three settings, and measured properties: the shift of an impulse in samples (1 ms is 48 samples, both
//! directions), the delay of sines at steps of 1/64 sample and the 36 degrees of 100 us at 1 kHz, the null of a far microphone against a near
//! one after the alignment (by time, and by distance), the four ways to the same offset, and the high end at a half sample.
use baukasten_dsp::{uebersetze, Programm, REGLER};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::f64::consts::{PI, TAU};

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
const GRAPH: &str = include_str!("../demos/fx-zeitausgleich.json");
const PANEL: &str = include_str!("../paneele/fx-zeitausgleich.json");
const NAMEN: [&str; 6] = ["Coarse", "Fine", "Invert", "Time", "Samples", "Distance"];
/// the fixed lead of the line in samples: the output at every offset 0 is the input delayed by this much
const VORLAUF: usize = 492;
const SCHALL: f64 = 343.0;
/// the start table: knob number and position, the one source of the start values in this file (the panel carries the same values as its
/// defaults, a test below pins that). The graph itself keeps the 0.5 fill. Every offset 0 (the middle of its travel), polarity normal.
const START: [(usize, f32); 6] = [(1, 0.5), (2, 0.5), (3, 0.0), (4, 0.5), (5, 0.5), (6, 0.5)];

fn json() -> serde_json::Value { serde_json::from_str(GRAPH).unwrap() }

/// knob position 0..1 of the physical value `v` on knob `nr`, read from the graph's own `regler` node of that number
fn pos(nr: usize, v: f64) -> f32 {
    let j = json();
    let k = j["knoten"].as_array().unwrap().iter().find(|k| k["art"] == "regler" && k["nr"] == nr).expect("knob");
    let (lo, hi) = (k["min"].as_f64().unwrap(), k["max"].as_f64().unwrap());
    let t = match k["mitte"].as_f64() {
        None => (v - lo) / (hi - lo),
        Some(m) => if (v - m) * (hi - m) >= 0.0 { 0.5 + 0.5 * (v - m) / (hi - m) } else { 0.5 * (v - lo) / (m - lo) },
    };
    assert!((-1e-3..=1.0 + 1e-3).contains(&t), "knob {nr}: {v} is outside the range");
    t.clamp(0.0, 1.0) as f32
}

/// the graph with the start table set before the first sample
fn lade_start() -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in &START { p.setze_regler(n, v); }
    p
}

/// the start table, then the knobs given in physical units (knob number, value): Coarse ms, Fine us, Invert 0/1, Time ms, Samples, Distance m
fn lade(k: &[(usize, f64)]) -> Programm {
    let mut p = lade_start();
    for &(n, v) in k {
        p.setze_regler(n, if n == 3 { v as f32 } else { pos(n, v) });
    }
    p
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// pink noise (Paul Kellet's filter on white noise), scaled to a peak of `spitze`
fn rosa(n: usize, spitze: f32) -> Vec<f32> {
    let w = rauschen(n, 1.0);
    let (mut b0, mut b1, mut b2, mut b3, mut b4, mut b5, mut b6) = (0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32);
    let y: Vec<f32> = w.iter().map(|&x| {
        b0 = 0.99886 * b0 + x * 0.055_517_9; b1 = 0.99332 * b1 + x * 0.075_075_9; b2 = 0.96900 * b2 + x * 0.153_852;
        b3 = 0.86650 * b3 + x * 0.310_485_6; b4 = 0.55000 * b4 + x * 0.532_952_2; b5 = -0.7616 * b5 - x * 0.016_898;
        let s = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362;
        b6 = x * 0.115_926;
        s
    }).collect();
    let pk = y.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    y.iter().map(|v| v / pk * spitze).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

/// the left output for `x`
fn links(p: &mut Programm, x: &[f32]) -> Vec<f64> { lauf(p, x).iter().map(|(l, _)| *l as f64).collect() }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    let mut n: Vec<(usize, &str)> = p.regler_namen.iter().map(|(k, s)| (*k as usize, s.as_str())).collect();
    n.sort();
    assert_eq!(n.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert_eq!(n.iter().map(|(k, _)| *k).collect::<Vec<_>>(), (1..=6).collect::<Vec<_>>());
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-zeitausgleich defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    // at the defaults the device is the input delayed by the lead, sample for sample
    let l = links(&mut lade(&[]), &x);
    for i in 0..x.len() - VORLAUF {
        assert!((l[i + VORLAUF] - x[i] as f64).abs() < 1e-3, "sample {i}: {} instead of {}", l[i + VORLAUF], x[i]);
    }
    // every knob acts: knob at 0 against 1, on a noise probe (a delay knob moves the signal, the polarity knob turns it over)
    let r = rauschen(24_000, 0.5);
    let probe = |k: &[(usize, f32)]| {
        let mut p = lade(&[]);
        for &(nr, pos) in k { p.setze_regler(nr, pos); }
        lauf(&mut p, &r)
    };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-zeitausgleich knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 1e-3, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn die_starttabelle_ist_die_panel_vorgabe() {
    let panel: serde_json::Value = serde_json::from_str(PANEL).unwrap();
    let mut gesehen = 0;
    for s in panel["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let nr: usize = c["bind"]["param"].as_str().unwrap()[1..].parse().unwrap();
            let d = c["default"].as_f64().unwrap_or(0.5);
            let start = START.iter().find(|(n, _)| *n == nr).expect("knob in the start table").1;
            assert!((d - start as f64).abs() < 1e-6, "{}: panel default {d}, start table {start}", c["id"]);
            gesehen += 1;
        }
    }
    assert_eq!(gesehen, START.len(), "every knob has one control");
}

#[test]
fn der_nackte_zustand_bleibt_beschraenkt() {
    // every knob at the 0.5 fill, no value set at all: five seconds of pink noise at -12 dBFS (the loader of a tool, an insert stage of a project)
    let x = rosa(240_000, 0.251_189);
    let mut p = uebersetze(GRAPH, SR).unwrap();
    let y = lauf(&mut p, &x);
    let s = spitze(&y);
    println!("MESS fx-zeitausgleich bare 0.5 state: peak {s:.3}, input peak {:.3}", x.iter().fold(0.0f32, |m, v| m.max(v.abs())));
    assert!(s <= 4.0, "bare state peak {s}");
    assert!(s > 0.05, "the bare state passes the signal (polarity keeps the phase at 0.5): peak {s}");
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
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let k = [(1, -3.7), (2, 41.0), (3, 1.0), (4, 0.9), (5, 17.0), (6, 0.6)];
    let mut p = lade(&k);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn jeder_knopf_am_anschlag_bleibt_beschraenkt() {
    // every knob at its minimum and at its maximum, five seconds of pink noise and of a 60 Hz sine at -6 dBFS
    for (name, x) in [("pink noise", rosa(240_000, 0.5)), ("60 Hz sine", sinus(60.0, 240_000, 0.5))] {
        for stellung in [0.0f32, 1.0] {
            let mut p = uebersetze(GRAPH, SR).unwrap();
            for nr in 1..=6 { p.setze_regler(nr, stellung); }
            let y = lauf(&mut p, &x);
            let s = spitze(&y);
            println!("MESS fx-zeitausgleich every knob at {stellung} on {name}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, knobs at {stellung}: peak {s}");
        }
    }
}

// ------------------------------------------------------------------------------------------------------------------ measured properties
/// the position (in samples, fractional by parabolic interpolation of the three samples around the peak) of the largest magnitude in `y`
fn spitzenlage(y: &[f64]) -> f64 {
    let (i, _) = y.iter().enumerate().fold((0, 0.0f64), |m, (i, v)| if v.abs() > m.1 { (i, v.abs()) } else { m });
    let (a, b, c) = (y[i - 1].abs(), y[i].abs(), y[i + 1].abs());
    let d = a - 2.0 * b + c;
    i as f64 + if d.abs() > 1e-12 { 0.5 * (a - c) / d } else { 0.0 }
}

fn impuls(n: usize) -> Vec<f32> { let mut x = vec![0.0f32; n]; x[100] = 1.0; x }

#[test]
fn eine_millisekunde_sind_achtundvierzig_samples() {
    // measured 1: an impulse at sample 100 comes out at 100 + lead at the defaults; 1 ms of Coarse moves it by 48 samples later, -1 ms by 48
    // earlier; -10 ms and +10 ms (480 samples) near the ends of the knob; the same offsets by the Time knob match. Whole-sample settings land
    // on the sample, so the peak is read to a hundredth of a sample (a fractional setting spreads the impulse over four samples and is
    // measured by the phase of sines instead, see the next test).
    let lage = |k: &[(usize, f64)]| { let mut p = lade(k); spitzenlage(&links(&mut p, &impuls(4_000))) };
    let null = lage(&[]);
    println!("MESS fx-zeitausgleich impulse at the defaults: sample {null:.3} (input at 100, lead {VORLAUF})");
    assert!((null - (100 + VORLAUF) as f64).abs() < 0.01, "defaults: {null}");
    for (ms, knopf) in [(1.0, 1), (-1.0, 1), (1.0, 4), (-1.0, 4), (-10.0, 1), (10.0, 1)] {
        let ist = lage(&[(knopf, ms)]) - null;
        let soll = ms * 48.0;
        println!("MESS fx-zeitausgleich knob {knopf} at {ms:+} ms: impulse moved by {ist:+.3} samples (expected {soll:+.1})");
        assert!((ist - soll).abs() < 0.02, "knob {knopf}, {ms} ms: moved by {ist}, expected {soll}");
    }
}

/// phase of the left output against the input for a steady sine at `f`, in cycles: a DFT at `f` over `n` samples after `vor` to settle
fn phase_zyklen(p: &mut Programm, f: f64, vor: usize, n: usize) -> f64 {
    let w = TAU * f / SR as f64;
    let (mut ya, mut yb) = (0.0, 0.0);
    for i in 0..vor + n {
        let x = (w * i as f64).sin() as f32 * 0.5;
        p.setze_eingang(x, x);
        let (y, _) = p.sample_stereo();
        if i >= vor {
            let win = 0.5 - 0.5 * (TAU * (i - vor) as f64 / n as f64).cos();
            let (s, c) = (w * i as f64).sin_cos();
            ya += win * y as f64 * s;
            yb += win * y as f64 * c;
        }
    }
    // y = A sin(w t + phi): ya ~ A cos(phi) / 2, yb ~ A sin(phi) / 2
    yb.atan2(ya) / TAU
}

/// the extra delay in samples that setting `k` gives over the defaults, from the phase of a sine at `f` (taken within half a period)
fn mehr_verzoegerung(k: &[(usize, f64)], f: f64) -> f64 {
    let a = phase_zyklen(&mut lade(&[]), f, 20_000, 24_000);
    let b = phase_zyklen(&mut lade(k), f, 20_000, 24_000);
    let mut d = a - b;   // later means a lower phase
    d -= d.round();
    d * SR as f64 / f
}

#[test]
fn die_feinstimmung_geht_in_vierundsechzigstel_samples() {
    // measured 2: the delay of a 1 kHz sine at fine steps of 1/64 sample (326 ns at 48 kHz: 1, 17, 33 and 63 steps, set by the Fine knob in
    // microseconds) is right within 1/64 sample (a sixty-fourth); a Fine of +100 us turns a 1 kHz sine by 36 degrees within 0.5 degrees and
    // a 10 kHz sine by 360 degrees (a whole turn, so the phase is the same) within 5 degrees, no level step on the way
    let schritt_us = 1e6 / (64.0 * SR as f64);
    for n in [1.0, 17.0, 33.0, 63.0] {
        let ist = mehr_verzoegerung(&[(2, n * schritt_us)], 1000.0);
        println!("MESS fx-zeitausgleich fine {n} x 1/64 sample ({:.3} us): measured {ist:.5} samples (expected {:.5})", n * schritt_us, n / 64.0);
        assert!((ist - n / 64.0).abs() < 1.0 / 64.0, "{n}/64 sample: measured {ist}");
    }
    let grad = |f: f64, us: f64| {
        let a = phase_zyklen(&mut lade(&[]), f, 20_000, 24_000);
        let b = phase_zyklen(&mut lade(&[(2, us)]), f, 20_000, 24_000);
        let mut d = a - b;
        d -= d.round();
        d * 360.0
    };
    let g1 = grad(1000.0, 100.0);
    let g2 = grad(10_000.0, 100.0);
    println!("MESS fx-zeitausgleich fine +100 us: {g1:.3} deg at 1 kHz (expected 36), {g2:.3} deg at 10 kHz (expected 360 = 0 mod 360)");
    assert!((g1 - 36.0).abs() < 0.5, "1 kHz: {g1} degrees");
    assert!(g2.abs() < 5.0, "10 kHz: {g2} degrees off a whole turn");
    let g3 = grad(1000.0, -100.0);
    assert!((g3 + 36.0).abs() < 0.5, "1 kHz, -100 us: {g3} degrees");
}

/// a band-limited test signal known at every real time: 24 sines from 150 Hz to 3.2 kHz with fixed phases and equal amplitude
fn mehrklang(t: f64) -> f64 {
    let mut s = 0.0;
    for i in 0..24 {
        let f = 150.0 + 3050.0 * (i as f64 / 23.0);
        let ph = ((i * i * 37 + 11) % 97) as f64 / 97.0 * TAU;
        s += (TAU * f * t + ph).sin();
    }
    0.5 * s / 24.0_f64.sqrt() / 2.0
}

/// the far microphone is the near one `d_ms` later; the device (knobs `k`) delays the far one. Returns the level, in dB, of the sum of the
/// output (polarity turned over when `umdrehen`) and the near microphone delayed by the lead, against that near signal: the null depth
fn ausloeschung(d_ms: f64, k: &[(usize, f64)], umdrehen: bool) -> f64 {
    let d = d_ms * 1e-3;
    let n = 48_000usize;
    let mut p = lade(k);
    if umdrehen { p.setze_regler(3, 1.0); }
    let far: Vec<f32> = (0..n).map(|i| mehrklang(i as f64 / SR as f64 - d) as f32).collect();
    let y = links(&mut p, &far);
    let vor = VORLAUF as f64 / SR as f64;
    let (mut r, mut s) = (0.0, 0.0);
    for (i, v) in y.iter().enumerate().skip(12_000) {
        let ref_ = mehrklang(i as f64 / SR as f64 - vor);
        let summe = if umdrehen { *v + ref_ } else { *v - ref_ };
        r += summe * summe;
        s += ref_ * ref_;
    }
    10.0 * (r / s).log10()
}

#[test]
fn die_ausrichtung_loescht_das_zweite_mikrofon() {
    // measured 3: a far microphone 2.5104 ms behind the near one (120.5 samples: half a sample off the grid). Aligned with Coarse -2.5 ms plus
    // Fine -10.4 us, the far signal equals the near one delayed by the lead: the difference is under -45 dB; with the polarity turned over,
    // the sum of the two is the same null. Unaligned (Coarse 0) the difference is above -6 dB (a comb, not a cancellation).
    let d = 2.5104;
    let ausgerichtet = [(1, -2.5), (2, -10.4)];
    let diff = ausloeschung(d, &ausgerichtet, false);
    let summe = ausloeschung(d, &ausgerichtet, true);
    let falsch = ausloeschung(d, &[], false);
    let halb = ausloeschung(d, &[(1, -2.5)], false);
    println!("MESS fx-zeitausgleich null of two microphones: aligned {diff:.1} dB, polarity turned over and summed {summe:.1} dB, unaligned {falsch:.1} dB, coarse only (10.4 us off) {halb:.1} dB");
    assert!(diff < -45.0, "aligned difference {diff:.1} dB");
    assert!(summe < -45.0, "polarity turned over, summed {summe:.1} dB");
    assert!(falsch > -6.0, "unaligned: {falsch:.1} dB is no comb");
    assert!(halb > diff + 15.0, "the fine knob must matter: {halb:.1} against {diff:.1} dB");
}

#[test]
fn vier_wege_zum_selben_wert() {
    // measured 4: 7.1091 ms (8 ft = 2.4384 m at 343 m/s) by Coarse, by Time, by Samples (341.24) and by Distance (2.4384 m) renders the same
    // within 1e-3; and the far microphone at that distance is nulled by the Distance knob alone (-45 dB)
    let ms = 2.4384 / SCHALL * 1e3;
    let x = rauschen(24_000, 0.5);
    let mit = |k: &[(usize, f64)]| links(&mut lade(k), &x);
    let grund = mit(&[(1, ms)]);
    for (name, k) in [("Time", vec![(4, ms)]), ("Samples", vec![(5, ms * 48.0)]), ("Distance", vec![(6, 2.4384)])] {
        let a = mit(&k);
        let abw = a.iter().zip(&grund).fold(0.0f64, |m, (p, q)| m.max((p - q).abs()));
        println!("MESS fx-zeitausgleich {ms:.4} ms by {name} against Coarse: largest difference {abw:.6}");
        assert!(abw < 1e-3, "{name}: difference {abw}");
    }
    let tiefe = ausloeschung(ms, &[(6, -2.4384)], false);
    println!("MESS fx-zeitausgleich far microphone at 8 ft nulled by the Distance knob: {tiefe:.1} dB");
    assert!(tiefe < -45.0, "distance alignment: {tiefe:.1} dB");
}

#[test]
fn der_hochton_bei_halbem_sample() {
    // measured 5: the cost of a fractional delay. On a whole sample the response is flat (19 kHz within 0.01 dB); at the worst fraction, half a
    // sample, 1 kHz stays within 0.05 dB and 19 kHz falls; the figure is printed (the source of the design has 2 dB at 19 kHz at 44.1 kHz
    // for its oversampling filter; this device interpolates with 4 points)
    let gain = |k: &[(usize, f64)], f: f64| {
        let w = TAU * f / SR as f64;
        let mut p = lade(k);
        let (mut a, mut b) = (0.0, 0.0);
        for i in 0..40_000 {
            let x = (w * i as f64).sin() as f32 * 0.25;
            p.setze_eingang(x, x);
            let (y, _) = p.sample_stereo();
            if i >= 20_000 {
                let (s, c) = (w * i as f64).sin_cos();
                a += y as f64 * s;
                b += y as f64 * c;
            }
        }
        20.0 * ((a * a + b * b).sqrt() * 2.0 / 20_000.0 / 0.25).log10()
    };
    let halb = [(2, 0.5e6 / SR as f64)];
    let (g_ganz, g_1k, g_19k) = (gain(&[], 19_000.0), gain(&halb, 1000.0), gain(&halb, 19_000.0));
    println!("MESS fx-zeitausgleich response: whole sample 19 kHz {g_ganz:+.3} dB; half sample 1 kHz {g_1k:+.3} dB, 19 kHz {g_19k:+.2} dB");
    assert!(g_ganz.abs() < 0.01, "whole sample: {g_ganz} dB at 19 kHz");
    assert!(g_1k.abs() < 0.05, "half sample: {g_1k} dB at 1 kHz");
    assert!(g_19k < -0.5 && g_19k > -30.0, "half sample at 19 kHz: {g_19k} dB");
}

#[test]
fn die_polaritaet_dreht_nur_das_vorzeichen() {
    // the Invert knob turns the signal over and moves nothing: at the end of its travel the output is the exact negative of the output at its
    // start (bit for bit, apart from the sign), on any offset setting
    let x = rauschen(20_000, 0.5);
    for k in [vec![], vec![(1, 3.3), (2, 17.0)]] {
        let a = links(&mut lade(&k), &x);
        let mut k2 = k.clone();
        k2.push((3, 1.0));
        let b = links(&mut lade(&k2), &x);
        assert!(a.iter().zip(&b).all(|(p, q)| (p + q).abs() < 1e-6), "invert is not an exact turn-over");
    }
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-zeitausgleich ...` lines); guards later drift, not the first version
    // the start setting is the start table set before the first sample (the graph itself starts at the 0.5 fill)
    let mut p = render_hilfe::lade(GRAPH).unwrap();
    for &(n, v) in &START { p.setze_regler(n, v); }
    let start = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    if start != 0x7372a58e8998c68d { println!("PIN fx-zeitausgleich start {start:#018x}"); panic!("fx-zeitausgleich: render fingerprint at the start table differs from the pin"); }
    render_hilfe::pin_pruefen("fx-zeitausgleich", GRAPH, &[(Some(0.2), 0x25fda211b35a4105), (Some(0.8), 0xc1eeabdd51dca345)]);
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-zeitausgleich: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
}
