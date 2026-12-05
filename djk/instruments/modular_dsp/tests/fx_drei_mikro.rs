//! Three Mic Room device (demos/fx-drei-mikro.json), built by `build_three_mikro.py` from existing blocks: fdn, multitap, eq, kennlinie, gate, funktion,
//! pan, leitung. Pins: loads as a stereo effect with the 0.5 fill and the 18 knob names, finite and audible at the defaults, every knob acts, Mix 0 is the
//! dry input, no allocation in the real-time path, reset renders like fresh, every knob at its minimum and maximum (and all together) stays finite and inside
//! +-4 on pink noise and on a 60 Hz sine at -6 dBFS, the stored render fingerprints at three settings, and the measured properties that show what the
//! device is for: the Room Decay knob sets the RT60, the gate opens by level (a quiet sine leaves the room mics silent, a loud one opens them), Gate Hold
//! keeps the room mics open for that long after the key ends, the compressor of Mic 1 turns 12 dB over its threshold into 3 dB, and Distance delays
//! a room mic by 120 ms at most. `kosten` (ignored) prints the cost.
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
const GERAET: &str = include_str!("../demos/fx-drei-mikro.json");
const NAMEN: [&str; 18] = [
    "Mic 2 Distance", "Mic 2 Lateral", "Mic 3 Distance", "Mic 3 Lateral", "Gate Threshold", "Gate Release", "Gate Hold", "Gate Pre", "Comp Threshold",
    "Comp Ratio", "Comp Release", "Comp Gain", "Room Decay", "Diffusion", "High Frequency Gain", "Low Frequency Gain", "Room Mic Fader", "Mix",
];
// knob numbers
const D2: usize = 1;
const D3: usize = 3;
const GTH: usize = 5;
const GREL: usize = 6;
const GHOLD: usize = 7;
const GPRE: usize = 8;
const CTH: usize = 9;
const CRAT: usize = 10;
const CG: usize = 12;
const DECAY: usize = 13;
const DIF: usize = 14;
const MIX: usize = 18;

/// Knob position of a physical value for a range with a middle value (each half linear or geometric)
fn knopf(lo: f64, mitte: f64, hi: f64, log: bool, wert: f64) -> f32 {
    let (von, bis, off) = if wert <= mitte { (lo, mitte, 0.0) } else { (mitte, hi, 0.5) };
    let t = if log { (wert / von).ln() / (bis / von).ln() } else { (wert - von) / (bis - von) };
    (off + 0.5 * t.clamp(0.0, 1.0)) as f32
}

/// Gate Threshold -60 dB: any signal above -60 dBFS opens the gate. 0 dB: nothing below full scale does
const TOR_OFFEN: (usize, f32) = (GTH, 0.0);
const TOR_ZU: (usize, f32) = (GTH, 1.0);

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GERAET, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

fn rauschen(n: usize, amp: f32) -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    (0..n).map(|_| { s ^= s << 13; s ^= s >> 17; s ^= s << 5; amp * 2.0 * ((s as f32 / u32::MAX as f32) - 0.5) }).collect()
}

/// Pink noise (Paul Kellet's economy filter on white noise), scaled to an rms of 0.25
fn rosa(n: usize) -> Vec<f32> {
    let w = rauschen(n, 1.0);
    let (mut b0, mut b1, mut b2) = (0.0f32, 0.0f32, 0.0f32);
    let y: Vec<f32> = w.iter().map(|&x| {
        b0 = 0.99765 * b0 + x * 0.0990460;
        b1 = 0.96300 * b1 + x * 0.2965164;
        b2 = 0.57000 * b2 + x * 1.0526913;
        b0 + b1 + b2 + x * 0.1848
    }).collect();
    let rms = (y.iter().map(|v| v * v).sum::<f32>() / n as f32).sqrt();
    y.iter().map(|v| v / rms * 0.25).collect()
}

fn sinus(f: f64, n: usize, a: f64) -> Vec<f32> { (0..n).map(|i| (a * (std::f64::consts::TAU * f * i as f64 / SR as f64).sin()) as f32).collect() }

fn lauf(p: &mut Programm, x: &[f32]) -> Vec<(f32, f32)> {
    let y: Vec<(f32, f32)> = x.iter().map(|&v| { p.setze_eingang(v, v); p.sample_stereo() }).collect();
    assert!(y.iter().all(|(l, r)| l.is_finite() && r.is_finite()) && p.rettungen == 0, "not finite or rescued");
    y
}

fn spitze(y: &[(f32, f32)]) -> f32 { y.iter().fold(0.0, |m, (l, r)| m.max(l.abs()).max(r.abs())) }
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len().max(1)) as f32).sqrt() }
fn db(y: &[(f32, f32)]) -> f32 { 20.0 * rms(y).max(1e-12).log10() }

fn impuls(n: usize, a: f32) -> Vec<f32> { let mut x = vec![0.0; n]; x[0] = a; x }

/// What the two room mics add: the render with the given gate settings minus the render with the gate shut (Threshold 0 dB). Valid while the wet signal stays
/// in the linear range of its soft limit, so the inputs here are small
fn beitrag(k: &[(usize, f32)], x: &[f32]) -> Vec<(f32, f32)> {
    let mut zu = k.to_vec();
    zu.push(TOR_ZU);
    let (o, z) = (lauf(&mut lade(k), x), lauf(&mut lade(&zu), x));
    o.iter().zip(&z).map(|(a, b)| (a.0 - b.0, a.1 - b.1)).collect()
}

#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "the distance delay is creative, not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut n: Vec<(usize, &str)> = p.regler_namen.iter().map(|(nr, s)| (*nr, s.as_str())).collect();
    n.sort();
    assert_eq!(n.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert_eq!(n.iter().map(|(nr, _)| *nr).collect::<Vec<_>>(), (1..=NAMEN.len()).collect::<Vec<_>>());
    let x = common::musik_probe();
    let y = lauf(&mut lade(&[]), &x);
    let pegel = db(&y);
    println!("MESS fx-drei-mikro defaults: peak {:.3}, rms {pegel:.1} dB", spitze(&y));
    assert!(pegel > -60.0, "silent at the defaults ({pegel} dB)");
    assert!(spitze(&y) <= 0.95, "peak {} above 0.95 on the probe", spitze(&y));
    // with the gate open the room mics add a clearly audible room: the level rises, and the wet level at Mix 1 stays within 12 dB below and 6 dB above the input
    let ein = 20.0 * (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt().log10();
    let wet = db(&lauf(&mut lade(&[(MIX, 1.0), TOR_OFFEN]), &x));
    println!("MESS fx-drei-mikro wet level at Mix 1, gate open: {wet:.1} dB against the input {ein:.1} dB");
    assert!(wet - ein > -12.0 && wet - ein < 6.0, "the wet level is {} dB against the input", wet - ein);
}

#[test]
fn jeder_regler_wirkt() {
    // knob 0 against 1, the others at the 0.5 fill; the room mics only speak while the gate is open, so the knobs of the mics, the room and the fader are swept with
    // the gate open; Gate Release and Hold act only when the gate closes again (a threshold of -6 dB that the probe falls below between its kicks, and for
    // Release a Hold of 0, since the default Hold of 400 ms spans the 250 ms between two kicks), the compressor knobs act on Mic 1 with a low threshold
    let x = common::musik_probe();
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); lauf(&mut p, &x) };
    for nr in 1..=NAMEN.len() {
        let umfeld: Vec<(usize, f32)> = match nr {
            1..=4 | 13..=17 => vec![TOR_OFFEN],
            6 | 8 => vec![(GTH, 0.9), (GPRE, 1.0), (GHOLD, 0.0)],
            7 => vec![(GTH, 0.9), (GPRE, 1.0)],
            9..=12 => vec![(CTH, 0.2), (CRAT, 0.8)],
            _ => vec![],
        };
        let mit = |v: f32| { let mut k = umfeld.clone(); k.retain(|e| e.0 != nr); k.push((nr, v)); k };
        let (a, b) = (probe(&mit(0.0)), probe(&mit(1.0)));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-drei-mikro knob {nr} ({}): {d:.6}", NAMEN[nr - 1]);
        assert!(d > 1e-4, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn mix_null_ist_die_eingabe() {
    let x = rauschen(30_000, 0.7);
    let y = lauf(&mut lade(&[(MIX, 0.0)]), &x);
    let fehler = y.iter().zip(&x).fold(0.0f32, |m, ((l, r), v)| m.max((l - v).abs()).max((r - v).abs()));
    println!("MESS fx-drei-mikro Mix 0 against the input: largest deviation {fehler:.9}");
    assert!(fehler <= 1e-6, "Mix 0 changes the input by {fehler}");
}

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
fn drei_mikro_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(MIX, 0.9), (DIF, 0.9), (GTH, 0.2), (D2, 0.7), (D3, 0.2), (GPRE, 1.0), (CTH, 0.2), (CRAT, 0.9)]);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn die_enden_der_regler_bleiben_im_rahmen() {
    // five seconds of pink noise and of a 60 Hz sine at -6 dBFS, each knob at 0 and at 1 (others at the fill), and all knobs at 0 and at 1 together
    let signale = [("pink noise", rosa(5 * 48_000)), ("60 Hz sine", sinus(60.0, 5 * 48_000, 0.5))];
    let mut einstellungen: Vec<(String, Vec<(usize, f32)>)> = Vec::new();
    for nr in 1..=NAMEN.len() { for v in [0.0f32, 1.0] { einstellungen.push((format!("knob {nr} ({}) at {v}", NAMEN[nr - 1]), vec![(nr, v)])); } }
    for v in [0.0f32, 1.0] { einstellungen.push((format!("all knobs at {v}"), (1..=NAMEN.len()).map(|nr| (nr, v)).collect())); }
    // the cases that run away in a feedback reverb or a gain stage: longest decay with the gate open and the fader up, compressor gain at the top
    einstellungen.push(("longest decay, gate open, full wet".to_string(), vec![(MIX, 1.0), (DECAY, 1.0), (GTH, 0.0), (17, 1.0)]));
    einstellungen.push(("compressor gain at the top, gate open".to_string(), vec![(MIX, 1.0), (CG, 1.0), (CTH, 0.3), (GTH, 0.0), (17, 1.0)]));
    einstellungen.push(("longest hold, gate open on Mic 1, fader up".to_string(), vec![(MIX, 1.0), (GHOLD, 1.0), (GPRE, 1.0), (GTH, 0.0), (17, 1.0), (15, 1.0), (16, 1.0)]));
    let mut groesste = 0.0f32;
    for (signal, x) in &signale {
        for (wie, k) in &einstellungen {
            let y = lauf(&mut lade(k), x);
            let s = spitze(&y);
            groesste = groesste.max(s);
            assert!(s <= 4.0, "{signal}, {wie}: peak {s} above 4");
        }
    }
    println!("MESS fx-drei-mikro largest peak over the knob ends: {groesste:.3}");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run (`PIN fx-drei-mikro ...` lines); guards later drift of the blocks and the graph, not the first version.
    // The script is half a second long and sets every knob once before the first sample
    render_hilfe::pin_start("fx-drei-mikro", GERAET, &render_hilfe::panel_start("fx-drei-mikro"), 0x5b1dd6dd58d57e11);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-drei-mikro", GERAET, &[(None, 0x5b1dd6dd58d57e11), (Some(0.2), 0xc480f0d3abb65827), (Some(0.8), 0x3630472eb56de0fc)]);
}

// ------------------------------------------------------------------------------------------------------------------ measured properties

/// RT60 of `y` (one side) by Schroeder backward integration: the decay between -5 and -25 dB, extrapolated to 60 dB
fn rt60(y: &[f32]) -> f64 {
    let mut e = vec![0.0f64; y.len()];
    let mut summe = 0.0f64;
    for i in (0..y.len()).rev() { summe += (y[i] as f64).powi(2); e[i] = summe; }
    let d: Vec<f64> = e.iter().map(|v| 10.0 * (v / e[0]).max(1e-30).log10()).collect();
    let t5 = d.iter().position(|v| *v < -5.0).expect("no -5 dB point");
    let t25 = d.iter().position(|v| *v < -25.0).expect("no -25 dB point");
    60.0 * (t25 - t5) as f64 / 20.0 / SR as f64
}

#[test]
fn der_decay_regler_stellt_die_nachhallzeit_ein() {
    // an impulse into the open gate (a long Hold and Release keep it open while the tail rings), Mix 1; the first 200 ms (the direct sound of Mic 1) are
    // left out of the analysis. The order's own example: Room Decay at 2 s gives 1.6 .. 2.4 s
    let mut gemessen = Vec::new();
    for s in [1.0f64, 2.0, 4.0] {
        let k = [(MIX, 1.0), (GTH, 0.0), (GHOLD, 1.0), (GREL, 1.0), (DECAY, knopf(0.3, 2.0, 7.0, true, s))];
        let y = lauf(&mut lade(&k), &impuls(((s * 2.0 + 3.0) * 48_000.0) as usize, 0.1));
        let l: Vec<f32> = y[9_600..].iter().map(|v| v.0).collect();
        let t = rt60(&l);
        println!("MESS fx-drei-mikro RT60 at Room Decay {s} s: {t:.2} s");
        assert!(t > 0.8 * s && t < 1.2 * s, "RT60 {t} s against {s} s");
        gemessen.push(t);
    }
    assert!(gemessen[1] > 1.6 && gemessen[1] < 2.4, "RT60 at 2 s: {}", gemessen[1]);
    assert!(gemessen[0] < gemessen[1] && gemessen[1] < gemessen[2], "the RT60 does not rise with the knob: {gemessen:?}");
}

#[test]
fn das_tor_oeffnet_nach_pegel() {
    // Gate Pre on (the key is Mic 1), Threshold at its middle (-30 dB): a 1 kHz sine at -40 dBFS stays below the threshold and the room mics add nothing,
    // the same sine at -20 dBFS opens the gate and the room mics add a clear room
    let pegel = |a_db: f64| {
        let a = 10f64.powf(a_db / 20.0);
        let x = sinus(1000.0, 3 * 48_000, a);
        let b = beitrag(&[(MIX, 1.0), (GPRE, 1.0), (GTH, 0.5)], &x);
        db(&b[2 * 48_000..]) - a_db as f32
    };
    let (leise, laut) = (pegel(-40.0), pegel(-20.0));
    println!("MESS fx-drei-mikro room mics at Threshold -30 dB: {leise:.1} dB re the input at -40 dBFS, {laut:.1} dB at -20 dBFS");
    // the gate shuts the mics, the contribution of the quiet sine is the difference of two equal renders
    assert!(laut > -20.0, "the loud sine does not open the room: {laut} dB");
    assert!(leise < laut - 60.0, "the quiet sine leaks: {leise} dB against {laut} dB");
}

/// Level of `y` in 50 ms windows (both sides)
fn huellkurve(y: &[(f32, f32)]) -> Vec<f32> { y.chunks(2_400).map(db).collect() }

#[test]
fn hold_haelt_die_raummikros_so_lange_offen() {
    // a half second of noise (rms 0.05) ends at 0.6 s; Release 5 ms. The gate shuts when the key has fallen and the Hold has run out; the key (Mic 1 with a
    // little of the room tail) falls below the threshold a short while after the noise. So the Hold is measured as a difference: the time at which the room
    // mics shut, found against a run with Hold 2000 ms (still open): the first 50 ms window in which the run lies 12 dB below it. A Hold 400 ms longer
    // shuts 400 ms later
    let mut x = vec![0.0f32; 5 * 48_000];
    for (i, v) in rosa(24_000).iter().enumerate() { x[12_000 + i] = v * 0.2; }
    let kurve = |hold_ms: f64| {
        let k = [(MIX, 1.0), (GPRE, 1.0), (GTH, 0.5), (GREL, 0.0), (GHOLD, knopf(0.0, 400.0, 2000.0, false, hold_ms))];
        huellkurve(&beitrag(&k, &x))
    };
    let lang = kurve(2000.0);
    let schluss = |hold_ms: f64| {
        let kurz = kurve(hold_ms);
        let zu = (12..lang.len()).find(|&i| lang[i] > -80.0 && kurz[i] < lang[i] - 12.0).expect("the gate never closes");
        // before the shut the two agree
        let vorher = (14..zu.saturating_sub(2).max(15)).map(|i| (kurz[i] - lang[i]).abs()).fold(0.0f32, f32::max);
        assert!(vorher < 1.0, "Hold {hold_ms}: the run differs from the long hold by {vorher} dB before it shuts");
        zu as f64 * 0.05 - 0.6
    };
    let (a, b, c) = (schluss(200.0), schluss(600.0), schluss(1000.0));
    println!("MESS fx-drei-mikro room mics shut {a:.2} s (Hold 200 ms), {b:.2} s (600 ms), {c:.2} s (1000 ms) after the noise ended");
    assert!((b - a - 0.4).abs() < 0.11 && (c - b - 0.4).abs() < 0.11, "400 ms more Hold should shut 400 ms later: {a}, {b}, {c}");
}

#[test]
fn die_kompressorkennlinie_macht_aus_12_db_ueber_der_schwelle_3_db() {
    // Mic 1 only (the gate shut at 0 dB), Mix 1, threshold -30 dB (0.25 of -40 .. -20 .. 0), Gain 0 dB: a 1 kHz sine at -22 dB and at -10 dB (both above the 6 dB knee)
    // comes out 12 dB apart at ratio 1 and about 3 dB apart at ratio 4
    let pegel = |a: f64, ratio: f64| {
        let k = [(MIX, 1.0), TOR_ZU, (CTH, 0.25), (CG, 0.0), (CRAT, knopf(1.0, 5.0, 20.0, true, ratio))];
        let y = lauf(&mut lade(&k), &sinus(1000.0, 2 * 48_000, a));
        db(&y[48_000..])
    };
    let (leise, laut) = (10f64.powf(-22.0 / 20.0), 10f64.powf(-10.0 / 20.0));
    let aus = pegel(laut, 1.0) - pegel(leise, 1.0);
    let ein = pegel(laut, 4.0) - pegel(leise, 4.0);
    println!("MESS fx-drei-mikro compressor: 12 dB in gives {aus:.2} dB at ratio 1 and {ein:.2} dB at ratio 4");
    assert!((aus - 12.0).abs() < 0.5, "ratio 1: {aus} dB");
    assert!((ein - 3.0).abs() < 0.8, "ratio 4: {ein} dB");
}

#[test]
fn die_distanz_verzoegert_das_raummikro_um_bis_zu_120_millisekunden() {
    // an impulse with the gate open: what the room mics add starts when the direct sound of Mic 2 arrives, Distance * 120 ms later. Mic 3 stands far back
    // (Distance 1, no direct share), so the first sound is Mic 2's
    let einsatz = |d: f32| {
        let k = [(MIX, 1.0), TOR_OFFEN, (D2, d), (D3, 1.0)];
        let b = beitrag(&k, &impuls(24_000, 0.05));
        b.iter().position(|(l, r)| l.abs().max(r.abs()) > 1e-4).expect("silent")
    };
    // Distance 0, 0.25, 0.5 of the knob are 0, 0.4 * ... : the knob runs 0 .. 1 with 0.4 in the middle, each half linear
    let werte: Vec<(f32, f64)> = vec![(0.0, 0.0), (0.5, 0.4), (0.75, 0.7)];
    let mut vor = 0usize;
    for (knob, dist) in werte {
        let n = einsatz(knob);
        let soll = dist * 0.120 * 48_000.0;
        println!("MESS fx-drei-mikro Distance {dist}: the room mic starts at sample {n} (expected {soll:.0})");
        assert!((n as f64 - soll).abs() < 120.0, "starts at {n}, not near {soll}");
        assert!(n >= vor, "not monotonic");
        vor = n;
    }
}

#[test]
fn hf_gain_senkt_das_hochband_um_mehr_als_12_db_und_hebt_nie() {
    // white noise at -26 dBFS rms into the open gate, Mix 1: the energy above about 6 kHz (a second difference, which is a high-pass at 6 dB per
    // octave and a zero at DC) of what the room mics add, High Frequency Gain at its minimum (-18 dB) against its maximum (0 dB). The maximum is the top: the knob never boosts
    let x = rauschen(2 * 48_000, 0.17);
    let hoch = |g: f32| {
        let b = beitrag(&[(MIX, 1.0), TOR_OFFEN, (15, g)], &x);
        let l: Vec<f32> = b[48_000..].iter().map(|v| v.0).collect();
        let d: Vec<(f32, f32)> = (2..l.len()).map(|i| (l[i] - 2.0 * l[i - 1] + l[i - 2], 0.0)).collect();
        db(&d)
    };
    let (tief, oben) = (hoch(0.0), hoch(1.0));
    println!("MESS fx-drei-mikro high band of the room mics: {tief:.1} dB at High Frequency Gain -18 dB, {oben:.1} dB at 0 dB, {:.1} dB lower", oben - tief);
    assert!(oben - tief > 12.0, "the high band falls by {} dB only", oben - tief);
    // the knob at 0 dB is the plain room: the unity-gain end is not louder than any other setting
    let mitte = hoch(0.5);
    assert!(mitte <= oben + 0.1 && tief <= mitte, "the high band rises with the cut: {tief}, {mitte}, {oben}");
}

/// Cost at the defaults: seconds of CPU per second of audio, stereo noise in, 48 kHz (run with `--ignored --nocapture`)
#[test]
#[ignore]
fn kosten() {
    let x = rauschen(20 * 48_000, 0.3);
    let mut p = lade(&[]);
    lauf(&mut p, &x[..48_000]);
    let t = std::time::Instant::now();
    let y = lauf(&mut p, &x);
    let s = t.elapsed().as_secs_f64();
    println!("MESS fx-drei-mikro cost: {:.4} s per s of audio ({:.2} % of real time, one core); peak {:.2}", s / 20.0, s / 20.0 * 100.0, spitze(&y));
}
