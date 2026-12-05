//! Filter Voices device (demos/fx-filterstimmen.json), built by `build_filterstimmen.py`: four delay voices (up to 2.4 s each), each with a
//! two pole filter (band pass, low pass, high pass, all pass or notch), a level and a fixed pan position, a global delay scale, frequency
//! offset in semitones, Q scale and width, and a feedback delay in front of the voices. Pins: loads as a stereo effect with the known knob
//! names, finite and audible at the start table, every knob acts, no allocation in the real-time path, a reset renders like a fresh load, every
//! knob at its minimum and at its maximum stays finite and inside +-4 on pink noise and on a 60 Hz sine, the render fingerprints at
//! three settings, and the measured properties that show what the device is for: the voice times (2400 ms is 115200 samples), the filter
//! (centre, bandwidth, the Q gain, the frequency offset), the five filter types, the width (swap, mono) and the feedback repeats.
//! The graph keeps the 0.5 fill (an insert stage stores a knob at 0.5 as absent); the start values a human sees live in the panel, so the
//! tests set the start table first (one source, `START`, pinned against the panel defaults) and one test runs the bare 0.5 state.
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
/// the ceiling limiter's look-ahead (0.5 ms = 24 samples, the signal runs 23 samples late)
const LATENZ: usize = 23;
const GRAPH: &str = include_str!("../demos/fx-filterstimmen.json");
const PANEL: &str = include_str!("../paneele/fx-filterstimmen.json");
const NAMEN: [&str; 26] = [
    "Mix", "Delay scale", "Frequency offset", "Q scale", "Pan", "Feedback time", "Feedback", "Input level", "Output level",
    "Time 1", "Time 2", "Time 3", "Time 4", "Frequency 1", "Frequency 2", "Frequency 3", "Frequency 4",
    "Q 1", "Q 2", "Q 3", "Q 4", "Level 1", "Level 2", "Level 3", "Level 4", "Filter type",
];
// knob numbers
const MIX: usize = 1;
const DELAY: usize = 2;
const FOFF: usize = 3;
const QSC: usize = 4;
const PAN: usize = 5;
const FBT: usize = 6;
const FB: usize = 7;
const IN: usize = 8;
const OUT: usize = 9;
const TYP: usize = 26;
fn t(v: usize) -> usize { 10 + v }
fn f(v: usize) -> usize { 14 + v }
fn q(v: usize) -> usize { 18 + v }
fn l(v: usize) -> usize { 22 + v }

/// the start positions the panel pushes on load, by knob number 1..=26 (selector: index / (options - 1)): Pan +1, Feedback 25 percent,
/// Times 250 / 500 / 750 / 1000 ms, Frequencies 250 / 500 / 1000 / 2000 Hz, Q 4, Levels -6 dB, Band pass, every other knob at 0.5
const START: [f32; 26] = [0.5, 0.5, 0.5, 0.5, 1.0, 0.5, 0.263158, 0.5, 0.5, 0.104167, 0.208333, 0.3125, 0.416667, 0.365637, 0.46598, 0.566323,
                          0.666667, 0.487469, 0.487469, 0.487469, 0.487469, 0.75, 0.75, 0.75, 0.75, 0.0];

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
fn k_zeit(ms: f64) -> f32 { (ms / 2400.0) as f32 }
fn k_freq(hz: f64) -> f32 { ((hz / 20.0).ln() / 1000f64.ln()) as f32 }
fn k_q(v: f64) -> f32 { ((v / 0.7).ln() / (25.0f64 / 0.7).ln()) as f32 }
fn k_pegel(db: f64) -> f32 { ((db + 60.0) / 72.0) as f32 }
fn k_skala(v: f64) -> f32 { knopf(0.1, 1.0, 1.6, true, v) }
fn k_halbton(st: f64) -> f32 { (0.5 + st / 48.0) as f32 }
fn k_qskala(v: f64) -> f32 { knopf(0.5, 1.0, 8.0, true, v) }
fn k_pan(v: f64) -> f32 { ((v + 1.0) / 2.0) as f32 }
fn k_rueck_zeit(ms: f64) -> f32 { knopf(10.0, 500.0, 2400.0, true, ms) }
fn k_rueck(v: f64) -> f32 { (v / 0.95) as f32 }
fn k_typ(i: usize) -> f32 { i as f32 / 4.0 }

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
    println!("MESS fx-filterstimmen defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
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
    println!("MESS fx-filterstimmen bare 0.5 state: peak {s:.3}, rms {:.1} dB", 20.0 * rms(&y).max(1e-9).log10());
    assert!(s <= 4.0, "bare state: peak {s}");
}

#[test]
fn jeder_regler_wirkt() {
    // every knob acts: knob 0 against 1, the others at a state in which the section of the knob is heard (wet mostly, a feedback)
    let musik = common::musik_probe();
    let rausch = rauschen(96_000, 0.3);
    let basis: Vec<(usize, f32)> = vec![(MIX, 0.8), (FB, k_rueck(0.5))];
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
        println!("MESS sweep fx-filterstimmen knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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
            println!("MESS fx-filterstimmen {name}, all knobs at {wert}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, all knobs at {wert}: peak {s}");
        }
        // and each filter type at its loudest corner: all gains up, the sharpest filters, the feedback high
        for typ in 0..5 {
            let mut k: Vec<(usize, f32)> = (1..=NAMEN.len()).map(|n| (n, 1.0)).collect();
            k.push((TYP, k_typ(typ)));
            let s = spitze(&lauf(&mut lade(&k), x));
            println!("MESS fx-filterstimmen {name}, all knobs at 1, filter type {typ}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, type {typ}: peak {s}");
        }
    }
}

/// Render fingerprints of the graph at its start table and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_pruefen("fx-filterstimmen", GRAPH, &[(Some(0.2), 0x289def9c4dc5df02), (Some(0.8), 0xca1d7a3557f4d171)]);
    // the start position is the start table set before the first sample (the graph itself starts at the 0.5 fill)
    let mut p = render_hilfe::lade(GRAPH).unwrap();
    for (i, &v) in START.iter().enumerate() { p.setze_regler(i + 1, v); }
    let h = render_hilfe::fingerabdruck(&render_hilfe::spiele(&mut p, None));
    assert_eq!(h, 0x438d323a735fcd22, "start table render fingerprint {h:#018x}");
}

// ------------------------------------------------------------------------------------------------------------ measured properties

/// the wet-only state with voice `n` alone at 0 dB (the other three at -60 dB), no feedback, delay 0, band pass at 1 kHz, Q 4, `k` after it
fn solo(n: usize, k: &[(usize, f32)]) -> Programm {
    let mut z: Vec<(usize, f32)> = vec![(MIX, 1.0), (FB, 0.0), (OUT, 0.5), (IN, 0.5), (PAN, 1.0), (TYP, 0.0), (FOFF, 0.5), (QSC, 0.5), (DELAY, 0.5)];
    for v in 0..4 {
        z.push((l(v), if v == n { k_pegel(0.0) } else { 0.0 }));
        z.push((t(v), 0.0));
        z.push((f(v), k_freq(1000.0)));
        z.push((q(v), k_q(4.0)));
    }
    z.extend_from_slice(k);
    lade(&z)
}

/// gain in dB of a sine at `hz` through the device (both sides, power), measured on the last quarter second
fn verstaerkung(p: &mut Programm, hz: f64) -> f64 {
    let x = sinus(hz, 24_000, 0.25);
    let y = lauf(p, &x);
    let ein = 0.25 / 2f64.sqrt();
    20.0 * (rms(&y[18_000..]) as f64 / ein).max(1e-9).log10()
}

#[test]
fn die_stimmzeiten_stimmen_auf_das_sample() {
    // low pass at 20 kHz, Q at its minimum: an impulse comes back at the voice time (+ the filter's own delay of under two samples);
    // 2400 ms is 115200 samples; Delay scale 0.5 halves it; the other voices work the same
    let n = 125_000;
    let lp = [(TYP, k_typ(1)), (f(0), 1.0), (f(1), 1.0), (f(2), 1.0), (f(3), 1.0), (q(0), 0.0), (q(1), 0.0), (q(2), 0.0), (q(3), 0.0)];
    let mut fehler = 0usize;
    for (v, ms, skala) in [(0usize, 2400.0, 1.0), (1, 1000.0, 1.0), (2, 750.0, 1.0), (3, 2400.0, 0.5), (0, 100.0, 1.0)] {
        let mut z = lp.to_vec();
        z.push((t(v), k_zeit(ms)));
        z.push((DELAY, k_skala(skala)));
        let y = impuls(&mut solo(v, &z), n);
        let soll = (ms * skala * 48.0).round() as usize + LATENZ;
        let (pos, hoehe) = gipfel(&y, soll, 8);
        println!("MESS fx-filterstimmen voice {} time {ms} ms x {skala}: expected {soll}, found {pos} (peak {hoehe:.3})", v + 1);
        fehler = fehler.max(pos.abs_diff(soll));
        assert!(hoehe > 0.3, "voice {} has no echo (peak {hoehe})", v + 1);
    }
    assert!(fehler <= 2, "a voice time is off by {fehler} samples");
}

#[test]
fn das_bandpassfilter_sitzt_auf_seiner_frequenz_mit_seiner_guete() {
    // a band pass at 1 kHz, Q 4 (-3 dB bandwidth 250 Hz), measured with sines; the peak gain is Q^0.2 = 1.32 (+2.4 dB)
    let mut kurve = Vec::new();
    let mut hz = 600.0;
    while hz <= 1700.0 {
        kurve.push((hz, verstaerkung(&mut solo(0, &[]), hz)));
        hz += 10.0;
    }
    let (fm, gm) = kurve.iter().fold((0.0, -99.0), |m, &(h, g)| if g > m.1 { (h, g) } else { m });
    let tor = gm - 3.0103;
    let unten = kurve.iter().find(|(_, g)| *g >= tor).unwrap().0;
    let oben = kurve.iter().rev().find(|(_, g)| *g >= tor).unwrap().0;
    println!("MESS fx-filterstimmen band pass Q 4 at 1 kHz: peak {gm:.2} dB at {fm} Hz, -3 dB band {unten} to {oben} Hz (width {})", oben - unten);
    assert!((fm - 1000.0).abs() <= 20.0, "centre {fm} Hz");
    assert!((gm - 20.0 * 4f64.powf(0.2).log10()).abs() < 0.3, "peak gain {gm} dB, expected 2.4");
    assert!(((oben - unten) - 250.0).abs() <= 40.0, "bandwidth {} Hz, expected 250", oben - unten);
    // the global frequency offset: +12 semitones moves the centre to 2 kHz, -12 to 500 Hz; the Q scale 2 halves the band
    let mitte = |k: &[(usize, f32)]| {
        let mut best = (0.0, -99.0);
        let mut hz = 300.0;
        while hz <= 2600.0 {
            let g = verstaerkung(&mut solo(0, k), hz);
            if g > best.1 { best = (hz, g); }
            hz += 10.0;
        }
        best
    };
    let (hoch, _) = mitte(&[(FOFF, k_halbton(12.0))]);
    let (tief, _) = mitte(&[(FOFF, k_halbton(-12.0))]);
    println!("MESS fx-filterstimmen frequency offset +12 st: centre {hoch} Hz (expected 2000), -12 st: {tief} Hz (expected 500)");
    assert!((hoch - 2000.0).abs() <= 40.0 && (tief - 500.0).abs() <= 20.0, "offset moved the centre to {hoch} / {tief}");
}

#[test]
fn die_guete_hebt_den_pegel_hoechstens_um_6_db() {
    // the band pass at its centre: Q 0.7 to Q 25 (every voice setting), also with the Q scale at its top; the document asks for at most 6 dB
    let mut spanne = Vec::new();
    for (qv, skala) in [(0.7, 1.0), (4.0, 1.0), (25.0, 1.0), (25.0, 8.0), (0.7, 0.5)] {
        let g = verstaerkung(&mut solo(0, &[(q(0), k_q(qv)), (QSC, k_qskala(skala))]), 1000.0);
        println!("MESS fx-filterstimmen band pass centre gain at Q {qv} x {skala}: {g:.2} dB");
        spanne.push(g);
    }
    assert!(spanne.iter().all(|g| *g <= 6.0), "the Q gain exceeds 6 dB: {spanne:?}");
    assert!(spanne[2] > spanne[0] + 4.0, "a higher Q must raise the level: {spanne:?}");
    assert!((spanne[2] - 20.0 * 25f64.powf(0.2).log10()).abs() < 0.3, "Q 25 gain {} dB, expected 5.7", spanne[2]);
}

#[test]
fn die_fuenf_filtertypen_tun_was_ihr_name_sagt() {
    // 1 kHz, Q 0.7 (the softest damping): low pass keeps 100 Hz and removes 10 kHz, high pass the opposite, the all pass is flat, the notch
    // is 30 dB down at 1 kHz and flat far away
    let g = |typ: usize, hz: f64| verstaerkung(&mut solo(0, &[(TYP, k_typ(typ)), (q(0), k_q(2.0))]), hz);
    let (lp_tief, lp_hoch) = (g(1, 100.0), g(1, 10_000.0));
    let (hp_tief, hp_hoch) = (g(2, 100.0), g(2, 10_000.0));
    let ap: Vec<f64> = [100.0, 300.0, 1000.0, 3000.0, 10_000.0].iter().map(|&h| g(3, h)).collect();
    let (no_mitte, no_tief, no_hoch) = (g(4, 1000.0), g(4, 100.0), g(4, 10_000.0));
    println!("MESS fx-filterstimmen types: LP {lp_tief:.1}/{lp_hoch:.1} dB at 100 Hz/10 kHz; HP {hp_tief:.1}/{hp_hoch:.1}; AP {ap:?}; notch centre {no_mitte:.1}, 100 Hz {no_tief:.1}, 10 kHz {no_hoch:.1}");
    assert!(lp_tief > -1.0 && lp_hoch < -30.0, "low pass");
    assert!(hp_hoch > -1.0 && hp_tief < -30.0, "high pass");
    assert!(ap.iter().all(|v| v.abs() < 0.3), "all pass is not flat: {ap:?}");
    assert!(no_mitte < -30.0 && no_tief.abs() < 1.0 && no_hoch.abs() < 1.0, "notch");
}

#[test]
fn die_breite_tauscht_die_seiten_und_macht_mono() {
    // voice 1 alone sits at pan -0.8 (left). Pan +1: left is 16 dB over right; Pan -1 swaps the sides; Pan 0 is mono: both sides equal
    // (correlation 1.0)
    let x = rosa(48_000, 0.4);
    let seiten = |pan: f32| {
        let y = lauf(&mut solo(0, &[(PAN, k_pan(pan as f64)), (f(0), k_freq(3000.0)), (q(0), k_q(0.7))]), &x);
        let y = &y[12_000..];
        let (el, er) = (y.iter().map(|s| (s.0 * s.0) as f64).sum::<f64>(), y.iter().map(|s| (s.1 * s.1) as f64).sum::<f64>());
        (10.0 * (el / er).log10(), common::korrelation(y), y.iter().fold(0.0f32, |m, s| m.max((s.0 - s.1).abs())))
    };
    let (normal, swap, mono) = (seiten(1.0), seiten(-1.0), seiten(0.0));
    println!("MESS fx-filterstimmen pan +1: L over R {:.1} dB; pan -1: {:.1} dB; pan 0: correlation {:.4}, side difference {:.2e}", normal.0, swap.0, mono.1, mono.2);
    assert!(normal.0 > 12.0 && swap.0 < -12.0, "pan +1 / -1 must put voice 1 left / right");
    assert!((normal.0 + swap.0).abs() < 0.5, "the swap must mirror the levels");
    assert!(mono.2 < 1e-6 && mono.1 > 0.9999, "pan 0 is not mono: correlation {}, difference {}", mono.1, mono.2);
}

#[test]
fn die_wiederholungen_laufen_durch_die_filter_und_fallen_mit_dem_feedback() {
    // a 1 kHz burst of 20 ms, voice 1 as a band pass at 1 kHz, feedback delay 500 ms, Feedback 0.8: repeats at 500 ms spacing, each
    // 0.8 of the one before (the first is 0.8 of the direct one: the feedback delay's repeat level is its Feedback), and the repeats pass
    // the voice filter: a burst at 5 kHz (far from the band) is as much quieter in every repeat as in the direct sound
    let burst = |hz: f64| {
        let mut x = sinus(hz, 960, 0.3);
        x.resize(110_000, 0.0);
        x
    };
    let z = [(FB, k_rueck(0.8)), (FBT, k_rueck_zeit(500.0))];
    let y = lauf(&mut solo(0, &z), &burst(1000.0));
    let pegel = |y: &[(f32, f32)], k: usize| rms(&y[k * 24_000..k * 24_000 + 2_400]) as f64;
    let (d0, d1, d2, d3) = (pegel(&y, 0), pegel(&y, 1), pegel(&y, 2), pegel(&y, 3));
    println!("MESS fx-filterstimmen feedback 0.8 at 500 ms: direct {d0:.4}, repeats {d1:.4} {d2:.4} {d3:.4}; ratios {:.3} {:.3} {:.3}", d1 / d0, d2 / d1, d3 / d2);
    assert!(((d1 / d0) - 0.8).abs() < 0.08 && ((d2 / d1) - 0.8).abs() < 0.08 && ((d3 / d2) - 0.8).abs() < 0.08, "the repeats do not fall by the Feedback");
    let (e0, e1) = {
        let y = lauf(&mut solo(0, &z), &burst(5000.0));
        (pegel(&y, 0), pegel(&y, 1))
    };
    println!("MESS fx-filterstimmen 5 kHz burst: direct {e0:.5}, first repeat {e1:.5}; 1 kHz burst direct {d0:.4}");
    assert!(e0 < 0.1 * d0, "a burst outside the band must be much quieter at the output ({e0} against {d0})");
    assert!(e1 > 0.6 * e0 && e1 < 1.0 * e0, "the repeat of the quiet burst is as quiet as its direct sound ({e1} against {e0})");
    // spacing: the first repeat of an impulse sits 500 ms (24000 samples) after the direct one (which itself is 1 ms plus the limiter look-ahead late)
    let mut imp = vec![0.0f32; 30_000];
    imp[0] = 1.0;
    let w = lauf(&mut solo(0, &[(FB, k_rueck(0.8)), (FBT, k_rueck_zeit(500.0)), (TYP, k_typ(1)), (f(0), 1.0), (q(0), 0.0)]), &imp);
    let (p0, _) = gipfel(&w, 100, 100);
    let (p1, v1) = gipfel(&w, 24_100, 100);
    println!("MESS fx-filterstimmen feedback time 500 ms: direct at {p0}, first repeat at {p1} (spacing {}, expected 24000), peak {v1:.3}", p1 - p0);
    assert!((p1 as i64 - p0 as i64 - 24_000).abs() <= 2 && v1 > 0.3, "repeat spacing");
}

#[test]
fn mix_0_laesst_den_eingang_durch_und_mix_100_kein_trockenes_signal() {
    let x = rauschen(24_000, 0.3);
    let y = lauf(&mut solo(0, &[(MIX, 0.0)]), &x);
    let fehler = y[LATENZ..].iter().zip(&x).fold(0.0f32, |m, (y, x)| m.max((y.0 - x).abs()).max((y.1 - x).abs()));
    println!("MESS fx-filterstimmen mix 0: input comes back after {LATENZ} samples, largest difference {fehler:.2e}");
    assert!(fehler < 1e-6, "Mix 0 must pass the input unchanged, {LATENZ} samples late: {fehler}");
    // Mix 100 with the voice 1 s late: nothing in the first 500 ms
    let mut lang = x.clone();
    lang.resize(60_000, 0.0);
    let y = lauf(&mut solo(0, &[(t(0), k_zeit(1000.0))]), &lang);
    let rest = spitze(&y[..40_000]);
    println!("MESS fx-filterstimmen mix 100: dry leak peak {rest:.2e}");
    assert!(rest < 1e-3, "dry signal leaks at Mix 100: {rest}");
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-filterstimmen: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
    let _ = REGLER;
}
