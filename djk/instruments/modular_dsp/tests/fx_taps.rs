//! Taps device (demos/fx-taps.json), built by `build_taps.py` around the `multitap` block: chop (tremolo, swell, gate) and pre-delay in
//! front, the tap machine with spread, taper and width, a tone tilt and a smear (random detune plus diffusion) behind it, and a
//! dry/wet mix with a curved wet side. Pins: loads as a stereo effect with the known knob names, finite and audible at the defaults,
//! every knob acts, no allocation in the real-time path, a reset renders like a fresh load, every knob at its minimum and at its
//! maximum stays finite and inside +-4 on pink noise and on a 60 Hz sine, the render fingerprints at three settings, and the measured
//! properties that show what the device is for: the tap times (even and spread, shifted by the pre-delay), the taper (20 dB between
//! the first and the last tap in both directions), the width (the side of the first tap), the chop swell (an onset rises over the
//! rise time) and the mix (Mix at 100 percent leaves no dry signal). The graph keeps the 0.5 fill (an insert stage stores a knob at 0.5
//! as absent); the start values a human sees live in the panel, so the tests set the start table first (one source, `START`, pinned
//! against the panel defaults) and one test runs the bare 0.5 state.
use baukasten_dsp::{uebersetze, Programm, REGLER};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::f64::consts::TAU;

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
const GRAPH: &str = include_str!("../demos/fx-taps.json");
const PANEL: &str = include_str!("../paneele/fx-taps.json");
const NAMEN: [&str; 12] = [
    "Mix", "Length", "Taps", "Pre-delay", "Spread", "Taper", "Width", "Tone", "Slurm", "Chop mode", "Chop time", "Tempo sync",
];
// knob numbers
const MIX: usize = 1;
const LENGTH: usize = 2;
const TAPS: usize = 3;
const PRE: usize = 4;
const SPREAD: usize = 5;
const TAPER: usize = 6;
const WIDTH: usize = 7;
const TONE: usize = 8;
const SLURM: usize = 9;
const MODE: usize = 10;
const TIME: usize = 11;
const SYNC: usize = 12;

/// the start positions the panel pushes on load, by knob number 1..=12 (selectors: index / (options - 1)): Pre-delay 0, Width 1,
/// Slurm 0.3, Chop mode Off, Tempo sync off, every other knob at 0.5
const START: [f32; 12] = [0.5, 0.5, 0.5, 0.0, 0.5, 0.5, 1.0, 0.5, 0.3, 0.0, 0.5, 0.0];

/// the graph as a bare insert stage: every knob at the 0.5 fill, nothing set
fn lade_nackt() -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    p.setze_takt(0.0, 2.0 / SR as f64);
    p
}

/// the device as the panel starts it (the start table), then `k` on top
fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = lade_nackt();
    for (i, &v) in START.iter().enumerate() { p.setze_regler(i + 1, v); }
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// knob position of `v` on a range with a centre value (two halves, linear or geometric), as the engine maps it
fn knopf(min: f64, mitte: f64, max: f64, log: bool, v: f64) -> f32 {
    let (von, bis, off) = if v <= mitte { (min, mitte, 0.0) } else { (mitte, max, 0.5) };
    let t = if log { (v / von).ln() / (bis / von).ln() } else { (v - von) / (bis - von) };
    (off + 0.5 * t) as f32
}
fn k_taps(n: f64) -> f32 { knopf(1.0, 8.0, 64.0, true, n) }
fn k_laenge(ms: f64) -> f32 { knopf(10.0, 800.0, 10_000.0, true, ms) }
fn k_pre(ms: f64) -> f32 { (ms / 1000.0) as f32 }
fn k_bipolar(v: f64) -> f32 { ((v + 1.0) / 2.0) as f32 }
fn k_mode(m: usize) -> f32 { m as f32 / 7.0 }

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// pink noise (Voss-McCartney, 16 rows), peak scaled to `spitze`
fn rosa(n: usize, spitze: f32) -> Vec<f32> {
    let mut s: u32 = 0x9e37_79b9;
    let mut zufall = move || { s ^= s << 13; s ^= s >> 17; s ^= s << 5; s as f32 / u32::MAX as f32 - 0.5 };
    let mut zeilen = [0.0f32; 16];
    let mut summe = 0.0;
    let x: Vec<f32> = (0..n).map(|i| {
        let reihe = (i.trailing_zeros() as usize).min(15);
        summe -= zeilen[reihe];
        zeilen[reihe] = zufall();
        summe += zeilen[reihe];
        summe + zufall()
    }).collect();
    let pk = x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    x.iter().map(|v| v / pk * spitze).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

/// a mono unit impulse at sample 0, then silence, `n` samples long
fn impuls(p: &mut Programm, n: usize) -> Vec<(f32, f32)> {
    let mut x = vec![0.0f32; n];
    x[0] = 1.0;
    lauf(p, &x)
}

/// the loudest sample of either side within `+- halb` samples of `mitte`: (position, value)
fn gipfel(y: &[(f32, f32)], mitte: usize, halb: usize) -> (usize, f32) {
    let von = mitte.saturating_sub(halb);
    let bis = (mitte + halb + 1).min(y.len());
    (von..bis).map(|i| (i, y[i].0.abs().max(y[i].1.abs()))).fold((von, 0.0), |m, v| if v.1 > m.1 { v } else { m })
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    let mut namen = p.regler_namen.clone();
    namen.sort_by_key(|(n, _)| *n);
    assert_eq!(namen.iter().map(|(n, _)| *n).collect::<Vec<_>>(), (1..=NAMEN.len()).collect::<Vec<_>>());
    let n: Vec<&str> = namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-taps defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 1.5, "peak {} above 1.5 on the probe", spitze(&y));
}

#[test]
fn die_startwerte_sind_die_panel_vorgaben() {
    let panel: serde_json::Value = serde_json::from_str(PANEL).unwrap();
    let mut gesehen = 0;
    for s in panel["sections"].as_array().unwrap() {
        for c in s["controls"].as_array().unwrap() {
            let nr: usize = c["bind"]["param"].as_str().unwrap()[1..].parse().unwrap();
            let d = c["default"].as_f64().unwrap_or(0.5);
            let pos = match c["type"].as_str().unwrap() {
                "selector" => { let n = c["options"].as_array().unwrap().len() as f64; d / (n - 1.0) }
                _ => d,
            };
            assert!((pos - START[nr - 1] as f64).abs() < 1e-6, "{}: panel default {pos}, start table {}", c["id"], START[nr - 1]);
            gesehen += 1;
        }
    }
    assert_eq!(gesehen, NAMEN.len(), "every knob has one control");
}

#[test]
fn der_nackte_zustand_bleibt_endlich_und_beschraenkt() {
    // loaded by a tool or as an insert stage: no value set at all, every knob at 0.5; five seconds of pink noise at -12 dBFS
    let x = rosa(5 * SR as usize, 0.251);
    let y = lauf(&mut lade_nackt(), &x);
    let s = spitze(&y);
    println!("MESS fx-taps bare 0.5 state: peak {s:.3}, rms {:.1} dB", 20.0 * rms(&y).max(1e-9).log10());
    assert!(s <= 4.0, "bare state: peak {s}");
}

#[test]
fn jeder_regler_wirkt() {
    // every knob acts: knob 0 against 1, the others at a state in which the section of the knob is heard (a mixed signal, a
    // tremolo shape for the chop knobs, the smear on)
    let musik = common::musik_probe();
    let rausch = rauschen(96_000, 0.3);
    let basis: Vec<(usize, f32)> = vec![(MIX, 0.8), (MODE, k_mode(1)), (SLURM, 0.5), (TAPS, k_taps(6.0)), (LENGTH, k_laenge(300.0)), (TIME, 0.5), (WIDTH, 1.0)];
    for nr in 1..=NAMEN.len() {
        let mut aus = Vec::new();
        for wert in [0.0f32, 1.0] {
            let mut z = basis.clone();
            z.push((nr, wert));
            let mut y = lauf(&mut lade(&z), &musik);
            y.extend(lauf(&mut lade(&z), &rausch));
            aus.push(y);
        }
        let d = aus[0].iter().zip(&aus[1]).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-taps knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 0.0, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn zuruecksetzen_rendert_wie_frisch() {
    let x = rauschen(60_000, 0.4);
    let einstellung: Vec<(usize, f32)> = (1..=NAMEN.len()).map(|n| (n, ((n * 37) % 100) as f32 / 100.0)).collect();
    let soll = lauf(&mut lade(&einstellung), &x);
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
fn alle_regler_am_anschlag_bleiben_endlich_und_beschraenkt() {
    // five seconds of pink noise and of a 60 Hz sine at -6 dBFS, every knob at its minimum and every knob at its maximum
    let signale = [("pink noise", rosa(5 * SR as usize, 0.5)), ("60 Hz sine", sinus(60.0, 5 * SR as usize, 0.5))];
    for (name, x) in &signale {
        for wert in [0.0f32, 1.0] {
            let k: Vec<(usize, f32)> = (1..=NAMEN.len()).map(|n| (n, wert)).collect();
            let y = lauf(&mut lade(&k), x);
            let s = spitze(&y);
            println!("MESS fx-taps {name}, all knobs at {wert}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, all knobs at {wert}: peak {s}");
        }
    }
}

/// Render fingerprints of the graph at its start table and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_pruefen("fx-taps", GRAPH, &[(Some(0.2), 0x5bc55358847cbe31), (Some(0.8), 0xdc54ea38dfa21f5d)]);
    // the start position is the start table set before the first sample (the graph itself starts at the 0.5 fill)
    let mut p = render_hilfe::lade(GRAPH).unwrap();
    for (i, &v) in START.iter().enumerate() { p.setze_regler(i + 1, v); }
    let h = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    assert_eq!(h, 0x87f8edc31b090d8f, "start table render fingerprint {h:#018x}");
}

// ------------------------------------------------------------------------------------------------------------ measured properties

/// the wet-only state of the device: Mix 100 percent, no smear, flat tone, no chop, width 0 unless `k` says otherwise
fn nass(k: &[(usize, f32)]) -> Programm {
    let mut z: Vec<(usize, f32)> = vec![(MIX, 1.0), (SLURM, 0.0), (TONE, 0.5), (MODE, 0.0), (WIDTH, 0.5), (PRE, 0.0), (SPREAD, 0.5), (TAPER, 0.5)];
    z.extend_from_slice(k);
    lade(&z)
}

#[test]
fn die_taps_liegen_auf_den_berechneten_zeiten() {
    // 4 taps over 1 s, spread 0: echoes at 250, 500, 750 and 1000 ms; spread 0.5 puts tap k at length * (k/8)^2 (8 taps over 800 ms);
    // a pre-delay of 100 ms moves every echo by 4800 samples. All within two samples (the pre-delay line adds its own sample).
    let n = 60_000;
    let y = impuls(&mut nass(&[(TAPS, k_taps(4.0)), (LENGTH, k_laenge(1000.0))]), n);
    let mut fehler = 0usize;
    for k in 1..=4usize {
        let soll = k * 12_000;
        let (pos, v) = gipfel(&y, soll, 8);
        println!("MESS fx-taps even tap {k}: expected {soll}, found {pos} (peak {v:.3})");
        fehler = fehler.max(pos.abs_diff(soll));
        assert!(v > 0.2, "tap {k} is missing (peak {v})");
    }
    assert!(fehler <= 2, "even taps off by {fehler} samples");
    // spread 0.5: exponent 2^(2*0.5) = 2
    let y = impuls(&mut nass(&[(TAPS, k_taps(8.0)), (LENGTH, k_laenge(800.0)), (SPREAD, k_bipolar(0.5))]), n);
    let mut fehler = 0usize;
    for k in 1..=8usize {
        let soll = (38_400.0 * (k as f64 / 8.0).powi(2)).round() as usize;
        let (pos, v) = gipfel(&y, soll, 8);
        println!("MESS fx-taps spread 0.5 tap {k}: expected {soll}, found {pos} (peak {v:.3})");
        fehler = fehler.max(pos.abs_diff(soll));
        assert!(v > 0.1, "tap {k} is missing (peak {v})");
    }
    assert!(fehler <= 2, "spread taps off by {fehler} samples");
    // the pre-delay: 100 ms later
    let spaeter = impuls(&mut nass(&[(TAPS, k_taps(4.0)), (LENGTH, k_laenge(1000.0)), (PRE, k_pre(100.0))]), n);
    let (p0, _) = gipfel(&y_even(), 12_000, 8);
    let (p1, v1) = gipfel(&spaeter, 12_000 + 4_800, 8);
    println!("MESS fx-taps pre-delay 100 ms: first tap {p0} -> {p1} (shift {}, expected 4800), peak {v1:.3}", p1 as i64 - p0 as i64);
    assert!((p1 as i64 - p0 as i64 - 4_800).abs() <= 2, "pre-delay shift {}", p1 as i64 - p0 as i64);
    // taps = 1: a single echo at the length
    let y = impuls(&mut nass(&[(TAPS, 0.0), (LENGTH, k_laenge(500.0))]), n);
    let (pos, v) = gipfel(&y, 24_000, 8);
    assert!(pos.abs_diff(24_000) <= 2 && v > 0.4, "single tap at {pos} (peak {v})");
}

/// the even-tap render again (the pre-delay property needs its first tap)
fn y_even() -> Vec<(f32, f32)> {
    impuls(&mut nass(&[(TAPS, k_taps(4.0)), (LENGTH, k_laenge(1000.0))]), 60_000)
}

#[test]
fn der_taper_gibt_20_db_zwischen_erstem_und_letztem_tap() {
    // 8 taps over 800 ms at width 0, taper at both ends: negative = fade-up (the last tap is the loud one), positive = fade-down
    let pegel = |taper: f32| -> Vec<f32> {
        let y = impuls(&mut nass(&[(TAPS, k_taps(8.0)), (LENGTH, k_laenge(800.0)), (TAPER, taper)]), 48_000);
        (1..=8usize).map(|k| gipfel(&y, k * 4_800, 8).1).collect()
    };
    let (auf, ab, gleich) = (pegel(0.0), pegel(1.0), pegel(0.5));
    let db = |a: f32, b: f32| 20.0 * (a / b).log10();
    let (d_auf, d_ab) = (db(auf[7], auf[0]), db(ab[0], ab[7]));
    println!("MESS fx-taps taper -100: last over first {d_auf:.1} dB; taper +100: first over last {d_ab:.1} dB; taper 0: {:.2} dB", db(gleich[0], gleich[7]));
    assert!(d_auf >= 20.0, "fade-up: {d_auf:.1} dB");
    assert!(d_ab >= 20.0, "fade-down: {d_ab:.1} dB");
    assert!(db(gleich[0], gleich[7]).abs() < 0.5, "taper 0 must give equal levels");
}

#[test]
fn die_breite_waehlt_die_seite_des_ersten_taps() {
    // width +100: the first tap on the right and the second on the left; -100 the other way round; 0: every tap in the centre
    let y_for = |w: f32| impuls(&mut nass(&[(TAPS, k_taps(2.0)), (LENGTH, k_laenge(800.0)), (WIDTH, w)]), 48_000);
    let seite = |y: &[(f32, f32)], k: usize| { let (i, _) = gipfel(y, k * 19_200, 8); (y[i].0.abs(), y[i].1.abs()) };
    let (plus, minus, mitte) = (y_for(1.0), y_for(0.0), y_for(0.5));
    let (p1, p2, m1, m2) = (seite(&plus, 1), seite(&plus, 2), seite(&minus, 1), seite(&minus, 2));
    let (c1, c2) = (seite(&mitte, 1), seite(&mitte, 2));
    println!("MESS fx-taps width: +100 tap1 L/R {:.3}/{:.3}, tap2 {:.3}/{:.3}; -100 tap1 {:.3}/{:.3}; 0 tap1 {:.3}/{:.3}", p1.0, p1.1, p2.0, p2.1, m1.0, m1.1, c1.0, c1.1);
    assert!(p1.1 > 0.3 && p1.0 < 0.01 && p2.0 > 0.3 && p2.1 < 0.01, "+100: tap 1 right, tap 2 left");
    assert!(m1.0 > 0.3 && m1.1 < 0.01 && m2.1 > 0.3 && m2.0 < 0.01, "-100: tap 1 left, tap 2 right");
    assert!((c1.0 - c1.1).abs() < 1e-4 && (c2.0 - c2.1).abs() < 1e-4 && c1.0 > 0.1, "0: centred taps");
}

#[test]
fn der_chop_swell_laesst_den_einsatz_ansteigen() {
    // a 1 kHz tone starts at 0.3 s after silence; Chop mode Swell with a rise of about 0.5 s (knob 1/6: 0.02 + 3 * 1/6 s); one tap at the
    // shortest length. The first 50 ms of the tone come out far below the level after the rise; Chop off keeps the level.
    let mut x = vec![0.0f32; 14_400];
    x.extend(sinus(1000.0, 72_000, 0.3));
    let hoer = |k: &[(usize, f32)]| {
        let mut z = vec![(TAPS, 0.0), (LENGTH, 0.0)];
        z.extend_from_slice(k);
        lauf(&mut nass(&z), &x)
    };
    let swell = hoer(&[(MODE, k_mode(6)), (TIME, 1.0 / 6.0)]);
    let aus = hoer(&[(MODE, 0.0)]);
    let fenster = |y: &[(f32, f32)], von: f64, bis: f64| rms(&y[(von * SR as f64) as usize..(bis * SR as f64) as usize]);
    let (s_frueh, s_spaet) = (fenster(&swell, 0.31, 0.36), fenster(&swell, 1.1, 1.3));
    let (a_frueh, a_spaet) = (fenster(&aus, 0.31, 0.36), fenster(&aus, 1.1, 1.3));
    println!("MESS fx-taps swell: first 50 ms {:.4}, after the rise {:.4} (ratio {:.3}); chop off {:.4} and {:.4}", s_frueh, s_spaet, s_frueh / s_spaet, a_frueh, a_spaet);
    assert!(s_frueh < 0.25 * s_spaet, "the onset must rise: {s_frueh} against {s_spaet}");
    assert!(s_spaet > 0.5 * a_spaet, "after the rise the level is there: {s_spaet} against {a_spaet}");
    assert!((a_frueh / a_spaet - 1.0).abs() < 0.25, "chop off keeps the level: {a_frueh} against {a_spaet}");
}

#[test]
fn mix_100_laesst_kein_trockenes_signal_durch() {
    // one tap at 1 s: for the first 950 ms of a noise burst nothing may come out (below -60 dB of the input); Mix 0 passes the input
    let x = rauschen(24_000, 0.5);
    let mut lang = x.clone();
    lang.resize(96_000, 0.0);
    let y = lauf(&mut nass(&[(TAPS, 0.0), (LENGTH, k_laenge(1000.0))]), &lang);
    let rest = spitze(&y[..45_000]);
    let ein = x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    let (echo, _) = gipfel(&y, 48_000 + 12_000, 12_000);
    println!("MESS fx-taps mix 100: dry leak {:.1} dB under the input peak, echo found at {echo}", 20.0 * (rest / ein).log10());
    assert!(rest / ein < 1e-3, "dry signal leaks at Mix 100: {rest}");
    assert!(spitze(&y[48_000..72_000]) > 0.1, "the echo is missing");
    let trocken = lauf(&mut lade(&[(MIX, 0.0), (SLURM, 0.0)]), &x);
    let fehler = trocken.iter().zip(&x).fold(0.0f32, |m, (y, x)| m.max((y.0 - x).abs()).max((y.1 - x).abs()));
    assert!(fehler < 1e-6, "Mix 0 must pass the input: {fehler}");
}

#[test]
fn der_ton_neigt_das_spektrum() {
    // Tone at the ends tilts the echo: a 100 Hz sine and a 8 kHz sine through one tap; the dark end keeps the low one, the bright end the high one
    let pegel = |f: f64, tone: f32| {
        let x = sinus(f, 24_000, 0.3);
        let y = lauf(&mut nass(&[(TAPS, 0.0), (LENGTH, k_laenge(10.0)), (TONE, tone)]), &x);
        20.0 * rms(&y[12_000..]).max(1e-9).log10()
    };
    let (tief_dunkel, tief_hell, hoch_dunkel, hoch_hell) = (pegel(100.0, 0.0), pegel(100.0, 1.0), pegel(8000.0, 0.0), pegel(8000.0, 1.0));
    println!("MESS fx-taps tone: 100 Hz {tief_dunkel:.1} dB dark / {tief_hell:.1} dB bright; 8 kHz {hoch_dunkel:.1} dB dark / {hoch_hell:.1} dB bright");
    assert!(tief_dunkel > tief_hell + 6.0 && hoch_hell > hoch_dunkel + 6.0, "tone tilt");
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-taps: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    let _ = REGLER;
}
