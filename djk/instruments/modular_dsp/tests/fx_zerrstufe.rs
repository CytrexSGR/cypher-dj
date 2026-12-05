//! Drive Stage device (demos/fx-zerrstufe.json), built by `build_zerrstufe.py`: octave layer, Grit shelf, a compressor before and one after a
//! saturator (the Sustain knob picks the zone by its sign), the saturator with a Sag that moves its bias and ceiling, a three band tone stage,
//! a clean/dirty Mix, a gate whose detector reads the device input, In and Out gain and an output soft clip at +12 dBFS. Sixteen knobs:
//! Mix, Drive, Sustain, Sag, Octave down, Octave up, Grit, Gate, Gate attack, Threshold, Bass, Mids, Mids freq, Treble, In, Out.
//! Pins: loads as a stereo effect with the knob names, finite and audible at the defaults, every knob acts, no allocation in the audio path,
//! reset renders like fresh, every knob at its minimum and at its maximum stays finite and inside +-4 on pink noise and on a 60 Hz sine, the
//! render fingerprints at three settings, and measured properties: harmonic distortion rising with Drive at a bounded level, the compression
//! of Sustain in both zones at a steady loudness, the octave voices on pitch, the gate threshold and attack times, Sag cutting off a decaying
//! tone, Grit and the Mids centre frequency.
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
const GRAPH: &str = include_str!("../demos/fx-zerrstufe.json");
const PANEL: &str = include_str!("../paneele/fx-zerrstufe.json");
const NAMEN: [&str; 16] = ["Mix", "Drive", "Sustain", "Sag", "Octave down", "Octave up", "Grit", "Gate", "Gate attack", "Threshold", "Bass", "Mids",
                           "Mids freq", "Treble", "In", "Out"];
const MIX: usize = 1;
const DRIVE: usize = 2;
const SUS: usize = 3;
const SAG: usize = 4;
const ODN: usize = 5;
const OUP: usize = 6;
const GRIT: usize = 7;
const GATE: usize = 8;
const GATT: usize = 9;
const THR: usize = 10;
const BASS: usize = 11;
const MIDS: usize = 12;
const MIDF: usize = 13;
const TREB: usize = 14;
const EIN: usize = 15;
const AUS: usize = 16;

/// the start table: knob positions the panel shows (knob 1..16). The graph carries no `vorgabe` (an insert stage stores 0.5 as absent), so every
/// test sets this table before the first sample. Mix 0.8, Drive 0.4, Sustain 0 (position 0.5, neutral), Sag, octaves and Grit at 0, gate on and
/// fast, Threshold -50 dB (10/60), tone flat, Mids freq 1 kHz, In and Out 0 dB (all in the middle).
const START: [f32; 16] = [0.8, 0.4, 0.5, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 10.0 / 60.0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];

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

/// the graph, then the knobs in physical units (knob number, value): Mix, Drive and the octave levels 0..1, Sustain -1..1, Gate and Gate attack 0 or 1, dB and Hz elsewhere
fn lade(k: &[(usize, f64)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for (i, v) in START.iter().enumerate() { p.setze_regler(i + 1, *v); }
    for &(n, v) in k {
        p.setze_regler(n, match n { GATE | GATT => v as f32, _ => pos(n, v) });
    }
    p
}

/// the dirty path alone, as every measurement wants it: Mix 1, no Sustain, gate open, tone flat, then the knobs of the measurement
fn rein(k: &[(usize, f64)]) -> Programm {
    let mut alle = vec![(MIX, 1.0), (SUS, 0.0), (GATE, 0.0)];
    alle.extend_from_slice(k);
    lade(&alle)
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
fn db_von(x: f64) -> f64 { 20.0 * x.max(1e-12).log10() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

/// amplitude of the component at `f` Hz in the left output over `y[von..bis]` (a DFT; the window should hold whole periods)
fn komponente(y: &[(f32, f32)], f: f64, von: usize, bis: usize) -> f64 {
    let w = TAU * f / SR as f64;
    let (mut s, mut c) = (0.0, 0.0);
    for (i, (l, _)) in y.iter().enumerate().take(bis).skip(von) { let (si, co) = (w * i as f64).sin_cos(); s += *l as f64 * si; c += *l as f64 * co; }
    (s * s + c * c).sqrt() * 2.0 / (bis - von) as f64
}

/// total harmonic distortion of a steady 1 kHz tone: the harmonics 2..10 against the fundamental over the last 24 periods
fn klirr(y: &[(f32, f32)]) -> (f64, f64) {
    let (bis, von) = (y.len(), y.len() - 24_000);
    let g = komponente(y, 1000.0, von, bis);
    let h: f64 = (2..=10).map(|k| komponente(y, 1000.0 * k as f64, von, bis).powi(2)).sum::<f64>().sqrt();
    (g, h / g)
}

/// peak level in dBFS of the left output over `y[von..bis]`
fn pegel(y: &[(f32, f32)], von: usize, bis: usize) -> f64 {
    db_von(y[von..bis].iter().fold(0.0f32, |m, (l, _)| m.max(l.abs())) as f64)
}

/// Dominant frequency of `y` (1 s from `von`): Hann-windowed single-bin scan around `mitte` +-`halb` Hz, parabolic refinement
fn frequenz(y: &[f32], von: usize, mitte: f64, halb: f64) -> f64 {
    let n = 48_000;
    let seg: Vec<f64> = (0..n).map(|i| y[von + i] as f64 * (0.5 - 0.5 * (TAU * i as f64 / n as f64).cos())).collect();
    let schritt = 0.05;
    let k = (2.0 * halb / schritt) as usize;
    let mag: Vec<f64> = (0..=k).map(|j| {
        let w = TAU * (mitte - halb + j as f64 * schritt) / SR as f64;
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

/// bursts of pink noise and a 110 Hz tone, 100 ms on and 100 ms off, for the knob sweep: every stage has something to do
fn stoesse() -> Vec<f32> {
    let n = 48_000;
    let (r, s) = (rosa(n, 0.4), sinus(110.0, n, 0.3));
    (0..n).map(|i| if (i / 4_800) % 2 == 0 { r[i] + s[i] } else { 0.0 }).collect()
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "no reported latency");
    let mut n: Vec<(usize, &str)> = p.regler_namen.iter().map(|(k, s)| (*k as usize, s.as_str())).collect();
    n.sort();
    assert_eq!(n.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert_eq!(n.iter().map(|(k, _)| *k).collect::<Vec<_>>(), (1..=16).collect::<Vec<_>>());
    // the graph is an insert graph: it carries no start values, every knob starts at the 0.5 fill
    assert_eq!(p.regler_vorgaben(), [0.5f32; baukasten_dsp::REGLER], "an insert graph keeps the 0.5 fill");
    // audible at the defaults, and it is an effect: the output is not the input
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-zerrstufe defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -40.0, "silent or nearly at the defaults ({db} dB)");
    let abw = x.iter().zip(&y).fold(0.0f32, |m, (a, (l, _))| m.max((a - l).abs()));
    assert!(abw > 0.02, "the defaults must change the sound: largest difference {abw}");
    // every knob acts: knob at 0 against 1 on bursts of noise and a tone, the others at their start
    let probe = stoesse();
    for nr in 1..=NAMEN.len() {
        let lauf_k = |pos_: f32| {
            // the Mids centre frequency acts only while the Mids gain is off zero
            let mut p = lade(if nr == MIDF { &[(MIDS, 9.0)] } else { &[] });
            p.setze_regler(nr, pos_);
            lauf(&mut p, &probe)
        };
        let (a, b) = (lauf_k(0.0), lauf_k(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-zerrstufe knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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
            assert!((pos - START[nr - 1] as f64).abs() < 1e-5, "{}: panel default {pos}, start table {}", c["id"], START[nr - 1]);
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
    println!("MESS fx-zerrstufe bare 0.5 state on pink noise at -12 dBFS: peak {s:.3}");
    assert!(s <= 4.0, "peak {s}");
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
    let k = [(DRIVE, 0.7), (SUS, -0.6), (SAG, 0.5), (ODN, 0.5), (OUP, 0.4), (GRIT, 6.0), (THR, -35.0), (MIDS, 6.0), (MIDF, 2759.0)];
    let mut p = lade(&k);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn jeder_knopf_am_anschlag_bleibt_beschraenkt() {
    // every knob at its minimum and at its maximum, five seconds of pink noise and of a 60 Hz sine at -6 dBFS. At the maximum In and Out are
    // +12 dB, the tone stage +15 dB and Mix 1; the output soft clip keeps the signal inside +-4 (+12 dBFS) whatever the stages before do.
    // Two runs per end: the knobs all the way (at the minimum In and Out are -60 dB, at the maximum the gate Threshold is 0 dBFS and shuts
    // everything), and a live one with In and Out at 0 dB at the minimum and the gate off at the maximum, so the audio path is really driven.
    for (name, x) in [("pink noise", rosa(240_000, 0.5)), ("60 Hz sine", sinus(60.0, 240_000, 0.5))] {
        for (stellung, live) in [(0.0f32, false), (1.0, false), (0.0, true), (1.0, true)] {
            let mut p = uebersetze(GRAPH, SR).unwrap();
            for nr in 1..=NAMEN.len() { p.setze_regler(nr, stellung); }
            if live {
                if stellung == 0.0 { p.setze_regler(EIN, 0.5); p.setze_regler(AUS, 0.5); } else { p.setze_regler(GATE, 0.0); }
            }
            let y = lauf(&mut p, &x);
            let s = spitze(&y);
            assert!(y.iter().all(|&(l, r)| l.is_finite() && r.is_finite()), "{name}, knobs at {stellung}: not finite");
            println!("MESS fx-zerrstufe every knob at {stellung}{} on {name}: peak {s:.3}", if live { " (live)" } else { "" });
            assert!(s <= 4.0, "{name}, knobs at {stellung}: peak {s}");
        }
    }
}

// ------------------------------------------------------------------------------------------------------------------ measured properties
#[test]
fn drive_macht_mehr_klirr_bei_begrenztem_pegel() {
    // measured 1: a steady 1 kHz sine at -12 dBFS, dirty path only. Harmonic distortion rises with every step of Drive (0, 0.25, 0.5, 0.75, 1),
    // from under 3 percent at 0 to over 30 percent at 1, and the level of the fundamental stays within 6 dB of its value at Drive 0
    // (a Drive that is only louder would fail the second part).
    let x = sinus(1000.0, 72_000, amp(-12.0));
    let mut vorher = 0.0;
    let mut g0 = 0.0;
    for (i, d) in [0.0, 0.25, 0.5, 0.75, 1.0].into_iter().enumerate() {
        let y = lauf(&mut rein(&[(DRIVE, d)]), &x);
        let (g, k) = klirr(&y);
        if i == 0 { g0 = g; }
        println!("MESS fx-zerrstufe Drive {d}: fundamental {:.1} dBFS ({:+.1} dB against Drive 0), distortion {:.1} %", db_von(g), db_von(g / g0), k * 100.0);
        assert!(k > vorher, "distortion must rise with Drive: {k} after {vorher}");
        assert!(db_von(g / g0) < 6.0, "Drive {d}: the fundamental rose by {:.1} dB", db_von(g / g0));
        vorher = k;
        if i == 0 { assert!(k < 0.03, "Drive 0 is nearly clean: {k}"); }
        if i == 4 { assert!(k > 0.3, "full Drive is heavy: {k}"); }
    }
}

#[test]
fn sustain_verdichtet_in_beiden_zonen_bei_gleicher_lautheit() {
    // measured 2: Sustain below the middle puts a compressor before the saturator, above it one after. (a) Two tones, 18 dB apart (-30 then -12 dBFS,
    // half a second each), Drive 0.1: the step of the output level is about 18 dB at Sustain 0 and at most 11 dB at -1 and at +1. (b) The same
    // -12 dBFS tone at Drive 0.5: the rms level at -1, 0 and +1 stays within 2 dB of each other (the make-up).
    let x: Vec<f32> = sinus(1000.0, 48_000, amp(-30.0)).into_iter().chain(sinus(1000.0, 48_000, amp(-12.0))).collect();
    let stufe = |s: f64| {
        let y = lauf(&mut rein(&[(DRIVE, 0.1), (SUS, s)]), &x);
        let (leise, laut) = (pegel(&y, 40_000, 48_000), pegel(&y, 88_000, 96_000));
        println!("MESS fx-zerrstufe Sustain {s}: -30 dB -> {leise:.1} dB, -12 dB -> {laut:.1} dB, step {:.1} dB", laut - leise);
        laut - leise
    };
    let (vor, mitte, nach) = (stufe(-1.0), stufe(0.0), stufe(1.0));
    assert!((mitte - 18.0).abs() < 2.5, "Sustain 0: step {mitte}");
    assert!(vor < 11.0, "pre zone: step {vor}");
    assert!(nach < 11.0, "post zone: step {nach}");
    let t = sinus(1000.0, 72_000, amp(-12.0));
    let l = |s: f64| { let y = lauf(&mut rein(&[(DRIVE, 0.5), (SUS, s)]), &t); db_von(rms(&y[48_000..]) as f64) };
    let (a, b, c) = (l(-1.0), l(0.0), l(1.0));
    println!("MESS fx-zerrstufe loudness of a -12 dBFS tone at Drive 0.5: Sustain -1 {a:.1} dB, 0 {b:.1} dB, +1 {c:.1} dB (rms)");
    assert!((a - b).abs() < 2.0 && (c - b).abs() < 2.0, "loudness: {a} {b} {c}");
}

#[test]
fn die_oktaven_liegen_auf_der_tonhoehe() {
    // measured 3: a 100 Hz sine at -12 dBFS with Octave down at 1 has a component at 50 Hz, a 220 Hz sine with Octave up at 1 one at 440 Hz,
    // each within 10 cent; with both levels at 0 the 50 Hz and 440 Hz components are at least 40 dB under the dry tone.
    let (n, von) = (144_000, 96_000);
    let tief = |k: &[(usize, f64)]| -> Vec<f32> { lauf(&mut rein(&[&[(DRIVE, 0.0)], k].concat()), &sinus(100.0, n, amp(-12.0))).iter().map(|v| v.0).collect() };
    let hoch = |k: &[(usize, f64)]| -> Vec<f32> { lauf(&mut rein(&[&[(DRIVE, 0.0)], k].concat()), &sinus(220.0, n, amp(-12.0))).iter().map(|v| v.0).collect() };
    let f_unten = frequenz(&tief(&[(ODN, 1.0)]), von, 50.0, 10.0);
    let f_oben = frequenz(&hoch(&[(OUP, 1.0)]), von, 440.0, 10.0);
    println!("MESS fx-zerrstufe octave down: 100 Hz -> {f_unten:.3} Hz ({:+.2} cent), octave up: 220 Hz -> {f_oben:.3} Hz ({:+.2} cent)", cent(f_unten, 50.0), cent(f_oben, 440.0));
    assert!(cent(f_unten, 50.0).abs() < 10.0 && cent(f_oben, 440.0).abs() < 10.0);
    let amp_bei = |y: &[f32], f: f64| komponente(&y.iter().map(|&v| (v, v)).collect::<Vec<_>>(), f, von, n);
    let (aus_t, aus_h) = (tief(&[]), hoch(&[]));
    let (mit_t, mit_h) = (tief(&[(ODN, 1.0)]), hoch(&[(OUP, 1.0)]));
    println!("MESS fx-zerrstufe octave levels: 50 Hz {:.1} dB with Octave down 1, {:.1} dB with 0; 440 Hz {:.1} dB with Octave up 1, {:.1} dB with 0",
             db_von(amp_bei(&mit_t, 50.0)), db_von(amp_bei(&aus_t, 50.0)), db_von(amp_bei(&mit_h, 440.0)), db_von(amp_bei(&aus_h, 440.0)));
    assert!(db_von(amp_bei(&mit_t, 50.0)) > db_von(amp_bei(&aus_t, 50.0)) + 40.0);
    assert!(db_von(amp_bei(&mit_h, 440.0)) > db_von(amp_bei(&aus_h, 440.0)) + 40.0);
}

#[test]
fn das_tor_schliesst_unter_der_schwelle_und_oeffnet_nach_dem_attack() {
    // the gate reads the device input. Threshold -30 dB: a 1 kHz sine at -50 dBFS comes out at least 40 dB under the same tone with the gate off,
    // one at -20 dBFS within 0.5 dB of it. Attack: after a silence, a tone at -20 dBFS reaches 90 percent of its final level in
    // 8 to 30 ms at Fast and in 60 to 200 ms at Slow.
    let k = |extra: &[(usize, f64)]| rein(&[&[(DRIVE, 0.0), (GATE, 1.0), (THR, -30.0)], extra].concat());
    let offen = |db: f64, gate: f64| {
        let y = lauf(&mut rein(&[(DRIVE, 0.0), (GATE, gate), (THR, -30.0)]), &sinus(1000.0, 48_000, amp(db)));
        pegel(&y, 36_000, 48_000)
    };
    let (zu, auf) = (offen(-50.0, 1.0) - offen(-50.0, 0.0), offen(-20.0, 1.0) - offen(-20.0, 0.0));
    println!("MESS fx-zerrstufe gate at Threshold -30 dB: a -50 dBFS tone {zu:.1} dB against gate off, a -20 dBFS tone {auf:.2} dB");
    assert!(zu < -40.0, "closed: {zu}");
    assert!(auf.abs() < 0.5, "open: {auf}");
    let burst: Vec<f32> = vec![0.0f32; 24_000].into_iter().chain(sinus(1000.0, 48_000, amp(-20.0))).collect();
    let anstieg = |schnell: f64| -> f64 {
        let y = lauf(&mut k(&[(GATT, schnell)]), &burst);
        let ziel = pegel(&y, 66_000, 72_000);
        let ende = (24_000..72_000).step_by(48).find(|&i| pegel(&y, i, i + 48) > ziel - 0.915).unwrap_or(72_000);
        (ende - 24_000) as f64 / 48.0
    };
    let (schnell, langsam) = (anstieg(1.0), anstieg(0.0));
    println!("MESS fx-zerrstufe gate attack: 90 percent of the level after {schnell:.0} ms at Fast, {langsam:.0} ms at Slow");
    assert!((8.0..=30.0).contains(&schnell), "Fast: {schnell} ms");
    assert!((60.0..=200.0).contains(&langsam), "Slow: {langsam} ms");
}

#[test]
fn sag_schneidet_einen_abklingenden_ton_ab() {
    // a 1 kHz tone decays by 40 dB per second from -9 dBFS (Drive 0.6). Without Sag the saturator keeps the tone at its ceiling and the output
    // falls with the tone; with Sag 1 the slow follower holds the bias high while the tone falls, so the bias passes the tone's own size and the
    // stage droops and dies: 600 ms in, the output is at least 8 dB under the one without Sag. The first 50 ms are within 4 dB of each other.
    let n = 48_000;
    let x: Vec<f32> = (0..n).map(|i| { let t = i as f64 / SR as f64; (amp(-9.0 - 40.0 * t) * (TAU * 1000.0 * t).sin()) as f32 }).collect();
    let l = |sag: f64| lauf(&mut rein(&[(DRIVE, 0.6), (SAG, sag)]), &x);
    let (ohne, mit) = (l(0.0), l(1.0));
    let (a0, a1) = (pegel(&ohne, 480, 2_400), pegel(&mit, 480, 2_400));
    let (e0, e1) = (pegel(&ohne, 28_800, 31_200), pegel(&mit, 28_800, 31_200));
    println!("MESS fx-zerrstufe sag: first 50 ms {a0:.1} dB without, {a1:.1} dB with; at 600 ms {e0:.1} dB without, {e1:.1} dB with Sag 1");
    assert!((a0 - a1).abs() < 4.0, "start: {a0} {a1}");
    assert!(e1 < e0 - 8.0, "sag: {e0} against {e1}");
}

#[test]
fn grit_hebt_die_tiefen_vor_der_zerrstufe() {
    // Grit is a low shelf at 150 Hz before the saturator. At Drive 0 and a quiet 60 Hz tone (-36 dBFS) Grit 12 dB lifts the output by 10 to 12.5 dB;
    // a 2 kHz tone is not moved (within 0.5 dB).
    let (n, von) = (48_000, 24_000);
    let hub = |f: f64| {
        let x = sinus(f, n, amp(-36.0));
        let a = komponente(&lauf(&mut rein(&[(DRIVE, 0.0), (GRIT, 0.0)]), &x), f, von, n);
        let b = komponente(&lauf(&mut rein(&[(DRIVE, 0.0), (GRIT, 12.0)]), &x), f, von, n);
        db_von(b / a)
    };
    let (tief, hoch) = (hub(60.0), hub(2000.0));
    println!("MESS fx-zerrstufe grit 12 dB: 60 Hz {tief:+.2} dB, 2 kHz {hoch:+.2} dB");
    assert!((10.0..=12.5).contains(&tief), "60 Hz: {tief}");
    assert!(hoch.abs() < 0.5, "2 kHz: {hoch}");
}

#[test]
fn mitten_frequenz_setzt_den_gipfel() {
    // Mids at +12 dB with Mids freq at 2759 Hz: the gain across 1.5 to 4.5 kHz (quiet tones, Drive 0) peaks at that frequency within 2 percent.
    let n = 24_000;
    let gain = |f: f64, mf: f64| {
        let x = sinus(f, n, amp(-36.0));
        let y = lauf(&mut rein(&[(DRIVE, 0.0), (MIDS, 12.0), (MIDF, mf)]), &x);
        komponente(&y, f, 12_000, n)
    };
    let fs: Vec<f64> = (0..=60).map(|i| 1500.0 * (3.0f64).powf(i as f64 / 60.0)).collect();
    let g: Vec<f64> = fs.iter().map(|&f| gain(f, 2759.0)).collect();
    let m = (0..g.len()).max_by(|a, b| g[*a].total_cmp(&g[*b])).unwrap();
    assert!(m > 0 && m < g.len() - 1);
    let (a, b, c) = (g[m - 1].ln(), g[m].ln(), g[m + 1].ln());
    let schritt = (3.0f64).ln() / 60.0;
    let peak = fs[m] * (0.5 * (a - c) / (a - 2.0 * b + c) * schritt).exp();
    println!("MESS fx-zerrstufe mids: peak at {peak:.0} Hz for Mids freq 2759 Hz ({:+.2} %), gain there {:.1} dB", (peak / 2759.0 - 1.0) * 100.0, db_von(g[m] / amp(-36.0)));
    assert!((peak / 2759.0 - 1.0).abs() < 0.02, "peak at {peak}");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-zerrstufe ...` lines); guards later drift, not the first version
    render_hilfe::pin_pruefen("fx-zerrstufe", GRAPH, &[(Some(0.2), 0x510a3ad067b54af1), (Some(0.8), 0xdc83cf160ba533bd)]);
    // the start table set before the first sample. Its hash differs from the render of the former `vorgabe` start (0x588d0d9716d1ebfd), but the
    // sound does not: measured against the old graph (50db8c87f^) on the fixed play script (26000 frames, peak -6.9 dBFS), only 76 of 52000 samples
    // differ at all, all of them in frames 3 to 41 (the first millisecond), the largest by 4.2e-9 (-167.6 dBFS, below 24 bit resolution; at most
    // 2.3e-6 relative to the signal), and every sample from 1 ms on is bit-identical. It is no glide of the knobs from 0.5 to the start value: the
    // only trace of the later start is the rounding of the first 41 frames. A player who loads the effect and pushes the panel defaults hears nothing.
    render_hilfe::pin_start("fx-zerrstufe", GRAPH, &render_hilfe::start_liste(&START), 0x4c02df5b41a275c9);
    // the bare 0.5 state (no knob set)
    render_hilfe::pin_pruefen("fx-zerrstufe", GRAPH, &[(None, 0x14b59f9112730539)]);
}

#[test]
fn kosten_bei_48_khz() {
    // the cost at the start settings and at a busy setting (octaves, Sag, Sustain, all stages live), two seconds of noise each
    let x = rosa(96_000, 0.4);
    for (name, k) in [("defaults", vec![]), ("busy", vec![(DRIVE, 0.8), (SUS, 0.7), (SAG, 0.5), (ODN, 0.6), (OUP, 0.4), (GRIT, 6.0), (MIDS, 6.0), (BASS, 3.0), (TREB, 2.0)])] {
        // best of five fresh runs: the machine is shared, the fastest run is the one least disturbed
        let (mut ns, mut s) = (f64::MAX, 0.0f32);
        for _ in 0..5 {
            let mut p = lade(&k);
            let a = std::time::Instant::now();
            s = 0.0;
            for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
            ns = ns.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
        }
        println!("MESS cost fx-zerrstufe at the {name} settings: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}
