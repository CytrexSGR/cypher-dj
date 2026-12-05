//! Torn Hall device (demos/fx-hall-zerr.json), built by `build_reverb_zerr.py`: pre-delay, `fdn` reverb, reversed-tail region, wobble, EQ, distortion.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, every knob at
//! its minimum and at its maximum stays finite inside +-4 on pink noise and on a 60 Hz sine, no allocation in the real-time path, reset renders like
//! fresh, the stored render fingerprints at three settings, and measured properties: the pre-delay of 1.5 s, the decay time of the forward tail,
//! the build-up of the reversed tail, the drive (harmonics, level held, the level at the Softclip/Overdrive switch point), and the render cost.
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
const HALL: &str = include_str!("../demos/fx-hall-zerr.json");
const NAMEN: [&str; 12] = ["Mix", "Decay", "Size", "Pre-Delay", "Lows", "Highs", "Drive", "Level", "Wobble", "Freq", "Mids", "Tempo Sync"];

// knob numbers
const MIX: usize = 1;
const DECAY: usize = 2;
const PRE: usize = 4;
const DRIVE: usize = 7;
const WOBBLE: usize = 9;
const FREQ: usize = 10;
const MIDS: usize = 11;
const SYNC: usize = 12;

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

fn impuls(n: usize) -> Vec<f32> { let mut x = vec![0.0; n]; x[0] = 0.5; x }

/// the wet path alone: Mix full, Wobble and Drive off, every other knob at the fill unless set
fn nass(k: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut v = vec![(MIX, 1.0), (WOBBLE, 0.0), (DRIVE, 0.0), (PRE, 0.0), (SYNC, 0.0)];
    for &(n, w) in k { v.retain(|&(m, _)| m != n); v.push((n, w)); }
    v
}

// ---------------------------------------------------------------------------------------------------------------------- basics
#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "the creative delays are not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut namen: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    namen.sort();
    let n: Vec<&str> = namen.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let mut q = lade(&[]);
    let y = lauf(&mut q, &x);
    let pegel = db(rms(&y));
    println!("MESS fx-hall-zerr defaults: peak {:.3}, rms {pegel:.1} dB", spitze(&y));
    assert!(pegel > -60.0, "silent at the defaults ({pegel} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
}

#[test]
fn jeder_regler_wirkt() {
    let x = common::musik_probe();
    // Freq only acts while Mids is not flat; the other knobs act at the fill
    let kontext = |nr: usize| -> Vec<(usize, f32)> { if nr == FREQ { vec![(MIDS, 1.0)] } else { vec![] } };
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); lauf(&mut p, &x) };
    for nr in 1..=NAMEN.len() {
        let (mut a, mut b) = (kontext(nr), kontext(nr));
        a.push((nr, 0.0));
        b.push((nr, 1.0));
        let (ya, yb) = (probe(&a), probe(&b));
        let d = ya.iter().zip(&yb).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-hall-zerr knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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
    for (name, x) in &quellen {
        let mut groesste = 0.0f32;
        for (st, k) in &stellungen {
            let mut p = lade(k);
            let y = lauf(&mut p, x);
            let s = spitze(&y);
            groesste = groesste.max(s);
            assert!(s <= 4.0, "{name}, {st}: peak {s} outside +-4");
        }
        println!("MESS fx-hall-zerr extremes, {name}: largest peak over {} settings {groesste:.3}", stellungen.len());
    }
}

// --------------------------------------------------------------------------------------------------------- measured properties
/// the first sample whose |l| or |r| exceeds `schwelle`
fn einsatz(y: &[(f32, f32)], schwelle: f32) -> Option<usize> { y.iter().position(|(l, r)| l.abs().max(r.abs()) > schwelle) }

#[test]
fn pre_delay_1500_ms() {
    // Mix full wet, Pre-Delay at its maximum (1500 ms), Sync off: nothing may sound before 1.5 s, the tail starts within 60 ms after it
    let x = impuls(3 * 48_000);
    let mut p = lade(&nass(&[(PRE, 1.0)]));
    let y = lauf(&mut p, &x);
    let e = einsatz(&y, 1e-5).expect("silent");
    let ms = e as f64 * 1000.0 / SR as f64;
    println!("MESS fx-hall-zerr pre-delay 1500 ms: first output at {ms:.1} ms");
    assert!((1500.0..1560.0).contains(&ms), "first output at {ms} ms, expected 1500 .. 1560");
    // Pre-Delay at the minimum: the tail starts at once (the reverb's own first reflections and the 9 ms wobble delay, nothing else)
    let mut q = lade(&nass(&[(PRE, 0.0)]));
    let e0 = einsatz(&lauf(&mut q, &x), 1e-5).expect("silent");
    println!("MESS fx-hall-zerr pre-delay 0: first output at {:.1} ms", e0 as f64 * 1000.0 / SR as f64);
    assert!(e0 < 4_000, "pre-delay 0 starts late: {e0}");
}

/// Reverberation time from the backward-integrated energy of an impulse response: the decay between -5 and -35 dB, times two
fn rt60(y: &[(f32, f32)]) -> f64 {
    let e: Vec<f64> = y.iter().map(|(l, r)| (*l as f64).powi(2) + (*r as f64).powi(2)).collect();
    let mut edc = vec![0.0f64; e.len()];
    let mut s = 0.0;
    for i in (0..e.len()).rev() { s += e[i]; edc[i] = s; }
    let norm = edc[0];
    let bei = |ziel_db: f64| edc.iter().position(|v| 10.0 * (v / norm).log10() < ziel_db).expect("the response does not decay that far");
    (bei(-35.0) - bei(-5.0)) as f64 / SR as f64 * 2.0
}

#[test]
fn decay_vorwaerts_rt60() {
    // forward region (knob above 0.7): Decay value = 0.8 * 30^(2 (k - 0.5)) s, so knob 0.8 is 6.2 s and 0.9 is 12 s
    let x = impuls(24 * 48_000);
    let mess = |k: f32| { let mut p = lade(&nass(&[(DECAY, k)])); rt60(&lauf(&mut p, &x)) };
    let (a, b) = (mess(0.8), mess(0.9));
    println!("MESS fx-hall-zerr RT60: knob 0.8 (6.2 s) {a:.2} s, knob 0.9 (12.1 s) {b:.2} s");
    assert!((4.7..7.7).contains(&a), "RT60 at knob 0.8 is {a} s");
    assert!((9.0..15.0).contains(&b), "RT60 at knob 0.9 is {b} s");
}

/// 10 ms envelope of the two sides (RMS per window)
fn huellkurve(y: &[(f32, f32)]) -> Vec<f32> { y.chunks(480).map(rms).collect() }

#[test]
fn rueckwaerts_bereich_baut_auf() {
    // Decay below 0.7 plays the tail backward: the envelope climbs by tens of dB within 100 ms to a maximum and then drops at once (a build-up
    // that ends abruptly); above 0.7 the tail starts at once and decays gradually
    let x = impuls(3 * 48_000);
    let form = |k: f32| {
        let mut p = lade(&nass(&[(DECAY, k)]));
        let h: Vec<f32> = huellkurve(&lauf(&mut p, &x)).iter().map(|v| db(*v)).collect();
        let (i, m) = h.iter().enumerate().fold((0, -200.0f32), |a, (i, &v)| if v > a.1 { (i, v) } else { a });
        let anstieg = m - h[i.saturating_sub(10)];
        let abfall = m - h[i + 6];
        (i * 10, m, anstieg, abfall)
    };
    let (t_r, m_r, an_r, ab_r) = form(0.2);
    let (t_v, m_v, _, ab_v) = form(0.9);
    println!("MESS fx-hall-zerr envelope: Decay 0.2 peaks at {t_r} ms ({m_r:.1} dB), climbs {an_r:.0} dB in the 100 ms before it and drops {ab_r:.0} dB in the 60 ms after it; \
              Decay 0.9 peaks at {t_v} ms ({m_v:.1} dB) and drops {ab_v:.1} dB in the 60 ms after it");
    assert!(an_r > 30.0, "the reversed tail climbs only {an_r} dB");
    assert!(ab_r > 30.0, "the reversed tail drops only {ab_r} dB after its maximum");
    assert!(t_v < 100 && ab_v < 6.0, "the forward tail peaks at {t_v} ms and drops {ab_v} dB at once");
}

/// level of a sine bin and the harmonics 2..6 (Hann, one second from `von`; the frequency is a whole number of hertz)
fn klirr(y: &[f32], von: usize, f: f64) -> (f64, f64) {
    let n = 48_000;
    let bin = |fr: f64| {
        let (mut re, mut im) = (0.0f64, 0.0f64);
        for i in 0..n {
            let w = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos();
            let ph = std::f64::consts::TAU * fr * i as f64 / SR as f64;
            re += y[von + i] as f64 * w * ph.cos();
            im += y[von + i] as f64 * w * ph.sin();
        }
        (re * re + im * im).sqrt() * 4.0 / n as f64
    };
    let g = bin(f);
    let h = (2..=6).map(|k| bin(f * k as f64).powi(2)).sum::<f64>().sqrt();
    (g, h / g.max(1e-12))
}

/// the wet path on a steady sine: level (dB) and distortion of the left side after 3 s
fn sinus_ergebnis(k: &[(usize, f32)], a: f64) -> (f64, f64) {
    let x = sinus(220.0, 8 * 48_000, a);
    let mut k = k.to_vec();
    k.push((DECAY, 0.75));
    let mut p = lade(&nass(&k));
    let y: Vec<f32> = lauf(&mut p, &x).iter().map(|(l, _)| *l).collect();
    let (g, t) = klirr(&y, 7 * 48_000, 220.0);
    (20.0 * g.max(1e-12).log10(), t)
}

#[test]
fn drive_klirr_und_pegel() {
    // a steady 220 Hz sine through the wet path (no wobble): Drive 0 is nearly clean, Softclip (0.45) and Overdrive (0.9) add harmonics, and the
    // level compensation keeps the output of the stage from growing (static gain, sine measured 4 to 15 dB below clean at high Drive)
    let (p0, t0) = sinus_ergebnis(&[(DRIVE, 0.0)], 0.5);
    let (ps, ts) = sinus_ergebnis(&[(DRIVE, 0.45)], 0.5);
    let (po, to) = sinus_ergebnis(&[(DRIVE, 0.9)], 0.5);
    println!("MESS fx-hall-zerr drive on a 220 Hz sine: 0 -> {p0:.1} dB, distortion {:.1} %; 0.45 -> {ps:.1} dB, {:.1} %; 0.9 -> {po:.1} dB, {:.1} %",
             t0 * 100.0, ts * 100.0, to * 100.0);
    assert!(t0 < 0.02, "Drive 0 distorts {t0}");
    assert!(ts > 0.10 && to > 0.10, "no distortion at Drive 0.45 / 0.9: {ts}, {to}");
    assert!(ps - p0 < 3.0 && po - p0 < 3.0, "the level grows with Drive: {} dB, {} dB over Drive 0", ps - p0, po - p0);
}

#[test]
fn pegel_am_umschaltpunkt() {
    // Softclip -> Overdrive at Drive 0.5: the level of the stage output (pink noise through the wet path) jumps by at most 1.5 dB.
    // The compensation is a fixed gain per mode, not a gain match: a loud tail (Decay 0.95) stays within +4 / -8 dB of the clean level over the
    // whole Drive range, a quiet tail rises more (measured: up to +8 dB), which the device doc states
    let x = rosa(8 * 48_000, 0.3);
    let pegel = |d: f32, dec: f32| {
        let mut p = lade(&nass(&[(DRIVE, d), (DECAY, dec)]));
        let y = lauf(&mut p, &x);
        db(rms(&y[4 * 48_000..]))
    };
    let (unten, oben) = (pegel(0.499, 0.95), pegel(0.501, 0.95));
    println!("MESS fx-hall-zerr switch point: Drive 0.499 {unten:.2} dB, 0.501 {oben:.2} dB, jump {:.2} dB", oben - unten);
    assert!((oben - unten).abs() <= 1.5, "level jump {} dB at the Softclip/Overdrive switch", oben - unten);
    let sauber = pegel(0.0, 0.95);
    let abw: Vec<f32> = [0.25f32, 0.75, 1.0].iter().map(|d| pegel(*d, 0.95) - sauber).collect();
    println!("MESS fx-hall-zerr loud tail against Drive 0: 0.25 {:+.1} dB, 0.75 {:+.1} dB, 1.0 {:+.1} dB", abw[0], abw[1], abw[2]);
    assert!(abw.iter().all(|a| *a < 4.0 && *a > -8.0), "loud-tail level leaves the +4/-8 dB window: {abw:?}");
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
fn hall_zerr_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(MIX, 0.7), (WOBBLE, 0.9), (DRIVE, 0.8), (DECAY, 0.3)]);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-hall-zerr ...` lines); guards later drift, not the first version
    render_hilfe::pin_start("fx-hall-zerr", HALL, &render_hilfe::panel_start("fx-hall-zerr"), 0x853cc8749574f206);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-hall-zerr", HALL, &[(None, 0x0da0d7d1f54ccfe4), (Some(0.2), 0xfeab91031fade499), (Some(0.8), 0x1dd61ecca0b2f745)]);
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
    println!("MESS cost fx-hall-zerr: {best:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", best * SR as f64 / 1e7);
}
