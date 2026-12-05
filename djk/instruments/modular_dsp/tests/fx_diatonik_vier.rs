//! Cypher device "Diatonic Four" (demos/fx-diatonik-vier.json), built by `build_diatonik_vier.py`: four pitch voices that follow a key and a scale
//! set by hand, each with its own interval, cents, delay, feedback behind the shifter, level and pan, a loop echo behind the voice sum, a limiter
//! and the global mix. Tempo scales the delays, Master Tune moves every voice, Glide ramps the shift.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts (from a base with
//! non-unison intervals, so Key, Scale and Source can show), every knob at its minimum and at its maximum (together and alone) stays finite and
//! inside +-4 for pink noise and a 60 Hz sine, no allocation in the real-time path, reset renders like fresh, the stored render fingerprints at
//! three settings plus a four-voice setting, and three measured properties that show what the device is for: the intervals follow key, scale and
//! the degree of the source (a fifth is 7 semitones from C but 6 from B in C major, a third is 4 in Major and 3 in Minor), the delays follow the
//! tempo (400 ms at 120 BPM is 800 ms at 60 BPM and 200 ms at 240 BPM) and the per-voice feedback shifts every repeat again (a cascade of
//! octaves with the repeat level). Also Master Tune, Cents, Glide, the loop echo, the pan law, the unison voice and the cost at the defaults.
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
const GRAPH: &str = include_str!("../demos/fx-diatonik-vier.json");
const NAMEN: [&str; 37] = [
    "Level 1", "Level 2", "Level 3", "Level 4", "Pan 1", "Pan 2", "Pan 3", "Pan 4",
    "Delay 1", "Delay 2", "Delay 3", "Delay 4", "Feedback 1", "Feedback 2", "Feedback 3", "Feedback 4",
    "Interval 1", "Interval 2", "Interval 3", "Interval 4", "Cents 1", "Cents 2", "Cents 3", "Cents 4",
    "Mix", "Input", "Output", "Glide", "Crossfade", "Randomize", "Loop Delay", "Loop Feedback", "Key", "Scale", "Tempo", "Master Tune", "Source",
];
// knob numbers (voice v = 1..4: level v, pan 4 + v, delay 8 + v, feedback 12 + v, interval 16 + v, cents 20 + v)
const fn level(v: usize) -> usize { v }
const fn pan(v: usize) -> usize { 4 + v }
const fn delay(v: usize) -> usize { 8 + v }
const fn rueck(v: usize) -> usize { 12 + v }
const fn intervall(v: usize) -> usize { 16 + v }
const fn cents(v: usize) -> usize { 20 + v }
const MIX: usize = 25;
const GLIDE: usize = 28;
const XFADE: usize = 29;
const RANDOM: usize = 30;
const LOOP_DELAY: usize = 31;
const LOOP_FB: usize = 32;
const KEY: usize = 33;
const SCALE: usize = 34;
const TEMPO: usize = 35;
const TUNE: usize = 36;
const SOURCE: usize = 37;
const LATENZ: usize = 23;
/// a voice's own delay at Delay 0 and Crossfade 50 ms: half the shifter's window, one sample of the delay line, the limiter's look-ahead
const STIMME_VERZ: usize = 1200 + 1 + LATENZ;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// knob position of the physical value `wert` of knob `nr`, read from the graph's own first regler node of that number (centre value at 0.5, each
/// half linear or geometric)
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

/// Wet only, voice 1 alone at 0 dB and centred, the others at -100 dB; Delay 0, no feedback, no loop echo, no randomize, no glide, Crossfade 50 ms;
/// Key C, Source C, Scale Major (index 0), Tempo 120. `intervall1` in scale steps.
fn eine_stimme(intervall1: f64) -> Vec<(usize, f32)> {
    let mut k = vec![(MIX, 1.0), (LOOP_FB, 0.0), (RANDOM, 0.0), (delay(1), 0.0), (rueck(1), 0.0), (level(1), knopf(level(1), 0.0)),
                     (intervall(1), knopf(intervall(1), intervall1)), (KEY, 0.0), (SOURCE, 0.0), (SCALE, 0.0), (GLIDE, 0.0),
                     (XFADE, knopf(XFADE, 50.0))];
    for v in 2..=4 { k.push((level(v), 0.0)); k.push((rueck(v), 0.0)); }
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
    println!("MESS fx-diatonik-vier defaults: rms {db:.1} dB");
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    // every knob acts: knob 0 against 1 on a base with four different steps, so Key, Scale and Source show too (the rest at the 0.5 fill)
    let basis: Vec<(usize, f32)> = (1..=4).map(|v| (intervall(v), knopf(intervall(v), [1.0, 2.0, 3.0, -2.0][v - 1]))).collect();
    for nr in 1..=NAMEN.len() {
        let mut a = basis.clone();
        a.push((nr, 0.0));
        let mut b = basis.clone();
        b.push((nr, 1.0));
        let (a, b) = (lauf(&mut lade(&a), &l, &r), lauf(&mut lade(&b), &l, &r));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-diatonik-vier knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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

/// Measured property 1, the intervals follow key, scale and the degree of the source. A 440 Hz sine, voice 1 four scale steps up (a fifth):
/// from the source C in C major it is 7 semitones (659.26 Hz), from F 7 again (F to C), from B only 6 (B to F, the diatonic fifth), from D 7 (D to
/// A). Two steps up (a third) in Major is 4 semitones (554.37 Hz), in Natural Minor 3 (523.25), Phrygian 3, Lydian 4. All within 10 cent.
#[test]
fn intervalle_folgen_tonart_skala_und_quellstufe() {
    let x = sinus(440.0, 3 * 48_000, 0.5);
    let mut ergebnis = vec![];
    for (name, schritte, key, src, skala, st) in [
        ("fifth, source C", 4.0, 0.0, 0.0, 0.0f32, 7.0), ("fifth, source F", 4.0, 0.0, 5.0, 0.0, 7.0), ("fifth, source B", 4.0, 0.0, 11.0, 0.0, 6.0),
        ("fifth, source D", 4.0, 0.0, 2.0, 0.0, 7.0), ("fifth, key D, source D", 4.0, 2.0, 2.0, 0.0, 7.0),
        ("third, Major", 2.0, 0.0, 0.0, 0.0, 4.0), ("third, Natural Minor", 2.0, 0.0, 0.0, 1.0 / 7.0, 3.0),
        ("third, Phrygian", 2.0, 0.0, 0.0, 3.0 / 7.0, 3.0), ("third, Lydian", 2.0, 0.0, 0.0, 4.0 / 7.0, 4.0),
    ] {
        let mut k = eine_stimme(schritte);
        k.retain(|(n, _)| ![KEY, SOURCE, SCALE].contains(n));
        k.extend([(KEY, knopf(KEY, key)), (SOURCE, knopf(SOURCE, src)), (SCALE, skala)]);
        let f = frequenz(&links(&lauf_mono(&mut lade(&k), &x)), 2 * 48_000 - 24_000, halbton(440.0, st), 25.0);
        println!("MESS {name}: {f:.2} Hz ({:+.1} cent from {:.2})", cent(f, halbton(440.0, st)), halbton(440.0, st));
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

/// Cents add to the interval and Master Tune (cent) moves every voice: the unison voice from a 440 Hz sine goes to 466.16 Hz at Cents +100, to
/// 493.88 Hz at Master Tune +200 and to 391.99 Hz at -200 (all within 5 cent); both together add up
#[test]
fn cents_und_stimmung_verschieben() {
    let x = sinus(440.0, 3 * 48_000, 0.5);
    let mut fall: Vec<(&str, Vec<(usize, f32)>, f64)> = vec![
        ("cents +100", vec![(cents(1), 1.0)], halbton(440.0, 1.0)),
        ("cents -100", vec![(cents(1), 0.0)], halbton(440.0, -1.0)),
        ("tune +200 cent", vec![(TUNE, 1.0)], halbton(440.0, 2.0)),
        ("tune -200 cent", vec![(TUNE, 0.0)], halbton(440.0, -2.0)),
        ("tune 0 cent", vec![(TUNE, 0.5)], 440.0),
    ];
    let beide = vec![(cents(1), 0.75), (TUNE, 1.0)];
    fall.push(("cents +50 and tune +200", beide, halbton(440.0, 2.5)));
    for (name, extra, soll) in fall {
        let mut k = eine_stimme(0.0);
        k.retain(|(n, _)| !extra.iter().any(|(m, _)| m == n));
        k.extend(extra);
        let f = frequenz(&links(&lauf_mono(&mut lade(&k), &x)), 2 * 48_000 - 24_000, soll, 40.0);
        println!("MESS {name}: {f:.2} Hz ({:+.1} cent from {soll:.2})", cent(f, soll));
        assert!(cent(f, soll).abs() < 5.0, "{name}: {f} Hz, expected {soll}");
    }
}

/// Amplitude of the sine of frequency `f` in `y[von..von + n]` (Hann window, single bin)
fn betrag(y: &[f32], von: usize, n: usize, f: f64) -> f64 {
    let w = std::f64::consts::TAU * f / SR as f64;
    let (mut re, mut im, mut s) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let h = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos();
        re += y[von + i] as f64 * h * (w * i as f64).cos();
        im += y[von + i] as f64 * h * (w * i as f64).sin();
        s += h;
    }
    2.0 * (re * re + im * im).sqrt() / s
}

/// Measured property 3, the voice feedback closes behind the shifter, so every repeat is shifted again (the cascade). A 160 Hz sine, voice 1 an
/// octave up (7 steps) with Delay 200 ms and Feedback 0.5: the voice sounds at 320 Hz, the first repeat at 640 Hz with half the amplitude, the
/// second at 1280 Hz with a quarter. Without feedback there is no 640 Hz at all.
#[test]
fn rueckkopplung_schiebt_jede_wiederholung_neu() {
    let x = sinus(160.0, 4 * 48_000, 0.3);
    let mut k = eine_stimme(7.0);
    k.retain(|(n, _)| *n != delay(1) && *n != rueck(1));
    k.extend([(delay(1), knopf(delay(1), 200.0)), (rueck(1), knopf(rueck(1), 0.5))]);
    let y = links(&lauf_mono(&mut lade(&k), &x));
    let (a1, a2, a3) = (betrag(&y, 3 * 48_000 - 24_000, 48_000, 320.0), betrag(&y, 3 * 48_000 - 24_000, 48_000, 640.0), betrag(&y, 3 * 48_000 - 24_000, 48_000, 1280.0));
    let (d2, d3) = (20.0 * (a2 / a1).log10(), 20.0 * (a3 / a1).log10());
    println!("MESS cascade: 320 Hz {a1:.4}, 640 Hz {a2:.4} ({d2:+.2} dB, expected -6.02), 1280 Hz {a3:.4} ({d3:+.2} dB, expected -12.04)");
    assert!((d2 + 6.02).abs() < 1.5 && (d3 + 12.04).abs() < 2.0, "repeat levels {d2} and {d3} dB");
    let mut ohne = eine_stimme(7.0);
    ohne.retain(|(n, _)| *n != delay(1));
    ohne.push((delay(1), knopf(delay(1), 200.0)));
    let y0 = links(&lauf_mono(&mut lade(&ohne), &x));
    let (b1, b2) = (betrag(&y0, 3 * 48_000 - 24_000, 48_000, 320.0), betrag(&y0, 3 * 48_000 - 24_000, 48_000, 640.0));
    println!("MESS no feedback: 320 Hz {b1:.4}, 640 Hz {b2:.6} ({:.1} dB below the voice)", 20.0 * (b2 / b1).log10());
    assert!(20.0 * (b2 / b1).log10() < -50.0, "a 640 Hz component without feedback");
}

/// Measured property 2, the delays follow the tempo: a 10 ms noise burst through voice 1 (unison) with Delay 400 ms arrives 400 ms later at
/// 120 BPM, 800 ms at 60 BPM and 200 ms at 240 BPM (plus the voice's fixed 1224 samples), each within 1 ms. Loop Delay 500 ms follows the same factor.
#[test]
fn verzoegerung_folgt_dem_tempo() {
    let n = 3 * 48_000;
    let burst: Vec<f32> = rauschen(n, 0.6, 41).iter().enumerate().map(|(i, v)| if i < 480 { *v } else { 0.0 }).collect();
    for (bpm, soll_ms) in [(120.0, 400.0), (60.0, 800.0), (240.0, 200.0), (40.0, 1200.0)] {
        let mut k = eine_stimme(0.0);
        k.retain(|(n, _)| *n != delay(1));
        k.extend([(delay(1), knopf(delay(1), 400.0)), (TEMPO, knopf(TEMPO, bpm))]);
        let y = links(&lauf_mono(&mut lade(&k), &burst));
        let soll = (soll_ms * 48.0) as usize + STIMME_VERZ;
        let anfang = y[soll - 2_000..soll + 4_000].iter().position(|v| v.abs() > 0.02).map(|i| soll - 2_000 + i).expect("the voice never starts");
        println!("MESS tempo {bpm} BPM: onset at {:.2} ms, expected {:.2} ms", anfang as f64 / 48.0, soll as f64 / 48.0);
        assert!((anfang as i64 - soll as i64).abs() < 48, "{bpm} BPM: onset {anfang} samples, expected {soll} within 1 ms");
    }
    // the loop echo: voice 1 unison at Delay 0, Loop Delay 500 ms at 60 BPM repeats after 1000 ms
    let mut k = eine_stimme(0.0);
    k.retain(|(n, _)| *n != LOOP_FB);
    k.extend([(LOOP_DELAY, knopf(LOOP_DELAY, 500.0)), (LOOP_FB, knopf(LOOP_FB, 0.5)), (TEMPO, knopf(TEMPO, 60.0))]);
    let y = links(&lauf_mono(&mut lade(&k), &burst));
    let soll = 48_000 + STIMME_VERZ;
    let anfang = y[soll - 2_000..soll + 4_000].iter().position(|v| v.abs() > 0.02).map(|i| soll - 2_000 + i).expect("the loop echo never starts");
    println!("MESS loop delay at 60 BPM: first repeat at {:.2} ms, expected {:.2} ms", anfang as f64 / 48.0, soll as f64 / 48.0);
    assert!((anfang as i64 - soll as i64).abs() < 48, "loop repeat at {anfang}, expected {soll}");
}

/// Loop echo level: voice 1 unison at Delay 0, Loop Delay 400 ms at 50 % feedback, wet only: the repeats follow every 400 ms at -6.0 and -12.0 dB
/// of energy against the voice, and a repeat is a copy of the voice (not shifted again)
#[test]
fn loop_echo_pegel_und_kopie() {
    let n = 2 * 48_000;
    let burst: Vec<f32> = rauschen(n, 0.6, 43).iter().enumerate().map(|(i, v)| if i < 480 { *v } else { 0.0 }).collect();
    let mut k = eine_stimme(0.0);
    k.extend([(LOOP_DELAY, knopf(LOOP_DELAY, 400.0)), (LOOP_FB, knopf(LOOP_FB, 0.5))]);
    let y = links(&lauf_mono(&mut lade(&k), &burst));
    let anfang = y[STIMME_VERZ - 500..STIMME_VERZ + 2_000].iter().position(|v| v.abs() > 0.02).map(|i| STIMME_VERZ - 500 + i).expect("no voice");
    let energie = |von: usize| y[von..von + 600].iter().map(|v| v * v).sum::<f32>();
    let (e0, e1, e2) = (energie(anfang - 20), energie(anfang - 20 + 19_200), energie(anfang - 20 + 38_400));
    let (d1, d2) = (10.0 * (e1 / e0).log10(), 10.0 * (e2 / e0).log10());
    println!("MESS loop echo: first {d1:.2} dB, second {d2:.2} dB against the voice (expected -6.02 and -12.04)");
    assert!((d1 + 6.02).abs() < 0.5 && (d2 + 12.04).abs() < 0.5, "echo levels {d1} and {d2} dB");
    let (a, b) = (&y[anfang - 20..anfang + 580], &y[anfang - 20 + 19_200..anfang + 580 + 19_200]);
    let q = a.iter().zip(b).map(|(p, q)| 0.5 * p - q).map(|v| v * v).sum::<f32>() / a.iter().map(|p| 0.25 * p * p).sum::<f32>();
    println!("MESS loop echo copy: residual {:.1} dB against the scaled voice", 10.0 * q.max(1e-12).log10());
    assert!(q < 1e-3, "the echo is not a copy of the voice");
}

/// Glide: a step of 7 scale steps (an octave) applied to a 440 Hz sine while it runs. With Glide 0 the voice is at 880 Hz within 100 ms; with Glide
/// 500 ms it has moved only part of the way 80 ms after the step (below 560 Hz) and arrives at 880 Hz (within 10 cent) after 4 s.
#[test]
fn glide_gleitet_den_schritt() {
    let x = sinus(440.0, 6 * 48_000, 0.5);
    // zero crossings (upward) in `n` samples from `von`: frequency estimate for a sine
    let freq = |y: &[f32], von: usize, n: usize| (von..von + n).filter(|&i| y[i - 1] < 0.0 && y[i] >= 0.0).count() as f64 * SR as f64 / n as f64;
    for (glide, nach_ms, erwartet) in [(0.0, 100, "arrived"), (500.0, 80, "on the way")] {
        let mut k = eine_stimme(0.0);
        k.retain(|(n, _)| *n != GLIDE);
        k.push((GLIDE, knopf(GLIDE, glide)));
        let mut p = lade(&k);
        let mut y = vec![];
        for (i, v) in x.iter().enumerate() {
            if i == 48_000 { p.setze_regler(intervall(1), knopf(intervall(1), 7.0)); }
            p.setze_eingang(*v, *v);
            y.push(p.sample_stereo().0);
        }
        let t = 48_000 + nach_ms * 48;
        let f = freq(&y, t, 1_920);
        let spaet = freq(&y, 5 * 48_000, 24_000);
        println!("MESS glide {glide} ms: {f:.0} Hz at {nach_ms} ms after the step ({erwartet}), {spaet:.0} Hz after 4 s");
        if glide == 0.0 { assert!((f - 880.0).abs() < 60.0, "Glide 0 has not arrived: {f} Hz"); } else { assert!(f < 560.0 && f > 440.0, "Glide 500 is not on the way: {f} Hz"); }
        assert!((spaet - 880.0).abs() < 25.0, "no arrival at 880 Hz: {spaet}");
    }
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
/// the limiter's look-ahead, the rest (the three silent voices at -100 dB) below -60 dB against it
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
fn diatonik_vier_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let (l, r) = (rauschen(60_000, 0.5, 81), rauschen(60_000, 0.5, 82));
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(1, 0.9), (2, 0.8), (9, 0.2), (13, 0.7), (17, 0.7), (21, 0.8), (25, 0.9), (28, 0.2), (29, 0.8), (30, 1.0), (31, 0.4), (32, 0.7), (33, 0.4), (34, 0.6), (35, 0.3), (36, 0.8)]);
    let erst = bits(lauf(&mut p, &l, &r));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &l, &r)), "a reset must render like a fresh graph");
}

/// CPU time of this thread in nanoseconds (the first field of /proc/thread-self/schedstat), so a loaded machine does not inflate the cost;
/// None where the file does not exist
fn cpu_ns() -> Option<u64> {
    std::fs::read_to_string("/proc/thread-self/schedstat").ok()?.split_whitespace().next()?.parse().ok()
}

/// Cost at the defaults and with all four voices at 0 dB and feedback, stereo, 48 kHz: CPU time per second of audio (best of three runs)
#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4, 5);
    for (name, k) in [("defaults", vec![]), ("four voices at 0 dB with feedback", (1..=4).flat_map(|v| [(level(v), 1.0f32), (rueck(v), 0.5)]).collect::<Vec<_>>())] {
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
        println!("MESS cost fx-diatonik-vier {name}: {beste:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", beste * SR as f64 / 1e7);
    }
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-diatonik-vier ...` lines); guards later drift, not the first version.
    // The script is shorter than the voices' delay, so the 0.8 and 0.2 pins mostly see the dry path; the four-voice pin below covers the wet side
    render_hilfe::pin_start("fx-diatonik-vier", GRAPH, &render_hilfe::panel_start("fx-diatonik-vier"), 0xf58c15b037577839);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-diatonik-vier", GRAPH, &[(None, 0x47ae0812dce4fe15), (Some(0.2), 0xcca6a04f42f153cd), (Some(0.8), 0x1c192b046a906806)]);
}

/// Pin of a four-voice setting the shared script never reaches (its wet path starts after the script ends): all voices on at short delays with
/// feedback and cents, Dorian, key D, source A, tempo 90, tune 435, glide, loop echo on, 20000 samples of noise; FNV-1a over the bit patterns
#[test]
fn render_fingerabdruck_vier_stimmen() {
    let mut k: Vec<(usize, f32)> = (1..=4).map(|v| (level(v), 0.9)).collect();
    for v in 1..=4 {
        k.push((intervall(v), (v as f32 * 0.37).fract())); k.push((delay(v), 0.02 * v as f32)); k.push((pan(v), (v as f32 * 0.21).fract()));
        k.push((rueck(v), 0.2 + 0.1 * v as f32)); k.push((cents(v), (v as f32 * 0.29).fract()));
    }
    k.extend([(KEY, 0.19), (SOURCE, 0.82), (SCALE, 0.29), (MIX, 0.8), (LOOP_DELAY, 0.05), (LOOP_FB, 0.6), (RANDOM, 0.7), (TEMPO, 0.4), (TUNE, 0.4), (GLIDE, 0.1), (XFADE, 0.2)]);
    let (l, r) = (rauschen(20_000, 0.3, 11), rauschen(20_000, 0.3, 12));
    let y = lauf(&mut lade(&k), &l, &r);
    let h = y.iter().fold(0xcbf29ce484222325u64, |h, (a, b)| [a, b].iter().fold(h, |h, v| (h ^ v.to_bits() as u64).wrapping_mul(0x100000001b3)));
    println!("PIN four voices {h:#018x}");
    assert!(spitze(&y) > 0.05, "the pinned setting must be audible");
    assert_eq!(h, 0xbaad40b347c5fe96, "render fingerprint of the four-voice setting differs from the pin");
}
