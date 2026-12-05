//! Four Band EQ device (demos/fx-eq-para.json), built by `build_eq_para.py` on two `eq` blocks: a low cut and three bells in the first block, the
//! fourth bell and a high cut in the second, so the signal path is low cut, low, mid, high, multi, high cut. Fifteen knobs: six frequencies
//! (two of them the cuts), four widths, four gains, and the EQ in/out switch around the four bells (the cuts stay in the path).
//! Pins: loads as a stereo effect with the knob names, finite and audible at the defaults, every knob acts, no allocation in the audio path,
//! reset renders like fresh, every knob at its minimum and at its maximum stays finite and inside +-4 on pink noise and on a 60 Hz sine, the
//! render fingerprints at three settings, and three measured properties: gain at the band centres, the width in octaves, the cut slope (with
//! the switch out the bells vanish and the cuts stay).
use baukasten_dsp::{uebersetze, Programm, REGLER};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::f64::consts::{LN_2, PI};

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
const GRAPH: &str = include_str!("../demos/fx-eq-para.json");
const PANEL: &str = include_str!("../paneele/fx-eq-para.json");
const NAMEN: [&str; 15] = [
    "Low cut", "Low freq", "Low width", "Low gain", "Mid freq", "Mid width", "Mid gain", "High freq", "High width", "High gain",
    "Multi freq", "Multi width", "Multi gain", "High cut", "EQ in",
];
/// the start table: knob number and position, the one source of the start values in this file (the panel carries the same values as its
/// defaults, a test below pins that). The graph itself keeps the 0.5 fill. Cuts at 20 Hz and 20 kHz, bells flat, one octave wide, 60 Hz, 1 kHz,
/// 8 kHz and 2 kHz, EQ in.
const START: [(usize, f32); 15] = [(1, 0.115497), (2, 0.341303), (3, 0.5), (4, 0.5), (5, 0.572414), (6, 0.5), (7, 0.5), (8, 0.768622), (9, 0.5),
                                   (10, 0.5), (11, 0.689619), (12, 0.5), (13, 0.5), (14, 1.0), (15, 1.0)];

/// Q of a bell that is `oktaven` wide between its half-gain points (the conversion of the device document)
fn q_von(oktaven: f64) -> f64 { 1.0 / (2.0 * (LN_2 / 2.0 * oktaven).sinh()) }

fn json() -> serde_json::Value { serde_json::from_str(GRAPH).unwrap() }

/// knob position 0..1 of the physical value `v` on knob `nr`, read from the graph's own `regler` node (two segments when it has `mitte`)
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
    20.0 * ((a * a + b * b).sqrt() * 2.0 / cw / 0.25).log10()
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
    assert_eq!(n.iter().map(|(k, _)| *k).collect::<Vec<_>>(), (1..=15).collect::<Vec<_>>());
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-eq-para defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1 with the four gains at +9 dB (a flat bell hides its own frequency and width)
    let basis: Vec<(usize, f64)> = [4usize, 7, 10, 13].iter().map(|&g| (g, 9.0)).collect();
    let probe = |k: &[(usize, f32)]| {
        let mut p = lade(&basis);
        for &(nr, pos) in k { p.setze_regler(nr, pos); }
        lauf(&mut p, &x)
    };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-eq-para knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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
    println!("MESS fx-eq-para bare 0.5 state: peak {s:.3}, input peak {:.3}", x.iter().fold(0.0f32, |m, v| m.max(v.abs())));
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
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % 15, (i % 1000) as f32 / 1000.0); }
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
    let mut p = lade(&[(4, 12.0), (7, -9.0), (11, 700.0), (1, 80.0), (14, 9000.0)]);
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
            for nr in 1..=15 { p.setze_regler(nr, stellung); }
            let y = lauf(&mut p, &x);
            let s = spitze(&y);
            println!("MESS fx-eq-para every knob at {stellung} on {name}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, knobs at {stellung}: peak {s}");
        }
    }
}

// ------------------------------------------------------------------------------------------------------------------ measured properties
#[test]
fn die_gains_stehen_an_den_bandmitten() {
    // measured 1: each bell at +15 and -15 dB shows that gain at its own centre (start centres 60 Hz, 1 kHz, 8 kHz, 2 kHz; the other bells flat)
    for (g, f, name) in [(4usize, 60.0, "low"), (7, 1000.0, "mid"), (10, 8000.0, "high"), (13, 2000.0, "multi")] {
        for soll in [15.0, -15.0] {
            let mut p = lade(&[(g, soll)]);
            let ist = gain_db(&mut p, f);
            println!("MESS fx-eq-para {name} bell at {f} Hz, knob {soll:+} dB: {ist:+.2} dB");
            assert!((ist - soll).abs() < 0.5, "{name}: {ist:.2} dB at the centre, expected {soll}");
        }
    }
    // and flat: all gains at 0, the cuts at the ends of their ranges, 60 Hz to 5 kHz within 0.1 dB
    let mut p = lade(&[(1, 12.0), (14, 20_000.0)]);
    for f in [60.0, 150.0, 400.0, 1000.0, 2500.0, 5000.0] {
        let g = gain_db(&mut p, f);
        assert!(g.abs() < 0.1, "flat setting: {g:.3} dB at {f} Hz");
    }
}

/// the two frequencies around 1 kHz where the gain is half of the boost in dB, found by bisection; returns the width in octaves
fn breite_in_oktaven(oktaven: f64) -> f64 {
    let mut p = lade(&[(7, 15.0), (6, q_von(oktaven))]);
    let ziel = 7.5;
    let mut g = |f: f64| gain_db_mit(&mut p, f, 12_000, 9_600);
    let (mut lo, mut hi) = (40.0f64, 1000.0f64);   // below the target at lo, above it at hi
    for _ in 0..16 { let m = (lo * hi).sqrt(); if g(m) < ziel { lo = m } else { hi = m } }
    let unten = (lo * hi).sqrt();
    let (mut lo, mut hi) = (16_000.0f64, 1000.0f64);
    for _ in 0..16 { let m = (lo * hi).sqrt(); if g(m) < ziel { lo = m } else { hi = m } }
    let oben = (lo * hi).sqrt();
    println!("MESS fx-eq-para width {oktaven} oct: half-gain points {unten:.0} Hz and {oben:.0} Hz, centre {:.0} Hz", (unten * oben).sqrt());
    (oben / unten).log2()
}

#[test]
fn die_breite_ist_in_oktaven() {
    // measured 2: the Width knob at the three corner values of the document gives that many octaves between the half-gain points
    for oktaven in [0.25, 1.0, 2.0] {
        let ist = breite_in_oktaven(oktaven);
        println!("MESS fx-eq-para width {oktaven} oct measures {ist:.3} oct");
        assert!((ist / oktaven - 1.0).abs() < 0.12, "width {oktaven} oct measures {ist:.3} oct");
    }
    // the knob ends: 0 is the narrowest (1/4 octave), 1 the widest (2 octaves)
    let mut p = lade(&[(7, 15.0)]);
    p.setze_regler(6, 0.0);
    let eng = (gain_db(&mut p, 500.0), gain_db(&mut p, 2000.0));
    p.setze_regler(6, 1.0);
    let breit = (gain_db(&mut p, 500.0), gain_db(&mut p, 2000.0));
    println!("MESS fx-eq-para +15 dB at 1 kHz, neighbour octaves 500 Hz / 2 kHz: narrow {:.2} / {:.2} dB, wide {:.2} / {:.2} dB", eng.0, eng.1, breit.0, breit.1);
    assert!(eng.0 < 3.0 && eng.1 < 3.0, "the narrow bell takes the neighbour octaves along: {eng:?}");
    assert!(breit.0 > 6.0 && breit.1 > 6.0, "the wide bell does not reach the neighbour octaves: {breit:?}");
}

#[test]
fn die_cuts_haben_zwoelf_db_je_oktave() {
    // measured 3: the corner is the -3 dB point and the flank falls 12 dB per octave (second order, as the manual says)
    let flanke = |nr: usize, ecke: f64, oktave_weg: f64| {
        let mut p = lade(&[(nr, ecke)]);
        let (e, n1, n2) = (gain_db(&mut p, ecke), gain_db(&mut p, ecke * oktave_weg), gain_db(&mut p, ecke * oktave_weg * oktave_weg));
        println!("MESS fx-eq-para cut knob {nr} at {ecke} Hz: corner {e:.2} dB, one octave out {n1:.2} dB, two octaves out {n2:.2} dB");
        (e, n1, n2)
    };
    let (e, n1, n2) = flanke(1, 400.0, 0.5);
    assert!((e + 3.0).abs() < 0.6, "low cut corner {e:.2} dB");
    assert!((n1 + 12.3).abs() < 1.0, "low cut one octave below: {n1:.2} dB");
    assert!(((n2 - n1) + 12.0).abs() < 1.5, "low cut slope {:.2} dB per octave", n1 - n2);
    let (e, n1, n2) = flanke(14, 4000.0, 2.0);
    assert!((e + 3.0).abs() < 0.6, "high cut corner {e:.2} dB");
    assert!((n1 + 12.3).abs() < 1.0, "high cut one octave above: {n1:.2} dB");
    assert!(((n2 - n1) + 12.0).abs() < 1.5, "high cut slope {:.2} dB per octave", n1 - n2);
}

#[test]
fn eq_aus_nimmt_die_glocken_und_laesst_die_cuts() {
    // measured 4: with the switch out the four +15 dB bells are gone (within 0.2 dB), the low cut at 400 Hz still takes 200 Hz down
    let mut p = lade(&[(4, 15.0), (7, 15.0), (10, 15.0), (13, 15.0), (1, 400.0), (15, 0.0)]);
    let mitte = gain_db(&mut p, 1000.0);
    let tief = gain_db(&mut p, 200.0) - gain_db(&mut p, 400.0);
    println!("MESS fx-eq-para EQ out: 1 kHz {mitte:+.2} dB, 200 Hz against 400 Hz {tief:+.2} dB");
    assert!(mitte.abs() < 0.2, "the bells stay in with the switch out: {mitte:.2} dB");
    assert!(tief < -8.0, "the low cut must stay active with the switch out: {tief:.2} dB");
    p.setze_regler(15, 1.0);
    let ein = gain_db(&mut p, 1000.0);
    assert!(ein > 14.0, "switch in brings the bells back: {ein:.2} dB");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-eq-para ...` lines); guards later drift, not the first version
    // the start setting is the start table set before the first sample (the graph itself starts at the 0.5 fill)
    let mut p = render_hilfe::lade(GRAPH).unwrap();
    for &(n, v) in &START { p.setze_regler(n, v); }
    let start = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    if start != 0x30fee732ceadb329 { println!("PIN fx-eq-para start {start:#018x}"); panic!("fx-eq-para: render fingerprint at the start table differs from the pin"); }
    render_hilfe::pin_pruefen("fx-eq-para", GRAPH, &[(Some(0.2), 0xc97dd93b5d387e7d), (Some(0.8), 0x57a7b64856d691cd)]);
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-eq-para: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
}
