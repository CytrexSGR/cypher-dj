//! Classic Phaser device (demos/fx-phaser-klassik.json), built by `build_phaser.py` from the `allpass` block (eight first-order sections per
//! side as four second-order nodes), `lfo`, `folger`, `drift` and `wahl`.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, the start table equals the panel defaults, finite and audible at
//! the panel defaults and in the bare 0.5 state, every knob acts, no allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its
//! maximum on pink noise and on a 60 Hz sine stays finite and inside +-4, and the render fingerprints at three settings.
//! Three measured properties: the notch count and notch positions per mode (4 / 3 / 4 and 3), the Depth law (flat at 0, +6 dB at the
//! top, deep notches), and the sweep period (2.00 Hz at 1/4 and 120 BPM, 0.5 Hz free).
use baukasten_dsp::{uebersetze, Programm, REGLER};
use realfft::RealFftPlanner;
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
const GRAPH: &str = include_str!("../demos/fx-phaser-klassik.json");
const PANEL: &str = include_str!("../paneele/fx-phaser-klassik.json");
const NAMEN: [&str; 13] = ["Depth", "Source", "Manual", "Rate", "Sync", "Retrig", "Threshold", "Release", "Feedback", "Age", "Mode", "Input", "Output"];

// knob numbers
const DEPTH: usize = 1;
const SOURCE: usize = 2;
const MANUAL: usize = 3;
const SYNC: usize = 5;
const THRESHOLD: usize = 7;
const RELEASE: usize = 8;
const FEEDBACK: usize = 9;
const AGE: usize = 10;
const MODE: usize = 11;

// selector positions (n options: index / (n - 1))
const QUELLE_MANUAL: f32 = 0.0;
const QUELLE_ENVELOPE: f32 = 1.0;
const FLACH: f32 = 0.0; // Mode Shallow
const TIEF: f32 = 0.5; // Mode Deep
const WEIT: f32 = 1.0; // Mode Wide

/// The start table: knob number and position, the one the panel shows (`default` of each control; a selector stores index / (n - 1)).
/// An insert graph keeps the 0.5 fill, so every test that means "at the defaults" sets this table before the first sample.
const START: [(usize, f32); 13] = [(1, 0.5), (2, 0.5), (3, 0.5), (4, 0.5), (5, 0.0), (6, 0.0), (7, 0.5), (8, 0.5), (9, 0.5), (10, 0.5), (11, 0.5), (12, 0.5), (13, 0.5)];

/// the graph with the start table set, then `k` on top
fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = leer();
    for &(n, v) in START.iter().chain(k) { p.setze_regler(n, v); }
    p
}

/// the graph as loaded: no value set at all (every knob at the 0.5 fill)
fn leer() -> Programm { uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}")) }

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// pink noise (Paul Kellet's filter on white noise), scaled to an RMS of 0.15
fn rosa(n: usize) -> Vec<f32> {
    let w = rauschen(n, 1.0);
    let (mut b0, mut b1, mut b2, mut b3, mut b4, mut b5, mut b6) = (0.0f32, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    let y: Vec<f32> = w.iter().map(|&x| {
        b0 = 0.99886 * b0 + x * 0.0555179;
        b1 = 0.99332 * b1 + x * 0.0750759;
        b2 = 0.96900 * b2 + x * 0.1538520;
        b3 = 0.86650 * b3 + x * 0.3104856;
        b4 = 0.55000 * b4 + x * 0.5329522;
        b5 = -0.7616 * b5 - x * 0.0168980;
        let s = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362;
        b6 = x * 0.115926;
        s
    }).collect();
    let rms = (y.iter().map(|v| v * v).sum::<f32>() / n as f32).sqrt();
    y.iter().map(|v| v * 0.15 / rms).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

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
    assert_eq!(p.latenz(), 0, "an all-pass chain has no latency");
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    let n: Vec<&str> = paare.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    assert_eq!(leer().regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-phaser-klassik defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
}

#[test]
fn die_panel_vorgaben_sind_die_starttabelle() {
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
            let start = START.iter().find(|(n, _)| *n == nr).unwrap().1 as f64;
            assert!((pos - start).abs() < 1e-6, "{}: panel default {pos}, start table {start}", c["id"]);
            gesehen += 1;
        }
    }
    assert_eq!(gesehen, NAMEN.len(), "every knob has one control");
}

/// every knob acts, each on the setting where it can be heard (Manual needs Source Manual, Threshold and Release need Source Envelope)
#[test]
fn jeder_regler_wirkt() {
    let x = common::musik_probe();
    for nr in 1..=NAMEN.len() {
        let basis: Vec<(usize, f32)> = match nr {
            MANUAL => vec![(SOURCE, QUELLE_MANUAL)],
            THRESHOLD | RELEASE => vec![(SOURCE, QUELLE_ENVELOPE)],
            _ => vec![],
        };
        let probe = |v: f32| {
            let mut k = basis.clone();
            k.push((nr, v));
            let mut p = lade(&k);
            p.setze_takt(0.0, 2.0 / SR as f64);
            lauf(&mut p, &x)
        };
        let (a, b) = (probe(0.0), probe(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-phaser-klassik knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.001, "knob {nr} ({}) is dead: {d}", NAMEN[nr - 1]);
    }
}

/// the bare state: no value set at all, every knob at 0.5, five seconds of pink noise at a peak of -12 dBFS
#[test]
fn der_nackte_zustand_bleibt_beschraenkt() {
    let n = rosa(240_000);
    let peak_in = n.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    let x: Vec<f32> = n.iter().map(|v| v * 0.251 / peak_in).collect();
    let mut p = leer();
    p.setze_takt(0.0, 2.0 / SR as f64);
    let y = lauf(&mut p, &x);
    println!("MESS fx-phaser-klassik bare 0.5 state, pink noise at -12 dBFS: peak {:.3}", spitze(&y));
    assert!(spitze(&y) <= 4.0, "peak {}", spitze(&y));
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(DEPTH, 0.9f32), (SOURCE, 0.5), (FEEDBACK, 0.7), (AGE, 0.8), (MODE, WEIT)];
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

/// every knob at its minimum and at its maximum, five seconds of pink noise and of a 60 Hz sine at -6 dBFS
#[test]
fn extreme_stellungen_bleiben_beschraenkt() {
    let signale = [("pink noise", rosa(240_000)), ("60 Hz sine", sinus(60.0, 240_000, 0.5))];
    let mut groesste = 0.0f32;
    for (name, x) in &signale {
        for nr in 1..=NAMEN.len() {
            for v in [0.0f32, 1.0] {
                let mut p = lade(&[(nr, v)]);
                p.setze_takt(0.0, 2.0 / SR as f64);
                let y = lauf(&mut p, x);
                let s = spitze(&y);
                groesste = groesste.max(s);
                assert!(s <= 4.0, "{name}: knob {nr} ({}) at {v}: peak {s}", NAMEN[nr - 1]);
            }
        }
        // all knobs together: the user gain alone is Input +12 dB and Output +12 dB (x16), so +-4 is not a bound there; it must stay finite and
        // within the gain: (1 + Depth) * wet with the feedback scaling (1 - fb^2) peaks at 1 + fb
        for v in [0.0f32, 1.0] {
            let k: Vec<(usize, f32)> = (1..=NAMEN.len()).map(|n| (n, v)).collect();
            let mut p = lade(&k);
            p.setze_takt(0.0, 2.0 / SR as f64);
            let y = lauf(&mut p, x);
            let grenze = x.iter().fold(0.0f32, |m, a| m.max(a.abs())) * 16.0 * (1.0 + 1.0 + 0.95) * 1.05;
            println!("MESS extremes {name}, all knobs at {v}: peak {:.3} (bound {grenze:.1})", spitze(&y));
            assert!(spitze(&y) <= grenze, "{name}: all knobs at {v}: peak {}", spitze(&y));
        }
    }
    println!("MESS extremes: largest peak of a single knob at an end {groesste:.3}");
}

// -------------------------------------------------------------------------------------------------- measured properties
/// magnitude response in dB of the left and right side from the impulse response (32768 samples, settled knobs)
fn gang(k: &[(usize, f32)]) -> (Vec<f64>, Vec<f64>) {
    let mut p = lade(k);
    lauf(&mut p, &vec![0.0; 24_000]);
    let mut x = vec![0.0f32; 32_768];
    x[0] = 1.0;
    let y = lauf(&mut p, &x);
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(32_768);
    let mut aus = Vec::new();
    for seite in 0..2 {
        let mut e: Vec<f64> = y.iter().map(|v| if seite == 0 { v.0 } else { v.1 } as f64).collect();
        let mut s = fft.make_output_vec();
        fft.process(&mut e, &mut s).unwrap();
        aus.push(s.iter().map(|c| 20.0 * c.norm().max(1e-12).log10()).collect::<Vec<f64>>());
    }
    (aus.remove(0), aus.remove(0))
}

fn bin_hz(i: usize) -> f64 { i as f64 * SR as f64 / 32_768.0 }

/// the notches of a magnitude response: the frequency of the lowest point of every run below `schwelle` dB, between 20 Hz and 20 kHz
fn kerben(db: &[f64], schwelle: f64) -> Vec<f64> {
    let (von, bis) = ((20.0 / bin_hz(1)) as usize, (20_000.0 / bin_hz(1)) as usize);
    let mut aus = Vec::new();
    let mut i = von;
    while i < bis {
        if db[i] < schwelle {
            let mut j = i;
            while j < bis && db[j] < schwelle { j += 1; }
            let m = (i..j).min_by(|a, b| db[*a].total_cmp(&db[*b])).unwrap();
            aus.push(bin_hz(m));
            i = j;
        } else { i += 1; }
    }
    aus
}

/// where the all-pass chain with `stufen` first-order sections and the corner `fc` puts its notches (bilinear warping included):
/// the phase 2 * stufen * atan(tan(pi f / fs) / tan(pi fc / fs)) passes odd multiples of 180 degrees
fn soll_kerben(stufen: usize, fc: f64) -> Vec<f64> {
    let t = (std::f64::consts::PI * fc / SR as f64).tan();
    (0..stufen / 2).map(|k| {
        let theta = (2 * k + 1) as f64 * std::f64::consts::FRAC_PI_2 / stufen as f64;
        SR as f64 / std::f64::consts::PI * (theta.tan() * t).atan()
    }).collect()
}

/// Manual 0.5 puts the sweep at 100 Hz * 2^(72 / 2 / 12) = 800 Hz (see build_phaser.py)
const FC_MITTE: f64 = 800.0;

fn statisch(modus: f32, tiefe: f32) -> Vec<(usize, f32)> {
    vec![(SOURCE, QUELLE_MANUAL), (MANUAL, 0.5), (AGE, 0.0), (FEEDBACK, 0.0), (DEPTH, tiefe), (MODE, modus)]
}

#[test]
fn kerben_je_modus() {
    // Deep: eight sections, four notches; Shallow: six sections, three; Wide: left deep, right shallow
    for (name, modus, stufen) in [("Deep", TIEF, 8usize), ("Shallow", FLACH, 6)] {
        let (l, r) = gang(&statisch(modus, 1.0));
        for (seite, db) in [("left", &l), ("right", &r)] {
            let ist = kerben(db, -20.0);
            let soll = soll_kerben(stufen, FC_MITTE);
            println!("MESS notches {name} {seite}: {ist:.1?} Hz, expected {soll:.1?}");
            assert_eq!(ist.len(), soll.len(), "{name} {seite}: notch count");
            for (a, b) in ist.iter().zip(&soll) { assert!((a / b - 1.0).abs() < 0.02, "{name} {seite}: notch at {a} Hz, expected {b}"); }
        }
    }
    let (l, r) = gang(&statisch(WEIT, 1.0));
    let (kl, kr) = (kerben(&l, -20.0), kerben(&r, -20.0));
    println!("MESS notches Wide: left {kl:.1?}, right {kr:.1?}");
    assert_eq!((kl.len(), kr.len()), (4, 3), "Wide: left deep, right shallow");
    // and the two sides are not the same signal for a mono input
    let x = rosa(96_000);
    let mut p = lade(&[(MODE, WEIT), (DEPTH, 1.0), (SOURCE, QUELLE_MANUAL)]);
    let y = lauf(&mut p, &x);
    let k = common::korrelation(&y[24_000..]);
    println!("MESS Wide, mono pink noise in: left-right correlation {k:.3}");
    assert!(k < 0.9, "correlation {k}");
}

#[test]
fn depth_ist_nur_nass_bei_null_und_summe_bei_eins() {
    // Depth 0: the phase-shifted signal alone, an all-pass, flat to within 0.1 dB; Depth 1: dry plus wet, +6 dB at most and deep notches
    let (l0, _) = gang(&statisch(TIEF, 0.0));
    let (v, b) = ((20.0 / bin_hz(1)) as usize, (20_000.0 / bin_hz(1)) as usize);
    let (min0, max0) = l0[v..b].iter().fold((f64::MAX, f64::MIN), |m, x| (m.0.min(*x), m.1.max(*x)));
    let (l1, _) = gang(&statisch(TIEF, 1.0));
    let (min1, max1) = l1[v..b].iter().fold((f64::MAX, f64::MIN), |m, x| (m.0.min(*x), m.1.max(*x)));
    println!("MESS depth 0: {min0:.3} .. {max0:.3} dB; depth 1: {min1:.1} .. {max1:.3} dB");
    assert!(min0 > -0.1 && max0 < 0.1, "Depth 0 is not flat: {min0} .. {max0}");
    assert!((max1 - 6.0).abs() < 0.3, "Depth 1 peak {max1} dB");
    assert!(min1 < -30.0, "Depth 1 notch only {min1} dB");
}

/// the output of a stationary tone repeats exactly after one sweep period, and not after a period 1 % longer or shorter
fn periodenfehler(k: &[(usize, f32)], periode: usize, takt: bool) -> (f64, f64, f64, f64) {
    let ton = sinus(600.0, periode * 6, 0.4);
    let mut p = lade(k);
    if takt { p.setze_takt(0.0, 2.0 / SR as f64); }
    let y: Vec<f32> = lauf(&mut p, &ton).iter().map(|v| v.0).collect();
    let halt = |lag: usize| {
        let a = &y[2 * periode..4 * periode];
        let fehler: f64 = a.iter().enumerate().map(|(i, v)| (*v as f64 - y[2 * periode + i + lag] as f64).powi(2)).sum::<f64>() / a.len() as f64;
        let ref_: f64 = a.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / a.len() as f64;
        (fehler / ref_).sqrt()
    };
    (halt(periode), halt(periode - periode / 100), halt(periode + periode / 100), halt(periode / 2))
}

#[test]
fn der_sweep_laeuft_mit_der_gewaehlten_periode() {
    let basis = |extra: &[(usize, f32)]| {
        let mut k = vec![(DEPTH, 1.0f32), (AGE, 0.0), (FEEDBACK, 0.0), (SOURCE, 0.5)];
        k.extend_from_slice(extra);
        k
    };
    // Sync 1/4 (index 3 of 8, position 3/7) at 120 BPM (2 beats a second): 2 Hz, a period of 24000 samples
    let (gleich, kurz, lang, halb) = periodenfehler(&basis(&[(SYNC, 3.0 / 7.0)]), 24_000, true);
    println!("MESS sweep 1/4 at 120 BPM, repeat error at the period {gleich:.2e}, 1 % short {kurz:.3}, 1 % long {lang:.3}, half {halb:.3}");
    assert!(gleich < 1e-3 && kurz > 0.05 && lang > 0.05, "the synced sweep is not 2.00 Hz +-1 %");
    // Free at the middle of Rate: 0.5 Hz, a period of 96000 samples
    let (gleich, kurz, lang, halb) = periodenfehler(&basis(&[(SYNC, 0.0)]), 96_000, false);
    println!("MESS sweep free, Rate middle, repeat error at the period {gleich:.2e}, 1 % short {kurz:.3}, 1 % long {lang:.3}, half {halb:.3}");
    assert!(gleich < 1e-3 && kurz > 0.05 && lang > 0.05, "the free sweep is not 0.5 Hz +-1 %");
}

#[test]
fn die_huellkurve_laesst_laute_stellen_sweepen_und_leise_stehen() {
    // Source Envelope, Threshold -18 dB (middle): a tone at the lowest notch of the fully open sweep (100 Hz * 2^6 = 6.4 kHz, 0.199 of it)
    // is cancelled while it is loud and passes with the gain of a static chain at 100 Hz while it is quiet
    let f = 0.199 * 6400.0;
    let gain = |amp: f64| {
        let x = sinus(f, 96_000, amp);
        let mut p = lade(&[(DEPTH, 1.0), (SOURCE, QUELLE_ENVELOPE), (AGE, 0.0), (FEEDBACK, 0.0)]);
        let y: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
        let a = |s: &[f32]| s.iter().fold(0.0f32, |m, v| m.max(v.abs())) as f64;
        20.0 * (a(&y[72_000..]) / a(&x[72_000..])).log10()
    };
    let (laut, leise) = (gain(0.5), gain(0.0005));
    println!("MESS envelope source, tone at {f:.0} Hz: loud {laut:.1} dB, quiet {leise:.1} dB");
    assert!(laut < -6.0, "loud: {laut} dB");
    assert!(leise > 0.0, "quiet: {leise} dB");
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    for (name, k) in [("defaults", vec![]), ("Deep, Envelope, Feedback 0.9, Age 1", vec![(SOURCE, 1.0f32), (FEEDBACK, 0.95), (AGE, 1.0)])] {
        // the best of three runs (the machine is shared); the checksum keeps the work from being optimised away
        let mut ns = f64::MAX;
        let mut s = 0.0f32;
        for _ in 0..3 {
            let mut p = lade(&k);
            s = 0.0;
            let a = std::time::Instant::now();
            for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
            ns = ns.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
        }
        println!("MESS cost fx-phaser-klassik {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints: the start table set before the first sample (the old "start position" pin), the bare 0.5 state, and all knobs 0.2
/// and 0.8 (`render_hilfe::spiele`). The numbers were written by the first green run of the finished device (run with a wrong pin, copy
/// the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    let mut p = lade(&[]);
    let start = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    println!("PIN fx-phaser-klassik start table {start:#018x}");
    assert_eq!(start, 0x27c6852605c46a1c, "render fingerprint at the start table differs from the pin");
    render_hilfe::pin_pruefen("fx-phaser-klassik", GRAPH, &[(None, 0x897d5a40bd57c86a), (Some(0.2), 0x193b715913320110), (Some(0.8), 0x42ceb300dc0319be)]);
}
