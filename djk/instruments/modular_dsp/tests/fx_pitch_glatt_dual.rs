//! Cypher Smooth Shifter Dual device (demos/fx-pitch-glatt-dual.json), built by `build_pitch_glatt_dual.py`: two Smooth Shifters side by side,
//! a feedback matrix between them, a link between their controls and a mid/side width.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, no
//! allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its maximum stays finite and inside
//! +-4 on pink noise and on a 60 Hz sine, the render fingerprints at three settings, and measured properties: each unit sets its own interval
//! (and Link and Reverse move the second unit by the first), the cross feedback modes route the repeats as named, the width goes from mono
//! to two decorrelated sides (exactly mono at 0), both delays are 64 step grids of 6.25 ms, and the open cross loop stays bounded.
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
const GRAPH: &str = include_str!("../demos/fx-pitch-glatt-dual.json");
const EINHEIT: [&str; 15] = ["Pitch", "Mode", "Algorithm", "Delay", "Tap Delay", "Out Delay", "Feedback", "Tap Feedback", "FB Low", "FB High",
                             "Tap Level", "Mix", "Level", "Input", "Repeat"];
const N: usize = 33;
// knob numbers: unit A is 1..15, unit B is 16..30 (the same order), then the global ones
const PITCH: usize = 1; const MODE: usize = 2; const ALGO: usize = 3; const DELAY: usize = 4; const TAPDELAY: usize = 5; const OUTDELAY: usize = 6;
const FEEDBACK: usize = 7; const TAPFB: usize = 8; const FBLOW: usize = 9; const FBHIGH: usize = 10; const TAPLEVEL: usize = 11; const MIX: usize = 12;
const LEVEL: usize = 13; const INPUT: usize = 14; const REPEAT: usize = 15;
const B: usize = 15;
const CROSS: usize = 31; const LINK: usize = 32; const WIDTH: usize = 33;
// selector positions: Cross is Mono / Stereo / Both, Link is Reverse / Off / Link (position i of 3 is stored as i / 2); Mode i of 7 is i / 6
const AUS: f32 = 0.0; const MITTE: f32 = 0.5; const ENDE: f32 = 1.0;
const LINK_REVERSE: f32 = 0.0; const LINK_AUS: f32 = 0.5; const LINK_LINK: f32 = 1.0;
const MODUS_PITCH: f32 = 0.0;
const MODUS_DELAY: f32 = 3.0 / 6.0;

fn namen() -> Vec<String> {
    let mut v: Vec<String> = ["A", "B"].iter().flat_map(|u| EINHEIT.iter().map(move |n| format!("{n} {u}"))).collect();
    v.extend(["Cross", "Link", "Width"].map(String::from));
    v
}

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
fn pitch_knopf(st: f32) -> f32 { knopf(-24.0, -6.0, 12.0, st) }
fn delay_knopf(ms: f32) -> f32 { knopf(0.0, 37.5, 393.75, ms) }
fn feedback_knopf(fb: f32) -> f32 { knopf(0.0, 0.35, 1.0, fb) }
/// Selector position of index `i` of `n` options (stored as i / (n - 1))
fn wahl_knopf(i: usize, n: usize) -> f32 { i as f32 / (n - 1) as f32 }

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

/// A setting that keeps the two units apart (A up, B down, so no knob test sees two identical units), the Link off; everything else at the 0.5 fill
fn basis() -> Vec<(usize, f32)> { vec![(PITCH, pitch_knopf(5.0)), (B + PITCH, pitch_knopf(-3.0)), (LINK, LINK_AUS)] }

/// `basis` with the given knobs set over it
fn mit(extra: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut b = basis();
    for &(n, v) in extra { b.retain(|(m, _)| *m != n); b.push((n, v)); }
    b
}

/// A clean wet setting for both units: Pitch 0 st, Mode Pitch, Algorithm Smooth, no feedback, Tap Level at its minimum, no delays, Mix 1,
/// Level 0 dB, Input 0 dB, Repeat off; Cross Mono, Link off, full width. `extra` overrides single knobs.
fn rein(extra: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let einheit = |o: usize| vec![(o + PITCH, pitch_knopf(0.0)), (o + MODE, MODUS_PITCH), (o + ALGO, 1.0), (o + DELAY, 0.0), (o + TAPDELAY, 0.0),
                                  (o + OUTDELAY, 0.0), (o + FEEDBACK, 0.0), (o + TAPFB, 0.0), (o + FBLOW, 0.5), (o + FBHIGH, 0.5), (o + TAPLEVEL, 0.0),
                                  (o + MIX, 1.0), (o + LEVEL, 1.0), (o + INPUT, 0.5), (o + REPEAT, 0.0)];
    let mut v = einheit(0);
    v.extend(einheit(B));
    v.extend([(CROSS, AUS), (LINK, LINK_AUS), (WIDTH, 1.0)]);
    for &(n, w) in extra { v.retain(|(m, _)| *m != n); v.push((n, w)); }
    v
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "a creative delay is not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    // `regler_namen` comes sorted by the text of the key ("1", "10", "11", ...): sort by knob number
    let mut ns: Vec<&(usize, String)> = p.regler_namen.iter().collect();
    ns.sort_by_key(|(nr, _)| *nr);
    let n: Vec<&str> = ns.iter().map(|(_, s)| s.as_str()).collect();
    let soll = namen();
    assert_eq!(n, soll.iter().map(String::as_str).collect::<Vec<_>>());
    assert_eq!(n.len(), N);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-pitch-glatt-dual defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1 over the base setting (the two units apart, Link off, the rest at the 0.5 fill)
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=N {
        let (a, b) = (probe(&mit(&[(nr, 0.0)])), probe(&mit(&[(nr, 1.0)])));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-pitch-glatt-dual knob {nr} ({}): {d:.4}", soll[nr - 1]);
        assert!(d > 0.005, "knob {nr} ({}) is dead or nearly", soll[nr - 1]);
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(PITCH, 0.8f32), (B + PITCH, 0.3), (DELAY, 0.3), (B + DELAY, 0.2), (FEEDBACK, 0.9), (B + FEEDBACK, 0.8), (TAPFB, 0.6), (CROSS, ENDE),
                       (LINK, MITTE), (MIX, 0.9), (REPEAT, 1.0)];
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
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % N, (i % 1000) as f32 / 1000.0); }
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
        ("all knobs at minimum".into(), (1..=N).map(|k| (k, 0.0)).collect()),
        ("all knobs at maximum".into(), (1..=N).map(|k| (k, 1.0)).collect()),
    ];
    for nr in 1..=N { for w in [0.0f32, 1.0] { einstellungen.push((format!("knob {nr} at {w}"), vec![(nr, w)])); } }
    // the cross feedback open (Both) with the largest feedbacks, shelves, levels and input, over each Link position
    let voll = |o: usize| vec![(o + FEEDBACK, 1.0f32), (o + TAPFB, 1.0), (o + FBLOW, 1.0), (o + FBHIGH, 1.0), (o + TAPLEVEL, 1.0), (o + LEVEL, 1.0), (o + INPUT, 1.0),
                               (o + MIX, 1.0), (o + PITCH, 0.9)];
    for l in [LINK_REVERSE, LINK_AUS, LINK_LINK] {
        let mut e = voll(0);
        e.extend(voll(B));
        e.extend([(CROSS, ENDE), (LINK, l)]);
        einstellungen.push((format!("Both, everything at maximum, Link {l}"), e));
    }
    // every mode in both units (the worst case of each branch), Both and Stereo
    for m in 0..7 {
        for c in [MITTE, ENDE] {
            let mut e = voll(0);
            e.extend(voll(B));
            e.extend([(MODE, wahl_knopf(m, 7)), (B + MODE, wahl_knopf(m, 7)), (CROSS, c), (LINK, LINK_AUS)]);
            einstellungen.push((format!("mode {m}, cross {c}, everything at maximum"), e));
        }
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
    println!("MESS fx-pitch-glatt-dual extremes: largest peak {groesste:.3} over {} settings and 2 signals", einstellungen.len());
}

#[test]
fn jede_einheit_setzt_ihr_eigenes_intervall() {
    // Cross Mono, Link off, Feedback 0, Mix 1, Width 1 (the left side is unit A, the right side unit B): A at +7 st (a fifth up) moves
    // 440 Hz to 659.26 Hz while B at -5 st (a fourth down) moves it to 329.63 Hz, each within 10 cents
    let x = sinus(440.0, 96_000, 0.4);
    let mut p = lade(&rein(&[(PITCH, pitch_knopf(7.0)), (B + PITCH, pitch_knopf(-5.0))]));
    let (l, r) = seiten(&lauf(&mut p, &x));
    for (seite, y, st) in [("A (left)", &l, 7.0f64), ("B (right)", &r, -5.0)] {
        let soll = 440.0 * (st / 12.0).exp2();
        let ist = frequenz(y, 40_000, soll, 10.0);
        println!("MESS fx-pitch-glatt-dual unit {seite}: 440 Hz at {st:+} st -> {ist:.2} Hz, expected {soll:.2}, error {:+.3} cent", cent(ist, soll));
        assert!(cent(ist, soll).abs() <= 10.0, "unit {seite}: {} cent off", cent(ist, soll));
    }
    // the doubler: Mode Micro (a tenth of a semitone per shown semitone), A +8 and B -8 shown = 16 cent apart in total ... here 0.8 st shown
    // is 8 cent: 440 Hz comes out 16 cent apart
    let mut p = lade(&rein(&[(PITCH, pitch_knopf(0.8)), (B + PITCH, pitch_knopf(-0.8)), (MODE, wahl_knopf(1, 7)), (B + MODE, wahl_knopf(1, 7))]));
    let (l, r) = seiten(&lauf(&mut p, &x));
    let (fa, fb) = (frequenz(&l, 40_000, 440.0, 4.0), frequenz(&r, 40_000, 440.0, 4.0));
    println!("MESS fx-pitch-glatt-dual doubler (Micro, +-0.8 shown): A {fa:.3} Hz, B {fb:.3} Hz, spread {:.2} cent (set 16)", cent(fa, fb));
    assert!((cent(fa, fb) - 16.0).abs() <= 3.0, "spread {} cent", cent(fa, fb));
    // Link: B follows A by the interval (B's own Pitch is the offset); Reverse: B moves the opposite way
    for (name, stellung, st_b) in [("Link", LINK_LINK, 7.0f64), ("Reverse", LINK_REVERSE, -7.0)] {
        let mut p = lade(&rein(&[(PITCH, pitch_knopf(7.0)), (LINK, stellung)]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        let soll_b = 440.0 * (st_b / 12.0).exp2();
        let (ia, ib) = (frequenz(&l, 40_000, 659.26, 10.0), frequenz(&r, 40_000, soll_b, 10.0));
        println!("MESS fx-pitch-glatt-dual {name}: A +7 st -> {ia:.2} Hz, B (own Pitch 0) -> {ib:.2} Hz, expected {soll_b:.2}, error {:+.3} cent", cent(ib, soll_b));
        assert!(cent(ia, 659.26).abs() <= 10.0 && cent(ib, soll_b).abs() <= 10.0, "{name}: A {ia}, B {ib}");
    }
    // Link also takes the other knobs of A: a Mix of 0 on A silences the wet part of both units
    let mut p = lade(&rein(&[(PITCH, pitch_knopf(7.0)), (MIX, 0.0), (LINK, LINK_LINK)]));
    let (l, r) = seiten(&lauf(&mut p, &x));
    let wet = |y: &[f32]| bin(&y[60_000..], 659.26) + bin(&y[60_000..], 440.0 * (7.0f64 / 12.0).exp2());
    println!("MESS fx-pitch-glatt-dual Link takes Mix 0 of A: 659 Hz level left {:.5}, right {:.5}, dry 440 Hz {:.4}", wet(&l), wet(&r), bin(&l[60_000..], 440.0));
    assert!(wet(&l) < 0.002 && wet(&r) < 0.002, "the linked unit B still plays wet");
}

#[test]
fn die_kreuzrueckkopplung_fuehrt_die_wiederholungen_wie_benannt() {
    // 1280 Hz in. A: -12 st and Feedback 0.8, B: 0 st (passes the input) and Feedback 0. A's first pass is 640 Hz, its repeat would be 320 Hz.
    //   Mono:   A feeds itself only: A carries 640 and 320 Hz, B carries only the input line.
    //   Stereo: A feeds B only: B gets the 640 Hz line of A, A never repeats (no 320 Hz).
    //   Both:   A feeds itself and B, half each: A carries 640 and 320 Hz, B carries 640 Hz (and 320 Hz from A's repeat).
    let x = sinus(1280.0, 4 * 48_000, 0.4);
    let pegel = |modus: f32| {
        let mut p = lade(&rein(&[(PITCH, pitch_knopf(-12.0)), (FEEDBACK, feedback_knopf(0.8)), (CROSS, modus)]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        let (l, r) = (&l[2 * 48_000..], &r[2 * 48_000..]);
        // [A 640, A 320, B 1280, B 640, B 320]
        [bin(l, 640.0), bin(l, 320.0), bin(r, 1280.0), bin(r, 640.0), bin(r, 320.0)]
    };
    let (m, s, b) = (pegel(AUS), pegel(MITTE), pegel(ENDE));
    for (n, v) in [("Mono", m), ("Stereo", s), ("Both", b)] {
        println!("MESS fx-pitch-glatt-dual cross {n}: A 640 {:.4}, A 320 {:.4}, B 1280 {:.4}, B 640 {:.4}, B 320 {:.4}", v[0], v[1], v[2], v[3], v[4]);
    }
    println!("MESS fx-pitch-glatt-dual cross ratios: B 640 / B 1280 Mono {:.3}, Stereo {:.3}, Both {:.3}; A 320 / A 640 Mono {:.3}, Stereo {:.3}, Both {:.3}",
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
    // pink noise, A at +7 st and B at -5 st, Mix 1: Width 0 gives two identical sides (correlation +1, difference below -90 dBFS), Width 1 two
    // decorrelated ones (below 0.5, the document asks for below 0.9), Width 0.5 lies between
    let x = rosa(144_000);
    let mut k = Vec::new();
    let mut diff = 0.0f32;
    for w in [0.0f32, 0.5, 1.0] {
        let mut p = lade(&rein(&[(PITCH, pitch_knopf(7.0)), (B + PITCH, pitch_knopf(-5.0)), (WIDTH, w)]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        if w == 0.0 { diff = l.iter().zip(&r).fold(0.0f32, |m, (a, b)| m.max((a - b).abs())); }
        k.push(korrelation(&l[24_000..], &r[24_000..]));
    }
    println!("MESS fx-pitch-glatt-dual width 0 / 0.5 / 1: correlation {:.4} / {:.4} / {:.4}; largest L-R difference at Width 0: {:.1} dBFS",
             k[0], k[1], k[2], 20.0 * diff.max(1e-12).log10());
    assert!(k[0] > 0.9999, "Width 0 is not mono ({})", k[0]);
    assert!(diff < 3e-5, "Width 0: sides differ by {diff}");
    assert!(k[2] < 0.5, "Width 1 is not wide ({})", k[2]);
    assert!(k[1] < k[0] && k[1] > k[2], "Width 0.5 is not between ({})", k[1]);
}

#[test]
fn beide_delays_sind_ein_raster_von_6_25_ms() {
    // Mode Delay, Pitch 0, Feedback 0, Mix 1, Width 1: an impulse comes out of A (left) and B (right) at its place plus 300 samples (6.25 ms) per
    // step, within one sample, each unit at a different step (A walks up while B walks down, so each unit's delay does not move the other)
    let ort = |a: usize, b: usize| {
        let mut x = vec![0.0f32; 48_000 + 24_000];
        x[24_000] = 0.5;
        let mut p = lade(&rein(&[(MODE, MODUS_DELAY), (B + MODE, MODUS_DELAY), (DELAY, delay_knopf(6.25 * a as f32)), (B + DELAY, delay_knopf(6.25 * b as f32))]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        let spitze = |y: &[f32]| (0..y.len()).max_by(|p, q| y[*p].abs().total_cmp(&y[*q].abs())).unwrap() as isize;
        (spitze(&l), spitze(&r))
    };
    let (null_a, null_b) = ort(0, 0);
    let mut groesster = 0isize;
    for s in 0..64usize {
        let (la, lb) = ort(s, 63 - s);
        let (ea, eb) = (la - null_a - 300 * s as isize, lb - null_b - 300 * (63 - s) as isize);
        groesster = groesster.max(ea.abs()).max(eb.abs());
        assert!(ea.abs() <= 1 && eb.abs() <= 1, "step {s}: A {ea} samples off, B {eb} samples off");
    }
    println!("MESS fx-pitch-glatt-dual delay steps A 0..63 against B 63..0: largest error {groesster} samples, step 0 at samples {} and {}", null_a - 24_000, null_b - 24_000);
}

#[test]
fn die_offene_kreuzrueckkopplung_bleibt_beschraenkt() {
    // Both, A and B at about ratio 1.05 (+0.84 st), Feedback 100 % each (the worst case), Mode Delay, Mix 1, ten seconds of a 440 Hz sine: the
    // repeats climb, the level does not run away (loop gain one, the saturators in the loops), the second half is not louder than 1.5 times the
    // first half, the largest peak stays below 2 (document: not more than 6 dB above the input)
    let x = sinus(440.0, 10 * 48_000, 0.4);
    let mut p = lade(&rein(&[(PITCH, pitch_knopf(0.84)), (B + PITCH, pitch_knopf(0.84)), (FEEDBACK, 1.0), (B + FEEDBACK, 1.0),
                             (MODE, MODUS_DELAY), (B + MODE, MODUS_DELAY), (DELAY, delay_knopf(62.5)), (B + DELAY, delay_knopf(50.0)), (CROSS, ENDE)]));
    let y = lauf(&mut p, &x);
    let (erste, zweite) = (rms(&y[48_000..5 * 48_000]), rms(&y[5 * 48_000..]));
    println!("MESS fx-pitch-glatt-dual Both at ratio 1.05, feedback 100 %: peak {:.3}, rms seconds 1..5 {erste:.4}, seconds 5..10 {zweite:.4}", spitze(&y));
    assert!(spitze(&y) <= 2.0 && zweite < 1.5 * erste, "the level runs away");
}

/// Energy of the repeats of a burst in windows of 3000 samples around `erste + k * t`
fn wiederholungen(y: &[f32], erste: usize, t: usize, anzahl: usize) -> Vec<f64> {
    (0..anzahl).map(|k| y[erste + k * t - 1_500..erste + k * t + 1_500].iter().map(|v| (*v as f64).powi(2)).sum::<f64>()).collect()
}

#[test]
fn rueckkopplung_hundert_prozent_ist_in_jeder_stellung_schleifenverstaerkung_eins() {
    // Mode Delay, Pitch 0 (unity path), Delay 100 ms, both units alike with Feedback 100 %, Mix 1, a 300 Hz burst of 30 ms at 0.05 (small, so
    // the saturator is linear for it): one loop is the window delay of the shifter (25 ms) plus 100 ms = 6000 samples. In Mono, Stereo and Both
    // the energy of the tenth pass is that of the first, within 10 %. At 50 % each pass has a quarter of the energy of the one before.
    let t = 6_000usize;
    let lauf_fb = |fb: f32, cross: f32| {
        let mut x = vec![0.0f32; 12 * t + 3_000];
        for i in 0..1_440 {
            let h = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / 1_440.0).cos();
            x[2_000 + i] = (0.05 * h * (std::f64::consts::TAU * 300.0 * i as f64 / SR as f64).sin()) as f32;
        }
        let e = [(MODE, MODUS_DELAY), (B + MODE, MODUS_DELAY), (DELAY, delay_knopf(100.0)), (B + DELAY, delay_knopf(100.0)),
                 (FEEDBACK, feedback_knopf(fb)), (B + FEEDBACK, feedback_knopf(fb)), (CROSS, cross), (WIDTH, 0.0)];
        let mut p = lade(&rein(&e));
        let l: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
        wiederholungen(&l, 2_000 + 720 + t, t, 10)
    };
    for (name, c) in [("Mono", AUS), ("Stereo", MITTE), ("Both", ENDE)] {
        let e = lauf_fb(1.0, c);
        println!("MESS fx-pitch-glatt-dual feedback 1.0, cross {name}: energy of passes 1..10 {:?}; tenth/first {:.3}",
                 e.iter().map(|v| (v * 1e6).round() / 1e6).collect::<Vec<_>>(), e[9] / e[0]);
        assert!(e[9] / e[0] > 0.9 && e[9] / e[0] < 1.1, "{name}: tenth/first {}", e[9] / e[0]);
    }
    let h = lauf_fb(0.5, ENDE);
    println!("MESS fx-pitch-glatt-dual feedback 0.5, cross Both: energy ratios of passes 2..4 {:.3} {:.3} {:.3}", h[1] / h[0], h[2] / h[1], h[3] / h[2]);
    for k in 1..4 { assert!((h[k] / h[k - 1] - 0.25).abs() < 0.03, "ratio {k}: {}", h[k] / h[k - 1]); }
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    for (name, k) in [("defaults", vec![]), ("clean wet setting", rein(&[(PITCH, pitch_knopf(7.0))]))] {
        let mut p = lade(&k);
        let a = std::time::Instant::now();
        let mut s = 0.0f32;
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
        println!("MESS cost fx-pitch-glatt-dual {name}: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    }
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-pitch-glatt-dual", GRAPH, &render_hilfe::panel_start("fx-pitch-glatt-dual"), 0x879f1f64c5a31339);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-pitch-glatt-dual", GRAPH, &[(None, 0x69731e0f41d9fca5), (Some(0.2), 0x70153806f41c040f), (Some(0.8), 0xc74c933e02e4690f)]);
}
