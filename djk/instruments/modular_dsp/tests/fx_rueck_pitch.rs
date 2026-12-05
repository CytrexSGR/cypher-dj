//! Cypher device "Reverse Shards" (demos/fx-rueck-pitch.json), built by `build_rueck_pitch.py`: two reverse delay voices, each followed by a pitch
//! shifter with the feedback closed behind the shifter, a balance control, an FDN reverb and the global mix.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, every knob at
//! its minimum and at its maximum (together and alone) stays finite and inside +-4 for pink noise and a 60 Hz sine, no allocation in the
//! real-time path, reset renders like fresh, the stored render fingerprints at three settings, and four measured properties:
//! the reverse swell (a decaying burst comes back with a rising envelope), the cascade (a fifth up per repeat: 659 Hz then 988 Hz from a 440 Hz
//! sine), the reverb decay (RT60 at the Decay knob of 2 s) and the octave switch (+1200 cent on both voices).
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
const GRAPH: &str = include_str!("../demos/fx-rueck-pitch.json");
const NAMEN: [&str; 13] = ["In", "Out", "Mix", "Balance", "Pitch A", "Pitch B", "Delay A", "Delay B", "Feedback A", "Feedback B", "Reverb Mix",
                           "Decay", "Octave up"];
// knob numbers
const MIX: usize = 3;
const BALANCE: usize = 4;
const PITCH_A: usize = 5;
const DELAY_A: usize = 7;
const FB_A: usize = 9;
const REVMIX: usize = 11;
const DECAY: usize = 12;
const OKTAVE: usize = 13;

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

fn lauf_mono(p: &mut Programm, x: &[f32]) -> Vec<f32> { lauf(p, x, x).into_iter().map(|(l, _)| l).collect() }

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

/// Amplitude of the Hann-windowed 1 s slice of `y` at `f` Hz
fn pegel_bei(y: &[f32], von: usize, f: f64) -> f64 {
    let n = 48_000;
    let w = std::f64::consts::TAU * f / SR as f64;
    let (mut re, mut im) = (0.0, 0.0);
    for i in 0..n {
        let h = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos();
        re += y[von + i] as f64 * h * (w * i as f64).cos();
        im += y[von + i] as f64 * h * (w * i as f64).sin();
    }
    (re * re + im * im).sqrt() / n as f64
}

/// Power centroid (Hz) of the Hann-windowed 1 s slice at `von` within `mitte` +-`halb` Hz: the pitch shifter splits a shifted sine into a line pair
/// about its window rate apart, so the centroid, not the single peak, is the pitch of a repeat
fn schwerpunkt(y: &[f32], von: usize, mitte: f64, halb: f64) -> f64 {
    let punkte: Vec<(f64, f64)> = (0..=(2.0 * halb / 0.25) as usize).map(|j| {
        let f = mitte - halb + j as f64 * 0.25;
        (f, pegel_bei(y, von, f).powi(2))
    }).collect();
    let (summe, gewichtet) = punkte.iter().fold((0.0, 0.0), |(s, g), (f, p)| (s + p, g + f * p));
    gewichtet / summe
}

fn cent(ist: f64, soll: f64) -> f64 { 1200.0 * (ist / soll).log2() }

/// the shared checks of the device: load, 0.5 fill, names, audible at the defaults, every knob acts
#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 23, "the limiter look-ahead (0.5 ms) is the only latency");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut namen: Vec<(usize, &str)> = p.regler_namen.iter().map(|(k, s)| (*k, s.as_str())).collect();
    namen.sort();
    let n: Vec<&str> = namen.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    let (l, r) = (rosa(150_000, 0.5, 11), rosa(150_000, 0.5, 12));
    let y = lauf(&mut lade(&[]), &l, &r);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-rueck-pitch defaults: rms {db:.1} dB");
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    // every knob acts: knob 0 against 1, the others at the 0.5 fill
    for nr in 1..=NAMEN.len() {
        let (a, b) = (lauf(&mut lade(&[(nr, 0.0)]), &l, &r), lauf(&mut lade(&[(nr, 1.0)]), &l, &r));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-rueck-pitch knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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

/// Reverse swell: balance on voice A, Time 500 ms, no pitch, no feedback, no reverb, wet only. A burst of noise with a falling envelope
/// (time constant 60 ms, 250 ms long) must come back mirrored: its loudest part last, the output envelope rising toward it.
#[test]
fn rueckwaerts_schwell() {
    let n = 3 * 48_000;
    let burst: Vec<f32> = rauschen(n, 0.8, 41).iter().enumerate()
        .map(|(i, v)| if i < 12_000 { v * (-(i as f32) / (0.060 * SR)).exp() } else { 0.0 }).collect();
    let k = [(BALANCE, 0.0), (MIX, 1.0), (REVMIX, 0.0), (FB_A, 0.0), (DELAY_A, knopf(DELAY_A, 500.0))];
    let y = lauf_mono(&mut lade(&k), &burst);
    // 25 ms envelope of the output
    let blk = 1200;
    let env: Vec<f32> = y.chunks(blk).map(|c| (c.iter().map(|v| v * v).sum::<f32>() / c.len() as f32).sqrt()).collect();
    let (imax, emax) = env.iter().enumerate().fold((0, 0.0f32), |m, (i, v)| if *v > m.1 { (i, *v) } else { m });
    // energy of the 100 ms ahead of the peak against the 100 ms before that
    let e = |von: usize, n: usize| env[von..von + n].iter().map(|v| v * v).sum::<f32>();
    let (naher, ferner) = (e(imax - 4, 4), e(imax - 8, 4));
    let anstieg_db = 10.0 * (naher / ferner.max(1e-12)).log10();
    // the swell ends where the burst began: Time (500 ms) after the segment start, plus the half window of the pitch stage (25 ms)
    let ende = y.iter().take(30_000).rposition(|v| v.abs() > 0.02).unwrap() as f64 / SR as f64;
    println!("MESS reverse swell: output peak {emax:.3}, rise {anstieg_db:.1} dB in the 100 ms before the peak, swell ends at {:.1} ms", ende * 1000.0);
    assert!(anstieg_db > 15.0, "the envelope does not rise toward its peak ({anstieg_db} dB)");
    assert!((ende - 0.525).abs() < 0.004, "the swell ends at {ende} s, expected 0.525 s");
}

/// Cascade: voice A at +700 cent with feedback 0.7 on a 440 Hz sine: the first repeat sits a fifth up (659 Hz), the second two fifths up (988 Hz).
#[test]
fn kaskade_quinte_pro_wiederholung() {
    let x = sinus(440.0, 8 * 48_000, 0.5);
    let k = [(BALANCE, 0.0), (MIX, 1.0), (REVMIX, 0.0), (PITCH_A, knopf(PITCH_A, 700.0)), (FB_A, knopf(FB_A, 0.7)),
             (DELAY_A, knopf(DELAY_A, 500.0))];
    let y = lauf_mono(&mut lade(&k), &x);
    let von = 5 * 48_000;
    let (f1, f2) = (440.0 * 2f64.powf(7.0 / 12.0), 440.0 * 2f64.powf(14.0 / 12.0));
    let (m1, m2) = (schwerpunkt(&y, von, f1, 30.0), schwerpunkt(&y, von, f2, 30.0));
    let energie = |mitte: f64| (0..=240).map(|j| pegel_bei(&y, von, mitte - 30.0 + j as f64 * 0.25).powi(2)).sum::<f64>();
    let (e0, e1, e2) = (energie(440.0), energie(f1), energie(f2));
    println!("MESS cascade: first repeat {m1:.2} Hz ({:+.1} cent from {f1:.2}), second {m2:.2} Hz ({:+.1} cent from {f2:.2})", cent(m1, f1), cent(m2, f2));
    println!("MESS cascade levels re first repeat: 440 Hz {:.1} dB, second repeat {:.1} dB", 10.0 * (e0 / e1).log10(), 10.0 * (e2 / e1).log10());
    assert!(cent(m1, f1).abs() < 10.0, "first repeat is not a fifth up");
    assert!(cent(m2, f2).abs() < 10.0, "second repeat is not two fifths up");
    assert!(e0 < 1e-3 * e1, "the unshifted 440 Hz must not come back (Mix 1)");
    assert!(e2 > 0.03 * e1 && e2 < e1, "the second repeat must be there and weaker than the first");
}

/// Reverb decay: voice A with a 20 ms segment, no pitch, no feedback, Reverb 100 %, Decay knob at 2 s: after a noise burst the energy decay
/// (Schroeder backward integral, T30 doubled) is 2 s within +-20 %.
#[test]
fn hall_abklingzeit() {
    let n = 12 * 48_000;
    let burst: Vec<f32> = rauschen(n, 0.5, 51).iter().enumerate().map(|(i, v)| if i < 24_000 { *v } else { 0.0 }).collect();
    let k = [(BALANCE, 0.0), (MIX, 1.0), (REVMIX, 1.0), (FB_A, 0.0), (DELAY_A, 0.0), (DECAY, knopf(DECAY, 2.0))];
    let y = lauf_mono(&mut lade(&k), &burst);
    let von = 24_000 + 4_000;
    let mut summe = 0.0f64;
    let mut kurve: Vec<f64> = y[von..].iter().rev().map(|v| { summe += (*v as f64) * (*v as f64); summe }).collect();
    kurve.reverse();
    let db: Vec<f64> = kurve.iter().map(|e| 10.0 * (e / kurve[0]).log10()).collect();
    let t = |pegel: f64| db.iter().position(|d| *d < pegel).expect("curve does not reach the level") as f64 / SR as f64;
    let rt60 = 2.0 * (t(-35.0) - t(-5.0));
    println!("MESS reverb decay: T30 doubled {rt60:.2} s at Decay 2 s");
    assert!(rt60 > 1.6 && rt60 < 2.4, "RT60 {rt60} outside 1.6 .. 2.4 s");
}

/// Octave switch: on, both voices move +1200 cent; a 440 Hz sine on voice A (Pitch 0) comes out at 880 Hz, and on voice B too.
#[test]
fn oktavschalter() {
    let x = sinus(440.0, 4 * 48_000, 0.5);
    for (stimme, bal, pitch) in [("A", 0.0f32, 5usize), ("B", 1.0, 6)] {
        let k = [(BALANCE, bal), (MIX, 1.0), (REVMIX, 0.0), (FB_A, 0.0), (10, 0.0), (OKTAVE, 1.0), (pitch, 0.5)];
        let y = lauf_mono(&mut lade(&k), &x);
        let f = frequenz(&y, 2 * 48_000, 880.0, 25.0);
        println!("MESS octave switch voice {stimme}: {f:.2} Hz ({:+.1} cent from 880)", cent(f, 880.0));
        assert!(cent(f, 880.0).abs() < 10.0, "voice {stimme} is not an octave up");
    }
}

/// Mix 0 is the dry input: at In 0 dB and Out 0 dB it comes out unchanged, delayed by the limiter's look-ahead of 23 samples
#[test]
fn mix_null_ist_der_trockene_eingang() {
    let x = rosa(60_000, 0.4, 91);
    let y = lauf(&mut lade(&[(MIX, 0.0)]), &x, &x);
    let d = (23..x.len()).fold(0.0f32, |m, i| m.max((y[i].0 - x[i - 23]).abs()).max((y[i].1 - x[i - 23]).abs()));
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
fn rueck_pitch_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let (l, r) = (rauschen(60_000, 0.5, 81), rauschen(60_000, 0.5, 82));
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(1, 0.6), (3, 0.9), (5, 0.7), (6, 0.2), (9, 0.8), (10, 0.7), (11, 0.4), (13, 1.0)]);
    let erst = bits(lauf(&mut p, &l, &r));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &l, &r)), "a reset must render like a fresh graph");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-rueck-pitch ...` lines); guards later drift, not the first version
    render_hilfe::pin_start("fx-rueck-pitch", GRAPH, &render_hilfe::panel_start("fx-rueck-pitch"), 0xd42fc55e91983f2f);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-rueck-pitch", GRAPH, &[(None, 0x220c3878c3968b3b), (Some(0.2), 0x82a834aaf41221d8), (Some(0.8), 0xd09221c9450040a1)]);
}

#[test]
fn kosten_bei_48_khz() {
    // the cost at the panel start table, two seconds of pink noise through the per-sample path; best of five fresh runs (the fastest is the least disturbed)
    let x = rosa(96_000, 0.4, 7);
    let (mut ns, mut s) = (f64::MAX, 0.0f32);
    for _ in 0..5 {
        let mut p = lade(&render_hilfe::panel_start("fx-rueck-pitch"));
        let a = std::time::Instant::now();
        let mut sum = 0.0f32;
        for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); sum += l + r; }
        let t = a.elapsed().as_nanos() as f64 / x.len() as f64;
        if t < ns { ns = t; s = sum; }
    }
    println!("MESS cost fx-rueck-pitch defaults: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (best of 5, checksum {s:.1})", ns * SR as f64 / 1e7);
}
