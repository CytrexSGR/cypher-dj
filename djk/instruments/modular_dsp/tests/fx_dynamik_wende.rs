//! Dynamics Reverser device (demos/fx-dynamik-wende.json), built by `build_dynamik_wende.py`: the `kennlinie` block with a signed slope between a
//! calibrated input stage and a calibrated output stage, and a high-pass in front of the detector. One control sweeps the curve from expansion
//! through constant gain, compression and infinite compression to reversal (a louder input gives a quieter output). Nine knobs:
//! Function, Threshold, Attack, Release, Atten limit, Gain limit, Input cal (0 / -10 / -20 / -30 dB), Output cal (0 / +10 / +20 / +30 dB), Bass cut
//! (detector high-pass, 150 Hz, audio path untouched).
//! Pins: loads as a stereo effect with the knob names, finite and audible at the defaults (which pass the input), every knob acts, no allocation in
//! the audio path, reset renders like fresh, every knob at its minimum and at its maximum stays finite and inside +-4 on pink noise and on a 60 Hz
//! sine, the render fingerprints at three settings, and measured properties: the slope of the output level over the input level at three settings
//! of Function (compression 0.5, infinite 0, reversal -1), the two limits (they hold whatever Function says), a decaying tone that swells under
//! reversal, the bass cut moving only the detector, and the two calibration stages.
use baukasten_dsp::{uebersetze, Programm};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::f64::consts::TAU;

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
const GRAPH: &str = include_str!("../demos/fx-dynamik-wende.json");
const PANEL: &str = include_str!("../paneele/fx-dynamik-wende.json");
const NAMEN: [&str; 9] = ["Function", "Threshold", "Attack", "Release", "Atten limit", "Gain limit", "Input cal", "Output cal", "Bass cut"];
// knob numbers
const FUNKTION: usize = 1;
const SCHWELLE: usize = 2;
const ATTACK: usize = 3;
const RELEASE: usize = 4;
const DAEMPF: usize = 5;
const GAIN: usize = 6;
const EIN_CAL: usize = 7;
const AUS_CAL: usize = 8;
const BASS: usize = 9;

/// the start table: knob positions the panel shows (knob 1..9). The graph carries no `vorgabe` (an insert stage stores 0.5 as absent), so every
/// test sets this table before the first sample. Function, Threshold, times and limits sit in the middle of their travel, the cal selectors and
/// the bass cut at step 0.
const START: [f32; 9] = [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0];

fn json() -> serde_json::Value { serde_json::from_str(GRAPH).unwrap() }

/// knob position 0..1 of the physical value `v` on knob `nr`, read from the graph's own `regler` node of that number
fn pos(nr: usize, v: f64) -> f32 {
    let j = json();
    let k = j["knoten"].as_array().unwrap().iter().find(|k| k["art"] == "regler" && k["nr"] == nr).expect("knob");
    let (lo, hi) = (k["min"].as_f64().unwrap(), k["max"].as_f64().unwrap());
    let log = k["log"].as_f64().unwrap_or(0.0) == 1.0;
    let f = |x: f64| if log { x.ln() } else { x };
    let t = match k["mitte"].as_f64() {
        None => (f(v) - f(lo)) / (f(hi) - f(lo)),
        Some(m) => if (v - m) * (hi - m) >= 0.0 { 0.5 + 0.5 * (f(v) - f(m)) / (f(hi) - f(m)) } else { 0.5 * (f(v) - f(lo)) / (f(m) - f(lo)) },
    };
    assert!((-1e-3..=1.0 + 1e-3).contains(&t), "knob {nr}: {v} is outside the range");
    t.clamp(0.0, 1.0) as f32
}

/// the graph, then the knobs in physical units (knob number, value): Function (slope code), Threshold dB, Attack ms, Release ms, limits dB;
/// the two cal knobs take the step 0..3, Bass cut 0 or 1
fn lade(k: &[(usize, f64)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for (i, v) in START.iter().enumerate() { p.setze_regler(i + 1, *v); }
    for &(n, v) in k {
        p.setze_regler(n, match n { EIN_CAL | AUS_CAL => v as f32 / 3.0, BASS => v as f32, _ => pos(n, v) });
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
fn amp(db: f64) -> f64 { 10f64.powf(db / 20.0) }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }
fn db_von(x: f64) -> f64 { 20.0 * x.max(1e-12).log10() }

/// peak level in dBFS of the left output over `y[von..bis]`
fn pegel(y: &[(f32, f32)], von: usize, bis: usize) -> f64 {
    db_von(y[von..bis].iter().fold(0.0f32, |m, (l, _)| m.max(l.abs())) as f64)
}

/// the output peak level in dBFS of a steady 1 kHz sine at `db` dBFS after 1.2 s, with the knobs `k`
fn ton_pegel(k: &[(usize, f64)], db: f64) -> f64 {
    let mut p = lade(k);
    let y = lauf(&mut p, &sinus(1000.0, 60_000, amp(db)));
    pegel(&y, 57_000, 60_000)
}

/// the knobs of a static-curve measurement: threshold -40 dB, both limits wide open, the given Function
fn kurve(f: f64) -> Vec<(usize, f64)> { vec![(FUNKTION, f), (SCHWELLE, -40.0), (DAEMPF, 30.0), (GAIN, 30.0)] }

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "no lookahead, no reported latency");
    let mut n: Vec<(usize, &str)> = p.regler_namen.iter().map(|(k, s)| (*k as usize, s.as_str())).collect();
    n.sort();
    assert_eq!(n.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert_eq!(n.iter().map(|(k, _)| *k).collect::<Vec<_>>(), (1..=9).collect::<Vec<_>>());
    // the graph is an insert graph: it carries no start values, every knob starts at the 0.5 fill
    assert_eq!(p.regler_vorgaben(), [0.5f32; baukasten_dsp::REGLER], "an insert graph keeps the 0.5 fill");
    // at the defaults the device passes the input (Function 0 is the middle of its travel)
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-dynamik-wende defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    let abw = x.iter().zip(&y).fold(0.0f32, |m, (a, (l, r))| m.max((a - l).abs()).max((a - r).abs()));
    assert!(abw < 1e-4, "the defaults must pass the input: largest difference {abw}");
    // every knob acts: knob at 0 against 1, on a probe with pink noise and a 50 Hz tone; Function sits on a live reversal (1.5), for the gain limit
    // on an expansion (-1.7: the gain limit only acts on a boost)
    let probe: Vec<f32> = rosa(24_000, 0.4).iter().zip(sinus(50.0, 24_000, 0.3)).map(|(a, b)| a + b).collect();
    for nr in 1..=NAMEN.len() {
        let fest = if nr == GAIN { -1.7 } else { 1.5 };
        let lauf_k = |pos_: f32| {
            let mut p = lade(&[(FUNKTION, fest)]);
            p.setze_regler(nr, pos_);
            lauf(&mut p, &probe)
        };
        let (a, b) = (lauf_k(0.0), lauf_k(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-dynamik-wende knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 1e-3, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn die_panel_vorgaben_sind_die_starttabelle() {
    // one source for the start table: the panel defaults (selectors: index / (options - 1)) equal START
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
            assert!((pos - START[nr - 1] as f64).abs() < 1e-6, "{}: panel default {pos}, start table {}", c["id"], START[nr - 1]);
            gesehen += 1;
        }
    }
    assert_eq!(gesehen, NAMEN.len(), "every knob has one control");
}

#[test]
fn der_nackte_zustand_bleibt_beschraenkt() {
    // the bare state of an insert stage: no knob set at all (every knob at 0.5), five seconds of pink noise at -12 dBFS
    let mut p = uebersetze(GRAPH, SR).unwrap();
    let y = lauf(&mut p, &rosa(240_000, amp(-12.0) as f32));
    let s = spitze(&y);
    println!("MESS fx-dynamik-wende bare 0.5 state on pink noise at -12 dBFS: peak {s:.3}");
    assert!(s <= 4.0, "peak {s}");
}

#[test]
fn der_nackte_zustand_laesst_die_kurve_ruhen() {
    // bare 0.5 state: the cal selectors sit between steps and net out (0 dB through), the detector sees a -6 dBFS tone at -26 dB or lower, under the
    // 0.5 fill Threshold of -20 dB, so Function (even at 1, infinite compression) changes nothing on a tone at or under -6 dBFS
    let x = sinus(1000.0, 60_000, amp(-6.0));
    let ton = |funktion: Option<f32>| {
        let mut p = uebersetze(GRAPH, SR).unwrap();
        if let Some(f) = funktion { p.setze_regler(FUNKTION, f); }
        pegel(&lauf(&mut p, &x), 57_000, 60_000)
    };
    let (roh, komp) = (ton(None), ton(Some(1.0)));
    println!("MESS fx-dynamik-wende bare state: -6 dBFS tone -> {roh:.2} dB, with Function at 1 -> {komp:.2} dB");
    assert!((roh + 6.0).abs() < 0.3, "bare state passes the tone: {roh:.2} dB");
    assert!((roh - komp).abs() < 0.1, "Function acts in the bare state: {roh:.2} against {komp:.2} dB");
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
fn zuruecksetzen_wie_frisch() {
    let x = rosa(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let k = [(FUNKTION, 1.6), (SCHWELLE, -33.0), (ATTACK, 2.0), (RELEASE, 40.0), (DAEMPF, 17.0), (EIN_CAL, 1.0), (AUS_CAL, 1.0), (BASS, 1.0)];
    let mut p = lade(&k);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn jeder_knopf_am_anschlag_bleibt_beschraenkt() {
    // every knob at its minimum and at its maximum, five seconds of pink noise and of a 60 Hz sine at -6 dBFS. At the maximum the two cal stages
    // cancel (-30 dB in, +30 dB out); Output cal alone at +30 dB on a hot signal is hot, as on the source (see the device document).
    for (name, x) in [("pink noise", rosa(240_000, 0.5)), ("60 Hz sine", sinus(60.0, 240_000, 0.5))] {
        for stellung in [0.0f32, 1.0] {
            let mut p = uebersetze(GRAPH, SR).unwrap();
            for nr in 1..=NAMEN.len() { p.setze_regler(nr, stellung); }
            let y = lauf(&mut p, &x);
            let s = spitze(&y);
            println!("MESS fx-dynamik-wende every knob at {stellung} on {name}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, knobs at {stellung}: peak {s}");
        }
    }
}

// ------------------------------------------------------------------------------------------------------------------ measured properties
#[test]
fn die_steigung_folgt_dem_funktionsregler() {
    // measured 1: the static curve. Steady 1 kHz sines 8 dB apart, both above the threshold (-40 dB) and its knee, both inside the limits.
    // The slope of the output level over the input level above the threshold is 1 at the middle of the knob (constant gain, within 0.02),
    // 0.5 at Function 0.5 (2:1 compression), 0 at Function 1 (infinite compression: the output stays put) and -1 at Function 2 (reversal:
    // 8 dB more input is 8 dB less output).
    let steigung = |f: f64| {
        let k = kurve(f);
        let (a, b) = (ton_pegel(&k, -34.0), ton_pegel(&k, -26.0));
        println!("MESS fx-dynamik-wende Function {f}: -34 dB -> {a:.2} dB, -26 dB -> {b:.2} dB");
        (b - a) / 8.0
    };
    let (s0, s_komp, s_inf, s_rev) = (steigung(0.0), steigung(0.5), steigung(1.0), steigung(2.0));
    println!("MESS fx-dynamik-wende slopes (dB out per dB in): Function 0 {s0:.3}, 0.5 {s_komp:.3}, 1 {s_inf:.3}, 2 {s_rev:.3}");
    assert!((s0 - 1.0).abs() < 0.02, "constant gain: slope {s0}");
    assert!((s_komp - 0.5).abs() < 0.08, "2:1 compression: slope {s_komp}");
    assert!(s_inf.abs() < 0.08, "infinite compression: slope {s_inf}");
    assert!((s_rev + 1.0).abs() < 0.12, "reversal: slope {s_rev}");
    // the sign changes in one direction only: expansion (Function -1) has a slope above 1
    let s_exp = steigung(-1.0);
    println!("MESS fx-dynamik-wende Function -1 (expansion): slope {s_exp:.3}");
    assert!(s_exp > 1.8 && s_exp < 2.2, "expansion: slope {s_exp}");
    // test A of the document: the middle of the knob follows the input within 0.5 dB over 30 dB
    for db in [-40.0, -30.0, -20.0, -10.0] {
        let ist = ton_pegel(&[], db);
        assert!((ist - db).abs() < 0.5, "middle of the knob: {db} dB in, {ist:.2} dB out");
    }
}

#[test]
fn die_grenzen_gehen_vor() {
    // measured 2: the two limits override Function. Threshold -60 dB, so a -10 dBFS sine is far over; Atten limit 6 dB cuts it by 6 dB at three
    // very different Function settings (0.5, 1, 2), and Atten limit 15 dB by 15 dB. On the gain side a -35 dBFS sine under three expansions
    // (-1, -2, -3) is lifted by exactly the Gain limit (6 dB, then 12 dB).
    for f in [0.5, 1.0, 2.0] {
        for lim in [6.0, 15.0] {
            let aus = ton_pegel(&[(FUNKTION, f), (SCHWELLE, -60.0), (DAEMPF, lim)], -10.0);
            println!("MESS fx-dynamik-wende Atten limit {lim} dB at Function {f}: -10 dB in -> {aus:.2} dB out (cut {:.2} dB)", -10.0 - aus);
            assert!((-10.0 - aus - lim).abs() < 0.5, "Function {f}, limit {lim}: cut {:.2} dB", -10.0 - aus);
        }
    }
    for f in [-1.0, -2.0, -3.0] {
        for lim in [6.0, 12.0] {
            let aus = ton_pegel(&[(FUNKTION, f), (SCHWELLE, -60.0), (GAIN, lim)], -35.0);
            println!("MESS fx-dynamik-wende Gain limit {lim} dB at Function {f}: -35 dB in -> {aus:.2} dB out (lift {:.2} dB)", aus + 35.0);
            assert!((aus + 35.0 - lim).abs() < 0.5, "Function {f}, limit {lim}: lift {:.2} dB", aus + 35.0);
        }
    }
}

/// peak of a window of `ms` milliseconds starting at `t_ms`
fn fenster(y: &[(f32, f32)], t_ms: f64, ms: f64) -> f64 {
    let (a, b) = ((t_ms * SR as f64 / 1000.0) as usize, ((t_ms + ms) * SR as f64 / 1000.0) as usize);
    pegel(y, a, b)
}

#[test]
fn ein_abklingender_ton_schwillt_an() {
    // measured 3: dynamic reversal. A 1 kHz tone decays by 100 dB per second from -6 dBFS. Threshold -30 dB, Function 2 (slope -1), Atten limit
    // 30 dB, Attack 0.1 ms, Release 20 ms. While the input falls through the curve the output goes down to its first minimum (the limit holds the
    // cut at 30 dB while the input is above -15 dB) and then comes UP as the input keeps falling: the envelope runs backwards. The window at
    // 250 ms is 10 dB or more above the window at 100 ms, although the input there is 15 dB lower.
    let n = 36_000;
    let x: Vec<f32> = (0..n).map(|i| {
        let t = i as f64 / SR as f64;
        (amp(-6.0 - 100.0 * t) * (TAU * 1000.0 * t).sin()) as f32
    }).collect();
    let k = [(FUNKTION, 2.0), (SCHWELLE, -30.0), (DAEMPF, 30.0), (ATTACK, 0.1), (RELEASE, 20.0)];
    let y = lauf(&mut lade(&k), &x);
    let xs: Vec<(f32, f32)> = x.iter().map(|&v| (v, v)).collect();
    let (e100, e250) = (fenster(&y, 100.0, 5.0), fenster(&y, 250.0, 5.0));
    let (i100, i250) = (fenster(&xs, 100.0, 5.0), fenster(&xs, 250.0, 5.0));
    let kurve_: Vec<String> = (0..10).map(|j| format!("{}ms {:.1}", j * 50, fenster(&y, j as f64 * 50.0, 5.0))).collect();
    println!("MESS fx-dynamik-wende decaying tone: input {i100:.1} -> {i250:.1} dB; output {e100:.1} -> {e250:.1} dB (rise {:.1} dB); output by time: {}", e250 - e100, kurve_.join(", "));
    assert!(i250 < i100 - 12.0, "the input must fall");
    assert!(e250 > e100 + 10.0, "the output must swell: {e100:.1} -> {e250:.1} dB");
}

#[test]
fn der_basschnitt_stellt_nur_den_detektor() {
    // the bass cut filters the detector only. A 50 Hz tone at -10 dBFS and a 1 kHz tone at -36 dBFS; Function 0.75 (4:1) with the threshold at
    // -40 dB. With the cut off the detector sees the bass and pulls the 1 kHz tone down hard; with the cut on it sees the bass 19 dB lower and
    // pulls it down far less. The audio path is not filtered: at Function 0 the bass cut changes nothing.
    let n = 96_000;
    let (b, h) = (sinus(50.0, n, amp(-10.0)), sinus(1000.0, n, amp(-36.0)));
    let x: Vec<f32> = b.iter().zip(&h).map(|(a, c)| a + c).collect();
    // amplitude of the 1 kHz component of the left output over the last second (a DFT over whole periods)
    let kilo = |y: &[(f32, f32)]| -> f64 {
        let w = TAU * 1000.0 / SR as f64;
        let (mut s, mut c) = (0.0, 0.0);
        for (i, (l, _)) in y.iter().enumerate().skip(48_000) { let (si, co) = (w * i as f64).sin_cos(); s += *l as f64 * si; c += *l as f64 * co; }
        (s * s + c * c).sqrt() * 2.0 / 48_000.0
    };
    let kuerzung = |bass: f64| {
        let k = [(FUNKTION, 0.75), (SCHWELLE, -40.0), (DAEMPF, 30.0), (BASS, bass)];
        db_von(amp(-36.0)) - db_von(kilo(&lauf(&mut lade(&k), &x)))
    };
    let (aus, an) = (kuerzung(0.0), kuerzung(1.0));
    println!("MESS fx-dynamik-wende bass cut: the 1 kHz tone is cut by {aus:.1} dB with the detector unfiltered, {an:.1} dB with the bass cut");
    assert!(aus > 15.0, "detector unfiltered: cut {aus:.1} dB");
    assert!(an < aus - 8.0, "bass cut: cut {an:.1} dB against {aus:.1} dB");
    let a = lauf(&mut lade(&[(BASS, 0.0)]), &x);
    let c = lauf(&mut lade(&[(BASS, 1.0)]), &x);
    let abw = a.iter().zip(&c).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()));
    assert!(abw < 1e-5, "the audio path must not be filtered: difference {abw}");
}

#[test]
fn die_eichstufen() {
    // Input cal and Output cal: the four steps are 0 / -10 / -20 / -30 dB in and 0 / +10 / +20 / +30 dB out at constant gain, within 0.1 dB.
    // Together with the curve: Function 1 (infinite) at threshold -40 dB turns a -10 dBFS tone into -40 dB; with Input cal -20 and Output cal +20
    // the curve sees the tone at -30 dB, cuts it by only 10 dB and the tone leaves at -20 dB: the cal stage moves the working point.
    for i in 0..4 {
        let ein = ton_pegel(&[(EIN_CAL, i as f64)], -6.0);
        let aus = ton_pegel(&[(AUS_CAL, i as f64)], -36.0);
        println!("MESS fx-dynamik-wende cal step {i}: input cal {:.2} dB, output cal {:.2} dB", ein + 6.0, aus + 36.0);
        assert!((ein + 6.0 + 10.0 * i as f64).abs() < 0.1, "input cal step {i}: {:.2} dB", ein + 6.0);
        assert!((aus + 36.0 - 10.0 * i as f64).abs() < 0.1, "output cal step {i}: {:.2} dB", aus + 36.0);
    }
    let k = [(FUNKTION, 1.0), (SCHWELLE, -40.0), (DAEMPF, 30.0)];
    let ohne = ton_pegel(&k, -10.0);
    let mit = ton_pegel(&[&k[..], &[(EIN_CAL, 2.0), (AUS_CAL, 2.0)]].concat(), -10.0);
    println!("MESS fx-dynamik-wende working point: -10 dB in -> {ohne:.1} dB out without cal, {mit:.1} dB with input cal -20 and output cal +20");
    assert!((ohne + 40.0).abs() < 1.0, "without cal: {ohne:.1} dB");
    assert!((mit + 20.0).abs() < 1.0, "with cal: {mit:.1} dB");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-dynamik-wende ...` lines); guards later drift, not the first version
    render_hilfe::pin_pruefen("fx-dynamik-wende", GRAPH, &[(Some(0.2), 0xa74e393fccf16c25), (Some(0.8), 0x894928b173969c6d)]);
    // the start table set before the first sample: the pin of the former default state
    let mut p = lade(&[]);
    let h = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    println!("PIN fx-dynamik-wende start table {h:#018x}");
    assert_eq!(h, 0x60dc0b06f092bfc9, "start table render differs from the pin");
    // the bare 0.5 state (no knob set)
    render_hilfe::pin_pruefen("fx-dynamik-wende", GRAPH, &[(None, 0x170726a70de854dd)]);
}

#[test]
fn kosten_bei_48_khz() {
    // the cost at the start settings (Function 0: the block takes its early return, the detector filter still runs) and at a live setting
    // (Function 1.5, threshold -40 dB, bass cut on), two seconds of noise each
    let x = rosa(96_000, 0.4);
    for (name, k) in [("defaults", vec![]), ("live", vec![(FUNKTION, 1.5), (SCHWELLE, -40.0), (BASS, 1.0)])] {
        let mut p = lade(&k);
        let a = std::time::Instant::now();
        let mut s = 0.0f32;
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
        println!("MESS cost fx-dynamik-wende at the {name} settings: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}
