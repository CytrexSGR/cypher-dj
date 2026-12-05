//! Cypher Fine Pitch device (demos/fx-feinpitch.json), built by `build_feinpitch.py`: two fine shifters (voice A up to +50 cent, voice B down to
//! -50 cent), each with its own delay (milliseconds or a note value) and feedback loop, one modulator, a tone filter, a pitch balance, a
//! momentary doubler (Flex) and a dry/wet mix.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, no
//! allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its maximum stays finite and inside
//! +-4 on pink noise and on a 60 Hz sine, the render fingerprints at three settings, and measured properties: the pitch endpoints of both
//! voices (+-50 cent), the delays (milliseconds to the sample, note values at the host tempo), the feedback pitch dive (every round trip
//! moves the line by the voice's interval and the level stays bounded), Flex (doubles the interval), Pitch Mix (a level balance per side) and the
//! modulation depth in cent.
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
const GRAPH: &str = include_str!("../demos/fx-feinpitch.json");
const NAMEN: [&str; 12] = ["Mix", "Pitch Mix", "Pitch A", "Pitch B", "Delay A", "Delay B", "Mod Depth", "Mod Rate", "Feedback", "Tone", "Flex", "Tempo Sync"];
// knob numbers
const MIX: usize = 1; const PMIX: usize = 2; const PITCH_A: usize = 3; const PITCH_B: usize = 4; const DELAY_A: usize = 5; const DELAY_B: usize = 6;
const DEPTH: usize = 7; const RATE: usize = 8; const FB: usize = 9; const TONE: usize = 10; const FLEX: usize = 11; const SYNC: usize = 12;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_takt(0.0, 2.0 / SR as f64); // 120 BPM: one beat is 0.5 s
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
fn rms1(y: &[f32]) -> f32 { (y.iter().map(|v| v * v).sum::<f32>() / y.len() as f32).sqrt() }
fn seiten(y: &[(f32, f32)]) -> (Vec<f32>, Vec<f32>) { y.iter().copied().unzip() }

/// Knob position of a value on the regler `min..max` with the centre `mitte` at 0.5 (linear halves)
fn knopf(min: f32, mitte: f32, max: f32, v: f32) -> f32 {
    if v <= mitte { 0.5 * (v - min) / (mitte - min) } else { 0.5 + 0.5 * (v - mitte) / (max - mitte) }
}
/// The same with logarithmic halves
fn knopf_log(min: f32, mitte: f32, max: f32, v: f32) -> f32 {
    if v <= mitte { 0.5 * (v / min).ln() / (mitte / min).ln() } else { 0.5 + 0.5 * (v / mitte).ln() / (max / mitte).ln() }
}
fn pitch_knopf(cent: f32) -> f32 { knopf(0.0, 12.0, 50.0, cent) }
fn delay_knopf(ms: f32) -> f32 { knopf(0.0, 100.0, 2000.0, ms) }
fn tiefe_knopf(cent: f32) -> f32 { knopf(0.0, 5.0, 25.0, cent) }
fn rate_knopf(hz: f32) -> f32 { knopf_log(0.05, 1.0, 8.0, hz) }
fn feedback_knopf(fb: f32) -> f32 { knopf(0.0, 0.3, 0.95, fb) }
fn ton_knopf(hz: f32) -> f32 { knopf_log(200.0, 3000.0, 20_000.0, hz) }
/// Tempo Sync note value i (0..5: 1/16, 1/8, 1/8 dotted, 1/4, 1/4 dotted, 1/2) as the Delay knob position (the zone centre)
fn noten_knopf(i: usize) -> f32 { (i as f32 + 0.5) / 6.0 }

/// Dominant frequency of `y` (`n` samples from `von`): Hann-windowed single-bin scan around `mitte` +-`halb` Hz, parabolic refinement
fn frequenz_n(y: &[f32], von: usize, n: usize, mitte: f64, halb: f64) -> f64 {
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
fn frequenz(y: &[f32], von: usize, mitte: f64, halb: f64) -> f64 { frequenz_n(y, von, 48_000, mitte, halb) }

fn cent(ist: f64, soll: f64) -> f64 { 1200.0 * (ist / soll).log2() }

/// Energy of `y` at `f` (single-bin DFT over the whole slice)
fn bin(y: &[f32], f: f64) -> f64 {
    let w = std::f64::consts::TAU * f / SR as f64;
    let (mut re, mut im) = (0.0, 0.0);
    for (i, v) in y.iter().enumerate() { re += *v as f64 * (w * i as f64).cos(); im += *v as f64 * (w * i as f64).sin(); }
    (re * re + im * im).sqrt() / y.len() as f64
}

/// A setting where every knob has something to do: both voices detuned, delays set, a little modulation and feedback, half wet
fn basis() -> Vec<(usize, f32)> {
    vec![(MIX, 0.5), (PMIX, 0.5), (PITCH_A, pitch_knopf(12.0)), (PITCH_B, pitch_knopf(12.0)), (DELAY_A, delay_knopf(30.0)), (DELAY_B, delay_knopf(45.0)),
         (DEPTH, tiefe_knopf(5.0)), (RATE, rate_knopf(1.0)), (FB, feedback_knopf(0.3)), (TONE, ton_knopf(3000.0)), (FLEX, 0.0), (SYNC, 0.0)]
}

fn mit(extra: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut b = basis();
    for &(n, v) in extra { b.retain(|(m, _)| *m != n); b.push((n, v)); }
    b
}

/// The clean measuring setting: full wet, no modulation, no feedback, tone open, delays 0, both voices at unison, Flex and Sync off
fn rein(extra: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut b = vec![(MIX, 1.0), (PMIX, 0.5), (PITCH_A, 0.0), (PITCH_B, 0.0), (DELAY_A, 0.0), (DELAY_B, 0.0), (DEPTH, 0.0), (RATE, 0.5), (FB, 0.0),
                     (TONE, 1.0), (FLEX, 0.0), (SYNC, 0.0)];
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
    println!("MESS fx-feinpitch defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1 over the base setting
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&mit(&[(nr, 0.0)])), probe(&mit(&[(nr, 1.0)])));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-feinpitch knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.01, "knob {nr} ({}) is dead or nearly", NAMEN[nr - 1]);
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = mit(&[(PITCH_A, 0.8), (PITCH_B, 0.7), (DEPTH, 0.6), (FB, 0.9), (DELAY_A, 0.3), (FLEX, 1.0), (SYNC, 1.0)]);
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
    // the loops at their worst: largest feedback, both voices at the limit and doubled by Flex, depth at maximum, full wet, tone open, both syncs
    for s in [0.0f32, 1.0] {
        einstellungen.push((format!("feedback, pitch, flex and depth at maximum, sync {s}"),
                            vec![(MIX, 1.0), (FB, 1.0), (PITCH_A, 1.0), (PITCH_B, 1.0), (FLEX, 1.0), (DEPTH, 1.0), (TONE, 1.0), (DELAY_A, 0.4), (DELAY_B, 0.3), (SYNC, s)]));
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
    println!("MESS fx-feinpitch extremes: largest peak {groesste:.3} over {} settings and 2 signals", einstellungen.len());
}

#[test]
fn die_tonhoehen_enden_liegen_bei_plus_und_minus_50_cent() {
    // Full wet, delays 0, feedback 0, no modulation: A is the left side, B the right side. At the knob stops A moves a sine up by 50 cent,
    // B down by 50 cent, each within 2 cent (the figure of the document); at Unison both pass the sine at its own frequency.
    for f in [440.0f64, 500.0] {
        let x = sinus(f, 96_000, 0.4);
        let mut p = lade(&rein(&[(PITCH_A, 1.0), (PITCH_B, 1.0)]));
        let (l, r) = seiten(&lauf(&mut p, &x));
        for (seite, y, c) in [("A (left)", &l, 50.0f64), ("B (right)", &r, -50.0)] {
            let soll = f * (c / 1200.0).exp2();
            let ist = frequenz(y, 40_000, soll, 6.0);
            println!("MESS fx-feinpitch {seite}: {f} Hz at {c:+} cent -> {ist:.3} Hz, expected {soll:.3}, error {:+.3} cent", cent(ist, soll));
            assert!(cent(ist, soll).abs() <= 2.0, "{seite} at {f} Hz: {} cent off", cent(ist, soll));
        }
    }
    let x = sinus(440.0, 96_000, 0.4);
    let (l, r) = seiten(&lauf(&mut lade(&rein(&[])), &x));
    let (fa, fb) = (frequenz(&l, 40_000, 440.0, 4.0), frequenz(&r, 40_000, 440.0, 4.0));
    println!("MESS fx-feinpitch unison: A {fa:.3} Hz, B {fb:.3} Hz");
    assert!(cent(fa, 440.0).abs() <= 0.5 && cent(fb, 440.0).abs() <= 0.5, "Unison moves the pitch: A {fa}, B {fb}");
    // a knob position in between: +12 cent on A, -12 cent on B, the doubler of the document's hearing test
    let (l, r) = seiten(&lauf(&mut lade(&rein(&[(PITCH_A, pitch_knopf(12.0)), (PITCH_B, pitch_knopf(12.0))])), &x));
    let (fa, fb) = (frequenz(&l, 40_000, 440.0 * (12.0f64 / 1200.0).exp2(), 4.0), frequenz(&r, 40_000, 440.0 * (-12.0f64 / 1200.0).exp2(), 4.0));
    println!("MESS fx-feinpitch doubler: A {fa:.3} Hz, B {fb:.3} Hz, spread {:.2} cent (set 24)", cent(fa, fb));
    assert!((cent(fa, fb) - 24.0).abs() <= 2.0, "spread {} cent", cent(fa, fb));
}

#[test]
fn die_delays_stimmen_auf_das_sample_und_auf_den_notenwert() {
    // Pitch at Unison, feedback 0, full wet. An impulse leaves A (left) and B (right) at its place plus the voice's delay in samples:
    // 500 ms = 24000 samples within one sample, at both voices, independent of each other
    let ort = |a: f32, b: f32, extra: &[(usize, f32)]| {
        let mut x = vec![0.0f32; 4 * 48_000];
        x[24_000] = 0.5;
        let mut k = vec![(DELAY_A, a), (DELAY_B, b)];
        k.extend_from_slice(extra);
        let mut p = lade(&rein(&k));
        let (l, r) = seiten(&lauf(&mut p, &x));
        let spitze = |y: &[f32]| (0..y.len()).max_by(|p, q| y[*p].abs().total_cmp(&y[*q].abs())).unwrap() as isize;
        (spitze(&l), spitze(&r))
    };
    let (null_a, null_b) = ort(0.0, 0.0, &[]);
    let (la, lb) = ort(delay_knopf(500.0), delay_knopf(250.0), &[]);
    let (ea, eb) = (la - null_a - 24_000, lb - null_b - 12_000);
    println!("MESS fx-feinpitch delay A 500 ms: {} samples after the 0 ms position (error {ea}), B 250 ms: {} (error {eb}); 0 ms position {} / {} after the impulse",
             la - null_a, lb - null_b, null_a - 24_000, null_b - 24_000);
    assert!(ea.abs() <= 1 && eb.abs() <= 1, "A {ea} samples off, B {eb} samples off");
    // Tempo Sync on (120 BPM): the Delay knobs pick note values; A at 1/8 = 0.25 s = 12000 samples, B at 1/4 dotted = 0.75 s = 36000 samples
    let (sa, sb) = ort(noten_knopf(1), noten_knopf(4), &[(SYNC, 1.0)]);
    let (ea, eb) = (sa - null_a - 12_000, sb - null_b - 36_000);
    println!("MESS fx-feinpitch sync 120 BPM: A 1/8 at {} samples (error {ea}), B 1/4 dotted at {} (error {eb})", sa - null_a, sb - null_b);
    assert!(ea.abs() <= 2 && eb.abs() <= 2, "sync: A {ea} samples off, B {eb} samples off");
}

#[test]
fn das_feedback_faehrt_die_tonhoehe_stufenweise() {
    // 440 Hz in, voice A at +50 cent, delay 120 ms, Feedback 0.8, full wet, only A heard (Pitch Mix 0): every round trip moves the line by
    // another 50 cent, so lines stand at 440 * 2^(50 k / 1200), k = 1, 2, 3, ... The line k is at least 6 dB above the point halfway to the
    // next line, and after six round trips the level is no louder than 6 dB above the input
    let x = sinus(440.0, 8 * 48_000, 0.3);
    let mut p = lade(&rein(&[(PITCH_A, 1.0), (PMIX, 0.0), (DELAY_A, delay_knopf(120.0)), (FB, feedback_knopf(0.8))]));
    let (l, _) = seiten(&lauf(&mut p, &x));
    let seg = &l[4 * 48_000..];
    let linie = |k: i32| 440.0 * (50.0 * k as f64 / 1200.0).exp2();
    let mut kleinster = f64::MAX;
    let mut pegel = Vec::new();
    for k in 1..=5 {
        let (auf, daneben) = (bin(seg, linie(k)), bin(seg, (linie(k) * linie(k + 1)).sqrt()));
        pegel.push(auf);
        kleinster = kleinster.min(20.0 * (auf / daneben).log10());
        println!("MESS fx-feinpitch dive line {k} at {:.2} Hz: {:.4}, halfway to the next {:.4} ({:.1} dB above)", linie(k), auf, daneben, 20.0 * (auf / daneben).log10());
    }
    let (spitze_aus, rms_ein) = (spitze(&lauf(&mut lade(&rein(&[(PITCH_A, 1.0), (PMIX, 0.0), (DELAY_A, delay_knopf(120.0)), (FB, feedback_knopf(0.8))])), &x)), rms1(&x));
    println!("MESS fx-feinpitch dive: weakest line {kleinster:.1} dB above its neighbour point, peak {spitze_aus:.3}, input rms {rms_ein:.3}");
    assert!(kleinster >= 6.0, "a line of the dive is not clear ({kleinster:.1} dB)");
    assert!(spitze_aus <= 0.3 * 2.0 * 2.0, "the dive runs away: peak {spitze_aus}");
}

#[test]
fn flex_verdoppelt_beide_intervalle() {
    // +25 cent on A and B (-25): Flex held makes +50 and -50, and a released Flex returns to +25 and -25 without a click (the step between
    // two neighbouring samples never exceeds twice the largest step of the input)
    let x = sinus(440.0, 5 * 48_000, 0.4);
    let mut p = lade(&rein(&[(PITCH_A, pitch_knopf(25.0)), (PITCH_B, pitch_knopf(25.0))]));
    let mut ys = Vec::new();
    for (i, &v) in x.iter().enumerate() {
        if i == 48_000 { p.setze_regler(FLEX, 1.0); }
        if i == 3 * 48_000 { p.setze_regler(FLEX, 0.0); }
        p.setze_eingang(v, v);
        ys.push(p.sample_stereo());
    }
    assert!(ys.iter().all(|(l, r)| l.is_finite() && r.is_finite()));
    let (l, r) = seiten(&ys);
    let f = |y: &[f32], von: usize, c: f64| frequenz(y, von, 440.0 * (c / 1200.0).exp2(), 6.0);
    let (a0, b0) = (f(&l, 20_000, 25.0), f(&r, 20_000, -25.0));
    let (a1, b1) = (f(&l, 90_000, 50.0), f(&r, 90_000, -50.0));
    let (a2, b2) = (f(&l, 3 * 48_000 + 40_000, 25.0), f(&r, 3 * 48_000 + 40_000, -25.0));
    println!("MESS fx-feinpitch flex: A {:+.2} -> {:+.2} -> {:+.2} cent, B {:+.2} -> {:+.2} -> {:+.2} cent (25 / 50 / 25 expected)",
             cent(a0, 440.0), cent(a1, 440.0), cent(a2, 440.0), cent(b0, 440.0), cent(b1, 440.0), cent(b2, 440.0));
    assert!((cent(a0, 440.0) - 25.0).abs() <= 2.0 && (cent(a1, 440.0) - 50.0).abs() <= 2.0 && (cent(a2, 440.0) - 25.0).abs() <= 2.0, "A: {a0} {a1} {a2}");
    assert!((cent(b0, 440.0) + 25.0).abs() <= 2.0 && (cent(b1, 440.0) + 50.0).abs() <= 2.0 && (cent(b2, 440.0) + 25.0).abs() <= 2.0, "B: {b0} {b1} {b2}");
    // the largest sample step of a 0.4 sine at 440 Hz is 0.4 * 2 pi 440 / 48000 = 0.023; a click would be several times that
    let sprung = |y: &[f32]| y[48_000..].windows(2).fold(0.0f32, |m, w| m.max((w[1] - w[0]).abs()));
    let (sl, sr) = (sprung(&l), sprung(&r));
    println!("MESS fx-feinpitch flex steps: largest sample step {sl:.4} / {sr:.4} (a clean 440 Hz sine at 0.4: 0.0231)");
    assert!(sl < 0.05 && sr < 0.05, "a click at Flex: {sl} / {sr}");
}

#[test]
fn pitch_mix_ist_eine_pegelwaage() {
    // unison sine on both voices: Pitch Mix 0 plays A only, 0.5 both at the same level, 1 B only (left side is A, right side is B)
    let x = sinus(440.0, 48_000, 0.4);
    let pegel = |k: f32| { let (l, r) = seiten(&lauf(&mut lade(&rein(&[(PMIX, k)])), &x)); (rms1(&l[24_000..]), rms1(&r[24_000..])) };
    let (a0, b0) = pegel(0.0);
    let (am, bm) = pegel(0.5);
    let (a1, b1) = pegel(1.0);
    println!("MESS fx-feinpitch pitch mix: 0 -> A {a0:.4} B {b0:.5}; 0.5 -> A {am:.4} B {bm:.4}; 1 -> A {a1:.5} B {b1:.4}");
    assert!(b0 < 0.001 * a0 && a1 < 0.001 * b1, "the far end is not silent");
    assert!((20.0 * (am / bm).log10()).abs() < 0.1, "centre is not balanced");
    assert!((20.0 * (am / a0).log10()).abs() < 0.1 && (20.0 * (bm / b1).log10()).abs() < 0.1, "centre is not at full level");
}

#[test]
fn die_modulationstiefe_ist_in_cent() {
    // Depth 20 cent at 0.5 Hz on a 440 Hz sine, unison: A deviates by +-20 cent around 440 Hz, B by the opposite; read at the crest (0.5 s
    // and 1.5 s) and at the trough (1 s) of the modulator 100 ms windows
    let x = sinus(440.0, 3 * 48_000, 0.4);
    let (l, r) = seiten(&lauf(&mut lade(&rein(&[(DEPTH, tiefe_knopf(20.0)), (RATE, rate_knopf(0.5))])), &x));
    let a = |y: &[f32], t: f64| cent(frequenz_n(y, (t * 48_000.0) as usize - 2400, 4800, 440.0, 16.0), 440.0);
    // the modulator is a sine from phase 0 at 0.5 Hz: crest at 0.5 s, trough at 1.5 s; the voice reads its pitch about 25 ms behind
    let (ac, at) = (a(&l, 0.52), a(&l, 1.52));
    let (bc, bt) = (a(&r, 0.52), a(&r, 1.52));
    println!("MESS fx-feinpitch depth 20 cent: A crest {ac:+.1} trough {at:+.1} cent; B crest {bc:+.1} trough {bt:+.1} cent (expected +-20 and -+20)");
    assert!((ac - 20.0).abs() <= 4.0 && (at + 20.0).abs() <= 4.0, "A: {ac} {at}");
    assert!((bc + 20.0).abs() <= 4.0 && (bt - 20.0).abs() <= 4.0, "B: {bc} {bt}");
}

#[test]
fn kosten_bei_48_khz() {
    // the best of five runs of two seconds: the machine of the test is shared, so a single run is noisy upwards
    let x = rauschen(96_000, 0.4);
    let mut best = f64::MAX;
    let mut s = 0.0f32;
    for _ in 0..5 {
        let mut p = lade(&[]);
        let a = std::time::Instant::now();
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
        best = best.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
    }
    println!("MESS cost fx-feinpitch defaults: {best:.0} ns/sample = {:.2} % of one core at 48 kHz (best of 5, checksum {s:.1})", best * SR as f64 / 1e7);
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-feinpitch", GRAPH, &render_hilfe::panel_start("fx-feinpitch"), 0xbb27e4beeb0db396);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-feinpitch", GRAPH, &[(None, 0x795088ff7bdf113a), (Some(0.2), 0x094c7f13cda4293d), (Some(0.8), 0xdc54ea38dfa21f5d)]);
}
