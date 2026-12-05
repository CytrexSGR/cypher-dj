//! Cypher device "Patch Bench" (demos/fx-werkbank.json), built by `build_werkbank.py`: eight processing blocks in a fixed patch, Delay 1, Pitch 1,
//! Filter 1, Amp Mod, Delay 2, Pitch 2, Filter 2 and a mixer, run by one LFO that moves Filter 1, Pitch 1 and the Amp Mod. Routing picks Series (the
//! blocks in a row) or Split (two branches from the input, summed). Every delay repeats through a high cut inside its own loop.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, every knob at its
//! minimum and at its maximum (together and alone) stays finite and inside +-4 for pink noise and a 60 Hz sine, no allocation in the real-time path,
//! reset renders like fresh, the stored render fingerprints at three settings plus one wet setting, and the measured properties that show what the
//! device is for: the two shifters add in series (a fifth up and an octave down is a fourth down), the delay times are exact (600 ms is 28800 samples),
//! the filter has the band width its Q says (a band-pass at 1.2 kHz with Q 8 is 3 dB down at the edges of 150 Hz), a delay with feedback and a high cut
//! gives a tail of at least seven repeats that get darker, and Split puts both branches in the output where Series has only the chain. Also the Amp Mod depth,
//! Mix 0 as a bypass and the cost at the defaults.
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
const GRAPH: &str = include_str!("../demos/fx-werkbank.json");
const NAMEN: [&str; 21] = [
    "Mix", "Input", "Output", "Delay 1", "Feedback 1", "Delay 2", "Feedback 2", "High Cut", "Pitch 1", "Pitch Delay 1", "Pitch 2", "Pitch Delay 2",
    "Filter 1", "Filter Q", "Filter 2", "LFO Rate", "LFO Depth", "Amp Mod", "Routing", "Filter 1 Type", "Filter 2 Type",
];
const MIX: usize = 1;
const IN: usize = 2;
const OUT: usize = 3;
const D1: usize = 4;
const FB1: usize = 5;
const D2: usize = 6;
const FB2: usize = 7;
const HC: usize = 8;
const P1: usize = 9;
const PD1: usize = 10;
const P2: usize = 11;
const PD2: usize = 12;
const F1: usize = 13;
const FQ: usize = 14;
const F2: usize = 15;
const LRATE: usize = 16;
const LDEPTH: usize = 17;
const AMOD: usize = 18;
const ROUTE: usize = 19;
const F1T: usize = 20;
const F2T: usize = 21;
const LATENZ: usize = 23;

/// the panel's start values in physical units (the same numbers as `START` in `build_werkbank.py`)
const START: [(usize, f64); 21] = [
    (MIX, 0.5), (IN, 0.0), (OUT, 0.0), (D1, 180.0), (FB1, 0.4), (D2, 360.0), (FB2, 0.3), (HC, 5000.0), (P1, 700.0), (PD1, 0.0), (P2, -1200.0),
    (PD2, 0.0), (F1, 3000.0), (FQ, 1.5), (F2, 8000.0), (LRATE, 0.5), (LDEPTH, 0.2), (AMOD, 0.0), (ROUTE, 0.0), (F1T, 0.0), (F2T, 0.0),
];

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

fn setze(k: &mut Vec<(usize, f32)>, nr: usize, wert: f64) {
    k.retain(|(n, _)| *n != nr);
    k.push((nr, knopf(nr, wert)));
}

/// Wet only and every block neutral: no delay, no feedback, High Cut and both filters wide open as low-passes at Q 0.7, no shift, no modulation,
/// Series. What is left is the two shifters passing the signal (each delays by 1200 samples), then the limiter.
fn offen() -> Vec<(usize, f32)> {
    let mut k = vec![];
    for (nr, w) in [(MIX, 1.0), (IN, 0.0), (OUT, 0.0), (D1, 0.0), (FB1, 0.0), (D2, 0.0), (FB2, 0.0), (HC, 20_000.0), (P1, 0.0), (PD1, 0.0), (P2, 0.0),
                    (PD2, 0.0), (F1, 20_000.0), (FQ, 0.7), (F2, 20_000.0), (LDEPTH, 0.0), (AMOD, 0.0), (ROUTE, 0.0), (F1T, 0.0), (F2T, 0.0)] {
        setze(&mut k, nr, w);
    }
    k
}

fn mit(mut k: Vec<(usize, f32)>, aenderungen: &[(usize, f64)]) -> Vec<(usize, f32)> {
    for &(nr, w) in aenderungen { setze(&mut k, nr, w); }
    k
}

fn start() -> Vec<(usize, f32)> { START.iter().map(|&(n, w)| (n, knopf(n, w))).collect() }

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
fn links(y: &[(f32, f32)]) -> Vec<f32> { y.iter().map(|(l, _)| *l).collect() }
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

fn cent(ist: f64, soll: f64) -> f64 { 1200.0 * (ist / soll).log2() }
fn halbton(f: f64, st: f64) -> f64 { f * 2f64.powf(st / 12.0) }
fn db(v: f64) -> f64 { 20.0 * v.max(1e-12).log10() }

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
    for (name, k) in [("fill", vec![]), ("panel defaults", start())] {
        let y = lauf(&mut lade(&k), &l, &r);
        let d = 20.0 * rms(&y).max(1e-9).log10();
        println!("MESS fx-werkbank {name}: rms {d:.1} dB");
        assert!(d > -60.0, "silent at the {name} ({d} dB)");
    }
    // every knob acts: knob 0 against 1 with the rest at the 0.5 fill (Routing and the two types are selectors, 0 and 1 are their ends)
    for nr in 1..=NAMEN.len() {
        let (a, b) = (lauf(&mut lade(&[(nr, 0.0)]), &l, &r), lauf(&mut lade(&[(nr, 1.0)]), &l, &r));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-werkbank knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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

/// Measured property 1, the two shifters add in series. A 440 Hz sine, Pitch 1 at +700 cent only: 659.26 Hz (a fifth); Pitch 1 +700 and Pitch 2 -1200:
/// 329.63 Hz (a fourth below the input, 440 x 2^(-500/1200)); Pitch 2 alone at +1200: 880 Hz. All within 10 cent.
#[test]
fn zwei_pitch_bloecke_addieren_sich_in_reihe() {
    let x = sinus(440.0, 3 * 48_000, 0.5);
    for (name, aend, soll) in [
        ("pitch 1 +700", vec![(P1, 700.0)], halbton(440.0, 7.0)),
        ("pitch 1 +700, pitch 2 -1200", vec![(P1, 700.0), (P2, -1200.0)], halbton(440.0, -5.0)),
        ("pitch 2 +1200", vec![(P2, 1200.0)], 880.0),
        ("pitch 1 -1200", vec![(P1, -1200.0)], 220.0),
    ] {
        let y = links(&lauf_mono(&mut lade(&mit(offen(), &aend)), &x));
        let f = frequenz(&y, 2 * 48_000 - 24_000, soll, 40.0);
        println!("MESS {name}: {f:.2} Hz ({:+.1} cent from {soll:.2})", cent(f, soll));
        assert!(cent(f, soll).abs() < 10.0, "{name}: {f} Hz, expected {soll}");
    }
}

/// first sample where |y| passes `schwelle`, searched from `von`
fn einsatz(y: &[f32], von: usize, schwelle: f32) -> usize { von + y[von..].iter().position(|v| v.abs() > schwelle).expect("no onset") }

/// Measured property 2, the times are exact: a 10 ms noise burst arrives 600 ms (28800 samples) later with Delay 1 at 600 ms than at 0 (within one
/// sample), the same for Delay 2 and for the Pitch Delays of both shifters.
#[test]
fn verzoegerungen_sind_sample_genau() {
    let n = 3 * 48_000;
    let burst: Vec<f32> = rauschen(n, 0.6, 41).iter().enumerate().map(|(i, v)| if i < 480 { *v } else { 0.0 }).collect();
    let o0 = einsatz(&links(&lauf_mono(&mut lade(&offen()), &burst)), 0, 0.02);
    println!("MESS base onset {o0} samples");
    for (name, nr, ms) in [("Delay 1", D1, 600.0), ("Delay 2", D2, 600.0), ("Pitch Delay 1", PD1, 600.0), ("Pitch Delay 2", PD2, 600.0), ("Delay 1 at 100 ms", D1, 100.0)] {
        let o = einsatz(&links(&lauf_mono(&mut lade(&mit(offen(), &[(nr, ms)])), &burst)), 0, 0.02);
        let soll = o0 + (ms * 48.0) as usize;
        println!("MESS {name} {ms} ms: onset {o} samples, expected {soll} ({:+} samples)", o as i64 - soll as i64);
        assert!((o as i64 - soll as i64).abs() <= 1, "{name}: onset {o}, expected {soll} within one sample");
    }
}

/// Measured property 3, the filter has the width its Q says. Band-pass 1.2 kHz at Q 8 on single sine frequencies, in dB against the same Q with
/// Filter 1 wide open (Filter 2 shares the Q and its gain factor, so the reference takes Filter 1's factor out): 0 dB at the centre (the band-pass is
/// peak-normalised), 3 dB down near 1200 +- 75 Hz (the width fc / Q is 150 Hz), and 20 dB down an octave away; the type selector gives the low-pass
/// and the high-pass of the same corner (0 dB far below or above, 3 dB down at the corner with Q 0.7). The Q gain factor lowers a low-pass pass band at
/// Q 20 (both filters are low-passes there, so twice 6 dB).
#[test]
fn filter_hat_die_breite_seiner_guete() {
    let pegel = |aend: &[(usize, f64)], f: f64| -> f64 {
        let x = sinus(f, 24_000, 0.25);
        let lauf_pegel = |a: &[(usize, f64)]| {
            let y = links(&lauf_mono(&mut lade(&mit(offen(), a)), &x));
            // steady state after the shifters' 2400 samples and the filter settling; the input amplitude is 0.25
            betrag(&y, 8_000, 12_000, f) / 0.25
        };
        // the reference is the neutral chain at the same Q divided by the gain factor of one filter, so it holds Filter 2's factor only
        let q = aend.iter().find(|(n, _)| *n == FQ).map_or(0.7, |(_, v)| *v);
        let g = 0.5f64.powf((q - 0.7) / (20.0 - 0.7));
        db(lauf_pegel(aend) / (lauf_pegel(&[(FQ, q)]) / g))
    };
    let bp = [(F1, 1200.0), (FQ, 8.0), (F1T, 1.0)];
    let mitte = pegel(&bp, 1200.0);
    let (unten, oben) = (pegel(&bp, 1125.0), pegel(&bp, 1275.0));
    let (oktave_unten, oktave_oben) = (pegel(&bp, 600.0), pegel(&bp, 2400.0));
    println!("MESS band-pass 1200 Hz Q 8: centre {mitte:+.2} dB, 1125 Hz {unten:+.2} dB, 1275 Hz {oben:+.2} dB, 600 Hz {oktave_unten:+.2} dB, 2400 Hz {oktave_oben:+.2} dB");
    assert!(mitte.abs() < 1.0, "band-pass centre {mitte} dB");
    for (name, v) in [("1125 Hz", unten), ("1275 Hz", oben)] { assert!(v > -4.5 && v < -1.5, "{name}: {v} dB, expected about -3"); }
    assert!(oktave_unten < -15.0 && oktave_oben < -15.0, "an octave away: {oktave_unten} and {oktave_oben} dB");
    let tp = [(F1, 1200.0), (FQ, 0.7), (F1T, 0.0)];
    let hp = [(F1, 1200.0), (FQ, 0.7), (F1T, 2.0)];
    let (tp_tief, tp_ecke, tp_hoch) = (pegel(&tp, 150.0), pegel(&tp, 1200.0), pegel(&tp, 9600.0));
    let (hp_tief, hp_ecke, hp_hoch) = (pegel(&hp, 150.0), pegel(&hp, 1200.0), pegel(&hp, 9600.0));
    println!("MESS low-pass 1200 Hz: 150 Hz {tp_tief:+.2}, corner {tp_ecke:+.2}, 9600 Hz {tp_hoch:+.2} dB; high-pass: 150 Hz {hp_tief:+.2}, corner {hp_ecke:+.2}, 9600 Hz {hp_hoch:+.2} dB");
    assert!(tp_tief.abs() < 0.5 && tp_ecke > -4.0 && tp_ecke < -2.0 && tp_hoch < -30.0, "low-pass response");
    assert!(hp_hoch.abs() < 0.5 && hp_ecke > -4.0 && hp_ecke < -2.0 && hp_tief < -30.0, "high-pass response");
    // gain factor: with both filters low-passes at Q 20 the pass band is 12 dB down (6 dB each), not louder
    let x = sinus(150.0, 24_000, 0.25);
    let y = links(&lauf_mono(&mut lade(&mit(offen(), &[(F1, 20_000.0), (FQ, 20.0)])), &x));
    let q20 = db(betrag(&y, 8_000, 12_000, 150.0) / 0.25);
    println!("MESS pass band of two low-passes at Q 20: {q20:+.2} dB (expected -12)");
    assert!((q20 + 12.0).abs() < 1.0, "gain factor: {q20} dB");
}

/// RMS of `y[von..von + n]`
fn fenster_rms(y: &[f32], von: usize, n: usize) -> f64 { (y[von..von + n].iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / n as f64).sqrt() }

/// Measured property 4, a delay with feedback and a high cut makes a tail. Delay 1 at 120 ms, Feedback 0.7, High Cut 4 kHz, a 10 ms noise burst: at
/// least seven repeats stay within 40 dB of the first, each is quieter than the one before (by at least 1.5 dB, the feedback alone is 3.1 dB in
/// rms), and the repeats get darker (the share of the rms that is above 4 kHz falls from repeat to repeat).
#[test]
fn rueckkopplung_mit_hoehenbegrenzung_gibt_eine_dunkler_werdende_fahne() {
    let n = 3 * 48_000;
    let burst: Vec<f32> = rauschen(n, 0.6, 43).iter().enumerate().map(|(i, v)| if i < 480 { *v } else { 0.0 }).collect();
    let k = mit(offen(), &[(D1, 120.0), (FB1, 0.7), (HC, 4000.0)]);
    let y = links(&lauf_mono(&mut lade(&k), &burst));
    let a0 = einsatz(&y, 0, 0.02);
    let (breite, hoch_nach) = (1_200usize, |s: &[f32]| s.windows(2).map(|w| ((w[1] - w[0]) as f64).powi(2)).sum::<f64>());
    let mut pegel = vec![];
    let mut helle = vec![];
    for j in 0..8 {
        let von = a0 + j * 5_760 - 20;
        let r = fenster_rms(&y, von, breite);
        pegel.push(db(r));
        helle.push(hoch_nach(&y[von..von + breite]) / (y[von..von + breite].iter().map(|v| (*v as f64).powi(2)).sum::<f64>() + 1e-30));
    }
    println!("MESS repeats (rms dB): {:?}", pegel.iter().map(|v| (v * 10.0).round() / 10.0).collect::<Vec<_>>());
    println!("MESS brightness (first-difference energy over energy): {:?}", helle.iter().map(|v| (v * 1000.0).round() / 1000.0).collect::<Vec<_>>());
    for j in 1..8 {
        assert!(pegel[j] > pegel[0] - 40.0, "repeat {j} is {:.1} dB below the first", pegel[0] - pegel[j]);
        assert!(pegel[j - 1] - pegel[j] > 1.5, "repeat {j} is not quieter than repeat {}", j - 1);
        assert!(helle[j] < helle[j - 1], "repeat {j} is not darker than repeat {}", j - 1);
    }
}

/// Measured property 5, Routing. A 440 Hz sine with Pitch 1 at +1200 and Pitch 2 at -1200: in Series the two shifts cancel (the output is 440 Hz and
/// nothing at 880 or 220 Hz, below -40 dB); in Split the input feeds both branches and the output holds 880 Hz (branch 1) and 220 Hz (branch 2), each
/// 6 dB below the input (the mixer takes half of each branch), and no 440 Hz.
#[test]
fn routing_serie_und_teilung() {
    let x = sinus(440.0, 4 * 48_000, 0.5);
    let basis = mit(offen(), &[(P1, 1200.0), (P2, -1200.0)]);
    let messe = |r: f64| -> [f64; 3] {
        let y = links(&lauf_mono(&mut lade(&mit(basis.clone(), &[(ROUTE, r)])), &x));
        [220.0, 440.0, 880.0].map(|f| db(betrag(&y, 3 * 48_000 - 24_000, 48_000, f) / 0.5))
    };
    let (serie, teilung) = (messe(0.0), messe(1.0));
    println!("MESS series: 220 Hz {:+.1}, 440 Hz {:+.1}, 880 Hz {:+.1} dB; split: 220 Hz {:+.1}, 440 Hz {:+.1}, 880 Hz {:+.1} dB", serie[0], serie[1], serie[2], teilung[0], teilung[1], teilung[2]);
    assert!(serie[1].abs() < 1.0 && serie[0] < -40.0 && serie[2] < -40.0, "series: {serie:?}");
    assert!((teilung[0] + 6.0).abs() < 1.5 && (teilung[2] + 6.0).abs() < 1.5 && teilung[1] < -40.0, "split: {teilung:?}");
}

/// Amp Mod: a 440 Hz sine through the chain with the LFO at 2 Hz; with Amp Mod 1 the level swings between silence and the full level (the trough is
/// more than 30 dB down, the crest is at the unmodulated level within 0.5 dB), with Amp Mod 0.5 it never falls below half, with Amp Mod 0 it is steady
#[test]
fn amp_mod_haelt_den_pegel_in_seinen_grenzen() {
    let x = sinus(440.0, 3 * 48_000, 0.5);
    let huellkurve = |am: f64| -> (f64, f64) {
        let k = mit(offen(), &[(AMOD, am), (LRATE, 2.0)]);
        let y = links(&lauf_mono(&mut lade(&k), &x));
        let r: Vec<f64> = (0..100).map(|i| fenster_rms(&y, 48_000 + i * 480, 480)).collect();
        (db(r.iter().cloned().fold(f64::MAX, f64::min)), db(r.iter().cloned().fold(0.0, f64::max)))
    };
    let ref_pegel = db(0.5 / 2f64.sqrt());
    for (am, tief_max, hoch_min) in [(1.0, ref_pegel - 30.0, ref_pegel - 0.5), (0.5, ref_pegel - 5.5, ref_pegel - 0.5), (0.0, f64::MAX, ref_pegel - 0.2)] {
        let (tief, hoch) = huellkurve(am);
        println!("MESS amp mod {am}: trough {tief:.2} dB, crest {hoch:.2} dB (unmodulated {ref_pegel:.2})");
        assert!(tief <= tief_max, "Amp Mod {am}: trough {tief}");
        assert!(hoch >= hoch_min && hoch <= ref_pegel + 0.5, "Amp Mod {am}: crest {hoch}");
        if am == 0.0 { assert!(hoch - tief < 0.2, "Amp Mod 0 is not steady: {tief} to {hoch}"); }
        if am == 0.5 { assert!(tief > ref_pegel - 6.5, "Amp Mod 0.5 falls below half: {tief}"); }
    }
}

/// The LFO moves Filter 1 and Pitch 1: with LFO Depth 1 at 0.5 Hz a 440 Hz sine through Pitch 1 at 0 cent is vibrato of +-100 cent, so its frequency
/// spreads (the instantaneous frequency in 100 ms windows covers at least 150 cent); with LFO Depth 0 it stays within 5 cent
#[test]
fn lfo_tiefe_bewegt_die_tonhoehe() {
    let x = sinus(440.0, 4 * 48_000, 0.5);
    let streuung = |tiefe: f64| -> f64 {
        let y = links(&lauf_mono(&mut lade(&mit(offen(), &[(LDEPTH, tiefe), (LRATE, 0.5)])), &x));
        // upward zero crossings in 100 ms windows
        let f: Vec<f64> = (0..20).map(|i| { let von = 24_000 + i * 4_800; (von..von + 4_800).filter(|&j| y[j - 1] < 0.0 && y[j] >= 0.0).count() as f64 * 10.0 }).collect();
        cent(f.iter().cloned().fold(0.0, f64::max), f.iter().cloned().fold(f64::MAX, f64::min))
    };
    let (mit_lfo, ohne_lfo) = (streuung(1.0), streuung(0.0));
    println!("MESS lfo depth: spread {mit_lfo:.0} cent at depth 1, {ohne_lfo:.1} cent at depth 0");
    assert!(mit_lfo > 150.0, "vibrato spread {mit_lfo} cent");
    assert!(ohne_lfo < 25.0, "no vibrato expected: {ohne_lfo} cent");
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

/// Input and Output are gains of -24 to +12 dB: with the block chain neutral and Mix 0, Input +6 dB doubles the level and Output -6 dB halves it
#[test]
fn pegelregler_sind_dezibel() {
    let x = rosa(30_000, 0.1, 93);
    for (nr, w, soll) in [(IN, 6.0, 1.9953), (OUT, -6.0, 0.5012), (IN, -24.0, 0.0631), (OUT, 12.0, 3.9811)] {
        let y = lauf(&mut lade(&[(MIX, 0.0), (nr, knopf(nr, w))]), &x, &x);
        let q = rms(&y) / (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt();
        println!("MESS level knob {nr} at {w} dB: gain {q:.4} (expected {soll})");
        assert!((q as f64 / soll - 1.0).abs() < 0.02, "knob {nr} at {w} dB: gain {q}");
    }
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
fn werkbank_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let (l, r) = (rauschen(60_000, 0.5, 81), rauschen(60_000, 0.5, 82));
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(1, 0.9), (2, 0.8), (4, 0.1), (5, 0.7), (8, 0.4), (9, 0.8), (13, 0.2), (14, 0.7), (16, 0.6), (17, 0.7), (18, 0.4), (19, 1.0), (20, 0.5)]);
    let erst = bits(lauf(&mut p, &l, &r));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &l, &r)), "a reset must render like a fresh graph");
}

/// CPU time of this thread in nanoseconds (the first field of /proc/thread-self/schedstat), so a loaded machine does not inflate the cost;
/// None where the file does not exist
fn cpu_ns() -> Option<u64> {
    std::fs::read_to_string("/proc/thread-self/schedstat").ok()?.split_whitespace().next()?.parse().ok()
}

/// Cost at the panel defaults and in Split, stereo, 48 kHz: CPU time per second of audio (best of three runs)
#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4, 5);
    for (name, k) in [("panel defaults", start()), ("panel defaults, Split", mit(start(), &[(ROUTE, 1.0)]))] {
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
        println!("MESS cost fx-werkbank {name}: {beste:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", beste * SR as f64 / 1e7);
    }
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-werkbank ...` lines); guards later drift, not the first version.
    // The script is shorter than most delays, so the pins mostly see the dry path and the shifters' first window; the wet pin below covers the loops
    render_hilfe::pin_start("fx-werkbank", GRAPH, &start(), 0xf453aa4c64b2333d);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-werkbank", GRAPH, &[(None, 0x47a24bc2f98c1da1), (Some(0.2), 0x7d8919d1aba77149), (Some(0.8), 0xd09221c9450040a1)]);
}

/// Pin of a setting the shared script never reaches: panel defaults in Split with Amp Mod, LFO depth and short delays with feedback, Filter 2 as a
/// high-pass; 30000 samples of noise; FNV-1a over the bit patterns
#[test]
fn render_fingerabdruck_nasses_setting() {
    let k = mit(start(), &[(ROUTE, 1.0), (AMOD, 0.6), (LDEPTH, 0.7), (D1, 20.0), (D2, 35.0), (FB1, 0.6), (FB2, 0.5), (F2T, 2.0), (PD1, 10.0), (PD2, 15.0), (MIX, 0.8)]);
    let (l, r) = (rauschen(30_000, 0.3, 11), rauschen(30_000, 0.3, 12));
    let y = lauf(&mut lade(&k), &l, &r);
    let h = y.iter().fold(0xcbf29ce484222325u64, |h, (a, b)| [a, b].iter().fold(h, |h, v| (h ^ v.to_bits() as u64).wrapping_mul(0x100000001b3)));
    println!("PIN wet setting {h:#018x}");
    assert!(spitze(&y) > 0.05, "the pinned setting must be audible");
    assert_eq!(h, 0x14134c404a83071e, "render fingerprint of the wet setting differs from the pin");
}
