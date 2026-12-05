//! Nine Rooms device (demos/fx-hall-typen.json), built by `build_reverb_types.py` from existing blocks: fdn, multitap, kennlinie, eq, leitung, krume, wahl.
//! Pins: loads as a stereo effect with the 0.5 fill and the 35 knob names, finite and audible at the defaults, every knob acts, Mix 0 is the dry
//! input (within -120 dB), no allocation in the real-time path, reset renders like fresh, every knob at its minimum and maximum (and all together) stays
//! finite and inside +-4 on pink noise and on a 60 Hz sine at -6 dBFS, the stored render fingerprints at three settings, and three measured
//! properties: the Decay knob sets the RT60 in every one of the nine rooms, the nine rooms sit within 6 dB of each other at the same Decay, and a delay
//! line of 1000 ms lands 24000 samples later than one of 500 ms with a repeat in opposite polarity at negative Feedback. Also: the compressor curve at
//! ratio 4, the rooms differ, Predelay On off removes the built-in delay, Room Size with Glide moves the tail. `kosten` (ignored) prints the cost.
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
const HALL: &str = include_str!("../demos/fx-hall-typen.json");
const NAMEN: [&str; 35] = [
    "Type", "Variant", "Decay", "Room Size", "Glide", "Mod Depth", "Mod Rate", "Lo-Fi", "Predelay", "Diffusion", "Early Level", "Tail Level", "Mix", "Input",
    "Output", "Delay Left", "Delay Right", "Delay Level", "Delay Feedback", "Delay Position", "Comp Position", "Comp Threshold", "Comp Ratio", "Comp Attack",
    "Comp Release", "Comp Gain", "EQ Low Gain", "EQ Low Freq", "EQ Mid Gain", "EQ Mid Freq", "EQ Mid Q", "EQ High Gain", "EQ High Freq", "Predelay On",
    "Diffusion On",
];
// knob numbers
const TYP: usize = 1;
const VAR: usize = 2;
const DECAY: usize = 3;
const SIZE: usize = 4;
const GLIDE: usize = 5;
const MDEP: usize = 6;
const PRE: usize = 9;
const DIF: usize = 10;
const EARLY: usize = 11;
const TAIL: usize = 12;
const MIX: usize = 13;
const DTL: usize = 16;
const DTR: usize = 17;
const DLV: usize = 18;
const DFB: usize = 19;
const DPOS: usize = 20;
const CPOS: usize = 21;
const CTH: usize = 22;
const CRAT: usize = 23;
const LG: usize = 27;
const MG: usize = 29;
const HG: usize = 32;
const PDON: usize = 34;

/// The nine rooms in the order of the document: knob values of Type (family 0..4 of 5) and Variant
const RAEUME: [(&str, usize, f32); 9] = [
    ("Hall 1", 0, 0.0), ("Hall 2", 0, 1.0), ("Chamber 1", 1, 0.0), ("Chamber 2", 1, 1.0), ("Room 1", 2, 0.0), ("Room 2", 2, 1.0),
    ("Plate 1", 3, 0.0), ("Plate 2", 3, 1.0), ("Ambience", 4, 0.0),
];
fn raum(i: usize) -> Vec<(usize, f32)> { let (_, f, v) = RAEUME[i]; vec![(TYP, f as f32 / 4.0), (VAR, v)] }

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(HALL, SR).unwrap_or_else(|e| panic!("{e}"));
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
fn rms(y: &[(f32, f32)]) -> f32 { (y.iter().map(|(l, r)| l * l + r * r).sum::<f32>() / (2 * y.len()) as f32).sqrt() }
fn db(y: &[(f32, f32)]) -> f32 { 20.0 * rms(y).max(1e-12).log10() }

fn impuls(n: usize) -> Vec<f32> { let mut x = vec![0.0; n]; x[0] = 0.5; x }


#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "the pre-delay is creative, not reported to the host");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut n: Vec<(usize, &str)> = p.regler_namen.iter().map(|(nr, s)| (*nr, s.as_str())).collect();
    n.sort();
    assert_eq!(n.iter().map(|(_, s)| *s).collect::<Vec<_>>(), NAMEN);
    assert_eq!(n.iter().map(|(nr, _)| *nr).collect::<Vec<_>>(), (1..=NAMEN.len()).collect::<Vec<_>>());
    let x = common::musik_probe();
    let mut q = lade(&[]);
    let y = lauf(&mut q, &x);
    let pegel = db(&y);
    println!("MESS fx-hall-typen defaults: peak {:.3}, rms {pegel:.1} dB", spitze(&y));
    assert!(pegel > -60.0, "silent at the defaults ({pegel} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
    // level of the wet signal: at Mix 1 the reverb return sits within 12 dB below and 3 dB above the input level
    let wet = db(&lauf(&mut lade(&[(MIX, 1.0)]), &x));
    let ein = 20.0 * (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt().log10();
    println!("MESS fx-hall-typen wet level at Mix 1: {wet:.1} dB against the input {ein:.1} dB");
    assert!(wet - ein > -12.0 && wet - ein < 3.0, "the wet level is {} dB against the input", wet - ein);
}

#[test]
fn jeder_regler_wirkt() {
    // knob 0 against 1, the others at the 0.5 fill; some knobs only shape something that is switched on or that moves, so they are swept next to the
    // control that wakes them: the delay next to Delay Position Pre, the compressor next to Pre and a low threshold, the equaliser frequencies and Q
    // next to a gain, Mod Rate next to Mod Depth, Glide next to a Room Size away from its start (the smoothers start at the middle size)
    let x = common::musik_probe();
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); lauf(&mut p, &x) };
    for nr in 1..=NAMEN.len() {
        let umfeld: Vec<(usize, f32)> = match nr {
            5 => vec![(SIZE, 1.0)],
            7 => vec![(MDEP, 1.0)],
            16..=19 => vec![(DPOS, 0.0)],
            20 => vec![(DLV, 1.0)],
            21 => vec![(CTH, 0.0), (CRAT, 1.0)],
            22..=26 => vec![(CPOS, 0.0), (CTH, 0.15), (CRAT, 0.8)],
            28 => vec![(LG, 1.0)],
            30 | 31 => vec![(MG, 1.0)],
            33 => vec![(HG, 1.0)],
            _ => vec![],
        };
        let mit = |v: f32| { let mut k = umfeld.clone(); k.push((nr, v)); k };
        let (a, b) = (probe(&mit(0.0)), probe(&mit(1.0)));
        let d = a.iter().zip(&b).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-hall-typen knob {nr} ({}): {d:.6}", NAMEN[nr - 1]);
        assert!(d > 1e-4, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn mix_null_ist_die_eingabe() {
    // Mix 0, Input and Output at 0 dB (their start): nothing nonlinear on the dry path
    let x = rauschen(30_000, 0.7);
    let mut p = lade(&[(MIX, 0.0)]);
    let y = lauf(&mut p, &x);
    let fehler = y.iter().zip(&x).fold(0.0f32, |m, ((l, r), v)| m.max((l - v).abs()).max((r - v).abs()));
    println!("MESS fx-hall-typen Mix 0 against the input: largest deviation {fehler:.9}");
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
fn hall_typen_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(MIX, 0.7), (DIF, 0.9), (SIZE, 0.8), (MDEP, 0.9), (DPOS, 1.0), (DLV, 1.0), (CPOS, 1.0), (CTH, 0.2), (8, 0.5)]);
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
    // the cases that run away in a feedback reverb or loop: longest decay, delay into the reverb at full feedback, compressor gain and the equaliser up
    einstellungen.push(("longest decay, full wet".to_string(), vec![(MIX, 1.0), (DECAY, 1.0), (TAIL, 1.0)]));
    einstellungen.push(("delay at full feedback into the reverb".to_string(), vec![(MIX, 1.0), (DPOS, 0.0), (DLV, 1.0), (DFB, 1.0), (DECAY, 1.0), (DTL, 0.01), (DTR, 0.01)]));
    einstellungen.push(("negative delay feedback, after the reverb".to_string(), vec![(MIX, 1.0), (DPOS, 1.0), (DLV, 1.0), (DFB, 0.0), (DTL, 0.01), (DTR, 0.02)]));
    einstellungen.push(("equaliser and compressor gain at the top".to_string(), vec![(MIX, 1.0), (LG, 1.0), (MG, 1.0), (HG, 1.0), (26, 1.0), (CPOS, 1.0), (CTH, 0.3)]));
    let mut groesste = 0.0f32;
    for (signal, x) in &signale {
        for (wie, k) in &einstellungen {
            let mut p = lade(k);
            let y = lauf(&mut p, x);
            let s = spitze(&y);
            groesste = groesste.max(s);
            assert!(s <= 4.0, "{signal}, {wie}: peak {s} above 4");
        }
    }
    println!("MESS fx-hall-typen largest peak over the knob ends: {groesste:.3}");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run (`PIN fx-hall-typen ...` lines); guards later drift of the blocks and the graph, not the first version.
    // The script is half a second long and sets every knob once before the first sample
    render_hilfe::pin_start("fx-hall-typen", HALL, &render_hilfe::panel_start("fx-hall-typen"), 0xef70869d8ff3cc11);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-hall-typen", HALL, &[(None, 0x521463834ba069ec), (Some(0.2), 0x649b0b9c0100749e), (Some(0.4), 0x9b76b1211c59836c)]);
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

/// RT60 of the left side for an impulse in, Mix 1, with the given knobs on top
fn nachhall(k: &[(usize, f32)], sekunden: usize) -> f64 {
    let mut alle = vec![(MIX, 1.0)];
    alle.extend_from_slice(k);
    let mut p = lade(&alle);
    let y: Vec<f32> = lauf(&mut p, &impuls(sekunden * 48_000)).iter().map(|v| v.0).collect();
    rt60(&y)
}

#[test]
fn der_decay_regler_stellt_in_allen_neun_raeumen_die_nachhallzeit_ein() {
    // Decay knob 0.5 is 2.0 s (the middle value), 0.25 is 0.2 * 10^0.5 = 0.63 s, 0.75 is 2 * 15^0.5 = 7.75 s (each half geometric)
    for i in 0..RAEUME.len() {
        let mut gemessen = Vec::new();
        for (k, s) in [(0.25f32, 0.2 * 10.0f64.sqrt()), (0.5, 2.0), (0.75, 2.0 * 15.0f64.sqrt())] {
            let mut u = raum(i);
            u.push((DECAY, k));
            let t = nachhall(&u, if k > 0.7 { 14 } else { 6 });
            println!("MESS fx-hall-typen {} RT60 at Decay knob {k}: {t:.2} s (set {s:.2} s)", RAEUME[i].0);
            assert!(t > 0.7 * s && t < 1.3 * s, "{}: RT60 {t} s against {s} s at knob {k}", RAEUME[i].0);
            gemessen.push(t);
        }
        assert!(gemessen[0] < gemessen[1] && gemessen[1] < gemessen[2], "{}: the RT60 does not rise with the knob: {gemessen:?}", RAEUME[i].0);
        // the stated window of the order: Decay at 2 s gives 1.6 .. 2.4 s
        assert!(gemessen[1] > 1.6 && gemessen[1] < 2.4, "{}: RT60 at 2 s: {}", RAEUME[i].0, gemessen[1]);
    }
}

#[test]
fn die_neun_raeume_liegen_bei_gleichem_decay_nahe_beieinander() {
    // the document's own check: the level of the nine types at the same decay differs by less than 6 dB. Music probe, Mix 1, defaults otherwise
    let x = common::musik_probe();
    let pegel: Vec<f32> = (0..RAEUME.len()).map(|i| { let mut u = raum(i); u.push((MIX, 1.0)); db(&lauf(&mut lade(&u), &x)) }).collect();
    for (i, p) in pegel.iter().enumerate() { println!("MESS fx-hall-typen {} wet level at Mix 1: {p:.1} dB", RAEUME[i].0); }
    let (lo, hi) = (pegel.iter().cloned().fold(f32::MAX, f32::min), pegel.iter().cloned().fold(f32::MIN, f32::max));
    println!("MESS fx-hall-typen spread over the nine rooms: {:.1} dB", hi - lo);
    assert!(hi - lo < 6.0, "the nine rooms differ by {} dB", hi - lo);
}

#[test]
fn die_raeume_klingen_verschieden() {
    // energy of the first 100 ms against everything after (impulse, Mix 1): a room is earlier than a hall, a plate is later than both; the rooms
    // differ in their tail shape too, so no two of the nine renders are alike
    let x = impuls(2 * 48_000);
    let mut ys = Vec::new();
    let mut frueh = Vec::new();
    for i in 0..RAEUME.len() {
        let mut u = raum(i);
        u.push((MIX, 1.0));
        let y = lauf(&mut lade(&u), &x);
        let e = |s: &[(f32, f32)]| s.iter().map(|(l, r)| (l * l + r * r) as f64).sum::<f64>();
        let v = 10.0 * (e(&y[..4_800]) / e(&y[4_800..])).log10();
        println!("MESS fx-hall-typen {} early to late energy: {v:.1} dB", RAEUME[i].0);
        frueh.push(v);
        ys.push(y);
    }
    assert!(frueh[4] > frueh[0] + 3.0, "Room 1 is not earlier than Hall 1: {} against {}", frueh[4], frueh[0]);
    for a in 0..ys.len() { for b in a + 1..ys.len() {
        let d = ys[a].iter().zip(&ys[b]).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()));
        assert!(d > 1e-3, "{} and {} render alike", RAEUME[a].0, RAEUME[b].0);
    } }
}

/// Isolates one delay: Mix 1, no early reflections, no tail, Delay Position Post at 0 dB. Returns the (left, right) output for an impulse of 0.1
fn delay_antwort(l_ms: f32, r_ms: f32, fb: f32, sekunden: usize) -> Vec<(f32, f32)> {
    let mut x = vec![0.0f32; sekunden * 48_000];
    x[0] = 0.1;
    let k = [(MIX, 1.0), (EARLY, 0.0), (TAIL, 0.0), (DPOS, 1.0), (DLV, 1.0), (DFB, fb), (DTL, l_ms / 1000.0), (DTR, r_ms / 1000.0), (PDON, 0.0)];
    lauf(&mut lade(&k), &x)
}

fn spitze_bei(y: &[f32], von: usize, bis: usize) -> (usize, f32) {
    let mut best = (von, 0.0f32);
    for i in von..bis.min(y.len()) { if y[i].abs() > best.1.abs() { best = (i, y[i]); } }
    best
}

#[test]
fn die_delayzeit_1000_ms_liegt_auf_dem_sample_und_negative_rueckkopplung_dreht_die_polaritaet() {
    // the filters of the fixed Delay-EQ delay the peak by a few samples; the same in both settings, so the difference between a delay of 500 ms and one
    // of 1000 ms is exactly 24000 samples (the knob ranges 0 .. 1000 ms: 0.5 and 1.0). Left and right have their own time
    let a = delay_antwort(500.0, 250.0, 0.5, 3);
    let b = delay_antwort(1000.0, 1000.0, 0.5, 3);
    let (la, ra): (Vec<f32>, Vec<f32>) = a.iter().cloned().unzip();
    let (lb, rb): (Vec<f32>, Vec<f32>) = b.iter().cloned().unzip();
    let pa = spitze_bei(&la, 100, 40_000).0;
    let pb = spitze_bei(&lb, 100, 60_000).0;
    let pr = spitze_bei(&ra, 100, 40_000).0;
    let prb = spitze_bei(&rb, 100, 60_000).0;
    println!("MESS fx-hall-typen delay left peak at {pa} (500 ms) and {pb} (1000 ms), shift {}; right {pr} (250 ms) and {prb} (1000 ms)", pb as i64 - pa as i64);
    assert!((pb as i64 - pa as i64 - 24_000).abs() <= 1, "the shift is {} samples, not 24000", pb as i64 - pa as i64);
    assert!((prb as i64 - pr as i64 - 36_000).abs() <= 1, "the right line shifts by {} samples, not 36000", prb as i64 - pr as i64);
    // negative feedback: the first repeat has the polarity of the input, the second repeat the opposite one at about half the size
    let knopf = (-0.5f32 + 0.9) / 1.8;   // Feedback runs -0.9 .. 0.9 over the knob: -0.5 sits at (-0.5 + 0.9) / 1.8
    let c = delay_antwort(300.0, 300.0, knopf, 3);
    let lc: Vec<f32> = c.iter().map(|v| v.0).collect();
    let (_, e1) = spitze_bei(&lc, 100, 21_600);
    let (_, e2) = spitze_bei(&lc, 21_600, 36_000);
    println!("MESS fx-hall-typen feedback -50 %: first repeat {e1:.4}, second repeat {e2:.4}, ratio {:.3}", e2 / e1);
    assert!(e1 > 0.0 && e2 < 0.0, "polarity: {e1}, {e2}");
    assert!(e2 / e1 < -0.35 && e2 / e1 > -0.65, "the second repeat is {} of the first", e2 / e1);
}

#[test]
fn die_kompressorkennlinie_macht_aus_12_db_ueber_der_schwelle_3_db() {
    // Comp Post, ratio 4 (the middle of the knob), threshold -30 dB: a 1 kHz sine at -22 dB and at -10 dB (both above the 6 dB knee) comes out
    // 12 dB apart with the compressor off and about 3 dB apart with it on. The sine goes through the delay line at 1 ms (Post, level 0 dB, no feedback)
    let pegel = |a: f64, comp: f32| {
        // the threshold knob sits at 0.357 for -30 dB (the lower half of -60 .. -18 dB is linear over 0 .. 0.5)
        let k = [(MIX, 1.0), (EARLY, 0.0), (TAIL, 0.0), (DPOS, 1.0), (DLV, 1.0), (DFB, 0.5), (DTL, 0.001), (DTR, 0.001), (PDON, 0.0), (CPOS, comp), (CTH, 0.357)];
        let y = lauf(&mut lade(&k), &sinus(1000.0, 2 * 48_000, a));
        db(&y[48_000..])
    };
    let (leise, laut) = (10f64.powf(-22.0 / 20.0), 10f64.powf(-10.0 / 20.0));
    let aus = pegel(laut, 0.5) - pegel(leise, 0.5);
    let ein = pegel(laut, 1.0) - pegel(leise, 1.0);
    println!("MESS fx-hall-typen compressor: 12 dB in gives {aus:.2} dB with the compressor off and {ein:.2} dB at ratio 4");
    assert!((aus - 12.0).abs() < 0.5, "off: {aus} dB");
    assert!((ein - 3.0).abs() < 0.8, "ratio 4: {ein} dB");
}

#[test]
fn predelay_aus_nimmt_auch_die_eingebaute_verzoegerung_weg() {
    // Hall 2 has a built-in tail delay of 30 ms: with Predelay On at 1 and Predelay 0 the tail starts later than with it off
    let x = impuls(24_000);
    let einsatz = |an: f32| {
        // Early Level off: only the tail speaks
        let k = [(TYP, 0.0), (VAR, 1.0), (MIX, 1.0), (EARLY, 0.0), (PRE, 0.0), (PDON, an)];
        lauf(&mut lade(&k), &x).iter().position(|(l, r)| l.abs().max(r.abs()) > 1e-5).expect("silent")
    };
    let (aus, an) = (einsatz(0.0), einsatz(1.0));
    println!("MESS fx-hall-typen tail onset with Predelay On off: sample {aus}, on: sample {an}, difference {} (30 ms = 1440)", an - aus);
    assert!(an > aus + 1_000, "the built-in delay is not removed: {aus} against {an}");
}

#[test]
fn room_size_mit_glide_verschiebt_den_nachhall_beim_fahren() {
    // Room Size goes from the middle to the top after one second of a 440 Hz sine; with Glide at 0 the lines change at once (smoothed only by the network),
    // with Glide at 1 (20 s smoother) they barely move, so the two renders differ after the change and agree before it
    let x = sinus(440.0, 4 * 48_000, 0.2);
    let lauf_mit = |glide: f32| {
        let mut p = lade(&[(MIX, 1.0), (GLIDE, glide), (DECAY, 0.6)]);
        let mut y = Vec::new();
        for (i, v) in x.iter().enumerate() {
            if i == 48_000 { p.setze_regler(SIZE, 1.0); }
            p.setze_eingang(*v, *v);
            y.push(p.sample_stereo());
        }
        y
    };
    let (schnell, langsam) = (lauf_mit(0.0), lauf_mit(1.0));
    let d = |a: usize, b: usize| schnell[a..b].iter().zip(&langsam[a..b]).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()));
    let (vor, nach) = (d(0, 47_000), d(60_000, 150_000));
    println!("MESS fx-hall-typen Room Size step: render difference before the step {vor:.6}, after {nach:.4}");
    assert!(vor < 1e-4 && nach > 0.005, "before {vor}, after {nach}");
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
    println!("MESS fx-hall-typen cost: {:.4} s per s of audio ({:.2} % of real time, one core); peak {:.2}", s / 20.0, s / 20.0 * 100.0, spitze(&y));
}
