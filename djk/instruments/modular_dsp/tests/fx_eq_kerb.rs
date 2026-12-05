//! Notch Set device (demos/fx-eq-kerb.json), built by `build_eq_kerb.py`: a low cut (high-pass), two notch/peak bands, a high cut (low-pass),
//! all in series, 36 dB per octave on the cuts. Fourteen knobs: the two cuts, and per band the frequency, a fine tuning in cents, the depth
//! (a share of the depth travel: notch 0..150 dB, peak 0..+15 dB), the width (three steps by the panel: Q 18, 10 and 2), the type
//! (notch or peak) and the in/out switch.
//! Pins: loads as a stereo effect with the knob names, finite and audible at the defaults, every knob acts, no allocation in the audio path,
//! reset renders like fresh, every knob at its minimum and at its maximum stays finite and inside +-4 on pink noise and on a 60 Hz sine, the
//! render fingerprints at three settings, and measured properties: the depth at the notch centre, the -3 dB width of the three steps, the fine
//! tuning onto a drifting mains hum, the peak boost, the cut slope, and the in/out switch.
use baukasten_dsp::{uebersetze, Programm, REGLER};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::f64::consts::PI;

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
const GRAPH: &str = include_str!("../demos/fx-eq-kerb.json");
const PANEL: &str = include_str!("../paneele/fx-eq-kerb.json");
const NAMEN: [&str; 14] = [
    "High cut", "Low cut", "Band 1 freq", "Band 1 fine", "Band 1 depth", "Band 1 width", "Band 1 type", "Band 1 in",
    "Band 2 freq", "Band 2 fine", "Band 2 depth", "Band 2 width", "Band 2 type", "Band 2 in",
];
/// the start table: knob number and position, the one source of the start values in this file (the panel carries the same values as its
/// defaults, a test below pins that). The graph itself keeps the 0.5 fill. Cuts at 20 Hz and 20 kHz, bands at 575 Hz and 3.8 kHz, no fine offset,
/// a notch of 12 dB (a share of 0.08 of the travel), Q 10 (the middle step), notch, in.
const START: [(usize, f32); 14] = [(1, 1.0), (2, 0.115497), (3, 0.486213), (4, 0.5), (5, 0.08), (6, 0.5), (7, 0.0), (8, 1.0), (9, 0.759585),
                                   (10, 0.5), (11, 0.08), (12, 0.5), (13, 0.0), (14, 1.0)];
/// the range of the depth travel: a notch reaches `NOTCH_DB` at the end, a peak `PEAK_DB`
const NOTCH_DB: f64 = 150.0;
const PEAK_DB: f64 = 15.0;
/// the three width steps as Q (the narrowest is the limit of the band engine, 18)
const Q_ENG: f64 = 18.0;
const Q_MITTE: f64 = 10.0;
const Q_BREIT: f64 = 2.0;

fn json() -> serde_json::Value { serde_json::from_str(GRAPH).unwrap() }

/// knob position 0..1 of the physical value `v` on knob `nr`, read from the graph's own first `regler` node of that number
fn pos(nr: usize, v: f64) -> f32 {
    let j = json();
    let k = j["knoten"].as_array().unwrap().iter().find(|k| k["art"] == "regler" && k["nr"] == nr).expect("knob");
    let (lo, hi, log) = (k["min"].as_f64().unwrap(), k["max"].as_f64().unwrap(), k["log"] == 1);
    let teil = |a: f64, b: f64| if log { (v / a).ln() / (b / a).ln() } else { (v - a) / (b - a) };
    let t = match k["mitte"].as_f64() {
        None => teil(lo, hi),
        Some(m) => if (v - m) * (hi - m) >= 0.0 { 0.5 + 0.5 * teil(m, hi) } else { 0.5 * teil(lo, m) },
    };
    assert!((-1e-3..=1.0 + 1e-3).contains(&t), "knob {nr}: {v} is outside the range");
    t.clamp(0.0, 1.0) as f32
}

/// the graph with the start table set before the first sample, then the knobs given in physical units (knob number, value)
fn lade_start() -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in &START { p.setze_regler(n, v); }
    p
}

fn lade(k: &[(usize, f64)]) -> Programm {
    let mut p = lade_start();
    for &(n, v) in k { p.setze_regler(n, pos(n, v)); }
    p
}

/// like `lade`, but with both depths at 0 (the bands start as 12 dB notches; the measurements want a flat start)
fn lade_f(k: &[(usize, f64)]) -> Programm {
    let mut alle = vec![(5, 0.0), (11, 0.0)];
    alle.extend_from_slice(k);
    lade(&alle)
}

/// the knob settings of band `b` (1 or 2) as a notch: frequency in Hz, fine in cents, depth in dB, width as Q
fn kerbe(b: usize, hz: f64, cent: f64, db: f64, q: f64) -> Vec<(usize, f64)> {
    let o = 6 * (b - 1);
    vec![(3 + o, hz), (4 + o, cent), (5 + o, db / NOTCH_DB), (6 + o, q), (7 + o, 0.0)]
}
/// the same band as a peak that boosts by `db`
fn spitze_band(b: usize, hz: f64, cent: f64, db: f64, q: f64) -> Vec<(usize, f64)> {
    let o = 6 * (b - 1);
    vec![(3 + o, hz), (4 + o, cent), (5 + o, db / PEAK_DB), (6 + o, q), (7 + o, 1.0)]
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

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

/// dB gain of the left channel at `f`: a steady sine, `vor` samples to settle, then `n` samples under a Hann window
fn gain_db_mit(p: &mut Programm, f: f64, vor: usize, n: usize) -> f64 {
    let w = 2.0 * PI * f / SR as f64;
    let (mut a, mut b, mut cw) = (0.0, 0.0, 0.0);
    for i in 0..vor + n {
        let x = (w * i as f64).sin() as f32 * 0.25;
        p.setze_eingang(x, x);
        let (y, _) = p.sample_stereo();
        if i >= vor {
            let k = i - vor;
            let win = 0.5 - 0.5 * (2.0 * PI * k as f64 / n as f64).cos();
            let (s, c) = (w * i as f64).sin_cos();
            a += win * y as f64 * s;
            b += win * y as f64 * c;
            cw += win;
        }
    }
    20.0 * ((a * a + b * b).sqrt() * 2.0 / cw / 0.25).max(1e-30).log10()
}
fn gain_db(p: &mut Programm, f: f64) -> f64 { gain_db_mit(p, f, 28_800, 24_000) }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "zero latency");
    let mut n: Vec<(usize, &str)> = p.regler_namen.iter().map(|(k, s)| (*k as usize, s.as_str())).collect();
    n.sort();
    assert_eq!(n.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert_eq!(n.iter().map(|(k, _)| *k).collect::<Vec<_>>(), (1..=14).collect::<Vec<_>>());
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-eq-kerb defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1 with both bands set to a 40 dB notch at 575 Hz and 3.8 kHz (a flat band hides its own frequency and width)
    let basis: Vec<(usize, f64)> = [5usize, 11].iter().map(|&d| (d, 40.0 / NOTCH_DB)).collect();
    let probe = |k: &[(usize, f32)]| {
        let mut p = lade(&basis);
        for &(nr, pos) in k { p.setze_regler(nr, pos); }
        lauf(&mut p, &x)
    };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-eq-kerb knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 1e-4, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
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
            let pos = match c["type"].as_str().unwrap() {
                "selector" => { let n = c["options"].as_array().unwrap().len() as f64; d / (n - 1.0) }
                _ => d,
            };
            let start = START.iter().find(|(n, _)| *n == nr).expect("knob in the start table").1;
            assert!((pos - start as f64).abs() < 1e-6, "{}: panel default {pos}, start table {start}", c["id"]);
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
    println!("MESS fx-eq-kerb bare 0.5 state: peak {s:.3}, input peak {:.3}", x.iter().fold(0.0f32, |m, v| m.max(v.abs())));
    assert!(s <= 4.0, "bare state peak {s}");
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
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % 14, (i % 1000) as f32 / 1000.0); }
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
    let mut k = kerbe(1, 700.0, 30.0, 60.0, Q_ENG);
    k.extend(spitze_band(2, 2500.0, -20.0, 12.0, Q_BREIT));
    k.extend([(2, 80.0), (1, 9000.0)]);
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
            for nr in 1..=14 { p.setze_regler(nr, stellung); }
            let y = lauf(&mut p, &x);
            let s = spitze(&y);
            println!("MESS fx-eq-kerb every knob at {stellung} on {name}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, knobs at {stellung}: peak {s}");
        }
    }
}

// ------------------------------------------------------------------------------------------------------------------ measured properties
#[test]
fn die_tiefe_steht_in_der_kerbenmitte() {
    // measured 1: a 1 kHz sine through a notch at 1 kHz, width Q 18 and Q 2, drops by the depth set (20, 60 and 100 dB, within 2 dB);
    // at the end of the travel (150 dB) it falls at least 100 dB; one octave away it stays within 0.5 dB
    for q in [Q_ENG, Q_BREIT] {
        for db in [20.0, 60.0, 100.0] {
            let mut p = lade_f(&kerbe(1, 1000.0, 0.0, db, q));
            let ist = -gain_db(&mut p, 1000.0);
            println!("MESS fx-eq-kerb notch at 1 kHz, Q {q}, depth {db} dB: {ist:.2} dB down");
            assert!((ist - db).abs() < 2.0, "Q {q}: {ist:.2} dB down for a depth of {db} dB");
        }
    }
    let mut p = lade_f(&kerbe(1, 1000.0, 0.0, 150.0, Q_ENG));
    let tief = -gain_db(&mut p, 1000.0);
    let weg = gain_db(&mut p, 2000.0).abs().max(gain_db(&mut p, 500.0).abs());
    println!("MESS fx-eq-kerb notch at the end of the travel: {tief:.1} dB down, an octave away {weg:.3} dB");
    assert!(tief > 100.0, "the deepest notch is only {tief:.1} dB down");
    assert!(weg < 0.5, "the deep notch takes the octaves around with it ({weg:.3} dB)");
}

/// the two frequencies around 1 kHz where the response is 3 dB under the flat level, found by bisection; returns the width as a share of 1 kHz
fn breite_im_verhaeltnis(q: f64) -> f64 {
    let f0 = 1000.0;
    let mut p = lade_f(&kerbe(1, f0, 0.0, 80.0, q));
    let mut g = |f: f64| gain_db_mit(&mut p, f, 12_000, 9_600);
    let (mut lo, mut hi) = (f0 * 0.2, f0);   // at lo the response is above -3 dB, at hi (the centre) far below
    for _ in 0..16 { let m = (lo * hi).sqrt(); if g(m) > -3.0 { lo = m } else { hi = m } }
    let unten = (lo * hi).sqrt();
    let (mut lo, mut hi) = (f0 * 5.0, f0);
    for _ in 0..16 { let m = (lo * hi).sqrt(); if g(m) > -3.0 { lo = m } else { hi = m } }
    let oben = (lo * hi).sqrt();
    println!("MESS fx-eq-kerb width Q {q}: -3 dB points {unten:.1} Hz and {oben:.1} Hz");
    (oben - unten) / f0
}

#[test]
fn die_breite_ist_ein_anteil_der_mitte() {
    // measured 2: the width between the -3 dB points is a share of the centre frequency, 1/Q: 5.6 %, 10 % and 50 % at the three steps
    for q in [Q_ENG, Q_MITTE, Q_BREIT] {
        let ist = breite_im_verhaeltnis(q);
        println!("MESS fx-eq-kerb width at Q {q}: {:.1} % of the centre (expected {:.1} %)", ist * 100.0, 100.0 / q);
        assert!((ist * q - 1.0).abs() < 0.1, "Q {q}: width {ist:.4} of the centre, expected {:.4}", 1.0 / q);
    }
}

#[test]
fn die_feinstimmung_trifft_den_brumm() {
    // measured 3: a mains hum that has drifted to 50.7 Hz (24 cents above 50 Hz) with a first harmonic at 101.4 Hz. Both notches (60 dB, Q 18)
    // sit at 50 and 100 Hz: the hum stays above -25 dB; with the fine knobs at +24 cents it falls by at least 20 dB more, to under -40 dB
    let hum = |p: &mut Programm| {
        let x: Vec<f32> = (0..96_000).map(|i| {
            let t = i as f64 / SR as f64;
            (0.25 * (2.0 * PI * 50.7 * t).sin() + 0.25 * (2.0 * PI * 101.4 * t).sin()) as f32
        }).collect();
        let y = lauf(p, &x);
        rms(&y[48_000..])
    };
    let mut grob = kerbe(1, 50.0, 0.0, 60.0, Q_ENG);
    grob.extend(kerbe(2, 100.0, 0.0, 60.0, Q_ENG));
    let mut fein = kerbe(1, 50.0, 24.0, 60.0, Q_ENG);
    fein.extend(kerbe(2, 100.0, 24.0, 60.0, Q_ENG));
    let roh = hum(&mut lade_f(&[]));
    let a = hum(&mut lade_f(&grob));
    let b = hum(&mut lade_f(&fein));
    let (da, db) = (20.0 * (a / roh).log10(), 20.0 * (b / roh).log10());
    println!("MESS fx-eq-kerb hum 50.7 and 101.4 Hz: coarse notches {da:.1} dB, fine tuned +24 cents {db:.1} dB (open: {:.1} dB rms)", 20.0 * roh.log10());
    assert!(da > -25.0, "the coarse notches already take the drifted hum: {da:.1} dB");
    assert!(db < da - 20.0, "the fine tuning gains only {:.1} dB", da - db);
    assert!(db < -40.0, "hum after fine tuning: {db:.1} dB");
    // and the switch out leaves the hum alone
    let mut aus = fein.clone();
    aus.extend([(8, 0.0), (14, 0.0)]);
    let c = hum(&mut lade_f(&aus));
    assert!((20.0 * (c / roh).log10()).abs() < 0.2, "both bands out: hum changes by {:.2} dB", 20.0 * (c / roh).log10());
}

#[test]
fn die_spitze_hebt_nur_die_mitte() {
    // measured 4: the same band as a peak with a depth of 12 dB: +12 dB at the centre (0.5 dB tolerance), flat two octaves away at the narrow
    // step, and the wide step lifts the octaves around it by clearly less than the centre
    for q in [Q_ENG, Q_BREIT] {
        let mut p = lade_f(&spitze_band(1, 1000.0, 0.0, 12.0, q));
        let mitte = gain_db(&mut p, 1000.0);
        let fern = gain_db(&mut p, 250.0).abs().max(gain_db(&mut p, 4000.0).abs());
        println!("MESS fx-eq-kerb peak Q {q}, 12 dB: centre {mitte:+.2} dB, two octaves away {fern:.2} dB");
        assert!((mitte - 12.0).abs() < 0.5, "Q {q}: peak {mitte:.2} dB at the centre");
        assert!(fern < if q > 5.0 { 0.5 } else { 6.0 }, "Q {q}: {fern:.2} dB two octaves away");
    }
}

#[test]
fn die_cuts_haben_sechsunddreissig_db_je_oktave() {
    // measured 5: the corner is the -3 dB point and the flank falls 36 dB per octave: -36 dB one octave out, -72 dB two octaves out
    let flanke = |nr: usize, ecke: f64, oktave_weg: f64| {
        let mut p = lade_f(&[(nr, ecke)]);
        let (e, n1, n2) = (gain_db(&mut p, ecke), gain_db(&mut p, ecke * oktave_weg), gain_db(&mut p, ecke * oktave_weg * oktave_weg));
        println!("MESS fx-eq-kerb cut knob {nr} at {ecke} Hz: corner {e:.2} dB, one octave out {n1:.2} dB, two octaves out {n2:.2} dB");
        (e, n1, n2)
    };
    let (e, n1, n2) = flanke(2, 400.0, 0.5);
    assert!((e + 3.0).abs() < 0.6, "low cut corner {e:.2} dB");
    assert!((n1 + 36.3).abs() < 2.0, "low cut one octave below: {n1:.2} dB");
    assert!(((n2 - n1) + 36.0).abs() < 4.0, "low cut slope {:.2} dB per octave", n1 - n2);
    let (e, n1, n2) = flanke(1, 4000.0, 2.0);
    assert!((e + 3.0).abs() < 0.6, "high cut corner {e:.2} dB");
    assert!((n1 + 36.3).abs() < 2.0, "high cut one octave above: {n1:.2} dB");
    assert!(((n2 - n1) + 36.0).abs() < 4.0, "high cut slope {:.2} dB per octave", n1 - n2);
}

#[test]
fn offen_ist_flach_und_aus_ist_aus() {
    // the cuts at the ends of their ranges and both depths at 0: flat within 0.5 dB from 40 Hz to 12 kHz
    let mut p = lade_f(&[(2, 12.0), (1, 20_000.0)]);
    for f in [40.0, 100.0, 400.0, 1000.0, 4000.0, 8000.0, 12_000.0] {
        let g = gain_db(&mut p, f);
        println!("MESS fx-eq-kerb open: {g:+.3} dB at {f} Hz");
        assert!(g.abs() < 0.5, "open setting: {g:.3} dB at {f} Hz");
    }
    // with the switch out a 100 dB notch and a +15 dB peak vanish (0.05 dB)
    let mut k = kerbe(1, 1000.0, 0.0, 100.0, Q_ENG);
    k.extend(spitze_band(2, 3000.0, 0.0, 15.0, Q_BREIT));
    k.extend([(8, 0.0), (14, 0.0)]);
    let mut p = lade_f(&k);
    let (a, b) = (gain_db(&mut p, 1000.0), gain_db(&mut p, 3000.0));
    println!("MESS fx-eq-kerb both bands out: 1 kHz {a:+.3} dB, 3 kHz {b:+.3} dB");
    assert!(a.abs() < 0.05 && b.abs() < 0.05, "the bands stay in with the switch out: {a:.3} / {b:.3} dB");
    p.setze_regler(8, 1.0);
    assert!(gain_db(&mut p, 1000.0) < -60.0, "switch in brings the notch back");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-eq-kerb ...` lines); guards later drift, not the first version
    // the start setting is the start table set before the first sample (the graph itself starts at the 0.5 fill)
    let mut p = render_hilfe::lade(GRAPH).unwrap();
    for &(n, v) in &START { p.setze_regler(n, v); }
    let start = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    if start != 0xdd5f860a6b052059 { println!("PIN fx-eq-kerb start {start:#018x}"); panic!("fx-eq-kerb: render fingerprint at the start table differs from the pin"); }
    render_hilfe::pin_pruefen("fx-eq-kerb", GRAPH, &[(Some(0.2), 0x42488dcdbad9d369), (Some(0.8), 0xaf08549171cefc5d)]);
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-eq-kerb: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
}
