//! Channel Strip device (demos/fx-kanalzug.json), built by `build_channel_strip.py` from existing blocks (kennlinie as gate, compressor and
//! de-esser band, kreuz, eq, saett, wahl, mul, add). Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and
//! audible at the defaults, every knob acts, no allocation in the real-time path, a reset renders like a fresh load, every knob at its
//! minimum and at its maximum stays finite and inside +-4 on pink noise and on a 60 Hz sine, the render fingerprints at three settings, and
//! the measured properties that show what the device is for: the compressor curve (ratio 4 turns 12 dB over the threshold into about
//! 3 dB), the EQ gain (+24 dB at 1 kHz), the gate depth (30 dB below its threshold, unity above), the de-esser (the sibilant band goes
//! down, the rest stays) and the saturation ceiling (a +24 dB make-up stays under 0 dBFS with Saturate on).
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
const GRAPH: &str = include_str!("../demos/fx-kanalzug.json");
const NAMEN: [&str; 37] = [
    "Input gain", "Invert phase", "Gate on", "Gate threshold", "Gate release", "Comp on", "Comp threshold", "Comp ratio", "Comp attack",
    "Comp release", "Comp makeup", "Saturate", "De-ess on", "De-ess freq", "EQ on",
    "Band 1 on", "Band 1 freq", "Band 1 gain", "Band 1 Q", "Band 2 on", "Band 2 freq", "Band 2 gain", "Band 2 Q",
    "Band 3 on", "Band 3 freq", "Band 3 gain", "Band 3 Q", "Band 4 on", "Band 4 freq", "Band 4 gain", "Band 4 Q",
    "Band 5 on", "Band 5 freq", "Band 5 gain", "Band 5 Q", "Output gain", "Transformer",
];
// knob numbers
const POL: usize = 2;
const GATE: usize = 3;
const COMP: usize = 6;
const RATIO: usize = 8;
const ATT: usize = 9;
const REL: usize = 10;
const MAKE: usize = 11;
const SAT: usize = 12;
const DEESS: usize = 13;
const DEFREQ: usize = 14;
const EQ: usize = 15;
const TRAFO: usize = 37;
const BAND_AN: [usize; 5] = [16, 20, 24, 28, 32];

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// Every section switched off and the five bands on (their gains at 0 dB): a device that passes the signal. `k` then overrides.
fn still(k: &[(usize, f32)]) -> Programm {
    let mut z: Vec<(usize, f32)> = vec![(GATE, 0.0), (COMP, 0.0), (SAT, 0.0), (DEESS, 0.0), (EQ, 0.0), (TRAFO, 0.0)];
    z.extend(BAND_AN.iter().map(|&b| (b, 1.0)));
    z.extend_from_slice(k);
    lade(&z)
}

/// knob position of `v` on a range with a centre value (two halves, linear or geometric), as the engine maps it
fn knopf(min: f64, mitte: f64, max: f64, log: bool, v: f64) -> f32 {
    let (von, bis, off) = if v <= mitte { (min, mitte, 0.0) } else { (mitte, max, 0.5) };
    let t = if log { (v / von).ln() / (bis / von).ln() } else { (v - von) / (bis - von) };
    (off + 0.5 * t) as f32
}
/// knob position of a ratio on the geometric 1..20 ratio knob
fn k_ratio(r: f64) -> f32 { (r.ln() / 20f64.ln()) as f32 }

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
fn db_amp(db: f64) -> f64 { 10f64.powf(db / 20.0) }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }

/// Amplitude in dB (rms of the left side times sqrt 2) of a steady sine `f` of `db` dBFS peak through `p`, over the last half second of `sek` seconds.
fn ton_db(p: &mut Programm, f: f64, db: f64, sek: usize) -> f64 {
    let x = sinus(f, sek * SR as usize, db_amp(db));
    let y = lauf(p, &x);
    let letzte = &y[y.len() - 24_000..];
    20.0 * ((letzte.iter().map(|v| (v.0 as f64).powi(2)).sum::<f64>() / letzte.len() as f64).sqrt() * std::f64::consts::SQRT_2).log10()
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "no lookahead, no reported latency");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    // the names come back in the string order of their numbers ("1", "10", "11", ...): sort by number
    let mut namen = p.regler_namen.clone();
    namen.sort_by_key(|(n, _)| *n);
    assert_eq!(namen.iter().map(|(n, _)| *n).collect::<Vec<_>>(), (1..=NAMEN.len()).collect::<Vec<_>>());
    let n: Vec<&str> = namen.iter().map(|(_, s)| s.as_str()).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let db = 20.0 * rms(&y).max(1e-9).log10();
    println!("MESS fx-kanalzug defaults: peak {:.3}, rms {db:.1} dB", spitze(&y));
    assert!(db > -60.0, "silent at the defaults ({db} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
}

#[test]
fn jeder_regler_wirkt() {
    // every knob acts: knob 0 against 1, the others at a state in which the section of the knob is heard: all switches at the 0.5 fill
    // (on), the EQ gains at +0.7 of the range so the band frequencies and Qs show, the gate threshold high enough to cut the probe's tails
    let musik = common::musik_probe();
    let rausch = rauschen(96_000, 0.3);
    let basis: Vec<(usize, f32)> = [(18usize, 0.8f32), (22, 0.8), (26, 0.8), (30, 0.8), (34, 0.8), (4, 0.7), (7, 0.3), (8, 0.6)].to_vec();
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
        println!("MESS sweep fx-kanalzug knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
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
            println!("MESS fx-kanalzug {name}, all knobs at {wert}: peak {s:.3}");
            assert!(s <= 4.0, "{name}, all knobs at {wert}: peak {s}");
        }
    }
}

/// Render fingerprints of the graph at its start position and at all knobs 0.2 and 0.8 (`render_hilfe::spiele`). The numbers were
/// written by the first green run of the finished device (run with a wrong pin, copy the `PIN` lines); they guard later drift.
#[test]
fn render_abdruecke() {
    render_hilfe::pin_start("fx-kanalzug", GRAPH, &render_hilfe::panel_start("fx-kanalzug"), 0xa7d84b5a4d6b9f11);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-kanalzug", GRAPH, &[(None, 0x4fe5ddcf2d9dac01), (Some(0.2), 0xc902e2de7857b821), (Some(0.8), 0x2c3ca76d12dcb6e5)]);
}

// ------------------------------------------------------------------------------------------------------------ measured properties

#[test]
fn der_kompressor_setzt_die_kennlinie() {
    // threshold -24 dB (knob 0.5), knee 6 dB, fast attack, release 500 ms, make-up 0: a 1 kHz sine 12 dB over the threshold
    // comes out at about 3 dB over at ratio 4, 24 dB over at about 6 dB over; ratio 1 passes, ratio 20 flattens
    let fest = [(COMP, 1.0), (ATT, 0.0), (REL, 1.0)];
    let aus = |r: f64, ueber: f64| {
        let mut z = fest.to_vec();
        z.push((RATIO, k_ratio(r)));
        ton_db(&mut still(&z), 1000.0, -24.0 + ueber, 3) + 24.0
    };
    let (a12, a24) = (aus(4.0, 12.0), aus(4.0, 24.0));
    let (eins, zwanzig) = (aus(1.0, 12.0), aus(20.0, 12.0));
    println!("MESS fx-kanalzug compressor, ratio 4: 12 dB over -> {a12:.2} dB over, 24 dB over -> {a24:.2} dB over; ratio 1: {eins:.2}, ratio 20: {zwanzig:.2} (12 dB over)");
    assert!((2.4..=3.8).contains(&a12), "ratio 4, 12 dB over: {a12:.2} dB over the threshold");
    assert!((5.0..=7.2).contains(&a24), "ratio 4, 24 dB over: {a24:.2} dB over the threshold");
    assert!((eins - 12.0).abs() < 0.3, "ratio 1 must pass: {eins:.2}");
    assert!(zwanzig < 1.3, "ratio 20 must flatten: {zwanzig:.2}");
    // the switch: Comp off passes the level
    let aus_ = ton_db(&mut still(&[(COMP, 0.0), (RATIO, k_ratio(20.0))]), 1000.0, -12.0, 3);
    assert!((aus_ + 12.0).abs() < 0.2, "Comp off: {aus_:.2} dB");
}

#[test]
fn die_eq_hebt_um_24_db_bei_1_khz() {
    // band 2 (100 Hz..2 kHz bell), frequency 1 kHz, gain +24 dB: 24 +- 0.5 dB; the band switch and the EQ switch take it away; -24 dB cuts
    let f1k = knopf(100.0, 400.0, 2000.0, true, 1000.0);
    let hoch = ton_db(&mut still(&[(EQ, 1.0), (21, f1k), (22, 1.0)]), 1000.0, -40.0, 2) + 40.0;
    let tief = ton_db(&mut still(&[(EQ, 1.0), (21, f1k), (22, 0.0)]), 1000.0, -40.0, 2) + 40.0;
    let band_aus = ton_db(&mut still(&[(EQ, 1.0), (20, 0.0), (21, f1k), (22, 1.0)]), 1000.0, -40.0, 2) + 40.0;
    let eq_aus = ton_db(&mut still(&[(EQ, 0.0), (21, f1k), (22, 1.0)]), 1000.0, -40.0, 2) + 40.0;
    println!("MESS fx-kanalzug EQ band 2 at 1 kHz: +24 dB knob -> {hoch:.2} dB, -24 dB knob -> {tief:.2} dB, band off {band_aus:.2}, EQ off {eq_aus:.2}");
    assert!((hoch - 24.0).abs() < 0.5, "+24 dB: {hoch:.2}");
    assert!((tief + 24.0).abs() < 0.5, "-24 dB: {tief:.2}");
    assert!(band_aus.abs() < 0.1 && eq_aus.abs() < 0.1, "off must be flat: {band_aus:.3}, {eq_aus:.3}");
    // the outer bands are shelves: band 1 lifts the lows, band 5 the highs
    let tiefen = ton_db(&mut still(&[(EQ, 1.0), (17, 0.5), (18, 1.0)]), 40.0, -40.0, 2) + 40.0;
    let hoehen = ton_db(&mut still(&[(EQ, 1.0), (33, 0.5), (34, 1.0)]), 18_000.0, -40.0, 2) + 40.0;
    println!("MESS fx-kanalzug shelves at +24 dB: band 1 at 40 Hz {tiefen:.2} dB, band 5 at 18 kHz {hoehen:.2} dB");
    assert!(tiefen > 18.0 && hoehen > 18.0, "shelves: {tiefen:.2}, {hoehen:.2}");
}

#[test]
fn das_gate_schliesst_30_db_unter_der_schwelle() {
    // threshold knob 0.5 = -40 dB: -50 dBFS goes down 30 dB, -20 dBFS passes at unity, -40 dBFS (the middle of the 10 dB window) is in between
    let g = |db: f64| ton_db(&mut still(&[(GATE, 1.0)]), 1000.0, db, 2) - db;
    let (unten, mitte, oben) = (g(-50.0), g(-40.0), g(-20.0));
    let aus = ton_db(&mut still(&[(GATE, 0.0)]), 1000.0, -50.0, 2) + 50.0;
    println!("MESS fx-kanalzug gate at -40 dB: -50 dBFS {unten:.2} dB, -40 dBFS {mitte:.2} dB, -20 dBFS {oben:.2} dB; switched off at -50 dBFS {aus:.2} dB");
    assert!((-31.5..=-28.5).contains(&unten), "below the threshold: {unten:.2} dB");
    assert!(oben.abs() < 0.3, "above the threshold: {oben:.2} dB");
    assert!((-20.0..=-10.0).contains(&mitte), "in the window: {mitte:.2} dB");
    assert!(aus.abs() < 0.2, "Gate off: {aus:.2} dB");
    // the threshold knob moves the point: knob 1.0 = 0 dB closes a -20 dBFS tone
    let zu = ton_db(&mut still(&[(GATE, 1.0), (4, 1.0)]), 1000.0, -20.0, 2) + 20.0;
    assert!(zu < -25.0, "threshold at 0 dB: {zu:.2} dB");
}

#[test]
fn der_de_esser_senkt_nur_sein_band() {
    // De-ess on inside the compressor (ratio 1, so the compressor itself does nothing): a 6.5 kHz tone at -20 dBFS goes down, 500 Hz stays
    let fest = [(COMP, 1.0), (RATIO, 0.0)];
    let mit = |f: f64, knopf: f32, an: f32| { let mut z = fest.to_vec(); z.extend([(DEESS, an), (DEFREQ, knopf)]); ton_db(&mut still(&z), f, -20.0, 2) + 20.0 };
    let (zisch, bass, ohne) = (mit(6500.0, 0.5, 1.0), mit(500.0, 0.5, 1.0), mit(6500.0, 0.5, 0.0));
    let (hoch_ein, hoch_aus) = (mit(9000.0, 1.0, 1.0), mit(9000.0, 0.0, 1.0));
    println!("MESS fx-kanalzug de-esser at 6.5 kHz: 6.5 kHz {zisch:.2} dB, 500 Hz {bass:.2} dB, switched off {ohne:.2} dB; 9 kHz tone: knob at 9 kHz {hoch_ein:.2} dB, knob at 4 kHz {hoch_aus:.2} dB");
    assert!(zisch < -6.0, "the sibilant band must go down: {zisch:.2} dB");
    assert!(bass.abs() < 0.3 && ohne.abs() < 0.3, "the rest stays: {bass:.2} dB, off {ohne:.2} dB");
    assert!(hoch_ein < -6.0 && hoch_aus > -2.0, "the frequency knob moves the band: {hoch_ein:.2} dB against {hoch_aus:.2} dB");
}

#[test]
fn die_saettigung_haelt_den_ausgang_unter_0_dbfs() {
    // make-up +24 dB on a -6 dBFS sine (ratio 1): without Saturate the level goes far over full scale, with it the peak stays under 1
    let spitze_bei = |sat: f32| {
        let mut p = still(&[(COMP, 1.0), (RATIO, 0.0), (MAKE, 1.0), (SAT, sat)]);
        let y = lauf(&mut p, &sinus(1000.0, 24_000, 0.5));
        spitze(&y[12_000..])
    };
    let (mit, ohne) = (spitze_bei(1.0), spitze_bei(0.0));
    println!("MESS fx-kanalzug make-up +24 dB on -6 dBFS: peak with Saturate {mit:.3}, without {ohne:.3}");
    assert!(mit < 1.0 && mit > 0.9, "Saturate on: {mit}");
    assert!(ohne > 3.0, "Saturate off: {ohne}");
}

#[test]
fn verzerrung_nur_wenn_trafo_und_polaritaet_es_wollen() {
    // the transformer at 0 is linear (a small sine comes out at the same level to 0.01 dB), at 1 it compresses a loud one by a few dB;
    // the invert knob flips the sign
    let klein = ton_db(&mut still(&[]), 200.0, -30.0, 2) + 30.0;
    let laut = |t: f32| ton_db(&mut still(&[(TRAFO, t)]), 200.0, -3.0, 2) + 3.0;
    let (t0, t1) = (laut(0.0), laut(1.0));
    println!("MESS fx-kanalzug transformer: -30 dBFS {klein:.3} dB; -3 dBFS sine: knob 0 {t0:.3} dB, knob 1 {t1:.3} dB");
    assert!(klein.abs() < 0.05 && t0.abs() < 0.05, "linear at 0: {klein:.3}, {t0:.3}");
    assert!(t1 < -0.5, "the transformer must soften the loud sine: {t1:.3} dB");
    let x = sinus(200.0, 4_800, 0.3);
    let (a, b) = (lauf(&mut still(&[]), &x), lauf(&mut still(&[(POL, 1.0)]), &x));
    let fehler = (2_400..x.len()).fold(0.0f32, |m, i| m.max((a[i].0 + b[i].0).abs()));
    assert!(fehler < 1e-3, "invert phase: the sum of the two renders is {fehler}");
}

#[test]
fn kosten_bei_48_khz() {
    let x = rauschen(96_000, 0.4);
    let mut p = lade(&[]);
    let a = std::time::Instant::now();
    let mut s = 0.0f32;
    for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
    let ns = a.elapsed().as_nanos() as f64 / x.len() as f64;
    println!("MESS cost fx-kanalzug: {ns:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", ns * SR as f64 / 1e7);
}
