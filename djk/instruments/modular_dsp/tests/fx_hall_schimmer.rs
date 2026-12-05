//! Shimmer Hall device (demos/fx-hall-schimmer.json), built by `build_reverb_schimmer.py`: an `fdn` reverb whose feedback runs through a delay, a
//! three band crossover with band levels and two parallel pitch shifters, with Pitch Kill and Freeze states.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, every knob at
//! its minimum and at its maximum stays finite inside +-4 on pink noise and on a 60 Hz sine, no allocation in the real-time path, reset renders like
//! fresh, the stored render fingerprints at three settings, and measured properties: the intervals of the feedback climb (a fifth and an octave
//! per round trip), the band levels deciding what is fed back, the Freeze hold (level stays, input muted), Pitch Kill (no climb), the cost.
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
const HALL: &str = include_str!("../demos/fx-hall-schimmer.json");
const NAMEN: [&str; 12] = ["Mix", "Decay", "Size", "Pitch A", "Pitch B", "Delay", "Low Level", "Mid Level", "High Level", "Feedback", "Tempo Sync", "Freeze"];

// knob numbers
const MIX: usize = 1;
const PITCH_A: usize = 4;
const PITCH_B: usize = 5;
const LOW: usize = 7;
const MID: usize = 8;
const HIGH: usize = 9;
const FEEDBACK: usize = 10;
const FREEZE: usize = 12;
/// selector positions (value i / 10): the intervals +5, +7, +12 semitones, and Off
const AUS: f32 = 0.5;
const QUINTE: f32 = 0.7;
const OKTAVE: f32 = 0.8;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(HALL, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// Pink noise (Kellet's filter on white noise), scaled to the given peak
fn rosa(n: usize, spitze: f32) -> Vec<f32> {
    let w = rauschen(n, 1.0);
    let (mut b0, mut b1, mut b2, mut b3, mut b4, mut b5, mut b6) = (0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32);
    let y: Vec<f32> = w.iter().map(|&x| {
        b0 = 0.99886 * b0 + x * 0.0555179;
        b1 = 0.99332 * b1 + x * 0.0750759;
        b2 = 0.96900 * b2 + x * 0.1538520;
        b3 = 0.86650 * b3 + x * 0.3104856;
        b4 = 0.55000 * b4 + x * 0.5329522;
        b5 = -0.7616 * b5 - x * 0.0168980;
        let v = b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362;
        b6 = x * 0.115926;
        v
    }).collect();
    let m = y.iter().fold(0.0f32, |m, v| m.max(v.abs())).max(1e-9);
    y.iter().map(|v| v * spitze / m).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }
fn db(v: f32) -> f32 { 20.0 * v.max(1e-9).log10() }

/// the wet path alone: Mix full, every other knob at the fill unless set
fn nass(k: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut v = vec![(MIX, 1.0)];
    for &(n, w) in k { v.retain(|&(m, _)| m != n); v.push((n, w)); }
    v
}

// ---------------------------------------------------------------------------------------------------------------------- basics
#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "the loop delays are not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut namen: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    namen.sort();
    let n: Vec<&str> = namen.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let mut q = lade(&[]);
    let y = lauf(&mut q, &x);
    let pegel = db(rms(&y));
    println!("MESS fx-hall-schimmer defaults: peak {:.3}, rms {pegel:.1} dB", spitze(&y));
    assert!(pegel > -60.0, "silent at the defaults ({pegel} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
}

#[test]
fn jeder_regler_wirkt() {
    let x = common::musik_probe();
    // the loop knobs act through the loop: run them with the shifters on and the loop open enough to be heard
    let kontext = vec![(PITCH_A, OKTAVE), (PITCH_B, QUINTE), (LOW, 1.0), (MID, 1.0), (HIGH, 1.0), (FEEDBACK, 0.7)];
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); lauf(&mut p, &x) };
    for nr in 1..=NAMEN.len() {
        let (mut a, mut b) = (kontext.clone(), kontext.clone());
        a.retain(|&(n, _)| n != nr);
        b.retain(|&(n, _)| n != nr);
        a.push((nr, 0.0));
        b.push((nr, 1.0));
        let (ya, yb) = (probe(&a), probe(&b));
        let d = ya.iter().zip(&yb).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-hall-schimmer knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 1e-4, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn mix_null_laesst_nur_das_trockene() {
    let x = rauschen(30_000, 0.5);
    let mut p = lade(&[(MIX, 0.0)]);
    let y = lauf(&mut p, &x);
    assert!(y.iter().zip(&x).all(|((l, r), v)| (l - v).abs() < 1e-6 && (r - v).abs() < 1e-6), "Mix 0 must pass the dry input");
}

// ------------------------------------------------------------------------------------------------------------------ extremes
#[test]
fn grenzwerte_bleiben_endlich_und_beschraenkt() {
    let quellen = [("pink noise", rosa(5 * 48_000, 0.5)), ("60 Hz sine", sinus(60.0, 5 * 48_000, 0.5))];
    let mut stellungen: Vec<(String, Vec<(usize, f32)>)> = Vec::new();
    for pos in [0.0f32, 1.0] {
        stellungen.push((format!("all knobs at {pos}"), (1..=REGLER).map(|n| (n, pos)).collect()));
        for nr in 1..=NAMEN.len() { stellungen.push((format!("knob {nr} ({}) at {pos}, the rest at the fill", NAMEN[nr - 1]), vec![(nr, pos)])); }
    }
    // the loop at full strength: unity shifters (the loop then regenerates the most), every band open, Feedback at the top, Size at both ends
    for size in [0.0f32, 1.0] {
        stellungen.push((format!("hot loop, Size {size}"), vec![(PITCH_A, AUS), (PITCH_B, AUS), (LOW, 1.0), (MID, 1.0), (HIGH, 1.0), (FEEDBACK, 0.94), (3, size)]));
        stellungen.push((format!("frozen, hot loop, Size {size}"), vec![(PITCH_A, AUS), (LOW, 1.0), (MID, 1.0), (HIGH, 1.0), (FEEDBACK, 0.94), (3, size), (FREEZE, 1.0)]));
    }
    for (name, x) in &quellen {
        let mut groesste = 0.0f32;
        for (st, k) in &stellungen {
            let mut p = lade(k);
            let y = lauf(&mut p, x);
            let s = spitze(&y);
            groesste = groesste.max(s);
            assert!(s <= 4.0, "{name}, {st}: peak {s} outside +-4");
        }
        println!("MESS fx-hall-schimmer extremes, {name}: largest peak over {} settings {groesste:.3}", stellungen.len());
    }
}

// --------------------------------------------------------------------------------------------------------- measured properties
/// level (dB) of one frequency in a Hann window of n samples at `von`
fn pegel_bei(y: &[f32], von: usize, n: usize, f: f64) -> f64 {
    let (mut re, mut im) = (0.0f64, 0.0f64);
    for i in 0..n {
        let w = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos();
        let ph = std::f64::consts::TAU * f * i as f64 / SR as f64;
        re += y[von + i] as f64 * w * ph.cos();
        im += y[von + i] as f64 * w * ph.sin();
    }
    10.0 * ((re * re + im * im) * 16.0 / (n as f64).powi(2)).max(1e-30).log10()
}

/// dominant frequency (Hz) over 150 .. 9000 Hz of a Hann window: a coarse scan in 1/6 semitone steps, then 1 cent steps around the best
fn gipfel(y: &[f32], von: usize, n: usize) -> (f64, f64) {
    let mut grob = (0.0, -300.0);
    let mut f = 150.0f64;
    while f < 9000.0 {
        let l = pegel_bei(y, von, n, f);
        if l > grob.1 { grob = (f, l); }
        f *= 2f64.powf(1.0 / 72.0);
    }
    let mut fein = grob;
    for c in -20..=20 {
        let f = grob.0 * 2f64.powf(c as f64 / 1200.0);
        let l = pegel_bei(y, von, n, f);
        if l > fein.1 { fein = (f, l); }
    }
    fein
}

fn cent(f: f64, ziel: f64) -> f64 { 1200.0 * (f / ziel).log2() }

/// a 0.5 s burst of a 440 Hz sine, then silence
fn stoss(sekunden: usize) -> Vec<f32> {
    let mut x = sinus(440.0, 24_000, 0.3);
    x.extend(vec![0.0; sekunden * 48_000]);
    x
}

#[test]
fn quinte_pro_runde() {
    // Pitch A and B both at +7 semitones, Feedback 0.8, every band open: the dominant frequency of the tail rises by a fifth per round trip.
    // The 440 Hz burst is heard first, then 659.3 Hz (one shift), then 987.8 Hz (two shifts)
    let mut p = lade(&nass(&[(PITCH_A, QUINTE), (PITCH_B, QUINTE), (LOW, 1.0), (MID, 1.0), (HIGH, 1.0), (FEEDBACK, 0.8)]));
    let y: Vec<f32> = lauf(&mut p, &stoss(8)).iter().map(|v| v.0).collect();
    let spitzen: Vec<(f64, f64)> = (0..6).map(|k| gipfel(&y, k * 24_000, 24_000)).collect();
    let text: Vec<String> = spitzen.iter().map(|(f, l)| format!("{f:.1} Hz ({l:.0} dB)")).collect();
    println!("MESS fx-hall-schimmer fifth per round, windows of 0.5 s: {}", text.join(", "));
    let (f1, f2) = (659.255, 987.767);
    let e1 = spitzen.iter().map(|(f, _)| cent(*f, f1).abs()).fold(f64::MAX, f64::min);
    let e2 = spitzen.iter().map(|(f, _)| cent(*f, f2).abs()).fold(f64::MAX, f64::min);
    println!("MESS fx-hall-schimmer fifth per round: closest window to 659.3 Hz {e1:.1} cent, to 987.8 Hz {e2:.1} cent");
    assert!(e1 < 10.0 && e2 < 10.0, "tail peaks {e1} and {e2} cent away from 659.3 and 987.8 Hz");
}

#[test]
fn oktave_pro_runde() {
    // +12 semitones: 440 Hz, then 880 Hz, then 1760 Hz, each within 10 cent
    let mut p = lade(&nass(&[(PITCH_A, OKTAVE), (PITCH_B, OKTAVE), (LOW, 1.0), (MID, 1.0), (HIGH, 1.0), (FEEDBACK, 0.8)]));
    let y: Vec<f32> = lauf(&mut p, &stoss(8)).iter().map(|v| v.0).collect();
    let spitzen: Vec<(f64, f64)> = (0..6).map(|k| gipfel(&y, k * 24_000, 24_000)).collect();
    let text: Vec<String> = spitzen.iter().map(|(f, l)| format!("{f:.1} Hz ({l:.0} dB)")).collect();
    println!("MESS fx-hall-schimmer octave per round, windows of 0.5 s: {}", text.join(", "));
    let e = |ziel: f64| spitzen.iter().map(|(f, _)| cent(*f, ziel).abs()).fold(f64::MAX, f64::min);
    let (e1, e2) = (e(880.0), e(1760.0));
    println!("MESS fx-hall-schimmer octave per round: closest window to 880 Hz {e1:.1} cent, to 1760 Hz {e2:.1} cent");
    assert!(e1 < 10.0 && e2 < 10.0, "tail peaks {e1} and {e2} cent away from 880 and 1760 Hz");
}

#[test]
fn pitch_kill_stoppt_den_aufstieg() {
    // Feedback in the top zone (above 0.95): the shifters are bypassed, the tail keeps its pitch; just below it the tail climbs
    let oben = |fb: f32| {
        let mut p = lade(&nass(&[(PITCH_A, OKTAVE), (PITCH_B, OKTAVE), (LOW, 1.0), (MID, 1.0), (HIGH, 1.0), (FEEDBACK, fb)]));
        let y: Vec<f32> = lauf(&mut p, &stoss(6)).iter().map(|v| v.0).collect();
        // the energy of the 440 Hz line against the octave line, 1.5 .. 3 s after the burst
        (pegel_bei(&y, 72_000, 72_000, 440.9), pegel_bei(&y, 72_000, 72_000, 881.8))
    };
    let (u440, u880) = oben(0.9);
    let (k440, k880) = oben(1.0);
    println!("MESS fx-hall-schimmer pitch kill: Feedback 0.9: 440 Hz {u440:.0} dB, 880 Hz {u880:.0} dB; Feedback 1.0: 440 Hz {k440:.0} dB, 880 Hz {k880:.0} dB");
    assert!(u880 > u440, "below the zone the tail should climb to the octave");
    assert!(k440 > k880 + 10.0, "in the zone the tail should stay on 440 Hz");
}

/// level (dB) of the left side over a window of the tail, in seconds
fn fenster(y: &[(f32, f32)], von: f32, bis: f32) -> f32 { db(rms(&y[(von * SR) as usize..(bis * SR) as usize])) }

#[test]
fn baender_bestimmen_den_rueckweg() {
    // a 1 kHz burst: with only the Mid level open the tail is fed back and sustains; with only Low or only High open the loop gets almost
    // nothing (the band split sits at 250 Hz and 2.5 kHz), so the tail is far lower. Measured 1 .. 2 s after the burst
    let mut x = sinus(1000.0, 24_000, 0.3);
    x.extend(vec![0.0; 4 * 48_000]);
    let pegel = |l: f32, m: f32, h: f32| {
        let mut p = lade(&nass(&[(PITCH_A, OKTAVE), (PITCH_B, OKTAVE), (LOW, l), (MID, m), (HIGH, h), (FEEDBACK, 0.8)]));
        fenster(&lauf(&mut p, &x), 2.0, 3.0)
    };
    let (nur_mid, nur_low, nur_high) = (pegel(0.0, 1.0, 0.0), pegel(1.0, 0.0, 0.0), pegel(0.0, 0.0, 1.0));
    println!("MESS fx-hall-schimmer bands on a 1 kHz burst, tail 2 .. 3 s: Mid only {nur_mid:.1} dB, Low only {nur_low:.1} dB, High only {nur_high:.1} dB");
    assert!(nur_mid > nur_low + 8.0 && nur_mid > nur_high + 8.0, "the band that holds the tone must dominate: {nur_mid} / {nur_low} / {nur_high}");
}

#[test]
fn freeze_haelt_die_fahne() {
    // Freeze after 1.5 s: the input is muted and the loop holds. From 4 s on (the time the tail needs to settle into the loop's own modes) the
    // 1 s levels stay within a 4 dB band over the next ten seconds, where the plain RT60 of 60 s would lose 10 dB; a new burst after the
    // switch (1 kHz) does not appear in the tail
    let mut x = stoss(18);
    let mut zweit = sinus(1000.0, 24_000, 0.3);
    zweit.extend(vec![0.0; 6 * 48_000]);
    let zweit_ab = 6 * 48_000;
    x[zweit_ab..zweit_ab + zweit.len()].iter_mut().zip(&zweit).for_each(|(a, b)| *a += b);
    let mut p = lade(&nass(&[(PITCH_A, OKTAVE), (PITCH_B, OKTAVE), (LOW, 1.0), (MID, 1.0), (HIGH, 1.0), (FEEDBACK, 0.8)]));
    let mut y = lauf(&mut p, &x[..72_000]);
    p.setze_regler(FREEZE, 1.0);
    y.extend(lauf(&mut p, &x[72_000..]));
    let sek: Vec<f32> = (4..14).map(|s| fenster(&y, s as f32, s as f32 + 1.0)).collect();
    let (lo, hi) = (sek.iter().cloned().fold(f32::MAX, f32::min), sek.iter().cloned().fold(f32::MIN, f32::max));
    println!("MESS fx-hall-schimmer freeze hold, 1 s levels from 4 s to 14 s: {:?} dB; spread {:.1} dB, end against 4 s {:+.1} dB",
             sek.iter().map(|v| (v * 10.0).round() / 10.0).collect::<Vec<_>>(), hi - lo, sek[9] - sek[0]);
    assert!(hi - lo < 4.0, "the frozen tail moves by {} dB over ten seconds", hi - lo);
    assert!(sek[9] - sek[0] > -3.0, "the frozen tail lost {} dB", sek[0] - sek[9]);
    let l: Vec<f32> = y.iter().map(|v| v.0).collect();
    let (a, b) = (pegel_bei(&l, 8 * 48_000, 48_000, 1000.0), pegel_bei(&l, 8 * 48_000, 48_000, 440.9));
    println!("MESS fx-hall-schimmer freeze input mute: 1 s after a 1 kHz burst sent into the frozen hall, 1 kHz {a:.0} dB against 440 Hz {b:.0} dB");
    assert!(a < b - 20.0, "the muted input leaks: {a} dB at 1 kHz against {b} dB");
}

// ---------------------------------------------------------------------------------------------------------------- real time
fn ohne_allokation() {
    let x = rauschen(96_000, 0.5);
    let vor = anforderungen();
    let mut p = lade(&[]);
    assert!(anforderungen() > vor, "positive control: the translation must allocate");
    let start = anforderungen();
    let mut summe = 0.0f32;
    for (i, v) in x.iter().enumerate() {
        let i = i as u32;
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % 12, (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, *v);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

#[test]
fn hall_schimmer_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(MIX, 0.7), (PITCH_A, OKTAVE), (PITCH_B, QUINTE), (FEEDBACK, 0.8), (LOW, 1.0), (MID, 1.0), (HIGH, 1.0)]);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-hall-schimmer ...` lines); guards later drift, not the first version
    render_hilfe::pin_start("fx-hall-schimmer", HALL, &render_hilfe::panel_start("fx-hall-schimmer"), 0xaf1cdf6c47a61700);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-hall-schimmer", HALL, &[(None, 0xb15203c3fb31a918), (Some(0.2), 0x3993710d37dce671), (Some(0.8), 0x5f4a3b8ff5712b15)]);
}

// ---------------------------------------------------------------------------------------------------------------------------- cost
#[test]
fn kosten_bei_48_khz() {
    // the fastest of 40 blocks of a quarter second: a busy host slows single blocks down, never speeds one up
    let x = rauschen(12_000, 0.4);
    let mut p = lade(&[]);
    let mut s = 0.0f32;
    let mut best = f64::MAX;
    for _ in 0..40 {
        let a = std::time::Instant::now();
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        best = best.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
    }
    println!("MESS cost fx-hall-schimmer: {best:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", best * SR as f64 / 1e7);
}
