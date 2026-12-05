//! Classic Flanger device (demos/fx-flanger-klassik.json), built by `build_flanger.py` from the `leitung` block (two modulated delay lines per
//! side in series), `svf`, `lfo`, `folger` and `wahl`.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, the start table equals the panel defaults, finite and audible
//! at the panel defaults and in the bare 0.5 state, every knob acts, no allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its
//! maximum on pink noise and on a 60 Hz sine stays finite and inside +-4, and the render fingerprints at three settings.
//! Measured properties: the comb notches follow the delay the Manual knob gives (spacing and position), the Depth law (flat at 0, no
//! boost above 0 dB at +-100 %, inverted dry moves the notches to the multiples), Deep is Shallow doubled and turned by 180 degrees
//! (impulse response), plus the sweep period (2.00 Hz at a quarter note and 120 BPM, 0.5 Hz free), the envelope source, and Bounce
//! acting at the turning points of the sweep only.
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
const GRAPH: &str = include_str!("../demos/fx-flanger-klassik.json");
const PANEL: &str = include_str!("../paneele/fx-flanger-klassik.json");
const NAMEN: [&str; 17] = ["Depth", "Manual", "Rate", "Sync", "Division", "Feedback", "Feedback Inv", "Threshold", "Release", "Bounce", "Low Cut",
                           "Input", "Output", "Mode", "Retrig", "Envelope", "Oscillator"];

// knob numbers
const DEPTH: usize = 1;
const MANUAL: usize = 2;
const SYNC: usize = 4;
const DIVISION: usize = 5;
const FEEDBACK: usize = 6;
const FEEDBACK_INV: usize = 7;
const THRESHOLD: usize = 8;
const RELEASE: usize = 9;
const BOUNCE: usize = 10;
const MODE: usize = 14;
const ENVELOPE: usize = 16;
const OSCILLATOR: usize = 17;

// Depth positions: -100 %, 0, +100 %
const TIEFE_MINUS: f32 = 0.0;
const TIEFE_NULL: f32 = 0.5;
const TIEFE_PLUS: f32 = 1.0;
// Mode positions (3 options: index / 2)
const FLACH: f32 = 0.0; // Shallow
const TIEF: f32 = 0.5; // Deep
const WEIT: f32 = 1.0; // Wide

/// the delay of the Aux line (Shallow) at a Manual position, seconds: 8 ms * 2^(-position * 54 / 12) (see build_flanger.py)
fn verzoegerung(manual: f64) -> f64 { 0.008 * (-manual * 54.0 / 12.0).exp2() }

/// The start table: knob number and position, the one the panel shows (`default` of each control; a selector stores index / (n - 1)):
/// Depth +100 %, Division 1/2, Feedback 30 %, Low Cut at its minimum, the switches off except Oscillator. An insert graph keeps the 0.5
/// fill, so every test that means "at the defaults" sets this table before the first sample.
const START: [(usize, f32); 17] = [(1, 1.0), (2, 0.5), (3, 0.5), (4, 0.0), (5, 2.0 / 7.0), (6, 0.3), (7, 0.0), (8, 0.5), (9, 0.5), (10, 0.0), (11, 0.0),
                                   (12, 0.5), (13, 0.5), (14, 0.5), (15, 0.0), (16, 0.0), (17, 1.0)];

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
    assert_eq!(p.latenz(), 0, "a delay effect without look-ahead has no latency");
    let mut paare: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    paare.sort();
    let n: Vec<&str> = paare.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    assert_eq!(leer().regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-flanger-klassik defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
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

/// every knob acts, each on the setting where it can be heard (Division needs Sync on, Threshold and Release need the Envelope switch on)
#[test]
fn jeder_regler_wirkt() {
    let x = common::musik_probe();
    for nr in 1..=NAMEN.len() {
        let basis: Vec<(usize, f32)> = match nr {
            DIVISION => vec![(SYNC, 1.0)],
            THRESHOLD | RELEASE => vec![(ENVELOPE, 1.0)],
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
        println!("MESS sweep fx-flanger-klassik knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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
    println!("MESS fx-flanger-klassik bare 0.5 state, pink noise at -12 dBFS: peak {:.3}", spitze(&y));
    assert!(spitze(&y) <= 4.0, "peak {}", spitze(&y));
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(DEPTH, 0.9f32), (FEEDBACK, 0.7), (FEEDBACK_INV, 1.0), (BOUNCE, 0.6), (ENVELOPE, 1.0), (MODE, WEIT), (11, 0.4)];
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
        // all knobs together: Input +12 dB and Output +12 dB alone are x16, so +-4 is not a bound there; the result must stay finite and
        // inside the gain: the wet level follows 1 - fb^2 (peak 1 + fb) and the sum is scaled by 1 - Depth^2 / 2, so 1.95 bounds the stage
        for v in [0.0f32, 1.0] {
            let k: Vec<(usize, f32)> = (1..=NAMEN.len()).map(|n| (n, v)).collect();
            let mut p = lade(&k);
            p.setze_takt(0.0, 2.0 / SR as f64);
            let y = lauf(&mut p, x);
            let grenze = x.iter().fold(0.0f32, |m, a| m.max(a.abs())) * 16.0 * 1.95 * 1.05;
            println!("MESS extremes {name}, all knobs at {v}: peak {:.3} (bound {grenze:.1})", spitze(&y));
            assert!(spitze(&y) <= grenze, "{name}: all knobs at {v}: peak {}", spitze(&y));
        }
    }
    println!("MESS extremes: largest peak of a single knob at an end {groesste:.3}");
}

// -------------------------------------------------------------------------------------------------- measured properties
const N_FFT: usize = 32_768;

/// the stereo response to a unit impulse after the knobs have settled
fn impuls(k: &[(usize, f32)], n: usize) -> Vec<(f32, f32)> {
    let mut p = lade(k);
    lauf(&mut p, &vec![0.0; 24_000]);
    let mut x = vec![0.0f32; n];
    x[0] = 1.0;
    lauf(&mut p, &x)
}

/// magnitude response in dB of the left and right side from the impulse response (settled knobs)
fn gang(k: &[(usize, f32)]) -> (Vec<f64>, Vec<f64>) {
    let y = impuls(k, N_FFT);
    let fft = RealFftPlanner::<f64>::new().plan_fft_forward(N_FFT);
    let mut aus = Vec::new();
    for seite in 0..2 {
        let mut e: Vec<f64> = y.iter().map(|v| if seite == 0 { v.0 } else { v.1 } as f64).collect();
        let mut s = fft.make_output_vec();
        fft.process(&mut e, &mut s).unwrap();
        aus.push(s.iter().map(|c| 20.0 * c.norm().max(1e-12).log10()).collect::<Vec<f64>>());
    }
    (aus.remove(0), aus.remove(0))
}

fn bin_hz(i: usize) -> f64 { i as f64 * SR as f64 / N_FFT as f64 }

/// the notches of a magnitude response: the frequency of the lowest point of every run below `schwelle` dB, between `von` and `bis` Hz
fn kerben(db: &[f64], schwelle: f64, von: f64, bis: f64) -> Vec<f64> {
    let (v, b) = ((von / bin_hz(1)) as usize, (bis / bin_hz(1)) as usize);
    let mut aus = Vec::new();
    let mut i = v;
    while i < b {
        if db[i] < schwelle {
            let mut j = i;
            while j < b && db[j] < schwelle { j += 1; }
            let m = (i..j).min_by(|a, b| db[*a].total_cmp(&db[*b])).unwrap();
            aus.push(bin_hz(m));
            i = j;
        } else { i += 1; }
    }
    aus
}

/// settings of a static comb: the Oscillator off (the sweep rests at Manual), no feedback, Low Cut at its minimum
fn statisch(modus: f32, tiefe: f32, manual: f32) -> Vec<(usize, f32)> {
    vec![(OSCILLATOR, 0.0), (MANUAL, manual), (FEEDBACK, 0.0), (DEPTH, tiefe), (MODE, modus)]
}

#[test]
fn die_kerben_folgen_der_verzoegerung_des_manual_reglers() {
    // Shallow, Depth +100 %: dry plus one delayed copy, notches at the odd multiples of 1 / (2 d)
    for manual in [0.3f32, 0.5, 0.7] {
        let d = verzoegerung(manual as f64);
        let (l, r) = gang(&statisch(FLACH, TIEFE_PLUS, manual));
        for (seite, db) in [("left", &l), ("right", &r)] {
            // above 1 kHz: the 20 Hz high-pass of Low Cut at its minimum turns the phase of the first notches by a few degrees
            let ist = kerben(db, -20.0, 1_000.0, 8_000.0);
            let soll: Vec<f64> = (0..).map(|k| (2 * k + 1) as f64 / (2.0 * d)).skip_while(|f| *f < 1_000.0).take_while(|f| *f < 8_000.0).collect();
            println!("MESS Manual {manual} (delay {:.3} ms), notches {seite}: {} found, first {:.1} Hz, expected {} first {:.1} Hz",
                     d * 1e3, ist.len(), ist.first().copied().unwrap_or(0.0), soll.len(), soll[0]);
            assert_eq!(ist.len(), soll.len(), "Manual {manual} {seite}: notch count");
            for (a, b) in ist.iter().zip(&soll) { assert!((a / b - 1.0).abs() < 0.015, "Manual {manual} {seite}: notch at {a} Hz, expected {b}"); }
        }
    }
}

#[test]
fn depth_ist_ein_vorzeichenbehafteter_trocken_pegel() {
    let (v, b) = ((100.0 / bin_hz(1)) as usize, (10_000.0 / bin_hz(1)) as usize);
    let umfang = |db: &[f64]| db[v..b].iter().fold((f64::MAX, f64::MIN), |m, x| (m.0.min(*x), m.1.max(*x)));
    // Depth 0: the delayed signal alone, a pure delay, flat within 0.5 dB (the fractional delay interpolation of the line droops towards 10 kHz)
    let (l0, _) = gang(&statisch(FLACH, TIEFE_NULL, 0.5));
    let (min0, max0) = umfang(&l0);
    let wo = (v..b).min_by(|a, c| l0[*a].total_cmp(&l0[*c])).unwrap();
    println!("MESS depth 0: lowest point {:.3} dB at {:.0} Hz", l0[wo], bin_hz(wo));
    // Depth +100 %: dry plus delayed, scaled by one half: peaks at 0 dB, deep notches
    let (lp, _) = gang(&statisch(FLACH, TIEFE_PLUS, 0.5));
    let (minp, maxp) = umfang(&lp);
    // Depth -100 %: dry inverted plus delayed
    let (lm, _) = gang(&statisch(FLACH, TIEFE_MINUS, 0.5));
    let (minm, maxm) = umfang(&lm);
    println!("MESS depth 0: {min0:.3} .. {max0:.3} dB; +100 %: {minp:.1} .. {maxp:.3} dB; -100 %: {minm:.1} .. {maxm:.3} dB");
    assert!(min0 > -0.5 && max0 < 0.5, "Depth 0 is not flat: {min0} .. {max0}");
    assert!(maxp.abs() < 0.3 && maxm.abs() < 0.3, "the peaks of the comb are not at 0 dB: {maxp}, {maxm}");
    assert!(minp < -30.0 && minm < -30.0, "notches only {minp} and {minm} dB deep");
    // the inverted dry moves the notches from the odd multiples of 1 / (2 d) to the multiples of 1 / d
    let d = verzoegerung(0.5);
    let kp = kerben(&lp, -20.0, 1_000.0, 8_000.0);
    let km = kerben(&lm, -20.0, 1_000.0, 8_000.0);
    println!("MESS notches at +100 %: first {:.1} Hz, at -100 %: first {:.1} Hz, 1 / d = {:.1} Hz", kp[0], km[0], 1.0 / d);
    for f in &kp { let k = f * d - 0.5; assert!((k - k.round()).abs() < 0.015 * f * d, "+100 %: notch {f} Hz is not at an odd multiple of 1 / (2 d)"); }
    for f in &km { let k = f * d; assert!((k - k.round()).abs() < 0.015 * f * d, "-100 %: notch {f} Hz is not at a multiple of 1 / d"); }
}

#[test]
fn deep_ist_shallow_verdoppelt_und_um_180_grad_gedreht() {
    // the delayed signal alone (Depth 0): the impulse arrives after d in Shallow with the same sign, after 2 d in Deep with the opposite sign
    let d = verzoegerung(0.5) * SR as f64;
    let spur = |modus: f32| {
        let y = impuls(&statisch(modus, TIEFE_NULL, 0.5), 2_000);
        let l: Vec<f32> = y.iter().map(|v| v.0).collect();
        let r: Vec<f32> = y.iter().map(|v| v.1).collect();
        (l, r)
    };
    let spitze_bei = |y: &[f32]| { let i = (0..y.len()).max_by(|a, b| y[*a].abs().total_cmp(&y[*b].abs())).unwrap(); (i, y[i]) };
    let ((fl, vfl), (tl, vtl)) = (spitze_bei(&spur(FLACH).0), spitze_bei(&spur(TIEF).0));
    println!("MESS delay {d:.1} samples; Shallow: impulse at {fl} ({vfl:.3}), Deep: impulse at {tl} ({vtl:.3}), ratio {:.3}", tl as f64 / fl as f64);
    assert!((fl as f64 - d).abs() <= 1.0 && (tl as f64 - 2.0 * d).abs() <= 1.0, "delays {fl} and {tl} against {d} and {}", 2.0 * d);
    assert!((tl as f64 / fl as f64 - 2.0).abs() < 0.03, "Deep is not twice Shallow");
    assert!(vfl > 0.3 && vtl < -0.3, "Shallow keeps the polarity ({vfl}), Deep turns it ({vtl})");
    // Wide: Deep on the left, Shallow on the right
    let (wl, wr) = spur(WEIT);
    let ((il, vl), (ir, vr)) = (spitze_bei(&wl), spitze_bei(&wr));
    println!("MESS Wide: left impulse at {il} ({vl:.3}), right at {ir} ({vr:.3})");
    assert_eq!((il, ir), (tl, fl), "Wide: left Deep, right Shallow");
    assert!(vl < -0.3 && vr > 0.3);
}

#[test]
fn feedback_und_seine_umkehr_verschieben_die_resonanz() {
    // Feedback with Depth 0 (the wet signal alone): peaks at the multiples of 1 / d, with the inversion at the odd multiples of 1 / (2 d)
    let d = verzoegerung(0.5);
    let ohne = {
        let (l, _) = gang(&[(OSCILLATOR, 0.0), (MANUAL, 0.5), (FEEDBACK, 0.8), (DEPTH, TIEFE_NULL), (MODE, FLACH), (FEEDBACK_INV, 0.0)]);
        l
    };
    let mit = {
        let (l, _) = gang(&[(OSCILLATOR, 0.0), (MANUAL, 0.5), (FEEDBACK, 0.8), (DEPTH, TIEFE_NULL), (MODE, FLACH), (FEEDBACK_INV, 1.0)]);
        l
    };
    let gipfel = |db: &[f64]| -> Vec<f64> {
        let inv: Vec<f64> = db.iter().map(|x| -x).collect();
        kerben(&inv, 0.0, 1_000.0, 6_000.0)
    };
    let (gp, gi) = (gipfel(&ohne), gipfel(&mit));
    println!("MESS feedback peaks: without inversion first {:.1} Hz, with inversion first {:.1} Hz, 1 / d = {:.1} Hz", gp[0], gi[0], 1.0 / d);
    for f in &gp { let k = f * d; assert!((k - k.round()).abs() < 0.03 * k, "peak {f} Hz is not at a multiple of 1 / d"); }
    for f in &gi { let k = f * d - 0.5; assert!((k - k.round()).abs() < 0.03 * f * d, "inverted: peak {f} Hz is not at an odd multiple of 1 / (2 d)"); }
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
        let mut k = vec![(DEPTH, 1.0f32), (FEEDBACK, 0.0)];
        k.extend_from_slice(extra);
        k
    };
    // Sync on, Division 1/4 (index 1 of 8, position 1/7) at 120 BPM (2 beats a second): 2 Hz, a period of 24000 samples
    let (gleich, kurz, lang, halb) = periodenfehler(&basis(&[(SYNC, 1.0), (DIVISION, 1.0 / 7.0)]), 24_000, true);
    println!("MESS sweep 1/4 at 120 BPM, repeat error at the period {gleich:.2e}, 1 % short {kurz:.3}, 1 % long {lang:.3}, half {halb:.3}");
    assert!(gleich < 1e-3 && kurz > 0.05 && lang > 0.05, "the synced sweep is not 2.00 Hz +-1 %");
    // Free at the middle of Rate: 0.5 Hz, a period of 96000 samples
    let (gleich, kurz, lang, halb) = periodenfehler(&basis(&[(SYNC, 0.0)]), 96_000, false);
    println!("MESS sweep free, Rate middle, repeat error at the period {gleich:.2e}, 1 % short {kurz:.3}, 1 % long {lang:.3}, half {halb:.3}");
    assert!(gleich < 1e-3 && kurz > 0.05 && lang > 0.05, "the free sweep is not 0.5 Hz +-1 %");
}

#[test]
fn die_huellkurve_verkuerzt_die_verzoegerung_bei_lauten_stellen() {
    // Envelope source alone, Manual 0 (longest delay, 8 ms: notches at 62.5 Hz * (2k + 1)): a tone on the notch at 437.5 Hz is cancelled while
    // the input is quiet and passes once the level (at the Threshold -18 dB) has pulled the delay down to well under a millisecond
    let f = 437.5;
    let gain = |amp: f64| {
        let x = sinus(f, 96_000, amp);
        let mut p = lade(&[(DEPTH, 1.0), (OSCILLATOR, 0.0), (ENVELOPE, 1.0), (MANUAL, 0.0), (FEEDBACK, 0.0), (MODE, FLACH)]);
        let y: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
        let a = |s: &[f32]| s.iter().fold(0.0f32, |m, v| m.max(v.abs())) as f64;
        20.0 * (a(&y[72_000..]) / a(&x[72_000..])).log10()
    };
    let (laut, leise) = (gain(0.5), gain(0.0002));
    println!("MESS envelope source, tone at {f} Hz: loud {laut:.1} dB, quiet {leise:.1} dB");
    assert!(laut > -4.0, "loud: {laut} dB");
    assert!(leise < -12.0, "quiet: {leise} dB");
}

#[test]
fn bounce_wirkt_nur_an_den_umkehrpunkten_des_sweeps() {
    // Depth 0 (a pure delay) and a 1 kHz sine; the free triangle sweep at 0.5 Hz turns at 1 s, 2 s, 3 s. Bounce 0 against 100 %: the difference
    // of the two renders in a window after a turning point against a window in the middle of a slope
    let x = sinus(1_000.0, 4 * 48_000, 0.4);
    let gerendert = |bounce: f32| lauf(&mut lade(&[(DEPTH, TIEFE_NULL), (FEEDBACK, 0.0), (BOUNCE, bounce), (MODE, FLACH)]), &x);
    let (a, b) = (gerendert(0.0), gerendert(1.0));
    let fenster = |von_s: f64, bis_s: f64| {
        let (v, w) = ((von_s * SR as f64) as usize, (bis_s * SR as f64) as usize);
        (v..w).map(|i| ((a[i].0 - b[i].0) as f64).powi(2)).sum::<f64>().sqrt() / ((w - v) as f64).sqrt()
    };
    let (umkehr, mitte) = (fenster(3.0, 3.1), fenster(2.45, 2.55));
    println!("MESS bounce: rms of the difference {umkehr:.4} after the turning point at 3 s, {mitte:.5} in the middle of a slope");
    assert!(umkehr > 0.02, "no overshoot at the turning point: {umkehr}");
    assert!(umkehr > 20.0 * mitte, "the overshoot is not confined to the turning point: {umkehr} against {mitte}");
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    for (name, k) in [("defaults", vec![]), ("Wide, Envelope, Feedback 95 %, Bounce 100 %", vec![(MODE, 1.0f32), (ENVELOPE, 1.0), (FEEDBACK, 1.0), (BOUNCE, 1.0)])] {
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
        println!("MESS cost fx-flanger-klassik {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints: the start table set before the first sample (the old "start position" pin), the bare 0.5 state, and all knobs 0.2
/// and 0.8 (`render_hilfe::spiele`). The numbers were written by the first green run of the finished device (run with a wrong pin, copy
/// the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    let mut p = lade(&[]);
    let start = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    println!("PIN fx-flanger-klassik start table {start:#018x}");
    assert_eq!(start, 0xf2029bdc4c63d4b1, "render fingerprint at the start table differs from the pin");
    render_hilfe::pin_pruefen("fx-flanger-klassik", GRAPH, &[(None, 0x9f6a50ec49210b79), (Some(0.2), 0xcd9c1c2776585ff5), (Some(0.8), 0xa51c678a5a7582ef)]);
}
