//! Cypher Smooth Shifter device (demos/fx-pitch-glatt.json), built by `build_pitch_glatt.py` around two `tonhoehe` blocks (splice search off and on).
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts,
//! no allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its maximum stays finite
//! and inside +-4 on pink noise and on a 60 Hz sine, the render fingerprints at three settings, and measured properties: the Pitch knob sets
//! the interval and the smooth algorithm lands closer than the simple one on a tone that does not fit the window, the Delay knob is a
//! 64 step grid of 6.25 ms (sample exact, 200 + 100 ms = 300 ms), the Micro mode spans ratio 0.93 .. 1.07, a Feedback of 1 sustains and a
//! lower one decays by its own factor, and Repeat holds the last 400 ms as a loop.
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
const GRAPH: &str = include_str!("../demos/fx-pitch-glatt.json");
const NAMEN: [&str; 15] = ["Pitch", "Mode", "Algorithm", "Delay", "Tap Delay", "Out Delay", "Feedback", "Tap Feedback", "FB Low", "FB High",
                           "Tap Level", "Mix", "Level", "Input", "Repeat"];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// Pink noise (Paul Kellet's filter on white noise), scaled to a peak of -6 dBFS
fn rosa(n: usize) -> Vec<f32> {
    let w = rauschen(n, 1.0);
    let (mut b0, mut b1, mut b2) = (0.0f32, 0.0f32, 0.0f32);
    let y: Vec<f32> = w.iter().map(|&x| {
        b0 = 0.99765 * b0 + x * 0.099046;
        b1 = 0.963 * b1 + x * 0.296516;
        b2 = 0.57 * b2 + x * 1.052691;
        b0 + b1 + b2 + x * 0.1848
    }).collect();
    let m = y.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    y.iter().map(|v| v * 0.5 / m).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

/// Knob position of a value on the regler `min..max` with the centre `mitte` at 0.5 (linear halves)
fn knopf(min: f32, mitte: f32, max: f32, v: f32) -> f32 {
    if v <= mitte { 0.5 * (v - min) / (mitte - min) } else { 0.5 + 0.5 * (v - mitte) / (max - mitte) }
}
fn pitch_knopf(st: f32) -> f32 { knopf(-24.0, -6.0, 12.0, st) }
fn delay_knopf(ms: f32) -> f32 { knopf(0.0, 37.5, 393.75, ms) }
fn feedback_knopf(fb: f32) -> f32 { knopf(0.0, 0.35, 1.0, fb) }
/// Selector position of index `i` of `n` options (stored as i / (n - 1))
fn wahl_knopf(i: usize, n: usize) -> f32 { i as f32 / (n - 1) as f32 }
const MODUS_PITCH: f32 = 0.0;
const MODUS_MICRO: f32 = 1.0 / 6.0;
const MODUS_DELAY: f32 = 3.0 / 6.0;

/// A clean wet setting: Pitch 0 st, Mode Pitch, Algorithm Smooth, no feedback, Tap Level at its minimum, no delays, Mix 1, Level 0 dB, Input 0 dB, Repeat off.
/// `extra` overrides single knobs.
fn rein(extra: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut v = vec![(1usize, pitch_knopf(0.0)), (2, MODUS_PITCH), (3, 1.0), (4, 0.0), (5, 0.0), (6, 0.0), (7, 0.0), (8, 0.0), (9, 0.5), (10, 0.5),
                     (11, 0.0), (12, 1.0), (13, 1.0), (14, 0.5), (15, 0.0)];
    for &(n, w) in extra { v.retain(|(m, _)| *m != n); v.push((n, w)); }
    v
}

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

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "a creative delay is not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut namen: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    namen.sort();
    let n: Vec<&str> = namen.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-pitch-glatt defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1, the others at the 0.5 fill except Pitch at +3 st (so the Algorithm knob has a shifted signal to choose
    // between) and Repeat, which needs a probe that runs on after the capture (the 6 s probe does)
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=NAMEN.len() {
        let grund = if nr == 1 { vec![] } else { vec![(1usize, pitch_knopf(3.0))] };
        let mit = |w: f32| { let mut k = grund.clone(); k.push((nr, w)); probe(&k) };
        let (a, b) = (mit(0.0), mit(1.0));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-pitch-glatt knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(1usize, 0.8f32), (2, 0.5), (4, 0.3), (7, 0.9), (8, 0.6), (12, 0.9)];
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
fn extreme_stellungen_bleiben_beschraenkt() {
    // five seconds of pink noise and of a 60 Hz sine at -6 dBFS: all knobs at 0, all at 1, and each knob alone at 0 and at 1
    let signale = [("pink noise", rosa(240_000)), ("60 Hz sine", sinus(60.0, 240_000, 0.5))];
    let mut einstellungen: Vec<(String, Vec<(usize, f32)>)> = vec![
        ("all knobs at minimum".into(), (1..=15).map(|n| (n, 0.0)).collect()),
        ("all knobs at maximum".into(), (1..=15).map(|n| (n, 1.0)).collect()),
    ];
    for nr in 1..=15 { for w in [0.0f32, 1.0] { einstellungen.push((format!("knob {nr} at {w}"), vec![(nr, w)])); } }
    // every mode with the feedbacks and the shelves at their maximum (the worst case of each branch)
    for m in 0..7 {
        einstellungen.push((format!("mode {m}, feedbacks, shelves, levels and input at maximum"),
                            vec![(2, wahl_knopf(m, 7)), (7, 1.0), (8, 1.0), (9, 1.0), (10, 1.0), (11, 1.0), (13, 1.0), (14, 1.0), (12, 1.0)]));
    }
    let mut groesste = 0.0f32;
    for (sname, x) in &signale {
        for (ename, e) in &einstellungen {
            let mut p = lade(e);
            let y = lauf(&mut p, x);
            let s = spitze(&y);
            groesste = groesste.max(s);
            assert!(s <= 4.0, "{sname}, {ename}: peak {s}");
        }
    }
    println!("MESS fx-pitch-glatt extremes: largest peak {groesste:.3} over {} settings and 2 signals", einstellungen.len());
}

#[test]
fn der_pitch_regler_setzt_das_intervall_und_glatt_schlaegt_einfach() {
    // Mode Pitch, Feedback 0, Mix 1: 440 Hz with +7 st (a fifth) comes out at 659.26 Hz; +12 st at 880 Hz, -12 st at 220 Hz, -24 st at 110 Hz
    let x = sinus(440.0, 96_000, 0.4);
    for (st, soll) in [(7.0f32, 440.0 * (7.0f64 / 12.0).exp2()), (12.0, 880.0), (-12.0, 220.0), (-24.0, 110.0)] {
        let mut p = lade(&rein(&[(1, pitch_knopf(st))]));
        let y = lauf(&mut p, &x);
        let (l, r): (Vec<f32>, Vec<f32>) = y.iter().copied().unzip();
        assert_eq!(l, r, "the shifted voice is mono");
        let ist = frequenz(&l, 40_000, soll, 10.0);
        println!("MESS fx-pitch-glatt pitch {st:+} st: 440 Hz -> {ist:.2} Hz, expected {soll:.2}, error {:+.3} cent", cent(ist, soll));
        assert!(cent(ist, soll).abs() <= 10.0, "{st} st: {} cent off", cent(ist, soll));
    }
    // a 500 Hz sine does not fill a whole number of cycles per half window (25 ms): the simple algorithm (two heads, blind splice) lands
    // off the interval, the smooth one (splice at the best correlation) lands closer
    let x = sinus(500.0, 96_000, 0.4);
    let soll = 500.0 * (7.0f64 / 12.0).exp2();
    let fehler = |alg: f32| {
        let mut p = lade(&rein(&[(1, pitch_knopf(7.0)), (3, alg)]));
        let l: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
        cent(frequenz(&l, 40_000, soll, 25.0), soll)
    };
    let (einfach, glatt) = (fehler(0.0), fehler(1.0));
    println!("MESS fx-pitch-glatt 500 Hz up a fifth: simple {einfach:+.2} cent, smooth {glatt:+.2} cent (expected {soll:.2} Hz)");
    assert!(glatt.abs() < einfach.abs(), "smooth {glatt} cent is not closer than simple {einfach} cent");
    assert!(glatt.abs() <= 10.0, "smooth is {glatt} cent off");
}

#[test]
fn der_delay_regler_ist_ein_raster_von_6_25_ms() {
    // Mode Delay, Pitch 0 (the shifter passes the input delayed only), Feedback 0, Mix 1: an impulse comes out at the same place plus
    // 300 samples (6.25 ms at 48 kHz) per step, at every one of the 64 steps, within one sample; 200 ms + 100 ms = 300 ms is step 48
    let ort = |schritt: usize| {
        let mut x = vec![0.0f32; 48_000 + 24_000];
        x[24_000] = 0.5;
        let mut p = lade(&rein(&[(2, MODUS_DELAY), (4, delay_knopf(6.25 * schritt as f32))]));
        let y = lauf(&mut p, &x);
        (0..y.len()).max_by(|a, b| y[*a].0.abs().total_cmp(&y[*b].0.abs())).unwrap() as isize
    };
    let null = ort(0);
    let mut groesster = 0isize;
    for s in 1..64usize {
        let fehler = ort(s) - null - 300 * s as isize;
        groesster = groesster.max(fehler.abs());
        assert!(fehler.abs() <= 1, "step {s}: {fehler} samples off");
    }
    let dreihundert = ort(48) - null;
    println!("MESS fx-pitch-glatt delay steps 1..63 (6.25 ms .. 393.75 ms): largest error {groesster} samples, step 0 at sample {}; 200 + 100 ms = {dreihundert} samples (14400 expected)",
             null - 24_000);
    assert!((dreihundert - 14_400).abs() <= 1);
}

#[test]
fn micro_deckt_das_verhaeltnis_0_93_bis_1_07() {
    // Mode Micro: the Pitch knob counts a tenth of a semitone per shown semitone, so +12 shown gives ratio 1.0718 and -12 shown 0.9330:
    // the SHARP end 1:1.07 and the FLAT end 1:0.93 of the document, within 0.005
    let x = sinus(1000.0, 96_000, 0.4);
    for (st, soll) in [(12.0f32, 1.07f64), (-12.0, 0.93), (0.0, 1.0)] {
        let mut p = lade(&rein(&[(1, pitch_knopf(st)), (2, MODUS_MICRO)]));
        let l: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
        let f = frequenz(&l, 40_000, 1000.0 * soll, 30.0);
        let verhaeltnis = f / 1000.0;
        println!("MESS fx-pitch-glatt micro at {st:+} shown st: ratio {verhaeltnis:.4}, document {soll:.2}");
        assert!((verhaeltnis - soll).abs() <= 0.005, "ratio {verhaeltnis} against {soll}");
    }
}

/// Energy of the repeats of a burst in windows of 3000 samples around `erste + k * t`
fn wiederholungen(y: &[f32], erste: usize, t: usize, anzahl: usize) -> Vec<f64> {
    (0..anzahl).map(|k| y[erste + k * t - 1_500..erste + k * t + 1_500].iter().map(|v| (*v as f64).powi(2)).sum::<f64>()).collect()
}

#[test]
fn die_rueckkopplung_haelt_bei_eins_und_faellt_um_ihren_faktor() {
    // Mode Delay, Pitch 0 (unity path), Delay 100 ms, Mix 1, a 300 Hz burst of 30 ms at 0.05 (small, so the saturator is linear for it): one
    // loop is the window delay of the shifter (25 ms) plus 100 ms = 6000 samples. At Feedback 1 the energy of the tenth pass is that of the
    // first; at 0.5 each pass has a quarter of the energy of the one before (amplitude 0.5).
    let t = 6_000usize;
    let lauf_fb = |fb: f32| {
        let mut x = vec![0.0f32; 12 * t + 3_000];
        for i in 0..1_440 {
            let h = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / 1_440.0).cos();
            x[2_000 + i] = (0.05 * h * (std::f64::consts::TAU * 300.0 * i as f64 / SR as f64).sin()) as f32;
        }
        let mut p = lade(&rein(&[(2, MODUS_DELAY), (4, delay_knopf(100.0)), (7, feedback_knopf(fb))]));
        let l: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
        // the burst comes out after one pass (25 ms window delay + 100 ms), its repeats one loop later each; the burst is 1440 samples long
        wiederholungen(&l, 2_000 + 720 + t, t, 10)
    };
    let eins = lauf_fb(1.0);
    let halb = lauf_fb(0.5);
    println!("MESS fx-pitch-glatt feedback 1.0: energy of passes 1..10 {:?}; tenth/first {:.3}", eins.iter().map(|v| (v * 1e6).round() / 1e6).collect::<Vec<_>>(), eins[9] / eins[0]);
    println!("MESS fx-pitch-glatt feedback 0.5: energy ratios of passes 2..4 {:.3} {:.3} {:.3}", halb[1] / halb[0], halb[2] / halb[1], halb[3] / halb[2]);
    assert!(eins[9] / eins[0] > 0.9, "feedback 1 decays: {}", eins[9] / eins[0]);
    assert!(eins[9] / eins[0] < 1.1, "feedback 1 grows: {}", eins[9] / eins[0]);
    for k in 1..4 { assert!((halb[k] / halb[k - 1] - 0.25).abs() < 0.03, "ratio {k}: {}", halb[k] / halb[k - 1]); }
}

#[test]
fn repeat_haelt_die_letzten_400_ms_als_schleife() {
    // Mode Pitch, Pitch 0, Mix 1: noise for one second, then Repeat goes on and the input stops. The output keeps playing and repeats with the
    // period of 400 ms (19200 samples): the correlation of a stretch with itself one period later is above 0.99, its level stays within
    // 1 dB of the last 400 ms of the noise.
    let mut x = rauschen(48_000, 0.4);
    x.extend(std::iter::repeat(0.0f32).take(3 * 48_000));
    let mut p = lade(&rein(&[]));
    let mut y = Vec::new();
    for (i, &v) in x.iter().enumerate() {
        if i == 48_000 { p.setze_regler(15, 1.0); }
        p.setze_eingang(v, v);
        y.push(p.sample_stereo().0);
    }
    assert!(y.iter().all(|v| v.is_finite()));
    let (a, b) = (&y[96_000..115_200], &y[96_000 + 19_200..115_200 + 19_200]);
    let (mut ab, mut aa, mut bb) = (0.0f64, 0.0f64, 0.0f64);
    for (u, v) in a.iter().zip(b) { ab += (*u as f64) * (*v as f64); aa += (*u as f64).powi(2); bb += (*v as f64).powi(2); }
    let korr = ab / (aa * bb).sqrt();
    let pegel = |s: &[f32]| 20.0 * ((s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len() as f64).sqrt()).log10();
    let (p_loop, p_ein) = (pegel(&y[96_000..115_200]), pegel(&x[48_000 - 19_200..48_000]));
    println!("MESS fx-pitch-glatt repeat: correlation one 400 ms period later {korr:.5}, loop level {p_loop:.2} dB against {p_ein:.2} dB of the captured noise");
    assert!(korr > 0.99, "correlation {korr}");
    assert!((p_loop - p_ein).abs() < 1.0, "level {p_loop} against {p_ein}");
    // the control: Repeat stays off, the output dies out after the input
    let mut q = lade(&rein(&[]));
    let z: Vec<f32> = x.iter().map(|&v| { q.setze_eingang(v, v); q.sample_stereo().0 }).collect();
    assert!(pegel(&z[96_000..115_200]) < -90.0, "silent without Repeat");
}

#[test]
fn kosten_bei_48_khz() {
    // the defaults (Algorithm smooth: the splice search runs), the simple algorithm, and Reverse mode (the reverse block runs too)
    let x = rauschen(96_000, 0.4);
    for (name, k) in [("defaults", vec![]), ("algorithm simple", vec![(3usize, 0.0f32)]), ("mode reverse", vec![(2, 1.0)])] {
        let mut p = lade(&k);
        let a = std::time::Instant::now();
        let mut s = 0.0f32;
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
        println!("MESS cost fx-pitch-glatt {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-pitch-glatt", GRAPH, &render_hilfe::panel_start("fx-pitch-glatt"), 0x879f1f64c5a31339);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-pitch-glatt", GRAPH, &[(None, 0x1550e8244617fec9), (Some(0.2), 0x74fd52ef301c300d), (Some(0.8), 0x1c8cb549b9428085)]);
}
