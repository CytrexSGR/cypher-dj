//! Cypher Raw Shifter device (demos/fx-pitch-roh.json), built by `build_pitch_roh.py` around the `tonhoehe` block in a delay loop.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts,
//! no allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its maximum stays finite
//! and inside +-4 on pink noise and on a 60 Hz sine, the render fingerprints at three settings, and four measured properties:
//! the Pitch knob sets the interval (a fifth moves 440 Hz to 659 Hz), the Delay knob is a 16 step grid of 7.5 ms (sample exact),
//! every round trip through the loop shifts again, and Sweep moves the pitch up and down by the set number of cent.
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
const GRAPH: &str = include_str!("../demos/fx-pitch-roh.json");
const NAMEN: [&str; 7] = ["Input", "Pitch", "Sweep", "Delay", "Feedback", "Mix", "Control"];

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

/// Mean frequency over `y` from its rising zero crossings (linear interpolation), in Hz
fn nulldurchgaenge(y: &[f32]) -> f64 {
    let mut zeiten = Vec::new();
    for i in 1..y.len() {
        if y[i - 1] < 0.0 && y[i] >= 0.0 { zeiten.push(i as f64 - 1.0 + (-y[i - 1] / (y[i] - y[i - 1])) as f64); }
    }
    assert!(zeiten.len() > 20, "too few crossings");
    (zeiten.len() - 1) as f64 * SR as f64 / (zeiten[zeiten.len() - 1] - zeiten[0])
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "a creative delay is not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let n: Vec<&str> = p.regler_namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-pitch-roh defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // every knob acts: knob 0 against 1, the others at the 0.5 fill (Control 0.5 = Both, so Pitch and Sweep both count)
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect::<Vec<_>>() };
    for nr in 1..=NAMEN.len() {
        let (a, b) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-pitch-roh knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung = [(2usize, 0.8f32), (3, 0.6), (4, 0.3), (5, 0.9)];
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
        ("all knobs at minimum".into(), (1..=7).map(|n| (n, 0.0)).collect()),
        ("all knobs at maximum".into(), (1..=7).map(|n| (n, 1.0)).collect()),
    ];
    for nr in 1..=7 { for w in [0.0f32, 1.0] { einstellungen.push((format!("knob {nr} at {w}"), vec![(nr, w)])); } }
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
    println!("MESS fx-pitch-roh extremes: largest peak {groesste:.3} over {} settings and 2 signals", einstellungen.len());
}

#[test]
fn der_pitch_regler_setzt_das_intervall() {
    // Control 0 (Manual), Feedback 0, Mix 1: 440 Hz with Pitch +7 st (a fifth) comes out at 659.26 Hz; +12 st at 880 Hz, -12 st at 220 Hz
    let x = sinus(440.0, 96_000, 0.4);
    for (st, soll) in [(7.0f32, 440.0 * (7.0f64 / 12.0).exp2()), (12.0, 880.0), (-12.0, 220.0)] {
        let mut p = lade(&[(2, pitch_knopf(st)), (5, 0.0), (6, 1.0), (7, 0.0)]);
        let y = lauf(&mut p, &x);
        let (l, r): (Vec<f32>, Vec<f32>) = y.iter().copied().unzip();
        assert_eq!(l, r, "the shifted voice is mono");
        let ist = frequenz(&l, 40_000, soll, 10.0);
        println!("MESS fx-pitch-roh pitch {st:+} st: 440 Hz -> {ist:.2} Hz, expected {soll:.2}, error {:+.3} cent", cent(ist, soll));
        assert!(cent(ist, soll).abs() <= 10.0, "{st} st: {} cent off", cent(ist, soll));
    }
    // the raw character: the two heads are not phase matched, so a tone that does not fill a whole number of cycles per half window
    // (25 ms) shows sidebands at the crossfade rate and the strongest line sits a little off the interval. Bounded, not hidden.
    let x = sinus(500.0, 96_000, 0.4);
    let mut p = lade(&[(2, pitch_knopf(7.0)), (5, 0.0), (6, 1.0), (7, 0.0)]);
    let l: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
    let soll = 500.0 * (7.0f64 / 12.0).exp2();
    let ist = frequenz(&l, 40_000, soll, 25.0);
    println!("MESS fx-pitch-roh pitch +7 st, 500 Hz (half cycle left over): {ist:.2} Hz, expected {soll:.2}, error {:+.3} cent", cent(ist, soll));
    assert!(cent(ist, soll).abs() <= 40.0, "{} cent off", cent(ist, soll));
}

#[test]
fn der_delay_regler_ist_ein_raster_von_7_5_ms() {
    // Pitch 0, Control Manual (so the shifter passes the input delayed only), Feedback 0, Mix 1: an impulse comes out at the same place
    // plus 360 samples (7.5 ms at 48 kHz) per step, at every one of the 16 steps, within one sample
    let ort = |schritt: usize| {
        let mut x = vec![0.0f32; 48_000 + 24_000];
        x[24_000] = 0.5;
        let mut p = lade(&[(2, 0.5), (4, delay_knopf(7.5 * schritt as f32)), (5, 0.0), (6, 1.0), (7, 0.0)]);
        let y = lauf(&mut p, &x);
        (0..y.len()).max_by(|a, b| y[*a].0.abs().total_cmp(&y[*b].0.abs())).unwrap() as isize
    };
    let null = ort(0);
    let mut groesster = 0isize;
    for s in 1..16usize {
        let fehler = ort(s) - null - 360 * s as isize;
        groesster = groesster.max(fehler.abs());
        assert!(fehler.abs() <= 1, "step {s}: {fehler} samples off");
    }
    println!("MESS fx-pitch-roh delay steps 1..15 (7.5 ms .. 112.5 ms): largest error {groesster} samples, step 0 at sample {}", null - 24_000);
}

#[test]
fn jede_runde_der_rueckkopplung_schiebt_erneut() {
    // 1280 Hz in, Pitch -12 st (an octave down), Mix 1: the first pass is 640 Hz, the repeats that come back through the loop are shifted
    // again, so 320 Hz and 160 Hz appear at the level of the repeats; with Feedback 0 they are absent. (1280 Hz and its octaves below
    // fill a whole number of cycles per half window of 25 ms, so no pass cancels its carrier, see the pitch test.)
    let x = sinus(1280.0, 4 * 48_000, 0.4);
    let pegel = |fb: f32| {
        let mut p = lade(&[(2, 0.0), (5, feedback_knopf(fb)), (6, 1.0), (7, 0.0)]);
        let l: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
        let t = &l[2 * 48_000..];
        (bin(t, 640.0), bin(t, 320.0), bin(t, 160.0))
    };
    let (a1, a2, a3) = pegel(0.0);
    let (b1, b2, b3) = pegel(0.8);
    println!("MESS fx-pitch-roh loop: feedback 0: 640 Hz {a1:.4}, 320 Hz {a2:.4}, 160 Hz {a3:.4}; feedback 0.8: {b1:.4}, {b2:.4}, {b3:.4}");
    println!("MESS fx-pitch-roh loop ratios at feedback 0.8: 320/640 {:.2}, 160/640 {:.2}", b2 / b1, b3 / b1);
    assert!(a2 < 0.02 * a1 && a3 < 0.02 * a1, "tones below the first shift without feedback");
    assert!(b2 > 0.3 * b1 && b2 < 1.2 * b1, "second round trip {:.3} of the first", b2 / b1);
    assert!(b3 > 0.1 * b1 && b3 < 1.2 * b1, "third round trip {:.3} of the first", b3 / b1);
}

#[test]
fn sweep_schiebt_auf_und_ab_um_die_eingestellten_cent() {
    // Control Sweep (1.0), Sweep at its maximum (50 cent), Feedback 0, Mix 1: a 1 kHz sine swings +-50 cent at 0.2 Hz; the mean frequency
    // per quarter second (from zero crossings) spans 100 cent peak to peak
    let x = sinus(1000.0, 8 * 48_000, 0.4);
    let mut p = lade(&[(3, 1.0), (5, 0.0), (6, 1.0), (7, 1.0)]);
    let l: Vec<f32> = lauf(&mut p, &x).iter().map(|v| v.0).collect();
    let fenster = 12_000;
    let f: Vec<f64> = (2..(l.len() / fenster - 1)).map(|i| nulldurchgaenge(&l[i * fenster..(i + 1) * fenster])).collect();
    let (lo, hi) = f.iter().fold((f64::MAX, f64::MIN), |(a, b), &v| (a.min(v), b.max(v)));
    let (clo, chi) = (cent(lo, 1000.0), cent(hi, 1000.0));
    println!("MESS fx-pitch-roh sweep 50 cent: {lo:.2} Hz .. {hi:.2} Hz = {clo:+.1} .. {chi:+.1} cent, span {:.1} cent", chi - clo);
    assert!((chi - clo - 100.0).abs() <= 15.0, "span {} cent", chi - clo);
    // Sweep at 0 leaves the pitch alone
    let mut q = lade(&[(3, 0.0), (5, 0.0), (6, 1.0), (7, 1.0)]);
    let m: Vec<f32> = lauf(&mut q, &x).iter().map(|v| v.0).collect();
    let f0 = nulldurchgaenge(&m[96_000..192_000]);
    println!("MESS fx-pitch-roh sweep 0: {f0:.3} Hz");
    assert!(cent(f0, 1000.0).abs() < 2.0);
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-pitch-roh defaults: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-pitch-roh", GRAPH, &render_hilfe::panel_start("fx-pitch-roh"), 0xd1647242110a7cd5);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-pitch-roh", GRAPH, &[(None, 0xd323080b6a01e63d), (Some(0.2), 0x959c850bc863f20d), (Some(0.8), 0xce389949ed4aca71)]);
}
