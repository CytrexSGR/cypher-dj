//! Cypher Raw Shifter Dual device (demos/fx-pitch-roh-dual.json), built by `build_pitch_roh_dual.py`: two raw shifters in delay loops side by
//! side, a feedback matrix between them, a link between their controls, a mid/side width and a global mix.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, no
//! allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its maximum stays finite and inside
//! +-4 on pink noise and on a 60 Hz sine, the render fingerprints at three settings, and measured properties: each unit sets its own interval
//! (and Link and Reverse move the second unit by the first), the cross feedback modes route the repeats as named, the width goes from mono
//! to two decorrelated sides, both delays are 16 step grids of 7.5 ms, and the loop with the cross feedback open stays bounded.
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
const GRAPH: &str = include_str!("../demos/fx-pitch-roh-dual.json");
const NAMEN: [&str; 14] = ["Input A", "Pitch A", "Feedback A", "Delay A", "Sweep A", "Input B", "Pitch B", "Feedback B", "Delay B", "Sweep B",
                           "Width", "Mix", "Cross", "Link"];
// knob numbers
const IN_A: usize = 1; const PITCH_A: usize = 2; const FB_A: usize = 3; const DELAY_A: usize = 4; const SWEEP_A: usize = 5;
const IN_B: usize = 6; const PITCH_B: usize = 7; const FB_B: usize = 8; const DELAY_B: usize = 9; const SWEEP_B: usize = 10;
const WIDTH: usize = 11; const MIX: usize = 12; const CROSS: usize = 13; const LINK: usize = 14;
// selector positions (position i of 3 is stored as i / 2): Cross is Mono / Stereo / Both, Link is Reverse / Off / Link
const AUS: f32 = 0.0; const MITTE: f32 = 0.5; const ENDE: f32 = 1.0;
const LINK_REVERSE: f32 = 0.0; const LINK_AUS: f32 = 0.5; const LINK_LINK: f32 = 1.0;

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
fn seiten(y: &[(f32, f32)]) -> (Vec<f32>, Vec<f32>) { y.iter().copied().unzip() }

/// Knob position of a value on the regler `min..max` with the centre `mitte` at 0.5 (linear halves)
fn knopf(min: f32, mitte: f32, max: f32, v: f32) -> f32 {
    if v <= mitte { 0.5 * (v - min) / (mitte - min) } else { 0.5 + 0.5 * (v - mitte) / (max - mitte) }
}
fn pitch_knopf(st: f32) -> f32 { knopf(-12.0, 0.0, 12.0, st) }
fn delay_knopf(ms: f32) -> f32 { knopf(0.0, 60.0, 112.5, ms) }
fn feedback_knopf(fb: f32) -> f32 { knopf(0.0, 0.35, 0.99, fb) }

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

/// Correlation coefficient of the two sides
fn korrelation(l: &[f32], r: &[f32]) -> f64 {
    let n = l.len() as f64;
    let (ml, mr) = (l.iter().map(|v| *v as f64).sum::<f64>() / n, r.iter().map(|v| *v as f64).sum::<f64>() / n);
    let (mut sl, mut sr, mut sx) = (0.0, 0.0, 0.0);
    for (a, b) in l.iter().zip(r) { let (a, b) = (*a as f64 - ml, *b as f64 - mr); sl += a * a; sr += b * b; sx += a * b; }
    sx / (sl * sr).sqrt()
}

/// A setting that keeps the two units apart (A up, B down, so no knob test sees two identical units), the Link off
fn basis() -> Vec<(usize, f32)> { vec![(PITCH_A, pitch_knopf(5.0)), (PITCH_B, pitch_knopf(-3.0)), (DELAY_A, delay_knopf(30.0)), (DELAY_B, delay_knopf(45.0)), (LINK, LINK_AUS)] }

/// `basis` with the given knobs set over it
fn mit(extra: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut b = basis();
    for &(n, v) in extra { b.retain(|(m, _)| *m != n); b.push((n, v)); }
    b
}

/// The clean measuring setting: no feedback, no sweep, full wet, full width, cross Mono, Link off, delays 0, input 0 dB
fn rein(extra: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut b = vec![(IN_A, 0.5), (IN_B, 0.5), (FB_A, 0.0), (FB_B, 0.0), (DELAY_A, 0.0), (DELAY_B, 0.0), (SWEEP_A, 0.0), (SWEEP_B, 0.0),
                     (WIDTH, 1.0), (MIX, 1.0), (CROSS, AUS), (LINK, LINK_AUS), (PITCH_A, 0.5), (PITCH_B, 0.5)];
    for &(n, v) in extra { b.retain(|(m, _)| *m != n); b.push((n, v)); }
    b
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "a creative delay is not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    // `regler_namen` comes sorted by the text of the key ("1", "10", "11", ...): sort by knob number
    let mut namen: Vec<&(usize, String)> = p.regler_namen.iter().collect();
    namen.sort_by_key(|(nr, _)| *nr);
    let n: Vec<&str> = namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-pitch-roh-dual defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1 over the base setting (the two units apart, Link off); Link itself is judged over a base with A
    // moved away from B, where Link and Reverse change what B does
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&mit(&[(nr, 0.0)])), probe(&mit(&[(nr, 1.0)])));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-pitch-roh-dual knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.01, "knob {nr} ({}) is dead or nearly", NAMEN[nr - 1]);
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(PITCH_A, 0.8f32), (PITCH_B, 0.3), (SWEEP_A, 0.6), (SWEEP_B, 0.7), (DELAY_A, 0.3), (FB_A, 0.9), (FB_B, 0.8), (CROSS, ENDE), (LINK, MITTE)];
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
    let n = NAMEN.len();
    let mut einstellungen: Vec<(String, Vec<(usize, f32)>)> = vec![
        ("all knobs at minimum".into(), (1..=n).map(|k| (k, 0.0)).collect()),
        ("all knobs at maximum".into(), (1..=n).map(|k| (k, 1.0)).collect()),
    ];
    for nr in 1..=n { for w in [0.0f32, 1.0] { einstellungen.push((format!("knob {nr} at {w}"), vec![(nr, w)])); } }
    // the cross feedback open (Both) with the largest feedback and input gain, over each Link position
    for l in [LINK_REVERSE, LINK_AUS, LINK_LINK] {
        einstellungen.push((format!("Both, feedback and input at maximum, Link {l}"),
                            vec![(IN_A, 1.0), (IN_B, 1.0), (FB_A, 1.0), (FB_B, 1.0), (CROSS, ENDE), (LINK, l), (PITCH_A, 0.9), (PITCH_B, 0.9), (MIX, 1.0)]));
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
    println!("MESS fx-pitch-roh-dual extremes: largest peak {groesste:.3} over {} settings and 2 signals", einstellungen.len());
}

#[test]
fn jede_einheit_setzt_ihr_eigenes_intervall() {
    // Cross Mono, Link off, Feedback 0, Mix 1, Width 1 (the left side is unit A, the right side unit B): A at +7 st (a fifth up) moves
    // 440 Hz to 659.26 Hz while B at -5 st (a fourth down) moves it to 329.63 Hz, each within 10 cents
    let x = sinus(440.0, 96_000, 0.4);
    let mut p = lade(&rein(&[(PITCH_A, pitch_knopf(7.0)), (PITCH_B, pitch_knopf(-5.0))]));
    let (l, r) = seiten(&lauf(&mut p, &x));
    for (seite, y, st) in [("A (left)", &l, 7.0f64), ("B (right)", &r, -5.0)] {
        let soll = 440.0 * (st / 12.0).exp2();
        let ist = frequenz(y, 40_000, soll, 10.0);
        println!("MESS fx-pitch-roh-dual unit {seite}: 440 Hz at {st:+} st -> {ist:.2} Hz, expected {soll:.2}, error {:+.3} cent", cent(ist, soll));
        assert!(cent(ist, soll).abs() <= 10.0, "unit {seite}: {} cent off", cent(ist, soll));
    }
    // the doubler of the document: +8 cent on A and -8 cent on B, 440 Hz comes out 16 cent apart
    let mut p = lade(&rein(&[(PITCH_A, pitch_knopf(0.08)), (PITCH_B, pitch_knopf(-0.08))]));
    let (l, r) = seiten(&lauf(&mut p, &x));
    let (fa, fb) = (frequenz(&l, 40_000, 440.0, 4.0), frequenz(&r, 40_000, 440.0, 4.0));
    println!("MESS fx-pitch-roh-dual doubler: A {fa:.3} Hz, B {fb:.3} Hz, spread {:.2} cent (set 16)", cent(fa, fb));
    assert!((cent(fa, fb) - 16.0).abs() <= 3.0, "spread {} cent", cent(fa, fb));
    // Link: B follows A by the interval (B's own Pitch is the offset); Reverse: B moves the opposite way
    for (name, stellung, st_b) in [("Link", LINK_LINK, 7.0f64), ("Reverse", LINK_REVERSE, -7.0)] {
        let mut p = lade(&rein(&[(PITCH_A, pitch_knopf(7.0)), (LINK, stellung)]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        let soll_b = 440.0 * (st_b / 12.0).exp2();
        let (ia, ib) = (frequenz(&l, 40_000, 659.26, 10.0), frequenz(&r, 40_000, soll_b, 10.0));
        println!("MESS fx-pitch-roh-dual {name}: A +7 st -> {ia:.2} Hz, B (own Pitch 0) -> {ib:.2} Hz, expected {soll_b:.2}, error {:+.3} cent", cent(ib, soll_b));
        assert!(cent(ia, 659.26).abs() <= 10.0 && cent(ib, soll_b).abs() <= 10.0, "{name}: A {ia}, B {ib}");
    }
}

#[test]
fn die_kreuzrueckkopplung_fuehrt_die_wiederholungen_wie_benannt() {
    // 1280 Hz in. A: -12 st and Feedback 0.8, B: 0 st (passes the input) and Feedback 0. A's first pass is 640 Hz, its repeat would be 320 Hz.
    //   Mono:   A feeds itself only: A carries 640 and 320 Hz, B carries only the input line.
    //   Stereo: A feeds B only: B gets the 640 Hz line of A, A never repeats (no 320 Hz).
    //   Both:   A feeds itself and B: A carries 640 and 320 Hz, B carries 640 Hz (and 320 Hz from A's repeat).
    let x = sinus(1280.0, 4 * 48_000, 0.4);
    let pegel = |modus: f32| {
        let mut p = lade(&rein(&[(PITCH_A, pitch_knopf(-12.0)), (FB_A, feedback_knopf(0.8)), (DELAY_A, delay_knopf(30.0)), (DELAY_B, delay_knopf(30.0)), (CROSS, modus)]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        let (l, r) = (&l[2 * 48_000..], &r[2 * 48_000..]);
        // [A 640, A 320, B 1280, B 640, B 320]
        [bin(l, 640.0), bin(l, 320.0), bin(r, 1280.0), bin(r, 640.0), bin(r, 320.0)]
    };
    let (m, s, b) = (pegel(AUS), pegel(MITTE), pegel(ENDE));
    for (n, v) in [("Mono", m), ("Stereo", s), ("Both", b)] {
        println!("MESS fx-pitch-roh-dual cross {n}: A 640 {:.4}, A 320 {:.4}, B 1280 {:.4}, B 640 {:.4}, B 320 {:.4}", v[0], v[1], v[2], v[3], v[4]);
    }
    println!("MESS fx-pitch-roh-dual cross ratios: B 640 / B 1280 Mono {:.3}, Stereo {:.3}, Both {:.3}; A 320 / A 640 Mono {:.3}, Stereo {:.3}, Both {:.3}",
             m[3] / m[2], s[3] / s[2], b[3] / b[2], m[1] / m[0], s[1] / s[0], b[1] / b[0]);
    // Mono: A repeats, B hears nothing of A
    assert!(m[1] > 0.3 * m[0], "Mono: A repeats at {:.3} of its first pass", m[1] / m[0]);
    assert!(m[3] < 0.02 * m[2], "Mono: B carries the 640 Hz line of A ({:.3})", m[3] / m[2]);
    // Stereo: A does not repeat, B hears A
    assert!(s[1] < 0.02 * s[0], "Stereo: A repeats ({:.3})", s[1] / s[0]);
    assert!(s[3] > 0.3 * s[2], "Stereo: B hears A at {:.3} of its own line", s[3] / s[2]);
    // Both: A repeats and B hears A
    assert!(b[1] > 0.3 * b[0], "Both: A repeats at {:.3}", b[1] / b[0]);
    assert!(b[3] > 0.3 * b[2], "Both: B hears A at {:.3}", b[3] / b[2]);
}

#[test]
fn die_breite_geht_von_mono_zu_zwei_seiten() {
    // pink noise, A at +7 st and B at -5 st, Mix 1: Width 0 gives two identical sides (correlation +1), Width 1 two decorrelated ones
    // (below 0.5), Width 0.5 lies between
    let x = rosa(144_000);
    let mut k = Vec::new();
    for w in [0.0f32, 0.5, 1.0] {
        let mut p = lade(&rein(&[(PITCH_A, pitch_knopf(7.0)), (PITCH_B, pitch_knopf(-5.0)), (WIDTH, w)]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        k.push(korrelation(&l[24_000..], &r[24_000..]));
    }
    println!("MESS fx-pitch-roh-dual width 0 / 0.5 / 1: correlation {:.4} / {:.4} / {:.4}", k[0], k[1], k[2]);
    assert!(k[0] > 0.9999, "Width 0 is not mono ({})", k[0]);
    assert!(k[2] < 0.5, "Width 1 is not wide ({})", k[2]);
    assert!(k[1] < k[0] && k[1] > k[2], "Width 0.5 is not between ({})", k[1]);
}

#[test]
fn beide_delays_sind_ein_raster_von_7_5_ms() {
    // Pitch 0, Feedback 0, Mix 1, Width 1: an impulse comes out of A (left) and B (right) at its place plus 360 samples (7.5 ms) per step,
    // at every one of the 16 steps of each unit, within one sample, and each unit's delay does not move the other
    let ort = |a: usize, b: usize| {
        let mut x = vec![0.0f32; 48_000 + 24_000];
        x[24_000] = 0.5;
        let mut p = lade(&rein(&[(DELAY_A, delay_knopf(7.5 * a as f32)), (DELAY_B, delay_knopf(7.5 * b as f32))]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        let spitze = |y: &[f32]| (0..y.len()).max_by(|p, q| y[*p].abs().total_cmp(&y[*q].abs())).unwrap() as isize;
        (spitze(&l), spitze(&r))
    };
    let (null_a, null_b) = ort(0, 0);
    let mut groesster = 0isize;
    for s in 0..16usize {
        // A walks up while B walks down, so both units are at different steps in every run
        let (la, lb) = ort(s, 15 - s);
        let (ea, eb) = (la - null_a - 360 * s as isize, lb - null_b - 360 * (15 - s) as isize);
        groesster = groesster.max(ea.abs()).max(eb.abs());
        assert!(ea.abs() <= 1 && eb.abs() <= 1, "step {s}: A {ea} samples off, B {eb} samples off");
    }
    println!("MESS fx-pitch-roh-dual delay steps A 0..15 against B 15..0: largest error {groesster} samples, step 0 at samples {} and {}", null_a - 24_000, null_b - 24_000);
}

#[test]
fn die_offene_kreuzrueckkopplung_bleibt_beschraenkt() {
    // Both, A and B at about ratio 1.05 (+0.84 st), Feedback 0.7 each, Mix 1, ten seconds of a 440 Hz sine: the repeats climb, the level
    // does not run away (the saturators in the loops), the second half is not louder than twice the first half
    let x = sinus(440.0, 10 * 48_000, 0.4);
    let mut p = lade(&rein(&[(PITCH_A, pitch_knopf(0.84)), (PITCH_B, pitch_knopf(0.84)), (FB_A, feedback_knopf(0.7)), (FB_B, feedback_knopf(0.7)),
                             (DELAY_A, delay_knopf(60.0)), (DELAY_B, delay_knopf(52.5)), (CROSS, ENDE)]));
    let y = lauf(&mut p, &x);
    let (erste, zweite) = (rms(&y[48_000..5 * 48_000]), rms(&y[5 * 48_000..]));
    println!("MESS fx-pitch-roh-dual Both at ratio 1.05, feedback 0.7: peak {:.3}, rms seconds 1..5 {erste:.4}, seconds 5..10 {zweite:.4}", spitze(&y));
    assert!(spitze(&y) <= 4.0 && zweite < 2.0 * erste, "the level runs away");
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-pitch-roh-dual defaults: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-pitch-roh-dual", GRAPH, &render_hilfe::panel_start("fx-pitch-roh-dual"), 0x33d7a6bca21da5cb);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-pitch-roh-dual", GRAPH, &[(None, 0x34a0ee296272c486), (Some(0.2), 0xc25fb0d9789fa8a9), (Some(0.8), 0xedbda0f7593f5689)]);
}
