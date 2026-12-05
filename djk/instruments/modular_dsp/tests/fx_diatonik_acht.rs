//! Cypher device "Diatonic Eight" (demos/fx-diatonik-acht.json), built by `build_diatonik_acht.py`: eight pitch voices that follow a key and a scale
//! set by hand, each with its own delay, level and pan, a loop echo behind the voice sum, a limiter and the global mix.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts (from a base with
//! non-unison intervals, so Key, Scale and Source can show), every knob at its minimum and at its maximum (together and alone) stays finite and
//! inside +-4 for pink noise and a 60 Hz sine, no allocation in the real-time path, reset renders like fresh, the stored render fingerprints at
//! three settings, and measured properties: the third that follows the scale (major 554 Hz, minor 523 Hz from a 440 Hz sine), the third that
//! follows the scale step the source sits on, the two-octave range, voice delay and loop echo timing and level, the pan law, and the unison voice
//! (a transparent copy of the input, 25 ms later). Also the cost at the defaults.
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
const GRAPH: &str = include_str!("../demos/fx-diatonik-acht.json");
const NAMEN: [&str; 41] = [
    "Level 1", "Level 2", "Level 3", "Level 4", "Level 5", "Level 6", "Level 7", "Level 8",
    "Pan 1", "Pan 2", "Pan 3", "Pan 4", "Pan 5", "Pan 6", "Pan 7", "Pan 8",
    "Delay 1", "Delay 2", "Delay 3", "Delay 4", "Delay 5", "Delay 6", "Delay 7", "Delay 8",
    "Interval 1", "Interval 2", "Interval 3", "Interval 4", "Interval 5", "Interval 6", "Interval 7", "Interval 8",
    "Input", "Output", "Mix", "Loop Delay", "Loop Feedback", "Randomize", "Key", "Scale", "Source",
];
// knob numbers (voice v = 1..8: level v, pan 8 + v, delay 16 + v, interval 24 + v)
const fn level(v: usize) -> usize { v }
const fn pan(v: usize) -> usize { 8 + v }
const fn delay(v: usize) -> usize { 16 + v }
const fn intervall(v: usize) -> usize { 24 + v }
const MIX: usize = 35;
const LOOP_DELAY: usize = 36;
const LOOP_FB: usize = 37;
const RANDOM: usize = 38;
const KEY: usize = 39;
const SCALE: usize = 40;
const SOURCE: usize = 41;
const LATENZ: usize = 23;
/// a voice's own delay at Delay 0: half the shifter's 50 ms window, one sample of the delay line, the limiter's look-ahead
const STIMME_VERZ: usize = 1200 + 1 + LATENZ;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// knob position of the physical value `wert` of knob `nr`, read from the graph's own regler node (centre value at 0.5, each half linear or geometric)
fn knopf(nr: usize, wert: f64) -> f32 {
    let g: serde_json::Value = serde_json::from_str(GRAPH).unwrap();
    let k = g["knoten"].as_array().unwrap().iter().find(|k| k["art"] == "regler" && k["nr"] == nr).expect("regler node");
    let (lo, hi) = (k["min"].as_f64().unwrap(), k["max"].as_f64().unwrap());
    let log = k["log"] == 1;
    let mitte = k["mitte"].as_f64().unwrap_or(if log { (lo * hi).sqrt() } else { 0.5 * (lo + hi) });
    if wert == mitte { return 0.5; }
    let (von, bis, off) = if wert < mitte { (lo, mitte, 0.0) } else { (mitte, hi, 0.5) };
    let t = if log { (wert / von).ln() / (bis / von).ln() } else { (wert - von) / (bis - von) };
    (off + 0.5 * t.clamp(0.0, 1.0)) as f32
}

/// Wet only, voice 1 alone at 0 dB and centred, the others at -100 dB; Delay 0, no loop echo, no randomize; Key C, Source C, Scale Major (index 0).
/// `intervall1` in scale steps.
fn eine_stimme(intervall1: f64) -> Vec<(usize, f32)> {
    let mut k = vec![(MIX, 1.0), (LOOP_FB, 0.0), (RANDOM, 0.0), (delay(1), 0.0), (level(1), knopf(level(1), 0.0)),
                     (intervall(1), knopf(intervall(1), intervall1)), (KEY, 0.0), (SOURCE, 0.0), (SCALE, 0.0)];
    for v in 2..=8 { k.push((level(v), 0.0)); }
    k
}

fn rauschen(n: usize, amp: f32, seed: u32) -> Vec<f32> {
    let mut s: u32 = seed;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// pink noise (Paul Kellet's filter), scaled to a peak of about `amp`
fn rosa(n: usize, amp: f32, seed: u32) -> Vec<f32> {
    let w = rauschen(n, 1.0, seed);
    let (mut b0, mut b1, mut b2, mut b3, mut b4, mut b5, mut b6) = (0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32);
    w.iter().map(|&x| {
        b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.96900 * b2 + x * 0.1538520;
        b3 = 0.86650 * b3 + x * 0.3104856; b4 = 0.55000 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.0168980;
        let y = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362;
        b6 = x * 0.115926;
        y * amp * 0.11
    }).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, l: &[f32], r: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = l.iter().zip(r).map(|(&a, &b)| { p.setze_eingang(a, b); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn lauf_mono(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> { lauf(p, x, x) }

fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }
fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }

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
fn halbton(f: f64, st: f64) -> f64 { f * 2f64.powf(st / 12.0) }

fn links(y: &[(f32, f32)]) -> Vec<f32> { y.iter().map(|(l, _)| *l).collect() }

/// the shared checks of the device: load, 0.5 fill, names, audible at the defaults, every knob acts
#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), LATENZ, "the limiter look-ahead (0.5 ms) is the only latency");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut namen: Vec<(usize, &str)> = p.regler_namen.iter().map(|(k, s)| (*k, s.as_str())).collect();
    namen.sort();
    let n: Vec<&str> = namen.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    let (l, r) = (rosa(150_000, 0.5, 11), rosa(150_000, 0.5, 12));
    let y = lauf(&mut lade(&[]), &l, &r);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-diatonik-acht defaults: rms {db:.1} dB");
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    // every knob acts: knob 0 against 1 on a base with eight different steps, so Key, Scale and Source show too (the rest at the 0.5 fill)
    let basis: Vec<(usize, f32)> = (1..=8).map(|v| (intervall(v), knopf(intervall(v), [1.0, 2.0, 3.0, 4.0, -1.0, -3.0, 5.0, 6.0][v - 1]))).collect();
    for nr in 1..=NAMEN.len() {
        let mut a = basis.clone();
        a.push((nr, 0.0));
        let mut b = basis.clone();
        b.push((nr, 1.0));
        let (a, b) = (lauf(&mut lade(&a), &l, &r), lauf(&mut lade(&b), &l, &r));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-diatonik-acht knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 1e-4, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn extreme_stellungen_bleiben_begrenzt() {
    let rosa5 = rosa(5 * 48_000, 0.5, 31);
    let sin5 = sinus(60.0, 5 * 48_000, 0.5);
    let n = NAMEN.len();
    let mut stellungen: Vec<(String, Vec<(usize, f32)>)> = vec![
        ("all at minimum".into(), (1..=n).map(|k| (k, 0.0)).collect()),
        ("all at maximum".into(), (1..=n).map(|k| (k, 1.0)).collect()),
    ];
    for k in 1..=n {
        for v in [0.0f32, 1.0] { stellungen.push((format!("knob {k} ({}) at {v}", NAMEN[k - 1]), vec![(k, v)])); }
    }
    let mut hoechst = 0.0f32;
    for (name, s) in &stellungen {
        for (art, x) in [("pink", &rosa5), ("sine60", &sin5)] {
            let y = lauf(&mut lade(s), x, x);
            let sp = spitze(&y);
            hoechst = hoechst.max(sp);
            assert!(sp <= 4.0, "{name} with {art}: peak {sp} is outside +-4");
        }
    }
    println!("MESS extremes: {} settings x 2 signals, highest peak {hoechst:.3}", stellungen.len());
}

/// The third follows the scale: Key C, Source C, voice 1 two steps up from a 440 Hz sine. Major gives four semitones (554.37 Hz), natural minor
/// three (523.25 Hz), within 10 cent. Scale knob positions: Major 0, Minor 1 (the regler runs 0..7, one index per scale).
#[test]
fn terz_folgt_der_tonleiter() {
    let x = sinus(440.0, 3 * 48_000, 0.5);
    let mut ergebnis = vec![];
    for (name, skala, st) in [("Major", 0.0f32, 4.0), ("Minor", 1.0 / 7.0, 3.0), ("Phrygian", 3.0 / 7.0, 3.0), ("Lydian", 4.0 / 7.0, 4.0)] {
        let mut k = eine_stimme(2.0);
        k.retain(|(n, _)| *n != SCALE);
        k.push((SCALE, skala));
        let f = frequenz(&links(&lauf_mono(&mut lade(&k), &x)), 2 * 48_000 - 24_000, halbton(440.0, st), 25.0);
        println!("MESS third in {name}: {f:.2} Hz ({:+.1} cent from {:.2})", cent(f, halbton(440.0, st)), halbton(440.0, st));
        ergebnis.push((name, f, st));
    }
    for (name, f, st) in ergebnis { assert!(cent(f, halbton(440.0, st)).abs() < 10.0, "{name}: the third is {f} Hz, expected {st} semitones up"); }
}

/// The third follows the scale step the source sits on: in C major two steps up from C is a major third (4 semitones), from D a minor third
/// (3), from F a major third again; with Key D and Source D the source is the tonic again (4). A source between two scale tones counts as the
/// scale tone below (C sharp is read as C).
#[test]
fn terz_haengt_von_der_quellstufe_ab() {
    let x = sinus(440.0, 3 * 48_000, 0.5);
    let fall = [("source C, key C", 0.0, 0.0, 4.0), ("source D, key C", 0.0, 2.0, 3.0), ("source F, key C", 0.0, 5.0, 4.0),
                ("source D, key D", 2.0, 2.0, 4.0), ("source C sharp, key C", 0.0, 1.0, 4.0)];
    let mut ergebnis = vec![];
    for (name, key, src, st) in fall {
        let mut k = eine_stimme(2.0);
        k.retain(|(n, _)| *n != KEY && *n != SOURCE);
        k.push((KEY, knopf(KEY, key)));
        k.push((SOURCE, knopf(SOURCE, src)));
        let f = frequenz(&links(&lauf_mono(&mut lade(&k), &x)), 2 * 48_000 - 24_000, halbton(440.0, st), 25.0);
        println!("MESS third, {name}: {f:.2} Hz ({:+.1} cent from {:.2})", cent(f, halbton(440.0, st)), halbton(440.0, st));
        ergebnis.push((name, f, st));
    }
    for (name, f, st) in ergebnis { assert!(cent(f, halbton(440.0, st)).abs() < 10.0, "{name}: {f} Hz, expected {st} semitones up"); }
}

/// The range is two octaves: 14 steps up is 1760 Hz, 14 steps down 110 Hz from a 440 Hz sine; 7 steps is the octave in every scale
#[test]
fn bereich_zwei_oktaven() {
    let x = sinus(440.0, 3 * 48_000, 0.5);
    for (schritte, soll) in [(14.0, 1760.0), (-14.0, 110.0), (7.0, 880.0), (-7.0, 220.0)] {
        let f = frequenz(&links(&lauf_mono(&mut lade(&eine_stimme(schritte)), &x)), 2 * 48_000 - 24_000, soll, 25.0);
        println!("MESS range: {schritte:+} steps: {f:.2} Hz ({:+.1} cent from {soll})", cent(f, soll));
        assert!(cent(f, soll).abs() < 10.0, "{schritte} steps give {f} Hz, expected {soll}");
    }
}

/// Voice delay and loop echo: a 10 ms noise burst, voice 1 unison with Delay 300 ms, loop echo 400 ms at 50 % feedback, wet only. The voice
/// itself arrives after the delay plus the shifter's half window (25 ms), the echoes follow every 400 ms at 0.5 and 0.25 of the amplitude
/// (energy -6.0 and -12.0 dB), and the echo is not shifted again (it carries the same noise).
#[test]
fn verzoegerung_und_loop_echo() {
    let n = 2 * 48_000;
    let burst: Vec<f32> = rauschen(n, 0.6, 41).iter().enumerate().map(|(i, v)| if i < 480 { *v } else { 0.0 }).collect();
    let mut k = eine_stimme(0.0);
    k.retain(|(n, _)| *n != delay(1));
    k.push((delay(1), knopf(delay(1), 300.0)));
    k.push((LOOP_DELAY, knopf(LOOP_DELAY, 400.0)));
    k.push((LOOP_FB, knopf(LOOP_FB, 0.5)));
    let y = links(&lauf_mono(&mut lade(&k), &burst));
    let soll = (0.300 * SR as f64) as usize + STIMME_VERZ;
    let ab = |von: usize| y[von..von + 4_000].iter().position(|v| v.abs() > 0.02).map(|i| von + i);
    let anfang = ab(soll - 2_000).expect("the voice never starts");
    println!("MESS voice delay: onset at {:.2} ms, expected {:.2} ms", anfang as f64 / 48.0, soll as f64 / 48.0);
    assert!((anfang as i64 - soll as i64).abs() < 48, "onset {anfang} samples, expected {soll} within 1 ms");
    let energie = |von: usize| y[von..von + 600].iter().map(|v| v * v).sum::<f32>();
    let (e0, e1, e2) = (energie(anfang - 20), energie(anfang - 20 + 19_200), energie(anfang - 20 + 38_400));
    let (d1, d2) = (10.0 * (e1 / e0).log10(), 10.0 * (e2 / e0).log10());
    println!("MESS loop echo: first {d1:.2} dB, second {d2:.2} dB against the voice (expected -6.02 and -12.04)");
    assert!((d1 + 6.02).abs() < 0.5 && (d2 + 12.04).abs() < 0.5, "echo levels {d1} and {d2} dB");
    // the echo is a copy of the voice: same noise, a quarter of its energy
    let (a, b) = (&y[anfang - 20..anfang + 580], &y[anfang - 20 + 19_200..anfang + 580 + 19_200]);
    let q = a.iter().zip(b).map(|(p, q)| 0.5 * p - q).map(|v| v * v).sum::<f32>() / a.iter().map(|p| 0.25 * p * p).sum::<f32>();
    println!("MESS loop echo copy: residual {:.1} dB against the scaled voice", 10.0 * q.max(1e-12).log10());
    assert!(q < 1e-3, "the echo is not a copy of the voice");
}

/// Pan law: voice 1 at Pan -1 is left only, at +1 right only (the other side below -60 dB), at the centre both sides carry the same signal
#[test]
fn pan_gesetz() {
    let x = rosa(48_000, 0.4, 61);
    for (name, pos, links_still, rechts_still) in [("hard left", 0.0f32, false, true), ("hard right", 1.0, true, false), ("centre", 0.5, false, false)] {
        let mut k = eine_stimme(0.0);
        k.push((pan(1), pos));
        let y = lauf_mono(&mut lade(&k), &x);
        let (el, er) = (y.iter().map(|(l, _)| l * l).sum::<f32>(), y.iter().map(|(_, r)| r * r).sum::<f32>());
        let diff = 10.0 * (el.max(1e-20) / er.max(1e-20)).log10();
        println!("MESS pan {name}: left {:.1} dB, right {:.1} dB, L/R {diff:+.1} dB", 10.0 * el.max(1e-20).log10(), 10.0 * er.max(1e-20).log10());
        if rechts_still { assert!(er < el * 1e-6, "{name}: right side is not silent"); }
        if links_still { assert!(el < er * 1e-6, "{name}: left side is not silent"); }
        if !links_still && !rechts_still { assert!(diff.abs() < 0.1, "{name}: sides differ by {diff} dB"); }
    }
}

/// The unison voice is a transparent copy of the input: with Interval 0 the output is the (mono) input delayed by the shifter's half window and
/// the limiter's look-ahead, the rest (the seven silent voices at -100 dB) below -60 dB against it
#[test]
fn unisono_ist_transparent() {
    let x = rosa(60_000, 0.4, 91);
    let y = links(&lauf_mono(&mut lade(&eine_stimme(0.0)), &x));
    let v = STIMME_VERZ;
    let rest = (v..x.len()).map(|i| (y[i] - x[i - v]).powi(2)).sum::<f32>();
    let sig = (v..x.len()).map(|i| x[i - v] * x[i - v]).sum::<f32>();
    let db = 10.0 * (rest / sig).log10();
    println!("MESS unison: residual {db:.1} dB against the delayed input");
    assert!(db < -60.0, "the unison voice colours the signal ({db} dB)");
}

/// Mix 0 is the dry input: at Input 0 dB and Output 0 dB it comes out unchanged, delayed by the limiter's look-ahead of 23 samples
#[test]
fn mix_null_ist_der_trockene_eingang() {
    let x = rosa(60_000, 0.4, 92);
    let y = lauf(&mut lade(&[(MIX, 0.0)]), &x, &x);
    let d = (LATENZ..x.len()).fold(0.0f32, |m, i| m.max((y[i].0 - x[i - LATENZ]).abs()).max((y[i].1 - x[i - LATENZ]).abs()));
    println!("MESS mix 0: largest deviation from the input {d:e}");
    assert!(d < 1e-6, "Mix 0 must pass the input");
}

fn ohne_allokation() {
    let x = rauschen(96_000, 0.5, 71);
    let vor = anforderungen();
    let mut p = lade(&[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % NAMEN.len(), (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, -*v * 0.5);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

#[test]
fn diatonik_acht_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let (l, r) = (rauschen(60_000, 0.5, 81), rauschen(60_000, 0.5, 82));
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(1, 0.9), (2, 0.8), (9, 0.2), (17, 0.3), (25, 0.7), (26, 0.6), (33, 0.6), (35, 0.9), (36, 0.4), (37, 0.7), (38, 1.0), (39, 0.4), (40, 0.6)]);
    let erst = bits(lauf(&mut p, &l, &r));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &l, &r)), "a reset must render like a fresh graph");
}

/// CPU time of this thread in nanoseconds (the first field of /proc/thread-self/schedstat), so a loaded machine does not inflate the cost;
/// None where the file does not exist
fn cpu_ns() -> Option<u64> {
    std::fs::read_to_string("/proc/thread-self/schedstat").ok()?.split_whitespace().next()?.parse().ok()
}

/// Cost at the defaults and with all eight voices on, stereo, 48 kHz: CPU time per second of audio (best of three runs)
#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4, 5);
    for (name, k) in [("defaults", vec![]), ("eight voices at 0 dB", (1..=8).map(|v| (level(v), 1.0f32)).collect::<Vec<_>>())] {
        let mut beste = f64::MAX;
        let mut s = 0.0f32;
        for _ in 0..3 {
            let mut p = lade(&k);
            let (wand, cpu) = (std::time::Instant::now(), cpu_ns());
            for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
            let ns = match (cpu, cpu_ns()) {
                (Some(a), Some(b)) => (b - a) as f64 / x.len() as f64,
                _ => wand.elapsed().as_nanos() as f64 / x.len() as f64,
            };
            beste = beste.min(ns);
        }
        println!("MESS cost fx-diatonik-acht {name}: {beste:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", beste * SR as f64 / 1e7);
    }
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-diatonik-acht ...` lines); guards later drift, not the first version.
    // The script is shorter than the voices' delay, so the 0.8 and 0.2 pins mostly see the dry path; the eight-voice pin below covers the wet side
    render_hilfe::pin_start("fx-diatonik-acht", GRAPH, &render_hilfe::panel_start("fx-diatonik-acht"), 0xcb76bcfadd66087c);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-diatonik-acht", GRAPH, &[(None, 0xb5079a0dec3d0151), (Some(0.2), 0x5b252b256186c71b), (Some(0.8), 0xd09221c9450040a1)]);
}

/// Pin of an eight-voice setting the shared script never reaches (its wet path starts after the script ends): all voices on at short delays,
/// Dorian, key D, source A, loop echo on, 20000 samples of noise; the hash is FNV-1a over the bit patterns of both channels
#[test]
fn render_fingerabdruck_acht_stimmen() {
    let mut k: Vec<(usize, f32)> = (1..=8).map(|v| (level(v), 0.9)).collect();
    for v in 1..=8 { k.push((intervall(v), (v as f32 * 0.37).fract())); k.push((delay(v), 0.02 * v as f32)); k.push((pan(v), (v as f32 * 0.21).fract())); }
    k.extend([(KEY, 0.19), (SOURCE, 0.82), (SCALE, 0.29), (MIX, 0.8), (LOOP_DELAY, 0.05), (LOOP_FB, 0.6), (RANDOM, 0.7)]);
    let (l, r) = (rauschen(20_000, 0.3, 11), rauschen(20_000, 0.3, 12));
    let y = lauf(&mut lade(&k), &l, &r);
    let h = y.iter().fold(0xcbf29ce484222325u64, |h, (a, b)| [a, b].iter().fold(h, |h, v| (h ^ v.to_bits() as u64).wrapping_mul(0x100000001b3)));
    println!("PIN eight voices {h:#018x}");
    assert!(spitze(&y) > 0.05, "the pinned setting must be audible");
    assert_eq!(h, 0xebc4f1b143707a99, "render fingerprint of the eight-voice setting differs from the pin");
}
