//! Spring Lab device (demos/fx-feder-physik.json), built by `build_spring_physik.py` around the `feder` block: a spring tank with its physical
//! values as knobs (springs, tank size, tension, low and high damping, a resonance at the high damping corner), a tremolo that sits before or
//! behind the tank, and a slow modulation of the spring transit time.
//! Pins: loads as a stereo effect with the 0.5 fill and the known knob names, finite and audible at the defaults, every knob acts, Mix 0 with the
//! tremolo off passes the input, every knob at its minimum and at its maximum stays finite inside +-4 on pink noise and on a 60 Hz sine, no allocation
//! in the real-time path, reset renders like fresh, the stored render fingerprints at three settings, and measured properties: the reverberation time
//! against Decay, the tremolo (rate, depth, before or behind the tank), the resonance peak that follows High Damp, the level step between one and three
//! springs, the tank size, the modulation, the cost.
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
const GRAPH: &str = include_str!("../demos/fx-feder-physik.json");
const NAMEN: [&str; 13] = ["Mix", "Decay", "Tension", "Springs", "Low Damp", "High Damp", "Resonance", "Tremolo Depth", "Tremolo Speed", "Modulation",
                           "Tank", "Tremolo Position", "Tempo Sync"];

// knob numbers
const MIX: usize = 1;
const DECAY: usize = 2;
const SPRINGS: usize = 4;
const LOW: usize = 5;
const HIGH: usize = 6;
const RES: usize = 7;
const DEPTH: usize = 8;
const SPEED: usize = 9;
const MODUL: usize = 10;
const TANK: usize = 11;
const POS: usize = 12;
/// two position switches: the graph reads position 0 and 1; the 0.5 fill reads Tank = Large, Position = Pre
const KLEIN: f32 = 0.0;
const GROSS: f32 = 1.0;
const PRE: f32 = 0.0;
const POST: f32 = 1.0;

fn lade(k: &[(usize, f32)]) -> Programm {
    let mut p = uebersetze(GRAPH, SR).unwrap_or_else(|e| panic!("{e}"));
    for &(n, v) in k { p.setze_regler(n, v); }
    p
}

/// Knob position of a value on a range with the centre value at 0.5 (each half geometric); the inverse of the graph's `regler` nodes
fn pos_log(v: f64, lo: f64, mitte: f64, hi: f64) -> f32 {
    (if v <= mitte { 0.5 * (v / lo).ln() / (mitte / lo).ln() } else { 0.5 + 0.5 * (v / mitte).ln() / (hi / mitte).ln() }) as f32
}
fn pos_decay(s: f64) -> f32 { pos_log(s, 0.35, 2.0, 10.0) }
fn pos_hoch(hz: f64) -> f32 { pos_log(hz, 1000.0, 5000.0, 12000.0) }
fn pos_tempo(hz: f64) -> f32 { pos_log(hz, 0.1, 2.0, 12.0) }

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

/// The wet path alone (left side): the render at Mix 1 minus the render at Mix 0, same input and every other knob equal. The tremolo, the
/// resonance and the modulation stay as set, so a test that wants the plain tank sets those to zero
fn nass(k: &[(usize, f32)], x: &[f32]) -> Vec<f32> {
    let mit = |m: f32| {
        let mut v: Vec<(usize, f32)> = k.iter().cloned().filter(|&(n, _)| n != MIX).collect();
        v.push((MIX, m));
        let mut p = lade(&v);
        lauf(&mut p, x)
    };
    mit(1.0).iter().zip(mit(0.0)).map(|(a, b)| a.0 - b.0).collect()
}

/// the plain tank: no tremolo, no resonance, no modulation
const SCHLICHT: [(usize, f32); 3] = [(DEPTH, 0.0), (RES, 0.0), (MODUL, 0.0)];
fn schlicht(k: &[(usize, f32)]) -> Vec<(usize, f32)> {
    let mut v: Vec<(usize, f32)> = SCHLICHT.iter().cloned().filter(|&(n, _)| !k.iter().any(|&(m, _)| m == n)).collect();
    v.extend_from_slice(k);
    v
}

// ---------------------------------------------------------------------------------------------------------------------- basics
#[test]
fn grundpruefung() {
    let p = lade(&[]);
    assert!(p.hat_eingang(), "an effect graph");
    assert_eq!(p.latenz(), 0, "the spring tank is not delayed on the dry path");
    assert_eq!(p.regler_vorgaben(), [0.5f32; REGLER], "an insert graph keeps the 0.5 fill");
    let mut namen: Vec<(usize, &str)> = p.regler_namen.iter().map(|(n, s)| (*n, s.as_str())).collect();
    namen.sort();
    let n: Vec<&str> = namen.iter().map(|(_, s)| *s).collect();
    assert_eq!(n, NAMEN);
    let x = common::musik_probe();
    let mut q = lade(&[]);
    let y = lauf(&mut q, &x);
    let pegel = db(rms(&y));
    println!("MESS fx-feder-physik defaults: peak {:.3}, rms {pegel:.1} dB", spitze(&y));
    assert!(pegel > -60.0, "silent at the defaults ({pegel} dB)");
    assert!(spitze(&y) <= 0.9, "peak {} above 0.9 on the probe", spitze(&y));
}

#[test]
fn jeder_regler_wirkt() {
    let x = common::musik_probe();
    let probe = |k: &[(usize, f32)]| { let mut p = lade(k); lauf(&mut p, &x) };
    for nr in 1..=NAMEN.len() {
        let (ya, yb) = (probe(&[(nr, 0.0)]), probe(&[(nr, 1.0)]));
        let d = ya.iter().zip(&yb).fold(0.0f32, |m, (p, q)| m.max((p.0 - q.0).abs()).max((p.1 - q.1).abs()));
        println!("MESS sweep fx-feder-physik knob {nr} ({}): {d:.4}", NAMEN[nr - 1]);
        assert!(d > 1e-4, "knob {nr} ({}) is dead", NAMEN[nr - 1]);
    }
}

#[test]
fn mix_null_ohne_tremolo_laesst_nur_das_trockene() {
    let x = rauschen(30_000, 0.5);
    let mut p = lade(&[(MIX, 0.0), (DEPTH, 0.0)]);
    let y = lauf(&mut p, &x);
    assert!(y.iter().zip(&x).all(|((l, r), v)| (l - v).abs() < 1e-6 && (r - v).abs() < 1e-6), "Mix 0 with the tremolo off must pass the dry input");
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
    // the tank at full strength: Mix, Decay, Springs and Resonance at the top, with the tremolo and the modulation moving
    for tank in [KLEIN, GROSS] {
        stellungen.push((format!("hot tank, Tank {tank}"), vec![(MIX, 1.0), (DECAY, 1.0), (SPRINGS, 1.0), (RES, 1.0), (DEPTH, 1.0), (MODUL, 1.0), (TANK, tank)]));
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
        println!("MESS fx-feder-physik extremes, {name}: largest peak over {} settings {groesste:.3}", stellungen.len());
    }
}

// --------------------------------------------------------------------------------------------------------- measured properties
/// RT60 (s) of the 1.5 kHz band of the wet impulse response: Schroeder backward integration, slope between -5 dB and -25 dB times three
fn rt60(k: &[(usize, f32)]) -> f64 {
    let mut x = vec![0.0f32; 48_000 * 9];
    x[0] = 1.0;
    let y = band(&nass(&schlicht(k), &x), 1500.0, 1.5);
    let mut rest = vec![0.0f64; y.len()];
    let mut s = 0.0;
    for i in (0..y.len()).rev() { s += (y[i] as f64).powi(2); rest[i] = s; }
    let pegel = |i: usize| 10.0 * (rest[i] / rest[0]).log10();
    let t = |db: f64| rest.iter().enumerate().position(|(i, _)| pegel(i) < db).unwrap() as f64 / SR as f64;
    (t(-25.0) - t(-5.0)) * 3.0
}

/// Second order band-pass (RBJ, constant 0 dB peak) around `f0` with the given Q, applied twice for a steeper skirt
fn band(x: &[f32], f0: f64, q: f64) -> Vec<f32> {
    let w = 2.0 * std::f64::consts::PI * f0 / SR as f64;
    let al = w.sin() / (2.0 * q);
    let (b0, b2, a0, a1, a2) = (al, -al, 1.0 + al, -2.0 * w.cos(), 1.0 - al);
    let mut y = x.iter().map(|v| *v as f64).collect::<Vec<_>>();
    for _ in 0..2 {
        let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
        for v in y.iter_mut() {
            let o = (b0 * *v + b2 * x2 - a1 * y1 - a2 * y2) / a0;
            x2 = x1; x1 = *v; y2 = y1; y1 = o; *v = o;
        }
    }
    y.iter().map(|v| *v as f32).collect()
}

#[test]
fn nachhallzeit_folgt_decay() {
    // Tank Large: the knob is the RT60 of the 1.5 kHz band (document: 1.15 s, +-10 %); every setting is rendered with the plain tank
    for soll in [1.15f64, 2.5] {
        let ist = rt60(&[(DECAY, pos_decay(soll)), (TANK, GROSS)]);
        println!("MESS fx-feder-physik RT60 at Decay {soll} s, Tank Large: {ist:.2} s ({:+.0} %)", (ist / soll - 1.0) * 100.0);
        assert!((ist / soll - 1.0).abs() < 0.10, "RT60 {ist:.2} s against Decay {soll} s");
    }
}

#[test]
fn kleiner_tank_hat_die_kuerzere_fahne() {
    let (klein, gross) = (rt60(&[(DECAY, pos_decay(2.0)), (TANK, KLEIN)]), rt60(&[(DECAY, pos_decay(2.0)), (TANK, GROSS)]));
    println!("MESS fx-feder-physik tank size at Decay 2 s: Small {klein:.2} s, Large {gross:.2} s");
    assert!(gross > 1.4 * klein, "Large {gross:.2} s against Small {klein:.2} s");
}

/// Envelope of a signal in 5 ms RMS blocks
fn huelle(x: &[f32]) -> Vec<f32> {
    x.chunks(240).filter(|c| c.len() == 240).map(|c| (c.iter().map(|v| v * v).sum::<f32>() / 240.0).sqrt()).collect()
}

/// Rate (Hz) of an envelope from the falling crossings of its mid level between 1 s and the end, by the time between the first and the last
fn huellenrate(e: &[f32]) -> f64 {
    let e = &e[200..];
    let (lo, hi) = (e.iter().cloned().fold(f32::MAX, f32::min), e.iter().cloned().fold(0.0, f32::max));
    let mitte = 0.5 * (lo + hi);
    let t: Vec<f64> = (1..e.len()).filter(|&i| e[i - 1] >= mitte && e[i] < mitte).map(|i| (i - 1) as f64 + (e[i - 1] - mitte) as f64 / (e[i - 1] - e[i]) as f64).collect();
    assert!(t.len() >= 3, "only {} falling crossings", t.len());
    (t.len() - 1) as f64 / ((t[t.len() - 1] - t[0]) * 0.005)
}

/// swing (dB) of an envelope between its largest and smallest 5 ms block after the first second
fn hub(e: &[f32]) -> f64 {
    let e = &e[200..];
    let (lo, hi) = (e.iter().cloned().fold(f32::MAX, f32::min), e.iter().cloned().fold(0.0, f32::max));
    db(hi) as f64 - db(lo) as f64
}

#[test]
fn tremolo_geschwindigkeit_in_hertz() {
    // Mix 0, Tremolo Position Pre (the tremolo then acts on the dry path), a 1 kHz sine, Depth 1: the envelope runs at the Speed knob
    let x = sinus(1000.0, 48_000 * 10, 0.5);
    for hz in [0.5f64, 4.0] {
        let mut p = lade(&[(MIX, 0.0), (DEPTH, 1.0), (SPEED, pos_tempo(hz)), (POS, PRE)]);
        let e = huelle(&lauf(&mut p, &x).iter().map(|v| v.0).collect::<Vec<_>>());
        let ist = huellenrate(&e);
        println!("MESS fx-feder-physik tremolo speed {hz} Hz: envelope runs at {ist:.3} Hz ({:+.1} %)", (ist / hz - 1.0) * 100.0);
        assert!((ist / hz - 1.0).abs() < 0.05, "envelope {ist:.3} Hz against Speed {hz} Hz");
    }
}

#[test]
fn tremolo_vor_oder_hinter_dem_hall() {
    // Mix 0 leaves only the dry path: Pre keeps the tremolo on it (swing large at Depth 1, 6 dB at Depth 0.5), Post leaves it flat
    let x = sinus(1000.0, 48_000 * 5, 0.5);
    let hub_bei = |tiefe: f32, pos: f32| {
        let mut p = lade(&[(MIX, 0.0), (DEPTH, tiefe), (SPEED, pos_tempo(2.0)), (POS, pos)]);
        hub(&huelle(&lauf(&mut p, &x).iter().map(|v| v.0).collect::<Vec<_>>()))
    };
    let (pre_voll, pre_halb, post_voll) = (hub_bei(1.0, PRE), hub_bei(0.5, PRE), hub_bei(1.0, POST));
    println!("MESS fx-feder-physik tremolo position, Mix 0: Pre Depth 1 swing {pre_voll:.1} dB, Pre Depth 0.5 swing {pre_halb:.2} dB, Post Depth 1 swing {post_voll:.3} dB");
    assert!(pre_voll > 30.0, "Pre Depth 1: swing {pre_voll} dB");
    assert!((pre_halb - 6.02).abs() < 0.3, "Pre Depth 0.5: swing {pre_halb} dB against 6.02");
    assert!(post_voll < 0.1, "Post with Mix 0: the dry path must stay flat, swing {post_voll} dB");
    // Mix 1, Post: the tremolo sits on the wet path (the tail swings, the dry part is still there)
    let mut p = lade(&[(MIX, 1.0), (DEPTH, 1.0), (SPEED, pos_tempo(2.0)), (POS, POST)]);
    let wet = hub(&huelle(&lauf(&mut p, &x).iter().map(|v| v.0).collect::<Vec<_>>()));
    println!("MESS fx-feder-physik tremolo position, Mix 1, Post, Depth 1: swing of dry plus wet {wet:.1} dB");
    assert!(wet > 0.5, "Post with Mix 1: the wet path should swing, swing {wet} dB");
}

/// level (dB) of one frequency, averaged over the Hann windows of 4096 samples (50 % overlap) of `y` from `von`
fn welch_bei(y: &[f32], von: usize, f: f64) -> f64 {
    let n = 4096;
    let mut summe = 0.0f64;
    let mut zahl = 0;
    let mut a = von;
    while a + n <= y.len() {
        let (mut re, mut im) = (0.0f64, 0.0f64);
        for i in 0..n {
            let w = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n as f64).cos();
            let ph = std::f64::consts::TAU * f * (a + i) as f64 / SR as f64;
            re += y[a + i] as f64 * w * ph.cos();
            im += y[a + i] as f64 * w * ph.sin();
        }
        summe += re * re + im * im;
        zahl += 1;
        a += n / 2;
    }
    10.0 * (summe / zahl as f64).max(1e-30).log10()
}

#[test]
fn resonanz_sitzt_an_der_hochdaempfung() {
    // white noise through the plain tank with the resonance at 0 and at 1: the level ratio per frequency has its peak at the High Damp corner and
    // follows it from 3 kHz to 6 kHz; the peak is at least 8 dB high
    let x = rauschen(48_000 * 4, 0.3);
    for corner in [3000.0f64, 6000.0] {
        let wet = |res: f32| nass(&schlicht(&[(HIGH, pos_hoch(corner)), (RES, res)]), &x);
        let (ohne, mit) = (wet(0.0), wet(1.0));
        let mut beste = (0.0f64, -100.0f64);
        let mut f = 1000.0f64;
        while f < 12_000.0 {
            let d = welch_bei(&mit, 48_000, f) - welch_bei(&ohne, 48_000, f);
            if d > beste.1 { beste = (f, d); }
            f *= 2f64.powf(1.0 / 12.0);
        }
        println!("MESS fx-feder-physik resonance at High Damp {corner} Hz: peak {:.1} dB at {:.0} Hz ({:+.0} %)", beste.1, beste.0, (beste.0 / corner - 1.0) * 100.0);
        assert!(beste.1 > 8.0, "peak only {} dB", beste.1);
        assert!((beste.0 / corner - 1.0).abs() < 0.10, "peak at {} Hz against the corner {corner} Hz", beste.0);
    }
}

#[test]
fn tiefendaempfung_nimmt_die_tiefen_aus_dem_hall() {
    // white noise through the plain tank: Low Damp at the top of its range (1 kHz) takes the wet level at 100 Hz down against Low Damp at the bottom
    let x = rauschen(48_000 * 4, 0.3);
    let bei_100 = |k: f32| welch_bei(&nass(&schlicht(&[(LOW, k)]), &x), 48_000, 100.0);
    let (offen, zu) = (bei_100(0.0), bei_100(1.0));
    println!("MESS fx-feder-physik low damping: wet level at 100 Hz {offen:.1} dB with Low Damp 40 Hz, {zu:.1} dB with 1 kHz ({:.1} dB lower)", offen - zu);
    assert!(offen - zu > 15.0, "Low Damp 1 kHz only {} dB below Low Damp 40 Hz at 100 Hz", offen - zu);
}

#[test]
fn federzahl_aendert_den_pegel_kaum() {
    // the level of the wet noise, 1 s to 4 s: one against three springs differ by less than 1.5 dB (document)
    let x = rauschen(48_000 * 4, 0.3);
    let pegel = |n: f32| {
        let w = nass(&schlicht(&[(SPRINGS, n)]), &x);
        let y: Vec<(f32, f32)> = w[48_000..].iter().map(|v| (*v, *v)).collect();
        db(rms(&y))
    };
    let (eine, drei) = (pegel(0.0), pegel(1.0));
    println!("MESS fx-feder-physik springs: wet level with one spring {eine:.2} dB, three springs {drei:.2} dB, difference {:.2} dB", drei - eine);
    assert!((drei - eine).abs() < 1.5, "one and three springs differ by {} dB", drei - eine);
}

#[test]
fn modulation_bewegt_die_fahne() {
    // a steady 1 kHz sine through the tank: the wet envelope is steady at Modulation 0 and moves at 1 (3 s to 7 s, 5 ms blocks)
    let x = sinus(1000.0, 48_000 * 7, 0.3);
    let schwankung = |m: f32| {
        let e = huelle(&nass(&schlicht(&[(MODUL, m)]), &x));
        let e = &e[600..];
        let (lo, hi) = (e.iter().cloned().fold(f32::MAX, f32::min), e.iter().cloned().fold(0.0, f32::max));
        db(hi) - db(lo)
    };
    let (still, bewegt) = (schwankung(0.0), schwankung(1.0));
    println!("MESS fx-feder-physik modulation on a 1 kHz sine: wet envelope swing {still:.2} dB at 0, {bewegt:.2} dB at 1");
    assert!(bewegt > still + 3.0, "swing {bewegt} dB against {still} dB");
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
        if i % 64 == 0 { p.setze_regler(1 + (i / 64) as usize % 13, (i % 1000) as f32 / 1000.0); }
        if i == 90_000 { p.zuruecksetzen(); }
        p.setze_eingang(*v, *v);
        let (l, r) = p.sample_stereo();
        summe += l + r;
    }
    assert_eq!(anforderungen(), start, "the real-time path asked for memory");
    assert!(summe.is_finite());
}

#[test]
fn feder_physik_ohne_allokation() { ohne_allokation(); }

#[test]
fn zuruecksetzen_wie_frisch() {
    let x = rauschen(30_000, 0.5);
    let bits = |y: Vec<(f32, f32)>| y.into_iter().map(|(l, r)| (l.to_bits(), r.to_bits())).collect::<Vec<_>>();
    let mut p = lade(&[(MIX, 0.7), (RES, 0.8), (DEPTH, 0.6), (MODUL, 0.7), (SPRINGS, 1.0)]);
    let erst = bits(lauf(&mut p, &x));
    p.zuruecksetzen();
    assert_eq!(erst, bits(lauf(&mut p, &x)), "a reset must render like a fresh graph");
}

#[test]
fn render_fingerabdruck() {
    // written by the first green run of the finished device (`PIN fx-feder-physik ...` lines); guards later drift, not the first version
    render_hilfe::pin_start("fx-feder-physik", GRAPH, &render_hilfe::panel_start("fx-feder-physik"), 0xace289de6286c764);   // panel start table (set before the first sample)
    render_hilfe::pin_pruefen("fx-feder-physik", GRAPH, &[(None, 0x49d5a155c6868202), (Some(0.2), 0x8383d3b7c5cfec78), (Some(0.8), 0x0c98d4ee69b45862)]);
}

// ---------------------------------------------------------------------------------------------------------------------------- cost
#[test]
fn kosten_bei_48_khz() {
    // the fastest of 40 blocks of a quarter second: a busy host slows single blocks down, never speeds one up
    let x = rauschen(12_000, 0.4);
    // at the 0.5 fill (Modulation moves the tension every sample, so the block redraws its loop gains every sample) and with Modulation 0
    for (name, k) in [("fill", vec![]), ("Modulation 0", vec![(MODUL, 0.0)])] {
        let mut p = lade(&k);
        let mut s = 0.0f32;
        let mut best = f64::MAX;
        for _ in 0..40 {
            let a = std::time::Instant::now();
            for &v in &x { p.setze_eingang(v, v); let (l, r) = p.sample_stereo(); s += l + r; }
            best = best.min(a.elapsed().as_nanos() as f64 / x.len() as f64);
        }
        println!("MESS cost fx-feder-physik, {name}: {best:.0} ns/sample = {:.2} % of one core at 48 kHz (checksum {s:.1})", best * SR as f64 / 1e7);
    }
}
